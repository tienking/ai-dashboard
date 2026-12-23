// Turns a chart spec + the full in-memory dataset into a small array of points
// ready for charting. All heavy work stays client-side; charts only ever receive
// aggregated data (≤ a few hundred points), never the raw rows.
//
// The rules match what the Power BI export asks Power BI to compute (lib/pbip.js), so the
// numbers agree: rows with an empty category are left out, "count" counts rows, top-N keeps
// the largest groups, dates group by day, histogram bins are labelled by their start.
import { toNum, dayKey, catKey, bins, valueOf, chartType } from "./look";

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

function group(rows, keyOf, chart) {
  const v = valueOf(chart);
  const groups = new Map();
  for (const r of rows) {
    const key = keyOf(r[chart.x]);
    if (key === null) continue;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(v.column ? r[v.column] : 1);
  }
  return [...groups.entries()].map(([name, vals]) => ({ name, value: aggregate(vals, v.agg) }));
}

// Date columns group by day ("YYYY-MM-DD", also the date format in Power BI), others by text.
const keyFor = (types, col) => (types[col] === "date" ? dayKey : catKey);

function groupBy(rows, chart, limit, types) {
  const data = group(rows, keyFor(types, chart.x), chart).sort((a, b) => b.value - a.value);
  return limit && data.length > limit ? data.slice(0, limit) : data;
}

// Line/area: like groupBy, but in axis order and without a top-N cut.
function timeSeries(rows, chart, types) {
  return group(rows, keyFor(types, chart.x), chart).sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
}

// Counts per bin; empty bins are not shown (Power BI has no row for them either).
function histogram(rows, col, count) {
  const b = bins(rows.map((r) => r[col]), count);
  if (!b) return [];
  const counts = new Map();
  for (const r of rows) {
    const n = toNum(r[col]);
    if (n === null) continue;
    const s = b.startOf(n);
    counts.set(s, (counts.get(s) || 0) + 1);
  }
  return [...counts.entries()].sort((a, b2) => a[0] - b2[0]).map(([s, c]) => ({ name: String(s), value: c }));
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

// Column name → type ("number" | "date" | "category" | "text"), from the dataset's columns.
export const typesOf = (columns) => Object.fromEntries((columns || []).map((c) => [c.name, c.type]));

// Returns { kind, data, value? } describing what to render.
export function computeChart(chart, rows, types = {}) {
  const limit = chart.limit || 12;
  const type = chartType(chart.type);
  switch (type) {
    case "kpi": {
      const v = valueOf(chart);
      return { kind: "kpi", value: aggregate(rows.map((r) => (v.column ? r[v.column] : 1)), v.agg) };
    }
    case "bar":
    case "hbar":
    case "pie":
    case "donut":
    case "treemap":
    case "table":
      return { kind: type, data: groupBy(rows, chart, limit, types) };
    case "line":
    case "area":
      return { kind: type, data: timeSeries(rows, chart, types) };
    case "histogram":
      return { kind: "histogram", data: histogram(rows, chart.x, chart.bins || 20) };
    case "scatter":
      return { kind: "scatter", data: scatter(rows, chart.x, chart.y) };
    default:
      return { kind: "empty", data: [] };
  }
}
