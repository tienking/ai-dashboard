// Builds a Power BI Project (PBIP: PBIR report + TMDL semantic model) from the dashboard spec,
// zipped in the browser. Nothing is sent anywhere.
//
// Each web chart becomes the matching Power BI visual, fed by the same rules as lib/aggregate.js
// (see lib/look.js): aggregation of a column (Sum/Average/Min/Max; "count" = count of the hidden
// Row column), blank categories filtered out, top-N by the value, dates as yyyy-mm-dd, histogram
// bins as a calculated column. The theme file carries the page's colours and font.
//
// Format references: Microsoft json-schemas (fabric/item/report/definition, pbip, semanticModel)
// and Power BI Desktop's own PBIP output. Schema versions below are ones Desktop accepts.
import { zipSync, strToU8, deflateSync } from "fflate";
import { COLORS, PALETTE, LAYOUT, valueOf, chartType, toNum, dayKey, catKey, bins } from "./look";
import { typesOf } from "./aggregate";

const S = "https://developer.microsoft.com/json-schemas/fabric";
const SCHEMA = {
  pbip: `${S}/pbip/pbipProperties/1.0.0/schema.json`,
  pbir: `${S}/item/report/definitionProperties/2.0.0/schema.json`,
  pbism: `${S}/item/semanticModel/definitionProperties/1.0.0/schema.json`,
  platform: `${S}/gitIntegration/platformProperties/2.0.0/schema.json`,
  version: `${S}/item/report/definition/versionMetadata/1.0.0/schema.json`,
  report: `${S}/item/report/definition/report/3.2.0/schema.json`,
  pages: `${S}/item/report/definition/pagesMetadata/1.0.0/schema.json`,
  page: `${S}/item/report/definition/page/2.1.0/schema.json`,
  visual: `${S}/item/report/definition/visualContainer/2.7.0/schema.json`,
};
const TABLE = "Data";
const THEME_FILE = "AIDashboardTheme.json";
const NL = "\r\n"; // Power BI Desktop writes TMDL with CRLF

// ── small helpers ──
const hex20 = () => [...crypto.getRandomValues(new Uint8Array(10))].map((b) => b.toString(16).padStart(2, "0")).join("");
const json = (o) => JSON.stringify(o, null, 2);
const lit = (v) => ({ expr: { Literal: { Value: v } } });        // formatting property value
const str = (s) => lit(`'${String(s).replace(/'/g, "''")}'`);    // text literal
const tmdlName = (n) => (/^[A-Za-z_][A-Za-z0-9_]*$/.test(n) ? n : `'${n.replace(/'/g, "''")}'`);
const daxCol = (n) => `'${TABLE}'[${n.replace(/]/g, "]]")}]`;
const mText = (s) => `"${String(s).replace(/"/g, '""')}"`;
const num = (n) => (Number.isInteger(n) ? String(n) : String(Number(n.toPrecision(15))));
const FN_NAME = { 0: "Sum", 1: "Avg", 3: "Min", 4: "Max", 5: "CountNonNull" };

function base64(bytes) {
  let out = "";
  for (let i = 0; i < bytes.length; i += 0x8000) out += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(out);
}

// A file/folder-safe project name from the dataset's file name.
export function projectName(fileName) {
  const base = String(fileName || "Dashboard").replace(/\.[^.]+$/, "").replace(/[^A-Za-z0-9 _-]+/g, " ").trim().replace(/\s+/g, " ");
  return (base || "Dashboard").slice(0, 60);
}

// ── data: the same cleaning as the web (numbers, yyyy-mm-dd dates, text; empty = null) ──
function cleanRows(rows, columns) {
  const conv = columns.map((c) => (c.type === "number" ? toNum : c.type === "date" ? dayKey : catKey));
  return rows.map((r) => columns.map((c, i) => conv[i](r[c.name])));
}

const M_TYPE = { number: "type number", date: "type date" };
const DATA_TYPE = { number: "double", date: "dateTime" };

// ── report pieces ──
function fieldRefs(rowCol) {
  const col = (name) => ({ Column: { Expression: { SourceRef: { Entity: TABLE } }, Property: name } });
  const agg = (v) => {
    const column = v.column || rowCol;
    return { Aggregation: { Expression: { Column: col(column).Column }, Function: v.fn } };
  };
  const colProj = (name, active) => ({ field: col(name), queryRef: `${TABLE}.${name}`, nativeQueryRef: name, ...(active ? { active: true } : {}) });
  const aggProj = (v, label = v.label) => ({
    field: agg(v),
    queryRef: `${FN_NAME[v.fn]}(${TABLE}.${v.column || rowCol})`,
    nativeQueryRef: label,
    displayName: label,
  });
  return { col, agg, colProj, aggProj };
}

// Leaves out rows whose category is blank (the web skips them too).
function notBlankFilter(x, col) {
  return {
    name: `Filter${hex20()}`,
    field: col(x),
    type: "Categorical",
    filter: {
      Version: 2,
      From: [{ Name: "d", Entity: TABLE, Type: 0 }],
      Where: [{ Condition: { Not: { Expression: { In: {
        Expressions: [{ Column: { Expression: { SourceRef: { Source: "d" } }, Property: x } }],
        Values: [[{ Literal: { Value: "null" } }]],
      } } } } }],
    },
    howCreated: "User",
  };
}

// Keeps the top N categories by the chart's value (Power BI's Top N visual filter).
function topNFilter(x, v, rowCol, n, col) {
  const dCol = (name) => ({ Column: { Expression: { SourceRef: { Source: "d" } }, Property: name } });
  return {
    name: `Filter${hex20()}`,
    field: col(x),
    type: "TopN",
    filter: {
      Version: 2,
      From: [
        {
          Name: "subquery",
          Expression: { Subquery: { Query: {
            Version: 2,
            From: [{ Name: "d", Entity: TABLE, Type: 0 }],
            Select: [{ ...dCol(x), Name: "field" }],
            OrderBy: [{ Direction: 2, Expression: { Aggregation: { Expression: dCol(v.column || rowCol), Function: v.fn } } }],
            Top: n,
          } } },
          Type: 2,
        },
        { Name: "d", Entity: TABLE, Type: 0 },
      ],
      Where: [{ Condition: { In: {
        Expressions: [{ Column: { Expression: { SourceRef: { Source: "d" } }, Property: x } }],
        Table: { SourceRef: { Source: "subquery" } },
      } } }],
    },
    howCreated: "User",
  };
}

const VISUAL_TYPE = {
  kpi: "cardVisual", bar: "clusteredColumnChart", hbar: "clusteredBarChart", histogram: "clusteredColumnChart",
  line: "lineChart", area: "areaChart", pie: "pieChart", donut: "donutChart", treemap: "treemap",
  scatter: "scatterChart", table: "tableEx",
};

function visualFor(chart, ctx, position) {
  const type = chartType(chart.type);
  const { col, agg, colProj, aggProj } = fieldRefs(ctx.rowCol);
  const v = valueOf(chart);
  const x = chart.x;
  const queryState = {};
  let sortDefinition;
  const filters = [];
  const objects = {};

  const sortBy = (field, direction) => { sortDefinition = { sort: [{ field, direction }], isDefaultSort: false }; };
  // Grouped charts: blank categories out, and the top N groups when there are more.
  const grouped = () => {
    filters.push(notBlankFilter(x, col));
    const limit = chart.limit || 12;
    if ((ctx.distinct[x] || 0) > limit) filters.push(topNFilter(x, v, ctx.rowCol, limit, col));
    sortBy(agg(v), "Descending");
  };

  switch (type) {
    case "kpi":
      queryState.Data = { projections: [aggProj(v)] };
      break;
    case "bar":
    case "hbar":
    case "pie":
    case "donut":
      queryState.Category = { projections: [colProj(x, true)] };
      queryState.Y = { projections: [aggProj(v)] };
      grouped();
      if (type === "pie" || type === "donut") {
        objects.legend = [{ properties: { show: lit("true"), position: str("Top") } }];
        objects.labels = [{ properties: { show: lit("false") } }];
      }
      break;
    case "treemap":
      queryState.Group = { projections: [colProj(x, true)] };
      queryState.Values = { projections: [aggProj(v)] };
      grouped();
      break;
    case "table":
      queryState.Values = { projections: [colProj(x), aggProj(v)] };
      grouped();
      break;
    case "line":
    case "area":
      queryState.Category = { projections: [colProj(x, true)] };
      queryState.Y = { projections: [aggProj(v)] };
      filters.push(notBlankFilter(x, col));
      objects.lineStyles = [{ properties: { strokeWidth: lit("2D"), showMarker: lit("false") } }];
      break;
    case "histogram": {
      const binCol = ctx.binColumn(chart);
      const count = valueOf({});
      queryState.Category = { projections: [colProj(binCol, true)] };
      queryState.Y = { projections: [aggProj(count)] };
      filters.push(notBlankFilter(binCol, col));
      sortBy(col(binCol), "Ascending");
      objects.categoryAxis = [{ properties: { axisType: str("Categorical") } }];
      break;
    }
    case "scatter": {
      // one point per row: the hidden Row column as Details, X and Y summed per row
      const sx = { column: chart.x, fn: 0, label: `Sum of ${chart.x}` };
      const sy = { column: chart.y, fn: 0, label: `Sum of ${chart.y}` };
      queryState.Category = { projections: [colProj(ctx.rowCol)] };
      queryState.X = { projections: [aggProj(sx)] };
      queryState.Y = { projections: [aggProj(sy)] };
      break;
    }
    default:
      return null;
  }

  const visual = {
    visualType: VISUAL_TYPE[type],
    query: { queryState, ...(sortDefinition ? { sortDefinition } : {}) },
    ...(Object.keys(objects).length ? { objects } : {}),
    visualContainerObjects: { title: [{ properties: { show: lit("true"), text: str(chart.title || "") } }] },
    drillFilterOtherVisuals: true,
  };
  return {
    $schema: SCHEMA.visual,
    name: hex20(),
    position,
    visual,
    ...(filters.length ? { filterConfig: { filters } } : {}),
  };
}

// The web grid in Power BI page pixels: a row of KPI cards, then 3 columns of charts.
function layout(kpis, rest) {
  const { pageWidth: W, pad, gap, kpiHeight, chartHeight, columns } = LAYOUT;
  const inner = W - 2 * pad;
  const out = [];
  let y = pad, z = 0;
  const place = (x, w, h) => ({ x, y, z: (z += 1000), width: w, height: h, tabOrder: z });
  if (kpis.length) {
    const w = (inner - gap * (kpis.length - 1)) / kpis.length;
    kpis.forEach((_, i) => out.push(place(pad + i * (w + gap), w, kpiHeight)));
    y += kpiHeight + gap;
  }
  const w = (inner - gap * (columns - 1)) / columns;
  rest.forEach((_, i) => {
    if (i && i % columns === 0) y += chartHeight + gap;
    out.push(place(pad + (i % columns) * (w + gap), w, chartHeight));
  });
  if (rest.length) y += chartHeight;
  return { positions: out, height: Math.max(720, Math.ceil(y + pad)) };
}

function theme() {
  const solid = (color) => ({ solid: { color } });
  return {
    name: "AI Dashboard",
    dataColors: PALETTE,
    background: COLORS.card,
    foreground: COLORS.text,
    tableAccent: COLORS.accent,
    textClasses: {
      callout: { fontFace: "Segoe UI Semibold", color: COLORS.accent },
      title: { fontFace: "Segoe UI Semibold", fontSize: 11, color: COLORS.text },
      header: { fontFace: "Segoe UI Semibold", color: COLORS.text },
      label: { fontFace: "Segoe UI", fontSize: 9, color: COLORS.muted },
    },
    visualStyles: {
      "*": {
        "*": {
          background: [{ show: true, color: solid(COLORS.card), transparency: 0 }],
          border: [{ show: true, color: solid(COLORS.border), radius: 14 }],
          title: [{ show: true, fontColor: solid(COLORS.text), fontSize: 11, fontFamily: "Segoe UI Semibold" }],
          categoryAxis: [{ labelColor: solid(COLORS.axis), showAxisTitle: false, gridlineColor: solid(COLORS.grid) }],
          valueAxis: [{ labelColor: solid(COLORS.axis), showAxisTitle: false, gridlineColor: solid(COLORS.grid) }],
          legend: [{ labelColor: solid(COLORS.muted) }],
          labels: [{ color: solid(COLORS.text) }],
        },
      },
      page: {
        "*": {
          background: [{ color: solid(COLORS.page), transparency: 0 }],
          outspace: [{ color: solid(COLORS.page) }],
        },
      },
      cardVisual: { "*": { value: [{ fontColor: solid(COLORS.accent) }], label: [{ fontColor: solid(COLORS.muted) }] } },
      tableEx: {
        "*": {
          columnHeaders: [{ fontColor: solid(COLORS.text), backColor: solid(COLORS.card) }],
          values: [{ fontColorPrimary: solid(COLORS.text), backColorPrimary: solid(COLORS.card), fontColorSecondary: solid(COLORS.text), backColorSecondary: solid(COLORS.card) }],
        },
      },
    },
  };
}

// ── semantic model (TMDL) ──
function tableTmdl(columns, rowCol, binCols, source) {
  const L = [];
  L.push(`table ${TABLE}`, `\tlineageTag: ${crypto.randomUUID()}`, "");
  for (const c of columns) {
    L.push(`\tcolumn ${tmdlName(c.name)}`);
    L.push(`\t\tdataType: ${DATA_TYPE[c.type] || "string"}`);
    if (c.type === "date") L.push("\t\tformatString: yyyy-mm-dd");
    L.push(`\t\tlineageTag: ${crypto.randomUUID()}`, "\t\tsummarizeBy: none", `\t\tsourceColumn: ${c.name}`, "");
  }
  L.push(`\tcolumn ${tmdlName(rowCol)}`, "\t\tdataType: int64", "\t\tisHidden", `\t\tlineageTag: ${crypto.randomUUID()}`, "\t\tsummarizeBy: none", `\t\tsourceColumn: ${rowCol}`, "");
  for (const b of binCols) {
    L.push(`\tcolumn ${tmdlName(b.name)} = ${b.dax}`, "\t\tdataType: double", `\t\tlineageTag: ${crypto.randomUUID()}`, "\t\tsummarizeBy: none", "");
  }
  L.push(`\tpartition ${TABLE} = m`, "\t\tmode: import", "\t\tsource =");
  for (const line of source) L.push(`\t\t\t${line}`);
  L.push("");
  return L.join(NL) + NL;
}

function mQuery(columns, rowCol, mode, payload) {
  const names = `{${columns.map((c) => mText(c.name)).join(", ")}}`;
  const types = `{${columns.map((c) => `{${mText(c.name)}, ${M_TYPE[c.type] || "type text"}}`).join(", ")}}`;
  const lines = ["let"];
  if (mode === "embed") {
    lines.push(`\tSource = Table.FromRows(Json.Document(Binary.Decompress(Binary.FromText("${payload}", BinaryEncoding.Base64), Compression.Deflate)), ${names}),`);
    lines.push(`\tTyped = Table.TransformColumnTypes(Source, ${types}, "en-US"),`);
  } else {
    lines.push(`\tSource = Csv.Document(File.Contents(DataFile), [Delimiter=",", Encoding=65001, QuoteStyle=QuoteStyle.Csv]),`);
    lines.push("\tPromoted = Table.PromoteHeaders(Source, [PromoteAllScalars=true]),");
    lines.push(`\tNoEmpty = Table.ReplaceValue(Promoted, "", null, Replacer.ReplaceValue, ${names}),`);
    lines.push(`\tTyped = Table.TransformColumnTypes(NoEmpty, ${types}, "en-US"),`);
  }
  lines.push(`\tIndexed = Table.AddIndexColumn(Typed, ${mText(rowCol)}, 1, 1, Int64.Type)`, "in", "\tIndexed");
  return lines;
}

function csvOf(columns, data) {
  const cell = (v) => {
    if (v === null) return "";
    const s = String(v);
    return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const out = [columns.map((c) => cell(c.name)).join(",")];
  for (const r of data) out.push(r.map(cell).join(","));
  return out.join("\r\n") + "\r\n";
}

function readme(name, mode) {
  const steps = [
    `${name} — Power BI project exported from AI Dashboard (tienmai.space/projects/ai-dashboard)`,
    "",
    "Needs Power BI Desktop (Windows), a recent version.",
    "",
    "1. Unzip this folder.",
  ];
  if (mode === "csv") {
    steps.push(
      `2. Open ${name}.pbip in Power BI Desktop.`,
      "3. Home > Transform data > Edit parameters: set DataFile to the full path of data.csv",
      "   in this folder (for example C:\\Users\\you\\Downloads\\" + name + "\\data.csv), then OK.",
      "4. Click Apply changes (or Home > Refresh) to load the data.",
    );
  } else {
    steps.push(`2. Open ${name}.pbip in Power BI Desktop.`, "3. Click Refresh (Home > Refresh) if the visuals are empty: the data is inside the project.");
  }
  steps.push("", "File > Save keeps it as a project; File > Save as > .pbix makes a single file.", "");
  return steps.join("\r\n");
}

/**
 * Builds the zipped project. mode: "embed" (data inside the model) or "csv" (data.csv + a
 * DataFile parameter). Returns { blob, fileName, bytes }.
 */
export function buildPbip({ dataset, spec, mode = "embed" }) {
  const name = projectName(dataset.name);
  const columns = dataset.columns;
  const types = typesOf(columns);
  const data = cleanRows(dataset.rows, columns);

  const taken = new Set(columns.map((c) => c.name.toLowerCase()));
  const unique = (base) => { let n = base, i = 2; while (taken.has(n.toLowerCase())) n = `${base} ${i++}`; taken.add(n.toLowerCase()); return n; };
  const rowCol = unique("Row");

  // distinct non-blank categories per column (for the top-N filter)
  const distinct = {};
  const charts = (spec?.charts || []).map((c) => ({ ...c, type: chartType(c.type) }));
  for (const c of charts) {
    if (!c.x || distinct[c.x] !== undefined) continue;
    const key = types[c.x] === "date" ? dayKey : catKey;
    distinct[c.x] = new Set(dataset.rows.map((r) => key(r[c.x])).filter((k) => k !== null)).size;
  }

  // histogram bins as calculated columns: ROUND(min + bin index * width, digits), like the web
  const binCols = [];
  const binByKey = new Map();
  const binColumn = (chart) => {
    const count = chart.bins || 20;
    const key = `${chart.x}|${count}`;
    if (binByKey.has(key)) return binByKey.get(key);
    const b = bins(dataset.rows.map((r) => r[chart.x]), count);
    const colName = unique(`${chart.x} (bins)`);
    const dax = b
      ? `VAR v = ${daxCol(chart.x)} RETURN IF(ISBLANK(v), BLANK(), ROUND(${num(b.min)} + MIN(INT((v - ${num(b.min)}) / ${num(b.width)}), ${b.n - 1}) * ${num(b.width)}, ${b.digits}))`
      : "BLANK()";
    binCols.push({ name: colName, dax });
    binByKey.set(key, colName);
    return colName;
  };

  const ctx = { rowCol, distinct, binColumn };
  const kpis = charts.filter((c) => c.type === "kpi");
  const rest = charts.filter((c) => c.type !== "kpi");
  const { positions, height } = layout(kpis, rest);
  const visuals = [...kpis, ...rest].map((c, i) => visualFor(c, ctx, positions[i])).filter(Boolean);

  // ── files ──
  const files = {};
  const put = (path, text) => { files[`${name}/${path}`] = strToU8(text); };
  const R = `${name}.Report`, M = `${name}.SemanticModel`;
  const pageId = hex20();

  put(`${name}.pbip`, json({ $schema: SCHEMA.pbip, version: "1.0", artifacts: [{ report: { path: R } }], settings: { enableAutoRecovery: true } }));
  put(`${R}/definition.pbir`, json({ $schema: SCHEMA.pbir, version: "4.0", datasetReference: { byPath: { path: `../${M}` } } }));
  put(`${R}/.platform`, json({ $schema: SCHEMA.platform, metadata: { type: "Report", displayName: name }, config: { version: "2.0", logicalId: crypto.randomUUID() } }));
  put(`${R}/definition/version.json`, json({ $schema: SCHEMA.version, version: "2.0.0" }));
  put(`${R}/definition/report.json`, json({
    $schema: SCHEMA.report,
    themeCollection: {
      customTheme: { name: THEME_FILE, reportVersionAtImport: { visual: "2.6.0", report: "3.1.0", page: "2.3.0" }, type: "RegisteredResources" },
    },
    resourcePackages: [{ name: "RegisteredResources", type: "RegisteredResources", items: [{ name: THEME_FILE, path: THEME_FILE, type: "CustomTheme" }] }],
    settings: { useStylableVisualContainerHeader: true, exportDataMode: "AllowSummarized", defaultDrillFilterOtherVisuals: true, allowChangeFilterTypes: true, useEnhancedTooltips: true, useDefaultAggregateDisplayName: true },
  }));
  put(`${R}/StaticResources/RegisteredResources/${THEME_FILE}`, json(theme()));
  put(`${R}/definition/pages/pages.json`, json({ $schema: SCHEMA.pages, pageOrder: [pageId], activePageName: pageId }));
  put(`${R}/definition/pages/${pageId}/page.json`, json({
    $schema: SCHEMA.page, name: pageId, displayName: (spec?.title || "Dashboard").slice(0, 100), displayOption: "FitToWidth", height, width: LAYOUT.pageWidth,
  }));
  for (const vis of visuals) put(`${R}/definition/pages/${pageId}/visuals/${vis.name}/visual.json`, json(vis));

  // semantic model
  const payload = mode === "embed" ? base64(deflateSync(strToU8(JSON.stringify(data)), { level: 9 })) : null;
  put(`${M}/definition.pbism`, json({ $schema: SCHEMA.pbism, version: "4.0", settings: {} }));
  put(`${M}/.platform`, json({ $schema: SCHEMA.platform, metadata: { type: "SemanticModel", displayName: name }, config: { version: "2.0", logicalId: crypto.randomUUID() } }));
  put(`${M}/definition/database.tmdl`, ["database", "\tcompatibilityLevel: 1600", "", ""].join(NL));
  put(`${M}/definition/model.tmdl`, [
    "model Model", "\tculture: en-US", "\tdefaultPowerBIDataSourceVersion: powerBI_V3", "\tsourceQueryCulture: en-US",
    "\tdataAccessOptions", "\t\tlegacyRedirects", "\t\treturnErrorValuesAsNull", "",
    "annotation __PBI_TimeIntelligenceEnabled = 0", "", 'annotation PBI_ProTooling = ["DevMode"]', "", "",
  ].join(NL));
  put(`${M}/definition/tables/${TABLE}.tmdl`, tableTmdl(columns, rowCol, binCols, mQuery(columns, rowCol, mode, payload)));
  if (mode === "csv") {
    const placeholder = `C:\\Users\\you\\Downloads\\${name}\\data.csv`;
    put(`${M}/definition/expressions.tmdl`, [
      `expression DataFile = ${mText(placeholder)} meta [IsParameterQuery=true, Type="Text", IsParameterQueryRequired=true]`,
      `\tlineageTag: ${crypto.randomUUID()}`, "", "",
    ].join(NL));
    put("data.csv", csvOf(columns, data));
  }
  put("README.txt", readme(name, mode));

  const zipped = zipSync(files, { level: 6 });
  return { blob: new Blob([zipped], { type: "application/zip" }), fileName: `${name} - Power BI.zip`, bytes: zipped.length, payloadBytes: payload ? payload.length : 0 };
}
