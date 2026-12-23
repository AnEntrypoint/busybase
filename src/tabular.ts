export type Format = "json" | "ndjson" | "csv";

const cellText = (v: unknown): string => v === null || v === undefined ? "" : typeof v === "object" ? JSON.stringify(v) : String(v);

const csvCell = (v: unknown): string => {
  const s = cellText(v);
  return /[",\r\n]/.test(s) || s !== s.trim() ? `"${s.replace(/"/g, '""')}"` : s;
};

export const csvLine = (values: unknown[]): string => values.map(csvCell).join(",");

export const columnsOf = (rows: Record<string, unknown>[]): string[] => [...new Set(rows.flatMap(r => Object.keys(r)))];

export const toCsv = (rows: Record<string, unknown>[], columns = columnsOf(rows)): string =>
  [csvLine(columns), ...rows.map(r => csvLine(columns.map(c => r[c])))].join("\n");

export const detectDelimiter = (text: string): string => {
  const counts: Record<string, number> = { ",": 0, ";": 0, "\t": 0, "|": 0 };
  let quoted = false;
  for (const ch of text.replace(/^\uFEFF?\s*/, "")) {
    if (ch === '"') quoted = !quoted;
    else if (!quoted && ch === "\n") break;
    else if (!quoted && ch in counts) counts[ch]++;
  }
  return Object.entries(counts).reduce((best, c) => c[1] > best[1] ? c : best)[0];
};

export const columnNames = (header: string[]): string[] => {
  const used = new Set<string>();
  return header.map((raw, i) => {
    const trimmed = raw.trim();
    let name = /^[A-Za-z_]\w*$/.test(trimmed) ? (/^id$/i.test(trimmed) ? "id" : trimmed)
      : trimmed.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/\W+/g, "_").replace(/^_+|_+$/g, "").toLowerCase();
    if (!name) name = `column_${i + 1}`;
    if (/^\d/.test(name)) name = `_${name}`;
    let unique = name;
    for (let n = 2; used.has(unique.toLowerCase()); n++) unique = `${name}_${n}`;
    used.add(unique.toLowerCase());
    return unique;
  });
};

export const parseCsv = (text: string, delimiter = detectDelimiter(text)): string[][] => {
  const src = text.replace(/^\uFEFF/, "");
  const rows: string[][] = [];
  let row: string[] = [], cell = "", quoted = false, i = 0;
  const endCell = () => { row.push(cell); cell = ""; };
  const endRow = () => { endCell(); if (row.length > 1 || row[0] !== "") rows.push(row); row = []; };
  while (i < src.length) {
    const ch = src[i];
    if (quoted) {
      if (ch !== '"') cell += ch;
      else if (src[i + 1] === '"') { cell += '"'; i++; }
      else quoted = false;
    }
    else if (ch === '"' && cell === "") quoted = true;
    else if (ch === delimiter) endCell();
    else if (ch === "\n") endRow();
    else if (ch !== "\r" || src[i + 1] !== "\n") cell += ch;
    i++;
  }
  if (quoted) throw new Error("Unclosed quote in CSV");
  if (cell !== "" || row.length) endRow();
  return rows;
};

const NUMBER = /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?$/;
const isSafeNumber = (s: string) => NUMBER.test(s) && (!/^-?\d+$/.test(s) || Number.isSafeInteger(Number(s)));
const isJson = (s: string) => { if (!/^[[{]/.test(s)) return false; try { JSON.parse(s); return true; } catch { return false; } };

const converterFor = (values: string[], declared?: string): ((s: string) => unknown) => {
  const filled = values.filter(v => v !== "");
  if (declared === "TEXT" || !filled.length) return s => s;
  if (filled.every(isSafeNumber)) return Number;
  if (filled.every(v => v === "true" || v === "false")) return s => s === "true";
  if (filled.every(isJson)) return s => JSON.parse(s);
  return s => s;
};

export const csvToRows = (text: string, types: Record<string, string> = {}): Record<string, unknown>[] => {
  const [header, ...body] = parseCsv(text);
  if (!header) return [];
  const columns = columnNames(header);
  const wrong = body.findIndex(r => r.length !== columns.length);
  if (wrong >= 0) throw new Error(`Row ${wrong + 1} has ${body[wrong].length} cells, the header has ${columns.length}`);
  const convert = columns.map((c, i) => c === "id" ? (s: string) => s : converterFor(body.map(r => r[i]), types[c]));
  return body.map(r => Object.fromEntries(columns.map((c, i) => [c, r[i] === "" ? null : convert[i](r[i])]).filter(([c, v]) => c !== "id" || v !== null)));
};

export const parseRows = (text: string, format: Format, types?: Record<string, string>): Record<string, unknown>[] => {
  if (format === "csv") return csvToRows(text, types);
  const parsed = format === "ndjson"
    ? text.split("\n").filter(l => l.trim()).map((l, i) => { try { return JSON.parse(l); } catch { throw new Error(`Line ${i + 1} is not valid JSON`); } })
    : JSON.parse(text);
  const rows = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.data) ? parsed.data : [parsed];
  if (rows.some((r: unknown) => !r || typeof r !== "object" || Array.isArray(r))) throw new Error("Every row must be a JSON object");
  return rows;
};

export const formatOf = (path: string): Format | null =>
  /\.(csv|tsv)$/i.test(path) ? "csv" : /\.(ndjson|jsonl)$/i.test(path) ? "ndjson" : /\.json$/i.test(path) ? "json" : null;

export const toTable = (rows: Record<string, unknown>[], columns = columnsOf(rows), maxWidth = 40): string => {
  if (!columns.length) return "(no rows)";
  const clip = (s: string) => { const flat = s.replace(/[\x00-\x1f\x7f-\x9f]+/g, " "); return Bun.stringWidth(flat) > maxWidth ? flat.slice(0, maxWidth - 1) + "…" : flat; };
  const cells = rows.map(r => columns.map(c => clip(r[c] === null || r[c] === undefined ? "NULL" : cellText(r[c]))));
  const widths = columns.map((c, i) => Math.max(Bun.stringWidth(c), ...cells.map(r => Bun.stringWidth(r[i]))));
  const numeric = columns.map(c => rows.length > 0 && rows.every(r => r[c] === null || typeof r[c] === "number"));
  const pad = (s: string, i: number) => { const gap = " ".repeat(Math.max(0, widths[i] - Bun.stringWidth(s))); return numeric[i] ? gap + s : s + gap; };
  const line = (r: string[]) => r.map(pad).join("  ").trimEnd();
  return [line(columns), widths.map(w => "─".repeat(w)).join("  "), ...cells.map(line)].join("\n");
};
