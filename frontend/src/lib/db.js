import { openDB } from "idb";

const DB_NAME = "ai-dashboard";
const STORE = "datasets";

function db() {
  return openDB(DB_NAME, 1, {
    upgrade(d) {
      if (!d.objectStoreNames.contains(STORE)) {
        d.createObjectStore(STORE, { keyPath: "id" });
      }
    },
  });
}

// A dataset = { id, name, createdAt, files: [names], tables: [{ name, sources, columns, stats, rows,
// rowCount }], relationships, request, answers, spec? }. Saved before v1.3.0: one table as
// { columns, stats, rows, rowCount } (combine.modelOf reads both).
export async function saveDataset(ds) {
  return (await db()).put(STORE, ds);
}

export async function getDataset(id) {
  return (await db()).get(STORE, id);
}

// Returns metadata only (drops the heavy rows) for listing.
export async function listDatasets() {
  const all = await (await db()).getAll(STORE);
  return all
    .map(({ rows, tables, ...meta }) => ({
      ...meta,
      rowCount: tables ? tables.reduce((s, t) => s + t.rowCount, 0) : meta.rowCount,
      tableCount: tables ? tables.length : 1,
      colCount: tables ? tables.reduce((s, t) => s + t.columns.length, 0) : meta.columns?.length,
    }))
    .sort((a, b) => b.createdAt - a.createdAt);
}

export async function deleteDataset(id) {
  return (await db()).delete(STORE, id);
}
