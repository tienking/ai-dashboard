// One definition of how a dashboard looks and what each chart computes, shared by the web
// renderer (components/Charts.jsx, lib/aggregate.js) and the Power BI export (lib/pbip.js).
// Change something here and both the page and the downloaded .pbip follow.

// ── Colours (dark + orange; the exported theme.json uses the same values) ──
export const COLORS = {
  page: "#0f0f0f",
  card: "#242424",
  border: "#333333",
  text: "#f0f0f0",
  muted: "#9ca3af",
  axis: "#6b7280",
  grid: "#2f2f2f",
  accent: "#ec563d",
};

// Series colours in a fixed order: the first one is the single-series colour (bars, lines, cards).
export const PALETTE = ["#ec563d", "#60a5fa", "#4ade80", "#a78bfa", "#fbbf24", "#f472b6", "#22d3ee", "#fb923c", "#a3e635", "#e879f9", "#2dd4bf", "#f87171"];

// Power BI's own font, so the text looks the same in both (falls back off Windows).
export const FONT = "'Segoe UI', 'Segoe UI Web (West European)', -apple-system, BlinkMacSystemFont, Inter, sans-serif";

// ── Layout: a row of KPI cards, then charts in 3 columns (Power BI page = same grid) ──
export const LAYOUT = { pageWidth: 1280, pad: 16, gap: 14, kpiHeight: 112, chartHeight: 316, columns: 3 };

// Chart types that exist on both sides. "radial" was dropped (Power BI has no radial bar);
// dashboards saved with it show it as "hbar".
export const CHART_TYPES = ["kpi", "bar", "hbar", "line", "area", "pie", "donut", "treemap", "scatter", "histogram", "table"];
export const chartType = (t) => (t === "radial" ? "hbar" : t);

// ── Values ──
// How a chart's number is computed: Power BI aggregation function codes (semanticQuery) and the
// label shown for it on both sides. "count" always counts rows (the hidden "Row" column in Power BI).
const AGG = {
  sum: { fn: 0, label: (y) => `Sum of ${y}` },
  avg: { fn: 1, label: (y) => `Average of ${y}` },
  min: { fn: 3, label: (y) => `Min of ${y}` },
  max: { fn: 4, label: (y) => `Max of ${y}` },
};
export const COUNT_FN = 5; // CountNonNull

// Order of a grouped chart's groups (bar/hbar/pie/donut/treemap/table), set per chart by the AI
// from the request: "value_desc" (largest first), "value_asc", "label_asc" (A→Z, oldest → newest,
// small → large), "label_desc". Default: dates in time order, everything else largest first.
// With "value_asc" the limit keeps the N smallest groups (bottom N), otherwise the N largest.
export const SORTS = ["value_desc", "value_asc", "label_asc", "label_desc"];
export function sortOf(chart, xType) {
  const s = SORTS.includes(chart.sort) ? chart.sort : xType === "date" ? "label_asc" : "value_desc";
  const [by, dir] = s.split("_");
  return { by, dir, bottom: s === "value_asc" };
}

// "Table[Column]" → { table, column }; a plain "Column" → { table: null, column }.
export function parseRef(ref) {
  const s = String(ref ?? "").trim();
  const m = /^(.+?)\[(.+)\]$/s.exec(s);
  return m ? { table: m[1].trim(), column: m[2] } : { table: null, column: s };
}

// column: the y reference as written in the spec (model.js resolves it to { table, column }).
export function valueOf(chart) {
  const agg = chart.agg || "sum";
  if (!chart.y || agg === "count" || !AGG[agg]) return { agg: "count", column: null, fn: COUNT_FN, label: "Count of rows" };
  return { agg, column: chart.y, fn: AGG[agg].fn, label: AGG[agg].label(parseRef(chart.y).column) };
}

// ── Cleaning: the same cell → value rules for the web aggregation and the exported data ──
export const toNum = (v) => {
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  if (typeof v === "string") { const n = Number(v.replace(/,/g, "")); return v.trim() !== "" && Number.isFinite(n) ? n : null; }
  return null;
};

const pad2 = (n) => String(n).padStart(2, "0");
// A date cell as "YYYY-MM-DD" (null when it isn't a date). Strings are read as local dates.
export function dayKey(v) {
  if (v === null || v === undefined || v === "") return null;
  if (v instanceof Date) return isNaN(v) ? null : v.toISOString().slice(0, 10);
  if (typeof v === "string") {
    const iso = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/.exec(v.trim());
    if (iso) return `${iso[1]}-${pad2(iso[2])}-${pad2(iso[3])}`;
    const t = Date.parse(v);
    if (isNaN(t)) return null;
    const d = new Date(t);
    return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
  }
  return null;
}

// A category cell as text (null for empty: those rows are left out of grouped charts).
// Matching across a relationship: Power BI compares text case-insensitively ("ABC" = "abc").
export const linkKey = (v) => { const k = catKey(v); return k === null ? null : k.normalize("NFC").toLowerCase(); };

export const catKey = (v) => (v === null || v === undefined || v === "" ? null : v instanceof Date ? dayKey(v) : String(v));

// ── Histogram bins: equal widths from min to max; each value is labelled by its bin's start ──
export function bins(values, count = 20) {
  const nums = values.map(toNum).filter((n) => n !== null);
  if (!nums.length) return null;
  let min = Infinity, max = -Infinity;
  for (const n of nums) { if (n < min) min = n; if (n > max) max = n; }
  const width = max === min ? 1 : (max - min) / count;
  const n = max === min ? 1 : count;
  // 0 decimals when every bin start is large, else 2 (Power BI rounds the same way: ROUND(x, digits))
  const digits = Math.abs(min) >= 100 && Math.abs(min + (n - 1) * width) >= 100 ? 0 : 2;
  const round = (x) => { const f = 10 ** digits; return Math.round(x * f) / f; };
  const startOf = (v) => {
    let i = Math.floor((v - min) / width);
    if (i >= n) i = n - 1;
    return round(min + i * width);
  };
  return { min, width, n, digits, startOf };
}
