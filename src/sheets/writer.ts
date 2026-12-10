import { sheets_v4 } from 'googleapis';
import { config } from '../config.js';
import { logger } from '../utils/logger.js';

export interface CellUpdate {
  rowNumber: number;
  /** First column written. KOL: 'I' (I..N or I only) or 'J' (J..N). UGC: 'H' (H..L). */
  startColumn: 'H' | 'I' | 'J';
  values: (string | number)[];
}

function columnLetter(start: string, offset: number): string {
  return String.fromCharCode(start.charCodeAt(0) + offset);
}

export interface SheetUpdates {
  [sheetName: string]: CellUpdate[];
}

/**
 * Write scrape results back to sheets.
 * For each sheet, batch-update columns I-N (indices 8-13, 0-based).
 * Column O (Date Posting) is entered manually and must never be overwritten here.
 *
 * @param sheets - Google Sheets client
 * @param updates - Map of sheetName → array of { rowNumber, values }
 */
export async function writeResults(
  sheets: sheets_v4.Sheets,
  updates: SheetUpdates
): Promise<void> {
  const sheetNames = Object.keys(updates);

  for (const sheetName of sheetNames) {
    const cells = updates[sheetName];
    if (cells.length === 0) continue;

    // Sort by row number ascending
    cells.sort((a, b) => a.rowNumber - b.rowNumber);

    const requests = cells.map((cell) => {
      const endColumn = columnLetter(cell.startColumn, cell.values.length - 1);
      // KOL: only I..N (O = Date Posting). UGC: only H..L (F = link, G = Impression, M = Date Posting)
      const [first, last] = config.SHEET_PROFILE === 'ugc' ? ['H', 'L'] : ['I', 'N'];
      if (cell.startColumn < first || endColumn > last) {
        throw new Error(
          `Refusing to write ${cell.startColumn}..${endColumn} outside ${first}..${last} (${sheetName} row ${cell.rowNumber})`
        );
      }
      return {
        range: `${sheetName}!${cell.startColumn}${cell.rowNumber}:${endColumn}${cell.rowNumber}`,
        values: [cell.values],
      };
    });

    try {
      await sheets.spreadsheets.values.batchUpdate({
        spreadsheetId: config.SPREADSHEET_ID,
        requestBody: {
          valueInputOption: 'USER_ENTERED',
          data: requests,
        },
      });
      logger.debug({ sheetName, updatedRows: cells.length }, 'Wrote results to sheet');
    } catch (err) {
      logger.error({ err, sheetName }, 'Failed to write to sheet');
    }
  }
}
