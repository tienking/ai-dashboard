// Web worker: parses one file off the main thread so large files don't freeze the UI.
// Returns { ok, parts: [{ name, rows }] }: one part per CSV/JSON file, one per non-empty Excel sheet.
import Papa from "papaparse";
import * as XLSX from "xlsx";

const MAX_DEPTH = 4;

// Nested objects become "a.b" columns; arrays (of anything) are kept as JSON text.
function flatten(obj, prefix = "", out = {}, depth = 0) {
  for (const [k, v] of Object.entries(obj)) {
    const key = prefix ? `${prefix}.${k}` : k;
    if (v && typeof v === "object" && !Array.isArray(v) && !(v instanceof Date) && depth < MAX_DEPTH) flatten(v, key, out, depth + 1);
    else out[key] = Array.isArray(v) ? JSON.stringify(v) : v;
  }
  return out;
}

const isRecordList = (v) => Array.isArray(v) && v.length > 0 && v.every((x) => x && typeof x === "object" && !Array.isArray(x));

// The records of a JSON document: a top-level array of objects, or the largest array of objects
// found inside an object (e.g. { "data": { "orders": [...] } }).
function findRecords(doc, depth = 0) {
  if (isRecordList(doc)) return doc;
  if (!doc || typeof doc !== "object" || depth > 3) return null;
  let best = null;
  for (const v of Object.values(doc)) {
    const found = findRecords(v, depth + 1);
    if (found && (!best || found.length > best.length)) best = found;
  }
  return best;
}

function parseJson(text) {
  const trimmed = text.trim();
  let records;
  try {
    records = findRecords(JSON.parse(trimmed));
  } catch {
    // JSON Lines: one object per line
    records = trimmed.split(/\r?\n/).filter((l) => l.trim()).map((l) => JSON.parse(l));
    if (!isRecordList(records)) records = null;
  }
  if (!records) throw new Error("No list of records found in the JSON.");
  return records.map((r) => flatten(r));
}

self.onmessage = async (e) => {
  const { file } = e.data;
  try {
    const name = file.name.toLowerCase();
    let parts;

    if (/\.(csv|tsv|txt)$/.test(name)) {
      const text = await file.text();
      const res = Papa.parse(text, { header: true, dynamicTyping: true, skipEmptyLines: true });
      parts = [{ name: file.name, rows: res.data }];
    } else if (/\.(json|jsonl|ndjson)$/.test(name)) {
      parts = [{ name: file.name, rows: parseJson(await file.text()) }];
    } else if (/\.(xlsx|xlsm|xls)$/.test(name)) {
      const wb = XLSX.read(await file.arrayBuffer(), { type: "array", cellDates: true });
      const sheets = wb.SheetNames.map((s) => ({ sheet: s, rows: XLSX.utils.sheet_to_json(wb.Sheets[s], { defval: null }) })).filter((s) => s.rows.length);
      parts = sheets.map((s) => ({ name: sheets.length > 1 ? `${file.name} · ${s.sheet}` : file.name, rows: s.rows }));
    } else {
      throw new Error("Unsupported format. Accepts .csv, .tsv, .xlsx, .xls, .json, .jsonl.");
    }

    parts = parts.filter((p) => p.rows.length);
    if (!parts.length) throw new Error("The file has no data.");
    self.postMessage({ ok: true, parts });
  } catch (err) {
    self.postMessage({ ok: false, error: err.message });
  }
};
