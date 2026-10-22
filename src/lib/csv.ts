import Papa from "papaparse";
import type { Row } from "./metrics";

export type ParsedFile = { name: string; headers: string[]; rows: Row[] };

export function parseCsv(name: string, text: string): ParsedFile {
  const result = Papa.parse<Row>(text, { header: true, skipEmptyLines: true, transformHeader: (h) => h.trim() });
  return { name, headers: (result.meta.fields ?? []).filter(Boolean), rows: result.data };
}

/** Why a file can't be used, or null if it looks like a usable table. */
export function fileProblem(f: ParsedFile, label: string): string | null {
  if (f.headers.length === 0 && f.rows.length === 0) return `${label} "${f.name}" is empty.`;
  if (f.headers.length < 3) return `${label} "${f.name}" has only ${f.headers.length} column(s). It doesn't look like a stock or sales export. Check it's a comma-separated CSV with a header row.`;
  if (f.rows.length === 0) return `${label} "${f.name}" has column headers but no data rows.`;
  return null;
}
