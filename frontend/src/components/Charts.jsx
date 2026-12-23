import {
  ResponsiveContainer, BarChart, Bar, LineChart, Line, AreaChart, Area,
  PieChart, Pie, Cell, ScatterChart, Scatter, XAxis, YAxis, CartesianGrid,
  Tooltip, Legend, Treemap,
} from "recharts";
import { computeChart } from "../lib/aggregate";
import { FONT, LAYOUT, valueOf, chartType, parseRef } from "../lib/look";
import { themeOf, inkOn } from "../lib/themes";

// Draws the dashboard the way the Power BI export lays it out (lib/pbip.js): the same chart
// types, numbers, labels, colours, font and grid. Only Power BI's own touches differ
// (tooltips, axis tick choices, cross-filtering on click). Colours come from the dashboard's
// theme (lib/themes.js), the same one the export writes into theme.json.

// Per-theme styles: T = a theme from lib/themes.js
function styles(T) {
  return {
    T,
    accent: T.palette[0],
    axis: { fontSize: 11, fill: T.axis, fontFamily: FONT },
    cursor: { fill: T.mode === "dark" ? "rgba(255,255,255,0.05)" : "rgba(0,0,0,0.05)" },
    tooltip: {
      contentStyle: { background: T.card, border: `1px solid ${T.border}`, borderRadius: 6, fontSize: 12, fontFamily: FONT },
      labelStyle: { color: T.text },
      itemStyle: { color: T.muted },
    },
  };
}

const fmt = (n) => {
  if (typeof n !== "number" || !Number.isFinite(n)) return n;
  const abs = Math.abs(n);
  const trim = (x) => x.toFixed(1).replace(/\.0$/, "");
  if (abs >= 1e12) return trim(n / 1e12) + "T";
  if (abs >= 1e9)  return trim(n / 1e9) + "bn";
  if (abs >= 1e6)  return trim(n / 1e6) + "M";
  if (abs >= 1e3)  return trim(n / 1e3) + "K";
  return Math.round(n * 100) / 100;
};

// Truncate long category labels on the X axis so they don't overflow/overlap.
const truncTick = (v) => {
  const s = String(v);
  return s.length > 14 ? s.slice(0, 13) + "…" : s;
};

function TreemapCell(props) {
  const { x, y, width, height, name, fill, stroke } = props;
  const show = typeof fill === "string" && width > 50 && height > 22; // the root node has no fill
  return (
    <g>
      <rect x={x} y={y} width={width} height={height} fill={fill} stroke={stroke} strokeWidth={1} />
      {show && (
        <text x={x + 6} y={y + 16} fill={inkOn(fill)} fontSize={11} fontFamily={FONT} style={{ pointerEvents: "none" }}>
          {String(name).length > Math.floor(width / 7) ? String(name).slice(0, Math.floor(width / 7)) + "…" : name}
        </text>
      )}
    </g>
  );
}

function ChartBody({ chart, S }) {
  const { T, accent: ACCENT, axis: AXIS, tooltip: tooltipStyle, cursor } = S;
  const PALETTE = T.palette;
  const result = chart._computed;
  if (!result) return null;
  const label = valueOf(chart).label;

  if (result.kind === "kpi") {
    return (
      <div style={{ display: "flex", flexDirection: "column", justifyContent: "center", alignItems: "center", height: "100%" }}>
        <div style={{ fontSize: 30, fontWeight: 600, color: ACCENT, lineHeight: 1.1, whiteSpace: "nowrap", fontVariantNumeric: "tabular-nums" }}>{fmt(result.value)}</div>
        <div style={{ fontSize: 12, color: T.muted, marginTop: 4, maxWidth: "100%", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{label}</div>
      </div>
    );
  }

  const data = result.data || [];
  if (!data.length) return <div style={{ display: "flex", alignItems: "center", justifyContent: "center", height: "100%", color: T.axis, fontSize: 12 }}>No data</div>;

  if (result.kind === "bar" || result.kind === "histogram") {
    return (
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
          <CartesianGrid stroke={T.grid} vertical={false} />
          <XAxis dataKey="name" tick={AXIS} interval="preserveStartEnd" tickLine={false} axisLine={{ stroke: T.grid }}
            tickFormatter={truncTick} angle={-22} textAnchor="end" height={56} />
          <YAxis tick={AXIS} tickFormatter={fmt} tickLine={false} axisLine={false} width={48} />
          <Tooltip {...tooltipStyle} cursor={cursor} formatter={(v) => fmt(v)} />
          <Bar dataKey="value" name={label} fill={ACCENT} />
        </BarChart>
      </ResponsiveContainer>
    );
  }

  if (result.kind === "line" || result.kind === "area") {
    const C = result.kind === "area" ? AreaChart : LineChart;
    return (
      <ResponsiveContainer width="100%" height="100%">
        <C data={data} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
          <CartesianGrid stroke={T.grid} vertical={false} />
          <XAxis dataKey="name" tick={AXIS} interval="preserveStartEnd" tickLine={false} axisLine={{ stroke: T.grid }}
            tickFormatter={truncTick} angle={-22} textAnchor="end" height={56} />
          <YAxis tick={AXIS} tickFormatter={fmt} tickLine={false} axisLine={false} width={48} />
          <Tooltip {...tooltipStyle} formatter={(v) => fmt(v)} />
          {result.kind === "area"
            ? <Area type="linear" dataKey="value" name={label} stroke={ACCENT} fill={ACCENT} fillOpacity={0.3} strokeWidth={2} />
            : <Line type="linear" dataKey="value" name={label} stroke={ACCENT} strokeWidth={2} dot={false} />}
        </C>
      </ResponsiveContainer>
    );
  }

  if (result.kind === "pie" || result.kind === "donut") {
    return (
      <ResponsiveContainer width="100%" height="100%">
        <PieChart>
          <Legend verticalAlign="top" align="left" iconType="circle" iconSize={8} wrapperStyle={{ fontSize: 11, fontFamily: FONT, paddingBottom: 6 }}
            formatter={(v) => <span style={{ color: T.muted }}>{v}</span>} />
          <Pie data={data} dataKey="value" nameKey="name" cx="50%" cy="54%" outerRadius="78%" innerRadius={result.kind === "donut" ? "50%" : 0} isAnimationActive={false}>
            {data.map((_, i) => <Cell key={i} fill={PALETTE[i % PALETTE.length]} stroke={T.card} strokeWidth={1} />)}
          </Pie>
          <Tooltip {...tooltipStyle} formatter={(v) => fmt(v)} />
        </PieChart>
      </ResponsiveContainer>
    );
  }

  if (result.kind === "hbar") {
    return (
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} layout="vertical" margin={{ top: 4, right: 14, left: 0, bottom: 0 }}>
          <CartesianGrid stroke={T.grid} horizontal={false} />
          <XAxis type="number" tick={AXIS} tickFormatter={fmt} tickLine={false} axisLine={{ stroke: T.grid }} />
          <YAxis type="category" dataKey="name" tick={AXIS} width={120} tickFormatter={(v) => String(v).length > 17 ? String(v).slice(0, 16) + "…" : v} tickLine={false} axisLine={false} />
          <Tooltip {...tooltipStyle} cursor={cursor} formatter={(v) => fmt(v)} />
          <Bar dataKey="value" name={label} fill={ACCENT} />
        </BarChart>
      </ResponsiveContainer>
    );
  }

  if (result.kind === "treemap") {
    const td = data.map((d, i) => ({ name: d.name, size: d.value, fill: PALETTE[i % PALETTE.length] }));
    return (
      <ResponsiveContainer width="100%" height="100%">
        <Treemap data={td} dataKey="size" stroke={T.card} isAnimationActive={false} content={<TreemapCell stroke={T.card} />}>
          <Tooltip {...tooltipStyle} formatter={(v) => fmt(v)} />
        </Treemap>
      </ResponsiveContainer>
    );
  }

  if (result.kind === "scatter") {
    return (
      <ResponsiveContainer width="100%" height="100%">
        <ScatterChart margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
          <CartesianGrid stroke={T.grid} />
          <XAxis type="number" dataKey="x" name={`Sum of ${parseRef(chart.x).column}`} tick={AXIS} tickFormatter={fmt} tickLine={false} axisLine={{ stroke: T.grid }} />
          <YAxis type="number" dataKey="y" name={`Sum of ${parseRef(chart.y).column}`} tick={AXIS} tickFormatter={fmt} tickLine={false} axisLine={false} width={44} />
          <Tooltip {...tooltipStyle} cursor={{ stroke: T.grid }} formatter={(v) => fmt(v)} />
          <Scatter data={data} fill={ACCENT} fillOpacity={0.6} />
        </ScatterChart>
      </ResponsiveContainer>
    );
  }

  if (result.kind === "table") {
    const cell = { padding: "5px 8px", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", maxWidth: 0 };
    return (
      <div style={{ overflowY: "auto", height: "100%" }}>
        <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 12, tableLayout: "fixed" }}>
          <thead>
            <tr style={{ borderBottom: `1px solid ${T.border}` }}>
              <th style={{ ...cell, textAlign: "left", color: T.text, fontWeight: 600 }}>{parseRef(chart.x).column}</th>
              <th style={{ ...cell, textAlign: "right", color: T.text, fontWeight: 600 }}>{label}</th>
            </tr>
          </thead>
          <tbody>
            {data.map((d, i) => (
              <tr key={i} style={{ borderBottom: `1px solid ${T.grid}` }}>
                <td style={{ ...cell, color: T.text }}>{d.name}</td>
                <td style={{ ...cell, textAlign: "right", color: T.text, fontVariantNumeric: "tabular-nums" }}>{fmt(d.value)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  }

  return null;
}

// "Orders[Order Date]: 2025-08-01 → 2025-12-31", "Companies[Name]: A, B"
export function filterText(f) {
  const col = parseRef(f.column).column;
  if (Array.isArray(f.in)) return `${col}: ${f.in.slice(0, 4).join(", ")}${f.in.length > 4 ? ` +${f.in.length - 4}` : ""}`;
  if (f.from != null && f.from !== "" && f.to != null && f.to !== "") return `${col}: ${f.from} → ${f.to}`;
  if (f.from != null && f.from !== "") return `${col} ≥ ${f.from}`;
  return `${col} ≤ ${f.to}`;
}

export default function Charts({ spec, model, theme }) {
  if (!spec?.charts?.length) return null;
  const S = styles(themeOf(theme));
  const T = S.T;

  // Compute aggregated data for each chart once.
  const charts = spec.charts.map((c) => ({ ...c, type: chartType(c.type), _computed: computeChart(c, model, spec.filters) }));
  const kpis = charts.filter((c) => c.type === "kpi");
  const rest = charts.filter((c) => c.type !== "kpi");

  const { gap, kpiHeight, chartHeight, columns: cols } = LAYOUT;
  const card = { background: T.card, border: `1px solid ${T.border}`, borderRadius: 14, padding: "10px 14px", display: "flex", flexDirection: "column", minWidth: 0, fontFamily: FONT };
  const title = { fontSize: 14, fontWeight: 600, color: T.text, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", marginBottom: 6 };

  return (
    <div style={{ fontFamily: FONT, background: T.page, color: T.text, padding: LAYOUT.pad, borderRadius: 16, border: `1px solid ${T.border}` }}>
      {spec.title && <h2 style={{ fontSize: 18, fontWeight: 600, color: T.text, marginBottom: spec.filters?.length ? 8 : 16 }}>{spec.title}</h2>}
      {spec.filters?.length > 0 && (
        <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginBottom: 14 }}>
          {spec.filters.map((f, i) => (
            <span key={i} title="Filter on the whole dashboard (a page filter in Power BI)"
              style={{ fontSize: 12, padding: "3px 10px", borderRadius: 999, border: `1px solid ${T.border}`, background: T.card, color: T.muted }}>
              ⏷ {filterText(f)}
            </span>
          ))}
        </div>
      )}

      {/* KPIs — one full-width row, columns split evenly by count */}
      {kpis.length > 0 && (
        <div style={{ display: "grid", gridTemplateColumns: `repeat(${kpis.length}, minmax(0, 1fr))`, gap, marginBottom: gap }}>
          {kpis.map((chart, i) => (
            <div key={i} style={{ ...card, height: kpiHeight }}>
              <div style={{ ...title, fontSize: 13, color: T.muted, marginBottom: 0 }}>{chart.title}</div>
              <div style={{ flex: 1, minHeight: 0 }}><ChartBody chart={chart} S={S} /></div>
            </div>
          ))}
        </div>
      )}

      {/* Charts — fixed 3 columns */}
      <div style={{ display: "grid", gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`, gap }}>
        {rest.map((chart, i) => (
          <div key={i} style={{ ...card, height: chartHeight }}>
            <div style={title} title={chart.filters?.length ? `Filters: ${chart.filters.map(filterText).join("; ")}` : undefined}>
              {chart.title}{chart.filters?.length ? <span style={{ color: T.muted, fontWeight: 400 }}> ⏷</span> : null}
            </div>
            <div style={{ flex: 1, minHeight: 0 }}><ChartBody chart={chart} S={S} /></div>
          </div>
        ))}
      </div>
    </div>
  );
}
