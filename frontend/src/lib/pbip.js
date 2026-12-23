// Builds a Power BI Project (PBIP: PBIR report + TMDL semantic model) from the dashboard spec and
// its data model (tables + relationships), zipped in the browser. Nothing is sent anywhere.
//
// Each web chart becomes the matching Power BI visual, fed by the same rules as lib/aggregate.js
// (see lib/look.js and lib/model.js): an aggregation of a column of the chart's fact table
// (Sum/Average/Min/Max; "count" = count of that table's hidden Row column), x looked up through
// the relationships, dashboard filters as page filters, chart filters as visual filters, blank
// categories filtered out, top N by the value, dates as yyyy-mm-dd, histogram bins as a
// calculated column. The theme file carries the page's colours and font.
//
// Format references: Microsoft json-schemas (fabric/item/report/definition, pbip, semanticModel)
// and Power BI Desktop's own PBIP output. Schema versions below are ones Desktop accepts.
import { zipSync, strToU8, deflateSync } from "fflate";
import { LAYOUT, toNum, dayKey, catKey, bins, sortOf } from "./look";
import { themeOf } from "./themes";
import { makeModel } from "./model";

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
const THEME_FILE = "AIDashboardTheme.json";
const NL = "\r\n"; // Power BI Desktop writes TMDL with CRLF

// ── small helpers ──
const hex20 = () => [...crypto.getRandomValues(new Uint8Array(10))].map((b) => b.toString(16).padStart(2, "0")).join("");
const json = (o) => JSON.stringify(o, null, 2);
const lit = (v) => ({ expr: { Literal: { Value: v } } });        // formatting property value
const str = (s) => lit(`'${String(s).replace(/'/g, "''")}'`);    // text literal
const tmdlName = (n) => (/^[A-Za-z_][A-Za-z0-9_]*$/.test(n) ? n : `'${n.replace(/'/g, "''")}'`);
const daxCol = (t, n) => `'${t.replace(/'/g, "''")}'[${n.replace(/]/g, "]]")}]`;
const mText = (s) => `"${String(s).replace(/"/g, '""')}"`;
const num = (n) => (Number.isInteger(n) ? String(n) : String(Number(n.toPrecision(15))));
const FN_NAME = { 0: "Sum", 1: "Avg", 3: "Min", 4: "Max", 5: "CountNonNull" };

function base64(bytes) {
  let out = "";
  for (let i = 0; i < bytes.length; i += 0x8000) out += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(out);
}

// A file/folder-safe project name: accents dropped ("Báo cáo" → "Bao cao"), other symbols → spaces.
export function projectName(name) {
  const base = String(name || "Dashboard").replace(/\.(csv|tsv|txt|xlsx|xlsm|xls|json|jsonl|ndjson)\b/gi, "")
    .normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/đ/g, "d").replace(/Đ/g, "D")
    .replace(/[^A-Za-z0-9 _-]+/g, " ").trim().replace(/\s+/g, " ");
  return (base || "Dashboard").slice(0, 60);
}
// A file name for a table (its own name minus characters Windows refuses).
const fileOf = (t) => t.replace(/[\\/:*?"<>|]/g, "_");

// ── data: the same cleaning as the web (numbers, yyyy-mm-dd dates, text; empty = null) ──
function cleanRows(rows, columns) {
  const conv = columns.map((c) => (c.type === "number" ? toNum : c.type === "date" ? dayKey : catKey));
  return rows.map((r) => columns.map((c, i) => conv[i](r[c.name])));
}

const M_TYPE = { number: "type number", date: "type date" };
const DATA_TYPE = { number: "double", date: "dateTime" };

// ── report query pieces ──
const col = (ref) => ({ Column: { Expression: { SourceRef: { Entity: ref.table } }, Property: ref.column } });
const colProj = (ref, active) => ({ field: col(ref), queryRef: `${ref.table}.${ref.column}`, nativeQueryRef: ref.column, ...(active ? { active: true } : {}) });

// A filter's From list: one alias per table used.
function aliases(tables) {
  const names = [...new Set(tables)];
  const alias = new Map(names.map((t, i) => [t, `t${i}`]));
  return { From: names.map((t) => ({ Name: alias.get(t), Entity: t, Type: 0 })), src: (ref) => ({ Column: { Expression: { SourceRef: { Source: alias.get(ref.table) } }, Property: ref.column } }) };
}

const literal = (v, type) => {
  if (type === "date") return { Literal: { Value: `datetime'${v}T00:00:00'` } };
  if (type === "number") return { Literal: { Value: `${num(v)}D` } };
  return { Literal: { Value: `'${String(v).replace(/'/g, "''")}'` } };
};

// Leaves out rows whose category is blank (the web skips them too).
function notBlankFilter(ref) {
  const a = aliases([ref.table]);
  return {
    name: `Filter${hex20()}`, field: col(ref), type: "Categorical",
    filter: { Version: 2, From: a.From, Where: [{ Condition: { Not: { Expression: { In: { Expressions: [a.src(ref)], Values: [[{ Literal: { Value: "null" } }]] } } } } }] },
    howCreated: "User",
  };
}

// Keeps the top N categories by the chart's value (Power BI's Top N visual filter).
function topNFilter(x, valueRef, fn, n, bottom = false) {
  const inner = aliases([x.table, valueRef.table]);
  const outer = aliases([x.table]);
  return {
    name: `Filter${hex20()}`, field: col(x), type: "TopN",
    filter: {
      Version: 2,
      From: [
        {
          Name: "subquery",
          Expression: { Subquery: { Query: {
            Version: 2, From: inner.From,
            Select: [{ ...inner.src(x), Name: "field" }],
            OrderBy: [{ Direction: bottom ? 1 : 2, Expression: { Aggregation: { Expression: inner.src(valueRef), Function: fn } } }],
            Top: n,
          } } },
          Type: 2,
        },
        ...outer.From,
      ],
      Where: [{ Condition: { In: { Expressions: [outer.src(x)], Table: { SourceRef: { Source: "subquery" } } } } }],
    },
    howCreated: "User",
  };
}

// A spec filter (already resolved by model.normFilter) → a Power BI filter.
function specFilter(nf) {
  const a = aliases([nf.ref.table]);
  const c = a.src(nf.ref);
  if (nf.in) {
    return {
      name: `Filter${hex20()}`, field: col(nf.ref), type: "Categorical",
      filter: { Version: 2, From: a.From, Where: [{ Condition: { In: { Expressions: [c], Values: nf.in.map((v) => [literal(v, nf.type)]) } } }] },
      howCreated: "User",
    };
  }
  const cmp = (kind, v) => ({ Comparison: { ComparisonKind: kind, Left: c, Right: literal(v, nf.type) } });
  const parts = [];
  if (nf.from !== null) parts.push(cmp(2, nf.from)); // >=
  if (nf.to !== null) parts.push(cmp(4, nf.to));     // <=
  const condition = parts.length === 2 ? { And: { Left: parts[0], Right: parts[1] } } : parts[0];
  return {
    name: `Filter${hex20()}`, field: col(nf.ref), type: "Advanced",
    filter: { Version: 2, From: a.From, Where: [{ Condition: condition }] },
    howCreated: "User",
  };
}

const VISUAL_TYPE = {
  kpi: "cardVisual", bar: "clusteredColumnChart", hbar: "clusteredBarChart", histogram: "clusteredColumnChart",
  line: "lineChart", area: "areaChart", pie: "pieChart", donut: "donutChart", treemap: "treemap",
  scatter: "scatterChart", table: "tableEx",
};

function visualFor(chart, ctx, position) {
  const rc = ctx.m.resolveChart(chart);
  if (!rc) return null;
  const { type, F, x } = rc;
  const rowRef = { table: F, column: ctx.rowCol[F] };
  const valueRef = rc.value.column || rowRef;
  const agg = (ref, fn) => ({ Aggregation: { Expression: col(ref), Function: fn } });
  const aggProj = (ref, fn, label) => ({ field: agg(ref, fn), queryRef: `${FN_NAME[fn]}(${ref.table}.${ref.column})`, nativeQueryRef: label, displayName: label });
  const valueProj = aggProj(valueRef, rc.value.fn, rc.value.label);

  const queryState = {};
  let sortDefinition;
  const filters = [];
  const objects = {};
  const sortBy = (field, direction) => { sortDefinition = { sort: [{ field, direction }], isDefaultSort: false }; };
  // Grouped charts: blank categories out, the top N groups (bottom N for "value_asc"), ordered
  // by chart.sort like the web (look.js sortOf).
  const grouped = () => {
    const s = sortOf(chart, ctx.m.typeOf(x));
    filters.push(notBlankFilter(x));
    filters.push(topNFilter(x, valueRef, rc.value.fn, chart.limit || 12, s.bottom));
    sortBy(s.by === "label" ? col(x) : agg(valueRef, rc.value.fn), s.dir === "asc" ? "Ascending" : "Descending");
  };

  switch (type) {
    case "kpi":
      queryState.Data = { projections: [valueProj] };
      break;
    case "bar":
    case "hbar":
    case "pie":
    case "donut":
      queryState.Category = { projections: [colProj(x, true)] };
      queryState.Y = { projections: [valueProj] };
      grouped();
      if (type === "pie" || type === "donut") {
        objects.legend = [{ properties: { show: lit("true"), position: str("Top") } }];
        objects.labels = [{ properties: { show: lit("false") } }];
      }
      break;
    case "treemap":
      queryState.Group = { projections: [colProj(x, true)] };
      queryState.Values = { projections: [valueProj] };
      grouped();
      break;
    case "table":
      queryState.Values = { projections: [colProj(x), valueProj] };
      grouped();
      break;
    case "line":
    case "area":
      queryState.Category = { projections: [colProj(x, true)] };
      queryState.Y = { projections: [valueProj] };
      filters.push(notBlankFilter(x));
      objects.lineStyles = [{ properties: { strokeWidth: lit("2D"), showMarker: lit("false") } }];
      break;
    case "histogram": {
      const binRef = { table: F, column: ctx.binColumn(chart, rc) };
      queryState.Category = { projections: [colProj(binRef, true)] };
      queryState.Y = { projections: [aggProj(rowRef, 5, "Count of rows")] };
      filters.push(notBlankFilter(binRef));
      sortBy(col(binRef), "Ascending");
      objects.categoryAxis = [{ properties: { axisType: str("Categorical") } }];
      break;
    }
    case "scatter":
      // one point per row: the hidden Row column as Details, X and Y summed per row
      queryState.Category = { projections: [colProj(rowRef)] };
      queryState.X = { projections: [aggProj(x, 0, `Sum of ${x.column}`)] };
      queryState.Y = { projections: [aggProj(rc.value.column, 0, `Sum of ${rc.value.column.column}`)] };
      break;
    default:
      return null;
  }
  for (const f of chart.filters || []) { const nf = ctx.m.normFilter(f); if (nf) filters.push(specFilter(nf)); }

  return {
    $schema: SCHEMA.visual,
    name: hex20(),
    position,
    visual: {
      visualType: VISUAL_TYPE[type],
      query: { queryState, ...(sortDefinition ? { sortDefinition } : {}) },
      ...(Object.keys(objects).length ? { objects } : {}),
      visualContainerObjects: { title: [{ properties: { show: lit("true"), text: str(chart.title || "") } }] },
      drillFilterOtherVisuals: true,
    },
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

// The dashboard's colour theme (lib/themes.js) as a Power BI report theme.
function theme(T) {
  const solid = (color) => ({ solid: { color } });
  return {
    name: `AI Dashboard · ${T.name}`,
    dataColors: T.palette,
    background: T.card,
    foreground: T.text,
    tableAccent: T.palette[0],
    textClasses: {
      callout: { fontFace: "Segoe UI Semibold", color: T.palette[0] },
      title: { fontFace: "Segoe UI Semibold", fontSize: 11, color: T.text },
      header: { fontFace: "Segoe UI Semibold", color: T.text },
      label: { fontFace: "Segoe UI", fontSize: 9, color: T.muted },
    },
    visualStyles: {
      "*": {
        "*": {
          background: [{ show: true, color: solid(T.card), transparency: 0 }],
          border: [{ show: true, color: solid(T.border), radius: 14 }],
          title: [{ show: true, fontColor: solid(T.text), fontSize: 11, fontFamily: "Segoe UI Semibold" }],
          categoryAxis: [{ labelColor: solid(T.axis), showAxisTitle: false, gridlineColor: solid(T.grid) }],
          valueAxis: [{ labelColor: solid(T.axis), showAxisTitle: false, gridlineColor: solid(T.grid) }],
          legend: [{ labelColor: solid(T.muted) }],
          labels: [{ color: solid(T.text) }],
        },
      },
      page: {
        "*": {
          background: [{ color: solid(T.page), transparency: 0 }],
          outspace: [{ color: solid(T.page) }],
        },
      },
      cardVisual: { "*": { value: [{ fontColor: solid(T.palette[0]) }], label: [{ fontColor: solid(T.muted) }] } },
      tableEx: {
        "*": {
          columnHeaders: [{ fontColor: solid(T.text), backColor: solid(T.card) }],
          values: [{ fontColorPrimary: solid(T.text), backColorPrimary: solid(T.card), fontColorSecondary: solid(T.text), backColorSecondary: solid(T.card) }],
        },
      },
    },
  };
}

// ── semantic model (TMDL) ──
function tableTmdl(t, rowCol, binCols, source) {
  const L = [];
  L.push(`table ${tmdlName(t.name)}`, `\tlineageTag: ${crypto.randomUUID()}`, "");
  for (const c of t.columns) {
    L.push(`\tcolumn ${tmdlName(c.name)}`);
    L.push(`\t\tdataType: ${DATA_TYPE[c.type] || "string"}`);
    if (c.type === "date") L.push("\t\tformatString: yyyy-mm-dd");
    L.push(`\t\tlineageTag: ${crypto.randomUUID()}`, "\t\tsummarizeBy: none", `\t\tsourceColumn: ${c.name}`, "");
  }
  L.push(`\tcolumn ${tmdlName(rowCol)}`, "\t\tdataType: int64", "\t\tisHidden", `\t\tlineageTag: ${crypto.randomUUID()}`, "\t\tsummarizeBy: none", `\t\tsourceColumn: ${rowCol}`, "");
  for (const b of binCols) {
    L.push(`\tcolumn ${tmdlName(b.name)} = ${b.dax}`, "\t\tdataType: double", `\t\tlineageTag: ${crypto.randomUUID()}`, "\t\tsummarizeBy: none", "");
  }
  L.push(`\tpartition ${tmdlName(t.name)} = m`, "\t\tmode: import", "\t\tsource =");
  for (const line of source) L.push(`\t\t\t${line}`);
  L.push("");
  return L.join(NL) + NL;
}

function mQuery(t, rowCol, mode, payload) {
  const names = `{${t.columns.map((c) => mText(c.name)).join(", ")}}`;
  const types = `{${t.columns.map((c) => `{${mText(c.name)}, ${M_TYPE[c.type] || "type text"}}`).join(", ")}}`;
  const lines = ["let"];
  if (mode === "embed") {
    lines.push(`\tSource = Table.FromRows(Json.Document(Binary.Decompress(Binary.FromText("${payload}", BinaryEncoding.Base64), Compression.Deflate)), ${names}),`);
    lines.push(`\tTyped = Table.TransformColumnTypes(Source, ${types}, "en-US"),`);
  } else {
    lines.push(`\tSource = Csv.Document(File.Contents(DataFolder & ${mText(`\\${fileOf(t.name)}.csv`)}), [Delimiter=",", Encoding=65001, QuoteStyle=QuoteStyle.Csv]),`);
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

function readme(name, mode, tables) {
  const steps = [
    `${name} — Power BI project exported from AI Dashboard (tienmai.space/projects/ai-dashboard)`,
    "",
    `Tables: ${tables.join(", ")}`,
    "Needs Power BI Desktop (Windows), a recent version.",
    "",
    "1. Unzip this folder.",
  ];
  if (mode === "csv") {
    steps.push(
      `2. Open ${name}.pbip in Power BI Desktop.`,
      "3. Home > Transform data > Edit parameters: set DataFolder to the full path of the data folder",
      `   in this folder (for example C:\\Users\\you\\Downloads\\${name}\\data), then OK.`,
      "4. Click Apply changes (or Home > Refresh) to load the data.",
    );
  } else {
    steps.push(`2. Open ${name}.pbip in Power BI Desktop.`, "3. Click Refresh (Home > Refresh) if the visuals are empty: the data is inside the project.");
  }
  steps.push("", "File > Save keeps it as a project; File > Save as > .pbix makes a single file.", "");
  return steps.join("\r\n");
}

/**
 * Builds the zipped project. dataset: { name, tables, relationships } (see combine.js);
 * mode: "embed" (data inside the model) or "csv" (data/<table>.csv + a DataFolder parameter).
 * Returns { blob, fileName, bytes, payloadBytes }.
 */
export function buildPbip({ dataset, spec, mode = "embed", theme: theme_ }) {
  const name = projectName(spec?.title || dataset.name);
  const m = makeModel(dataset);
  const tables = m.tables;

  // hidden Row index column per table (a name the table doesn't use yet)
  const taken = new Map(tables.map((t) => [t.name, new Set(t.columns.map((c) => c.name.toLowerCase()))]));
  const unique = (t, base) => { const set = taken.get(t); let n = base, i = 2; while (set.has(n.toLowerCase())) n = `${base} ${i++}`; set.add(n.toLowerCase()); return n; };
  const rowCol = Object.fromEntries(tables.map((t) => [t.name, unique(t.name, "Row")]));

  // histogram bins as calculated columns: ROUND(min + bin index * width, digits), like the web
  const binCols = new Map(tables.map((t) => [t.name, []]));
  const binByKey = new Map();
  const binColumn = (chart, rc) => {
    const count = chart.bins || 20;
    const key = `${rc.F}|${rc.x.column}|${count}`;
    if (binByKey.has(key)) return binByKey.get(key);
    const b = bins(m.table(rc.F).rows.map((r) => r[rc.x.column]), count);
    const colName = unique(rc.F, `${rc.x.column} (bins)`);
    const c = daxCol(rc.F, rc.x.column);
    const dax = b
      ? `VAR v = ${c} RETURN IF(ISBLANK(v), BLANK(), ROUND(${num(b.min)} + MIN(INT((v - ${num(b.min)}) / ${num(b.width)}), ${b.n - 1}) * ${num(b.width)}, ${b.digits}))`
      : "BLANK()";
    binCols.get(rc.F).push({ name: colName, dax });
    binByKey.set(key, colName);
    return colName;
  };

  const ctx = { m, rowCol, binColumn };
  const charts = (spec?.charts || []).filter((c) => m.resolveChart(c));
  const kpis = charts.filter((c) => m.resolveChart(c).type === "kpi");
  const rest = charts.filter((c) => m.resolveChart(c).type !== "kpi");
  const { positions, height } = layout(kpis, rest);
  const visuals = [...kpis, ...rest].map((c, i) => visualFor(c, ctx, positions[i])).filter(Boolean);
  const pageFilters = (spec?.filters || []).map((f) => m.normFilter(f)).filter(Boolean).map(specFilter);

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
  put(`${R}/StaticResources/RegisteredResources/${THEME_FILE}`, json(theme(themeOf(theme_))));
  put(`${R}/definition/pages/pages.json`, json({ $schema: SCHEMA.pages, pageOrder: [pageId], activePageName: pageId }));
  put(`${R}/definition/pages/${pageId}/page.json`, json({
    $schema: SCHEMA.page, name: pageId, displayName: (spec?.title || "Dashboard").slice(0, 100), displayOption: "FitToWidth", height, width: LAYOUT.pageWidth,
    ...(pageFilters.length ? { filterConfig: { filters: pageFilters } } : {}),
  }));
  for (const vis of visuals) put(`${R}/definition/pages/${pageId}/visuals/${vis.name}/visual.json`, json(vis));

  // semantic model
  let payloadBytes = 0;
  put(`${M}/definition.pbism`, json({ $schema: SCHEMA.pbism, version: "4.0", settings: {} }));
  put(`${M}/.platform`, json({ $schema: SCHEMA.platform, metadata: { type: "SemanticModel", displayName: name }, config: { version: "2.0", logicalId: crypto.randomUUID() } }));
  put(`${M}/definition/database.tmdl`, ["database", "\tcompatibilityLevel: 1600", "", ""].join(NL));
  put(`${M}/definition/model.tmdl`, [
    "model Model", "\tculture: en-US", "\tdefaultPowerBIDataSourceVersion: powerBI_V3", "\tsourceQueryCulture: en-US",
    "\tdataAccessOptions", "\t\tlegacyRedirects", "\t\treturnErrorValuesAsNull", "",
    "annotation __PBI_TimeIntelligenceEnabled = 0", "", 'annotation PBI_ProTooling = ["DevMode"]', "", "",
  ].join(NL));
  for (const t of tables) {
    const data = cleanRows(t.rows, t.columns);
    let payload = null;
    if (mode === "embed") {
      payload = base64(deflateSync(strToU8(JSON.stringify(data)), { level: 9 }));
      payloadBytes += payload.length;
    } else {
      put(`data/${fileOf(t.name)}.csv`, csvOf(t.columns, data));
    }
    put(`${M}/definition/tables/${fileOf(t.name)}.tmdl`, tableTmdl(t, rowCol[t.name], binCols.get(t.name), mQuery(t, rowCol[t.name], mode, payload)));
  }
  if (m.relationships.length) {
    const ref = (e) => `${tmdlName(e.table)}.${tmdlName(e.column)}`;
    const lines = [];
    for (const r of m.relationships) lines.push(`relationship ${crypto.randomUUID()}`, `\tfromColumn: ${ref(r.from)}`, `\ttoColumn: ${ref(r.to)}`, "");
    put(`${M}/definition/relationships.tmdl`, lines.join(NL) + NL);
  }
  if (mode === "csv") {
    put(`${M}/definition/expressions.tmdl`, [
      `expression DataFolder = ${mText(`C:\\Users\\you\\Downloads\\${name}\\data`)} meta [IsParameterQuery=true, Type="Text", IsParameterQueryRequired=true]`,
      `\tlineageTag: ${crypto.randomUUID()}`, "", "",
    ].join(NL));
  }
  put("README.txt", readme(name, mode, tables.map((t) => t.name)));

  const zipped = zipSync(files, { level: 6 });
  return { blob: new Blob([zipped], { type: "application/zip" }), fileName: `${name} - Power BI.zip`, bytes: zipped.length, payloadBytes };
}
