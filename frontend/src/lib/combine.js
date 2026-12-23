// Turns the parsed files into a data model: { tables, relationships }.
//
// - Parts with the same columns (names, any order, any case) are stacked into one table, with a
//   "Source file" column saying where each row came from (one file per month / per subsidiary…):
//   the part of the file name that differs, e.g. "2025-06" for "sales-2025-06.csv".
// - Parts with different columns stay separate tables.
// - Tables are linked automatically, like Power BI relationships: a column of table A whose values
//   are (almost) all found in a unique-valued column of table B → A[col] many-to-one B[key].
//   Both key columns become text ("category"), so they match the same way on the web and in
//   Power BI. No loops: each pair of tables at most once, and no cycles.
import { analyzeColumns } from "./analyze";
import { linkKey } from "./look";

// A column can be the "one" side of a relationship only if Power BI will accept it: no blank
// rows, and no value twice — compared the way Power BI does (case-insensitive; to be safe also
// ignoring spaces at the ends and doubled inside). Long texts (reviews, comments) are never keys.
// Returns the set of its values (linkKey) or null.
const KEY_MAX_LENGTH = 100;
function keySet(rows, col) {
  if (rows.length < 2) return null;
  const set = new Set(), strict = new Set();
  for (const r of rows) {
    const k = linkKey(r[col]);
    if (k === null || k.length > KEY_MAX_LENGTH) return null;
    const s = k.trim().replace(/\s+/g, " ");
    if (!s || strict.has(s)) return null;
    strict.add(s);
    set.add(k);
  }
  return set;
}

export const SOURCE_COLUMN = "Source file";

const baseName = (n) => String(n).replace(/\.(csv|tsv|txt|xlsx|xlsm|xls|json|jsonl|ndjson)( · |$)/i, "$2").trim();
// Table names: letters, digits, spaces, _ and - (safe in Power BI); unique, case-insensitive.
const cleanName = (n) => String(n).replace(/[^\p{L}\p{N} _-]+/gu, " ").replace(/\s+/g, " ").trim().slice(0, 60) || "Table";

function columnSet(rows) {
  const keys = new Set();
  for (let i = 0; i < rows.length; i++) for (const k of Object.keys(rows[i])) keys.add(k);
  return [...keys];
}

// The shared start of the names, ending at a separator ("Sales_2025-07", "Sales_2025-08" → "Sales_2025").
function commonPrefix(names) {
  let p = names[0];
  for (const n of names) while (!n.startsWith(p)) p = p.slice(0, -1);
  const SEP = /[\s_\-·.(]/;
  if (names.some((n) => n.length > p.length && !SEP.test(n[p.length]))) {
    const cut = Math.max(...[...p].map((ch, i) => (SEP.test(ch) ? i : -1)));
    p = cut > 0 ? p.slice(0, cut) : "";
  }
  return p.replace(/[\s_\-·.(]+$/, "");
}

// ── relationships ──
const norm = (s) => String(s).toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
const singular = (s) => s.replace(/(ies)$/, "y").replace(/s$/, "");

// How well column a (in table A) names the key b of table B: 0 = not at all.
function nameScore(a, b, tableB) {
  const na = norm(a), nb = norm(b), t = singular(norm(tableB));
  if (na === nb && nb !== "id" && nb !== "name") return 3;
  if (nb === "id" && (na === `${t}id` || na === `${t}code`)) return 3;
  if (na === `${t}${nb}`) return 3;
  if (na.endsWith(nb) && nb.length >= 3) return 2;
  if (na === nb) return 1; // both "id" / "name": weak, needs the values to agree
  if (nb === "id" || /(id|code|key|ma)$/.test(nb) || /^(ma|mã)/.test(nb)) {
    // a code-like column pointing at a code-like key ("Mã KH" → "id", "CustomerNo" → "id")
    if (/^(ma|mã|so|số)\p{L}/u.test(na) || /(id|code|key|no|nr|num|number|ma|mã)$/.test(na)) return 1;
  }
  return 0;
}

function findRelationships(tables) {
  const keys = (t, c) => {
    const out = [];
    for (const r of t.rows) { const k = linkKey(r[c]); if (k !== null) out.push(k); }
    return out;
  };
  // unique, non-empty columns are key candidates
  const candidates = [];
  for (const B of tables) {
    for (const c of B.columns) {
      if (c.name === SOURCE_COLUMN) continue;
      const set = keySet(B.rows, c.name);
      if (set) candidates.push({ table: B, column: c.name, set });
    }
  }
  const found = [];
  for (const k of candidates) {
    for (const A of tables) {
      if (A === k.table) continue;
      for (const c of A.columns) {
        if (c.name === SOURCE_COLUMN) continue;
        const score = nameScore(c.name, k.column, k.table.name);
        const ks = keys(A, c.name);
        if (!ks.length) continue;
        let hit = 0;
        for (const v of ks) if (k.set.has(v)) hit++;
        const cover = hit / ks.length;
        if (score) {
          if (cover < 0.9) continue;
          found.push({ from: { table: A.name, column: c.name }, to: { table: k.table.name, column: k.column }, score: score + cover });
          continue;
        }
        // names say nothing: the values alone must be convincing — (almost) all found in the key,
        // repeating (many side), and spread over at least half of the key's values (a "quantity"
        // column of 1..5 is also found in ids 1..30, but covers only a few of them)
        if (cover < 0.98) continue;
        const distinct = new Set(ks).size;
        if (distinct === ks.length || distinct < k.set.size * 0.5) continue;
        found.push({ from: { table: A.name, column: c.name }, to: { table: k.table.name, column: k.column }, score: 0.2 + cover });
      }
    }
  }
  // strongest first; one link per pair of tables, no cycles (union-find)
  found.sort((a, b) => b.score - a.score);
  const parent = new Map(tables.map((t) => [t.name, t.name]));
  const root = (n) => (parent.get(n) === n ? n : root(parent.get(n)));
  const out = [];
  for (const f of found) {
    const ra = root(f.from.table), rb = root(f.to.table);
    if (ra === rb) continue;
    parent.set(ra, rb);
    out.push({ from: f.from, to: f.to });
  }
  return out;
}

/** parts: [{ name, rows }] from every file. Returns { tables, relationships }. */
export function combine(parts) {
  // group by column set
  const groups = new Map();
  for (const p of parts) {
    const cols = columnSet(p.rows);
    const key = cols.map((c) => c.toLowerCase()).sort().join("\u0001");
    if (!groups.has(key)) groups.set(key, { cols, parts: [] });
    groups.get(key).parts.push(p);
  }

  const taken = new Set();
  const unique = (n) => { let name = n, i = 2; while (taken.has(name.toLowerCase())) name = `${n} ${i++}`; taken.add(name.toLowerCase()); return name; };

  const tables = [];
  for (const g of groups.values()) {
    const names = g.parts.map((p) => baseName(p.name));
    let rows;
    let name;
    if (g.parts.length === 1) {
      rows = g.parts[0].rows;
      name = names[0];
    } else {
      // same columns, maybe in another order or case: align on the first part's names
      const canon = new Map(g.cols.map((c) => [c.toLowerCase(), c]));
      // "Source file" says only what differs ("doanh-thu-2025-06" → "2025-06"), so labels stay
      // short and tell the files apart; the full names when that would be empty or not unique
      const prefix = commonPrefix(names);
      // a number at the end of the shared part stays with the label ("Sales_2025-07" → "2025-07", not "07")
      const keep = /\d$/.test(prefix) ? prefix.match(/\d+$/)[0].length : 0;
      let labels = names.map((n) => n.slice(prefix.length - keep).replace(/^[\s_\-·.(]+/, "").trim());
      if (!prefix || labels.some((l) => !l) || new Set(labels.map((l) => l.toLowerCase())).size < labels.length) labels = names;
      rows = [];
      for (const [i, p] of g.parts.entries()) {
        const src = labels[i];
        for (const r of p.rows) {
          const row = {};
          for (const [k, v] of Object.entries(r)) row[canon.get(k.toLowerCase()) || k] = v;
          row[SOURCE_COLUMN] = src;
          rows.push(row);
        }
      }
      name = prefix || `${names[0]} and ${names.length - 1} more`;
    }
    const { columns, stats } = analyzeColumns(rows);
    tables.push({ name: unique(cleanName(name)), sources: g.parts.map((p) => p.name), columns, stats, rows, rowCount: rows.length });
  }

  const relationships = tables.length > 1 ? findRelationships(tables) : [];
  // key columns are text on both sides (Power BI needs equal types; the web matches as text)
  for (const r of relationships) {
    for (const end of [r.from, r.to]) {
      const col = tables.find((t) => t.name === end.table).columns.find((c) => c.name === end.column);
      if (col) col.type = "category";
    }
  }
  return { tables, relationships };
}

/**
 * Links the AI proposes ({ from: "Table[col]", to: "Table[key]" }, e.g. "Mã KH" → customers' "id",
 * which names alone don't show) are only taken when the data agrees: the key is unique, at least
 * 80% of the many side's values are found in it, the pair of tables isn't linked yet and no loop
 * forms. Taken links make both columns text, like found ones. Returns the new relationships list
 * (tables' column types are updated in place) and the links taken.
 */
export function acceptLinks(tables, relationships, links) {
  const parse = (ref) => { const m = /^(.+?)\[(.+)\]$/s.exec(String(ref || "").trim()); return m ? { table: m[1].trim(), column: m[2] } : null; };
  const find = (ref) => {
    const t = ref && tables.find((x) => x.name.toLowerCase() === ref.table.toLowerCase());
    return t && t.columns.some((c) => c.name === ref.column) ? { t, column: ref.column } : null;
  };
  const parent = new Map(tables.map((t) => [t.name, t.name]));
  const root = (n) => (parent.get(n) === n ? n : root(parent.get(n)));
  for (const r of relationships) parent.set(root(r.from.table), root(r.to.table));

  const out = [...relationships];
  const taken = [];
  for (const l of Array.isArray(links) ? links : []) {
    const a = find(parse(l?.from)), b = find(parse(l?.to));
    if (!a || !b || a.t === b.t) continue;
    if (root(a.t.name) === root(b.t.name)) continue; // already linked (directly or not): no loops
    const set = keySet(b.t.rows, b.column);
    if (!set) continue;
    const vals = a.t.rows.map((r) => linkKey(r[a.column])).filter((k) => k !== null);
    if (!vals.length || vals.filter((v) => set.has(v)).length / vals.length < 0.8) continue;
    const rel = { from: { table: a.t.name, column: a.column }, to: { table: b.t.name, column: b.column } };
    parent.set(root(a.t.name), root(b.t.name));
    out.push(rel);
    taken.push(rel);
    for (const [t, c] of [[a.t, a.column], [b.t, b.column]]) {
      const col = t.columns.find((x) => x.name === c);
      if (col) col.type = "category";
    }
  }
  return { relationships: out, taken };
}

/** Old saved dashboards (one table: dataset.rows/columns) → the model shape. */
// Links saved before v1.7.1 were checked less strictly (exact-case uniqueness, a few blanks
// allowed); Power BI refuses such keys. Each saved list is checked once against keySet.
const checked = new WeakMap();
function safeRelationships(tables, rels) {
  if (!rels?.length) return [];
  if (!checked.has(rels)) {
    checked.set(rels, rels.filter((r) => {
      const t = tables.find((x) => x.name === r.to.table);
      return t && keySet(t.rows, r.to.column);
    }));
  }
  return checked.get(rels);
}

export function modelOf(ds) {
  if (ds.tables) return { tables: ds.tables, relationships: safeRelationships(ds.tables, ds.relationships) };
  return {
    tables: [{ name: cleanName(baseName(ds.name || "Data")), sources: [ds.name], columns: ds.columns, stats: ds.stats, rows: ds.rows, rowCount: ds.rowCount }],
    relationships: [],
  };
}
