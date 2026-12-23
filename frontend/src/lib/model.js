// The data model behind a dashboard: tables + relationships, and the rules for reading it,
// shared by the web charts (aggregate.js) and the Power BI export (pbip.js).
//
// - Columns are referenced as "Table[Column]" (a plain "Column" means the first table that has it).
// - Every chart aggregates ONE table, its fact table F: the table of y (or, when counting rows,
//   chart.table / x's table). x may be in F or in a table F reaches by many-to-one links
//   (Orders → Customers): the value is looked up, as Power BI's relationships do.
// - A filter (dashboard or chart) applies when its column's table is F or reachable from F;
//   otherwise it does nothing, again as in Power BI (filters flow from the one side to the many).
import { catKey, linkKey, dayKey, toNum, valueOf, chartType, parseRef } from "./look";

export function makeModel({ tables, relationships = [] }) {
  const byName = new Map(tables.map((t) => [t.name.toLowerCase(), t]));
  const table = (n) => (n ? byName.get(String(n).toLowerCase()) || null : null);
  const colOf = (ref) => table(ref?.table)?.columns.find((c) => c.name === ref.column) || null;
  const typeOf = (ref) => colOf(ref)?.type;

  // "Table[Column]" or "Column" → { table, column } (null when it doesn't exist)
  function resolve(ref, prefer) {
    if (ref === null || ref === undefined || ref === "") return null;
    const p = parseRef(ref);
    if (p.table) {
      const t = table(p.table);
      if (t && t.columns.some((c) => c.name === p.column)) return { table: t.name, column: p.column };
    }
    const plain = String(ref);
    for (const t of [table(prefer), ...tables]) if (t && t.columns.some((c) => c.name === plain)) return { table: t.name, column: plain };
    return null;
  }

  // many-to-one hops from table F to table T ([] when F === T, null when T can't be reached)
  function path(F, T) {
    if (!F || !T) return null;
    if (F.toLowerCase() === T.toLowerCase()) return [];
    const seen = new Set([F.toLowerCase()]);
    const queue = [[F, []]];
    while (queue.length) {
      const [cur, hops] = queue.shift();
      for (const rel of relationships) {
        if (rel.from.table.toLowerCase() !== cur.toLowerCase() || seen.has(rel.to.table.toLowerCase())) continue;
        const next = [...hops, rel];
        if (rel.to.table.toLowerCase() === T.toLowerCase()) return next;
        seen.add(rel.to.table.toLowerCase());
        queue.push([rel.to.table, next]);
      }
    }
    return null;
  }

  // key → row of the "one" side, per relationship (built on first use)
  const indexes = new Map();
  function index(rel) {
    if (!indexes.has(rel)) {
      const m = new Map();
      for (const r of table(rel.to.table).rows) { const k = linkKey(r[rel.to.column]); if (k !== null && !m.has(k)) m.set(k, r); }
      indexes.set(rel, m);
    }
    return indexes.get(rel);
  }

  // row of F → value of ref (looked up along the links); null when ref can't be reached from F
  function getter(F, ref) {
    const hops = path(F, ref.table);
    if (!hops) return null;
    if (!hops.length) return (row) => row[ref.column];
    const idx = hops.map(index);
    return (row) => {
      let r = row;
      for (let i = 0; i < hops.length; i++) {
        r = idx[i].get(linkKey(r[hops[i].from.column]));
        if (!r) return undefined;
      }
      return r[ref.column];
    };
  }

  // ── filters: { column, from?, to? } (range, ends included) or { column, in: [...] } ──
  function normFilter(f) {
    const ref = resolve(f?.column);
    if (!ref) return null;
    const type = typeOf(ref);
    const conv = type === "date" ? dayKey : type === "number" ? toNum : catKey;
    if (Array.isArray(f.in)) {
      const values = f.in.map(conv).filter((v) => v !== null);
      return values.length ? { ref, type, in: values } : null;
    }
    const from = f.from === undefined || f.from === null || f.from === "" ? null : conv(f.from);
    const to = f.to === undefined || f.to === null || f.to === "" ? null : conv(f.to);
    return from === null && to === null ? null : { ref, type, from, to };
  }

  function predicate(F, filters) {
    const tests = [];
    for (const f of filters || []) {
      const nf = normFilter(f);
      if (!nf) continue;
      const get = getter(F, nf.ref);
      if (!get) continue; // not reachable from F: no effect (as in Power BI)
      const conv = nf.type === "date" ? dayKey : nf.type === "number" ? toNum : catKey;
      if (nf.in) {
        const set = new Set(nf.in.map(String));
        tests.push((r) => { const v = conv(get(r)); return v !== null && set.has(String(v)); });
      } else {
        tests.push((r) => {
          const v = conv(get(r));
          if (v === null || v === undefined) return false;
          return (nf.from === null || v >= nf.from) && (nf.to === null || v <= nf.to);
        });
      }
    }
    return tests.length ? (r) => tests.every((t) => t(r)) : null;
  }

  // ── charts ──
  // → { type, F, x, value: {agg, column(ref)|null, fn, label}, y2 (scatter) } or null if not computable
  function resolveChart(chart) {
    const type = chartType(chart.type);
    const v = valueOf(chart);
    const y = v.column ? resolve(chart.y) : null;
    if (v.column && !y) return null;
    let x = chart.x ? resolve(chart.x, y?.table) : null;
    const F = y?.table || table(chart.table)?.name || x?.table || tables[0]?.name;
    if (!F) return null;
    if (type !== "kpi") {
      if (!x) return null;
      if (!path(F, x.table)) {
        // a same-named column in F wins over an unreachable one
        const own = resolve(parseRef(chart.x).column, F);
        if (own && own.table === F) x = own; else return null;
      }
    }
    if ((type === "scatter" || type === "histogram") && x.table !== F) return null;
    if (type === "scatter" && !y) return null;
    return { type, F, x, value: { ...v, column: y } };
  }

  return { tables, relationships, table, resolve, typeOf, path, getter, predicate, normFilter, resolveChart };
}

/** Drops charts and filters that don't resolve; returns { spec, dropped: [titles] }. */
export function cleanSpec(m, spec) {
  if (!spec) return { spec, dropped: [] };
  const dropped = [];
  const okFilters = (fs) => (Array.isArray(fs) ? fs.filter((f) => m.normFilter(f)) : undefined);
  const charts = (spec.charts || []).filter((c) => {
    const ok = !!m.resolveChart(c);
    if (!ok) dropped.push(c.title || c.type);
    return ok;
  }).map((c) => (c.filters ? { ...c, filters: okFilters(c.filters) } : c));
  const { links, ...rest } = spec; // proposed links live in the model once taken, not in the spec
  return { spec: { ...rest, filters: okFilters(spec.filters) || [], charts }, dropped };
}
