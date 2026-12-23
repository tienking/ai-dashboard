// Turns a chart spec + the data model into a small array of points ready for charting.
// All heavy work stays client-side; charts only ever receive aggregated data.
//
// The rules match what the Power BI export asks Power BI to compute (lib/pbip.js), so the
// numbers agree: each chart aggregates its fact table (model.js), x is looked up through the
// links, dashboard + chart filters apply, rows with an empty category are left out, "count"
// counts rows, top-N keeps the largest groups (smallest for "value_asc"), groups are ordered by
// chart.sort (look.js sortOf), dates group by day, histogram bins are labelled
// by their start.
import { toNum, dayKey, catKey, bins, sortOf } from "./look";

function aggregate(values, agg) {
  if (agg === "count") return values.length;
  const nums = values.map(toNum).filter((n) => n !== null);
  switch (agg) {
    case "sum": return nums.reduce((a, b) => a + b, 0);
    case "avg": return nums.length ? nums.reduce((a, b) => a + b, 0) / nums.length : 0;
    case "min": return nums.length ? Math.min(...nums) : 0;
    case "max": return nums.length ? Math.max(...nums) : 0;
    default:    return values.length;
  }
}

// Date columns group by day ("YYYY-MM-DD", also the date format in Power BI), others by text.
const keyFor = (type) => (type === "date" ? dayKey : catKey);

function group(rows, getX, type, value) {
  const key = keyFor(type);
  const groups = new Map();
  for (const r of rows) {
    const k = key(getX(r));
    if (k === null || k === undefined) continue;
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(value.column ? r[value.column.column] : 1);
  }
  return [...groups.entries()].map(([name, vals]) => ({ name, value: aggregate(vals, value.agg) }));
}

// Counts per bin; empty bins are not shown (Power BI has no row for them either). The bin edges
// come from the whole table (a calculated column in Power BI), the counts from the filtered rows.
function histogram(allRows, rows, col, count) {
  const b = bins(allRows.map((r) => r[col]), count);
  if (!b) return [];
  const counts = new Map();
  for (const r of rows) {
    const n = toNum(r[col]);
    if (n === null) continue;
    const s = b.startOf(n);
    counts.set(s, (counts.get(s) || 0) + 1);
  }
  return [...counts.entries()].sort((a, c) => a[0] - c[0]).map(([s, c]) => ({ name: String(s), value: c }));
}

function scatter(rows, x, y, cap = 500) {
  const pts = [];
  for (const r of rows) {
    const xv = toNum(r[x]), yv = toNum(r[y]);
    if (xv !== null && yv !== null) pts.push({ x: xv, y: yv });
  }
  if (pts.length <= cap) return pts;
  const step = Math.ceil(pts.length / cap);
  return pts.filter((_, i) => i % step === 0);
}

/**
 * m: makeModel(...); dashFilters: spec.filters. Returns { kind, data, value? } to render,
 * or { kind: "empty" } when the chart can't be computed.
 */
export function computeChart(chart, m, dashFilters = []) {
  const rc = m.resolveChart(chart);
  if (!rc) return { kind: "empty", data: [] };
  const fact = m.table(rc.F);
  const keep = m.predicate(rc.F, [...(dashFilters || []), ...(chart.filters || [])]);
  const rows = keep ? fact.rows.filter(keep) : fact.rows;
  const limit = chart.limit || 12;

  switch (rc.type) {
    case "kpi":
      return { kind: "kpi", value: aggregate(rows.map((r) => (rc.value.column ? r[rc.value.column.column] : 1)), rc.value.agg) };
    case "bar":
    case "hbar":
    case "pie":
    case "donut":
    case "treemap":
    case "table": {
      // keep the top N groups by value (bottom N for "value_asc"), then order them as asked
      const xType = m.typeOf(rc.x);
      const s = sortOf(chart, xType);
      let data = group(rows, m.getter(rc.F, rc.x), xType, rc.value)
        .sort((a, b) => (s.bottom ? a.value - b.value : b.value - a.value));
      if (data.length > limit) data = data.slice(0, limit);
      if (s.by === "label") {
        const cmp = xType === "number" ? (a, b) => toNum(a.name) - toNum(b.name)
          : xType === "date" ? (a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0)
          : (a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base", numeric: false });
        data.sort((a, b) => (s.dir === "asc" ? cmp(a, b) : cmp(b, a)));
      }
      return { kind: rc.type, data };
    }
    case "line":
    case "area": {
      const data = group(rows, m.getter(rc.F, rc.x), m.typeOf(rc.x), rc.value);
      return { kind: rc.type, data: data.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0)) };
    }
    case "histogram":
      return { kind: "histogram", data: histogram(fact.rows, rows, rc.x.column, chart.bins || 20) };
    case "scatter":
      return { kind: "scatter", data: scatter(rows, rc.x.column, rc.value.column.column) };
    default:
      return { kind: "empty", data: [] };
  }
}
