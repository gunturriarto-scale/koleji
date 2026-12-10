import { sheets_v4 } from 'googleapis';
import { config } from '../config.js';
import { logger } from '../utils/logger.js';
import type { SheetLink, MetricColumns } from './reader.js';

/**
 * Reader for the UGC mastersheet (SHEET_PROFILE=ugc).
 *
 * Layout differs from the KOL sheet and even between tabs, so columns are found by
 * the header names in row 1 instead of fixed positions:
 *   Link Post     -> the TikTok URL (column F)
 *   Date Posting  -> the posting date (column M), used for the last-30-days filter
 *   View/Views, Likes, Comment, Share, Save -> written back (must sit inside H..L)
 * Impression (G) and every other column are never written.
 */

const ALLOWED_FIRST = 'H';
const ALLOWED_LAST = 'L';

function columnLetter(index: number): string {
  return String.fromCharCode('A'.charCodeAt(0) + index);
}

function norm(header: unknown): string {
  return String(header ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
}

const METRIC_HEADERS: Record<keyof MetricColumns, string[]> = {
  view: ['view', 'views'],
  likes: ['like', 'likes'],
  comment: ['comment', 'comments'],
  share: ['share', 'shares'],
  save: ['save', 'saves'],
};

/** Google Sheets date serial (days since 1899-12-30) or a text date -> local-midnight Date. */
function parseUgcDate(value: unknown): Date | null {
  if (typeof value === 'number' && isFinite(value)) {
    const ms = Math.round((value - 25569) * 86_400_000); // 25569 = 1970-01-01
    const d = new Date(ms);
    return new Date(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
  }
  const s = String(value ?? '').trim();
  if (!s) return null;
  const months: Record<string, number> = {
    jan: 0, feb: 1, mar: 2, apr: 3, may: 4, mei: 4, jun: 5, jul: 6,
    aug: 7, agu: 7, agt: 7, sep: 8, oct: 9, okt: 9, nov: 10, dec: 11, des: 11,
  };
  // 11-Nov-2026, 2-Nov-26, 2 Nov 2026
  let m = s.match(/^(\d{1,2})[-\s]([A-Za-z]{3,9})[-\s](\d{2}|\d{4})$/);
  if (m) {
    const month = months[m[2].slice(0, 3).toLowerCase()];
    const year = m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3]);
    if (month !== undefined) return new Date(year, month, Number(m[1]));
  }
  // 17/11/2026 (day first, Indonesian sheet)
  m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (m) return new Date(Number(m[3]), Number(m[2]) - 1, Number(m[1]));
  // 2026-11-17
  m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return null;
}

function getDateWindow(): { from: Date; to: Date | null } {
  const parse = (v: string) => {
    const [y, mo, d] = v.split('-').map(Number);
    return new Date(y, mo - 1, d);
  };
  if (config.SCRAPE_DATE_FROM || config.SCRAPE_DATE_TO) {
    const from = config.SCRAPE_DATE_FROM ? parse(config.SCRAPE_DATE_FROM) : new Date(2025, 0, 1);
    let to: Date | null = null;
    if (config.SCRAPE_DATE_TO) {
      to = parse(config.SCRAPE_DATE_TO);
      to.setHours(23, 59, 59, 999);
    }
    return { from, to };
  }
  const from = new Date();
  from.setDate(from.getDate() - 30);
  from.setHours(0, 0, 0, 0);
  return { from, to: null };
}

export async function readUgcSheetLinks(sheets: sheets_v4.Sheets, sheetName: string): Promise<SheetLink[]> {
  try {
    const response = await sheets.spreadsheets.values.get({
      spreadsheetId: config.SPREADSHEET_ID,
      range: `${sheetName}!A:Z`,
      valueRenderOption: 'UNFORMATTED_VALUE',
      dateTimeRenderOption: 'SERIAL_NUMBER',
    });
    const rows = response.data.values;
    if (!rows || rows.length < 2) {
      logger.debug({ sheetName }, 'UGC sheet is empty');
      return [];
    }

    // ---- find columns by header (row 1)
    const header = rows[0].map(norm);
    const linkIdx = header.indexOf('link post');
    const dateIdx = header.indexOf('date posting');
    const metricColumns = {} as MetricColumns;
    const missing: string[] = [];
    for (const key of Object.keys(METRIC_HEADERS) as (keyof MetricColumns)[]) {
      const idx = header.findIndex((h) => METRIC_HEADERS[key].includes(h));
      if (idx < 0) missing.push(key);
      else metricColumns[key] = columnLetter(idx);
    }
    if (linkIdx < 0 || dateIdx < 0 || missing.length > 0) {
      logger.warn(
        { sheetName, linkFound: linkIdx >= 0, dateFound: dateIdx >= 0, missingMetrics: missing },
        'UGC tab skipped: header row 1 does not have Link Post / Date Posting / View, Likes, Comment, Share, Save'
      );
      return [];
    }
    // Safety: metrics must be exactly the five columns H..L, so Impression (G),
    // Link Post (F) and Date Posting (M) can never be overwritten.
    const letters = Object.values(metricColumns).sort();
    const expected = ['H', 'I', 'J', 'K', 'L'];
    if (letters.join('') !== expected.join('')) {
      logger.warn(
        { sheetName, metricColumns },
        `UGC tab skipped: View/Likes/Comment/Share/Save must be in columns ${ALLOWED_FIRST}-${ALLOWED_LAST}`
      );
      return [];
    }

    const { from, to } = getDateWindow();
    const links: SheetLink[] = [];
    let skippedByDate = 0;
    let skippedEmptyLink = 0;

    for (let i = 1; i < rows.length; i++) {
      const row = rows[i];
      const url = String(row[linkIdx] ?? '').trim();
      if (!url) {
        skippedEmptyLink++;
        continue;
      }
      const postDate = parseUgcDate(row[dateIdx]);
      if (!postDate || isNaN(postDate.getTime()) || postDate.getFullYear() < 2025 || postDate.getFullYear() > 2030) {
        skippedByDate++;
        continue;
      }
      if (postDate < from || (to && postDate > to)) {
        skippedByDate++;
        continue;
      }
      links.push({ sheetName, rowNumber: i + 1, url, postDate, metricColumns });
    }

    logger.info(
      { sheetName, withLinks: links.length, skippedByDate, skippedEmptyLink, metricColumns },
      'Read UGC sheet links'
    );
    return links;
  } catch (err) {
    logger.error({ err, sheetName }, 'Failed to read UGC sheet');
    return [];
  }
}
