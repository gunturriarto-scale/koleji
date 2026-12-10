import dotenv from 'dotenv';
import { z } from 'zod';

dotenv.config();

const envSchema = z.object({
  SPREADSHEET_ID: z.string().min(1),
  APIFY_API_TOKEN: z.string().min(1),
  GOOGLE_SERVICE_ACCOUNT_PATH: z.string().default('./keys/service-account.json'),
  BATCH_SIZE: z.coerce.number().positive().max(500).default(400),
  APIFY_POLL_INTERVAL_MS: z.coerce.number().positive().default(5000),
  APIFY_POLL_TIMEOUT_MS: z.coerce.number().positive().default(1200000),
  LOG_LEVEL: z.enum(['trace', 'debug', 'info', 'warn', 'error', 'fatal']).default('info'),
  // Optional one-off date range (YYYY-MM-DD, inclusive) for manual backfill runs.
  // When both are empty, the normal "last 30 days" filter is used.
  SCRAPE_DATE_FROM: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'SCRAPE_DATE_FROM must be YYYY-MM-DD')
    .optional()
    .or(z.literal('').transform(() => undefined)),
  SCRAPE_DATE_TO: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'SCRAPE_DATE_TO must be YYYY-MM-DD')
    .optional()
    .or(z.literal('').transform(() => undefined)),
  // Optional: only scrape these tabs (comma-separated, e.g. "[TT] Mattedorable").
  // Empty = all 14 [TT]/[YC] tabs (normal scheduled behaviour).
  SCRAPE_SHEETS: z.string().optional().default(''),
  // Which job this run is:
  //   regular = the normal 3-day schedule (columns I-N; only J-N for H+7-rule posts)
  //   h7      = the daily H+7 job (column I only, written once on the H+7 day)
  SCRAPE_MODE: z
    .enum(['regular', 'h7'])
    .optional()
    .or(z.literal('').transform(() => undefined))
    .transform((v) => v ?? 'regular'),
  // Posts whose Date Posting (column O) falls in this range follow the H+7 rule for column I.
  // Set as GitHub repository variables; empty = the defaults below (December 2026).
  H7_RULE_FROM: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'H7_RULE_FROM must be YYYY-MM-DD')
    .optional()
    .or(z.literal('').transform(() => undefined))
    .transform((v) => v ?? '2026-12-01'),
  H7_RULE_TO: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'H7_RULE_TO must be YYYY-MM-DD')
    .optional()
    .or(z.literal('').transform(() => undefined))
    .transform((v) => v ?? '2026-12-31'),
  // Column I is written on Date Posting + this many days (H+7 = 7).
  H7_DAYS: z
    .string()
    .optional()
    .transform((v) => (v && v.trim() !== '' ? Number(v) : 7))
    .pipe(z.number().int().min(0).max(60)),
  // Catch-up: if the H+7 run was missed, column I may still be written up to this many
  // days later (3 -> until H+10), but only while column I is still empty.
  H7_CATCHUP_DAYS: z
    .string()
    .optional()
    .transform((v) => (v && v.trim() !== '' ? Number(v) : 3))
    .pipe(z.number().int().min(0).max(30)),
  // Which spreadsheet layout this run reads/writes:
  //   kol = KOL mastersheet (link H, date O, writes I-N, H+7 rules)
  //   ugc = UGC mastersheet (link F, date M, writes H-L by header name, no H+7 rule)
  SHEET_PROFILE: z
    .enum(['kol', 'ugc'])
    .optional()
    .or(z.literal('').transform(() => undefined))
    .transform((v) => v ?? 'kol'),
  // UGC: tabs to scrape (comma-separated). Empty = the default TikTok tabs below.
  UGC_TABS: z.string().optional().default(''),
  // Test only: pretend today is this date (YYYY-MM-DD, WIB). Never set in workflows.
  SCRAPE_TODAY: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'SCRAPE_TODAY must be YYYY-MM-DD')
    .optional()
    .or(z.literal('').transform(() => undefined)),
});

export type Config = z.infer<typeof envSchema>;

export const config = envSchema.parse(process.env);

export const CATEGORIES = [
  'Bodycare',
  'Skincare',
  'Mattedorable',
  'Next Level',
  'NCO',
  'FYNE',
  'Eomma',
] as const;

export const PLATFORMS_TO_SCRAPE = ['TT', 'YC'] as const;

export const DEFAULT_UGC_TABS = [
  '[TT] Skincare',
  '[TT] Next Level',
  '[TT] Mattedorable',
  '[TT] Bodycare',
  '[TT] NCO',
  '[TT] FYNE',
  '[TT] EOMMA',
];

export function getTargetSheetNames(): string[] {
  const only = config.SCRAPE_SHEETS.split(',').map((x) => x.trim()).filter(Boolean);
  const sheets: string[] = [];
  if (config.SHEET_PROFILE === 'ugc') {
    const custom = config.UGC_TABS.split(',').map((x) => x.trim()).filter(Boolean);
    sheets.push(...(custom.length > 0 ? custom : DEFAULT_UGC_TABS));
  } else {
    for (const cat of CATEGORIES) {
      for (const plat of PLATFORMS_TO_SCRAPE) {
        sheets.push(`[${plat}] ${cat}`);
      }
    }
  }
  if (only.length === 0) return sheets;
  const unknown = only.filter((name) => !sheets.includes(name));
  if (unknown.length > 0) {
    throw new Error(`SCRAPE_SHEETS has unknown tab(s): ${unknown.join(', ')}. Valid: ${sheets.join(', ')}`);
  }
  return sheets.filter((name) => only.includes(name));
}
