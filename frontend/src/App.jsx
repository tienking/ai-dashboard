import { useState, useRef, useCallback, useEffect, useMemo } from "react";
import { parseFile } from "./lib/parse";
import { combine, modelOf, acceptLinks } from "./lib/combine";
import { makeModel, cleanSpec } from "./lib/model";
import { saveDataset, listDatasets, getDataset, deleteDataset } from "./lib/db";
import { generateDashboard, retitle } from "./lib/ai";
import { LANGUAGES, lastLanguage, rememberLanguage, languageOf } from "./lib/lang";
import { THEMES, themeOf, lastTheme, rememberTheme } from "./lib/themes";
import Charts from "./components/Charts";
import ChatPopup from "./components/ChatPopup";
import ExportPbip from "./components/ExportPbip";
import Questions from "./components/Questions";

const ACCEPT = ".csv,.tsv,.txt,.xlsx,.xlsm,.xls,.json,.jsonl,.ndjson";
const EXAMPLES = "e.g. Revenue over the last 5 months · Sales by subsidiary · Which products sell best in each region?";

const btn = { fontSize: 12, color: "var(--text-muted)", background: "none", border: "1px solid var(--border)", borderRadius: 8, padding: "5px 12px", cursor: "pointer", fontFamily: "var(--font-display)" };
const primary = { fontSize: 13, padding: "10px 20px", borderRadius: 9, border: "none", background: "var(--accent)", color: "#fff", cursor: "pointer", fontFamily: "var(--font-display)" };
const label = { fontSize: 12, fontFamily: "var(--font-mono)", color: "var(--text-muted)", letterSpacing: "0.06em" };
const textarea = { width: "100%", minHeight: 76, resize: "vertical", padding: "10px 12px", borderRadius: 10, border: "1px solid var(--border-hover)", background: "var(--bg-card)", color: "var(--text)", fontSize: 13, lineHeight: 1.6, fontFamily: "var(--font-display)", outline: "none" };

const fileId = () => crypto.randomUUID();
const select = { fontSize: 12, padding: "5px 8px", borderRadius: 8, border: "1px solid var(--border-hover)", background: "var(--bg-card)", color: "var(--text)", fontFamily: "var(--font-display)", cursor: "pointer", outline: "none" };

// Dashboard colours: one of the 20 themes (lib/themes.js), with a swatch of the picked one.
function ThemeSelect({ value, onChange, id }) {
  const t = themeOf(value);
  return (
    <span style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
      <select id={id} value={t.id} onChange={(e) => onChange(e.target.value)} title="Colours of the dashboard (also in the Power BI download)" style={select}>
        <optgroup label="Dark">{THEMES.filter((x) => x.mode === "dark").map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</optgroup>
        <optgroup label="Light">{THEMES.filter((x) => x.mode === "light").map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</optgroup>
      </select>
      <span aria-hidden="true" style={{ display: "inline-flex", gap: 3, padding: 4, borderRadius: 7, background: t.card, border: `1px solid ${t.border}` }}>
        {t.palette.slice(0, 6).map((c) => <span key={c} style={{ width: 10, height: 14, borderRadius: 3, background: c }} />)}
      </span>
    </span>
  );
}

// Dashboard language: titles of the dashboard and its charts only, never the data.
function LanguageSelect({ value, onChange, disabled, id }) {
  return (
    <select id={id} value={value} onChange={(e) => onChange(e.target.value)} disabled={disabled}
      title="Language of the dashboard title and chart titles (your data isn't translated)" style={{ ...select, opacity: disabled ? 0.6 : 1 }}>
      {LANGUAGES.map((l) => <option key={l.id} value={l.id}>{l.label}</option>)}
    </select>
  );
}
const datasetName = (names) => (names.length === 1 ? names[0] : `${names[0]} + ${names.length - 1} more`);

function Spinner({ size = 22 }) {
  return <div style={{ width: size, height: size, borderRadius: "50%", border: "2px solid var(--accent)", borderTopColor: "transparent", animation: "spin .8s linear infinite", flexShrink: 0 }} />;
}

export default function App() {
  // start screen
  const [staged, setStaged] = useState([]); // [{ id, name, status: parsing|ok|error, parts, error }]
  const [request, setRequest] = useState("");
  const [language, setLanguage] = useState(lastLanguage);
  const [theme, setTheme] = useState(lastTheme);
  const [dragOver, setDragOver] = useState(false);
  const [saved, setSaved] = useState([]);
  const fileRef = useRef(null);
  // dashboard
  const [dataset, setDataset] = useState(null);
  const [spec, setSpec] = useState(null);
  const [questions, setQuestions] = useState(null);
  const [generating, setGenerating] = useState(false);
  const [note, setNote] = useState("");
  const [error, setError] = useState("");
  const [exporting, setExporting] = useState(false);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");
  const [draftLang, setDraftLang] = useState("en");
  const [retitling, setRetitling] = useState(false);
  const [previewTable, setPreviewTable] = useState(0);

  const model = useMemo(() => (dataset ? makeModel(modelOf(dataset)) : null), [dataset]);

  const refreshSaved = useCallback(() => { listDatasets().then(setSaved).catch(() => {}); }, []);
  useEffect(() => { refreshSaved(); }, [refreshSaved]);

  // ── files ──
  const addFiles = useCallback((list) => {
    for (const file of Array.from(list || [])) {
      const id = fileId();
      setStaged((s) => [...s, { id, name: file.name, status: "parsing" }]);
      parseFile(file).then(
        (parts) => setStaged((s) => s.map((f) => (f.id === id ? { ...f, status: "ok", parts } : f))),
        (e) => setStaged((s) => s.map((f) => (f.id === id ? { ...f, status: "error", error: e.message || "Couldn't read the file." } : f))),
      );
    }
  }, []);
  const ready = staged.filter((f) => f.status === "ok");
  const parsing = staged.some((f) => f.status === "parsing");

  // ── AI ──
  // ds: the dataset; opts: { request, answers, allowQuestions, language?, auto? }
  // (language: the dataset's; auto: the request is one the AI suggested from the data)
  const runGenerate = useCallback(async (ds, opts) => {
    setGenerating(true); setError(""); setNote(""); setQuestions(null);
    // the request being worked on is the dataset's request from now on (answers go with it)
    const lang = opts.language || languageOf(ds);
    ds = { ...ds, request: opts.request || "", requestAuto: !!(opts.request && opts.auto), language: lang };
    setDataset(ds);
    try {
      let m = makeModel(modelOf(ds));
      const out = await generateDashboard(m, { ...opts, language: lang });
      if (out.questions?.length) {
        setQuestions(out.questions);
        setSpec(null);
      } else {
        // links the AI proposed (checked against the data) join the model before the spec is checked
        if (out.spec?.links?.length) {
          const base = modelOf(ds);
          const tables = base.tables.map((t) => ({ ...t, columns: t.columns.map((c) => ({ ...c })) }));
          const { relationships, taken } = acceptLinks(tables, base.relationships, out.spec.links);
          if (taken.length) { ds = { ...ds, tables, relationships }; m = makeModel({ tables, relationships }); }
        }
        const { spec: clean, dropped } = cleanSpec(m, out.spec);
        if (!clean?.charts?.length) throw new Error("The AI's dashboard didn't match the data. Please try again.");
        if (dropped.length) setNote(`Left out ${dropped.length} chart(s) that didn't match the data: ${dropped.join(", ")}.`);
        setSpec(clean);
        // no request: the AI set one from the data — shown (and kept) as the dashboard's request
        const auto = !opts.request && out.request;
        const next = { ...ds, request: auto ? out.request : opts.request || "", requestAuto: auto ? true : ds.requestAuto, answers: opts.answers || [], spec: clean };
        setDataset(next);
        await saveDataset(next);
        refreshSaved();
      }
    } catch (e) {
      setError("AI: " + (e.message || "couldn't generate the dashboard."));
    }
    setGenerating(false);
  }, [refreshSaved]);

  const build = useCallback(async () => {
    if (!ready.length || parsing) return;
    setError("");
    try {
      const { tables, relationships } = combine(ready.flatMap((f) => f.parts));
      const names = ready.map((f) => f.name);
      const ds = { id: crypto.randomUUID(), name: datasetName(names), files: names, createdAt: Date.now(), tables, relationships, request: request.trim(), answers: [], language, theme };
      rememberLanguage(language); rememberTheme(theme);
      await saveDataset(ds);
      setDataset(ds); setSpec(null); setPreviewTable(0);
      setStaged([]); setRequest("");
      refreshSaved();
      runGenerate(ds, { request: ds.request, answers: [], allowQuestions: true });
    } catch (e) {
      setError(e.message || "Couldn't combine the files.");
    }
  }, [ready, parsing, request, language, theme, refreshSaved, runGenerate]);

  // Other colours: instant, no AI; kept with the dashboard and used by the Power BI download.
  const changeTheme = useCallback((id) => {
    if (!dataset) return;
    rememberTheme(id);
    const next = { ...dataset, theme: id };
    setDataset(next);
    saveDataset(next).then(refreshSaved);
  }, [dataset, refreshSaved]);

  // Another dashboard language: same charts, titles rewritten (only the titles go to the AI).
  const changeLanguage = useCallback(async (lang) => {
    if (!dataset || lang === languageOf(dataset)) return;
    rememberLanguage(lang);
    if (!spec) { const next = { ...dataset, language: lang }; setDataset(next); saveDataset(next); return; }
    setRetitling(true); setError("");
    try {
      const out = await retitle(spec, lang, dataset.requestAuto ? dataset.request : "");
      const nextSpec = out.spec;
      const next = { ...dataset, language: lang, spec: nextSpec, ...(dataset.requestAuto && out.request ? { request: out.request } : {}) };
      setSpec(nextSpec); setDataset(next);
      await saveDataset(next);
      refreshSaved();
    } catch (e) {
      setError("AI: " + (e.message || "couldn't change the dashboard language."));
    }
    setRetitling(false);
  }, [dataset, spec, refreshSaved]);

  const answer = (answers) => runGenerate(dataset, { request: dataset.request, answers, allowQuestions: false });

  const openSaved = useCallback(async (id) => {
    setError("");
    try {
      const ds = await getDataset(id);
      if (ds) { setDataset(ds); setSpec(ds.spec || null); setQuestions(null); setNote(""); setPreviewTable(0); }
    } catch { setError("Couldn't open the saved dashboard."); }
  }, []);

  const removeSaved = useCallback(async (id, e) => {
    e.stopPropagation();
    await deleteDataset(id);
    refreshSaved();
  }, [refreshSaved]);

  // Chat asked to modify the dashboard — check, apply + persist.
  const applySpec = useCallback((newSpec) => {
    if (!model) return;
    const { spec: clean } = cleanSpec(model, newSpec);
    if (!clean?.charts?.length) return;
    setSpec(clean);
    const next = { ...dataset, spec: clean };
    setDataset(next);
    saveDataset(next);
  }, [dataset, model]);

  const goHome = () => { setDataset(null); setSpec(null); setQuestions(null); setError(""); setNote(""); setEditing(false); refreshSaved(); };

  const onDrop = (e) => { e.preventDefault(); setDragOver(false); addFiles(e.dataTransfer.files); };

  const tables = model?.tables || [];
  const totalRows = tables.reduce((s, t) => s + t.rowCount, 0);

  return (
    <div style={{ minHeight: "100vh", display: "flex", flexDirection: "column" }}>
      {/* Header */}
      <header style={{ padding: "16px 28px", borderBottom: "1px solid var(--border)", background: "var(--bg-surface)", display: "flex", alignItems: "center", justifyContent: "space-between" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <p style={{ fontFamily: "var(--font-mono)", fontSize: 11, color: "var(--accent)", letterSpacing: "0.12em" }}>AI DASHBOARD</p>
          <span style={{ color: "var(--border)" }}>·</span>
          <p style={{ fontSize: 14, fontWeight: 600 }}>tienmai.space</p>
        </div>
        {dataset && <button onClick={goHome} style={{ ...btn, padding: "6px 14px" }}>+ New dashboard</button>}
      </header>

      <main style={{ flex: 1, width: "100%", padding: "28px 32px 60px" }}>
        {/* ── Start: files + request ── */}
        {!dataset && (
          <div style={{ maxWidth: 620, margin: "48px auto 0" }}>
            <div style={{ textAlign: "center" }}>
              <h1 style={{ fontSize: 30, fontWeight: 800, marginBottom: 10 }}>Automatic data analysis</h1>
              <p style={{ fontSize: 14, color: "var(--text-muted)", marginBottom: 28, lineHeight: 1.7 }}>
                Upload one or more data files, say what you want to see, and AI builds the dashboard.
                Files are read right in your browser; only a summary goes to the AI.
              </p>
            </div>

            <div
              onClick={() => fileRef.current?.click()}
              onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
              onDragLeave={() => setDragOver(false)}
              onDrop={onDrop}
              style={{
                border: `1.5px dashed ${dragOver ? "var(--accent)" : "var(--border-hover)"}`,
                borderRadius: 16, padding: staged.length ? "22px 24px" : "44px 24px", cursor: "pointer", textAlign: "center",
                background: dragOver ? "var(--accent-dim)" : "var(--bg-card)", transition: "all .15s",
              }}>
              <div style={{ fontSize: staged.length ? 24 : 40, marginBottom: 10 }}>📊</div>
              <p style={{ fontSize: 15, fontWeight: 600, marginBottom: 4 }}>{staged.length ? "Add more files" : "Drag & drop your files here"}</p>
              <p style={{ fontSize: 13, color: "var(--text-muted)" }}>or click to choose — several at once: .csv, .xlsx, .xls, .json, .tsv</p>
              <input ref={fileRef} type="file" multiple accept={ACCEPT} onChange={(e) => { addFiles(e.target.files); e.target.value = ""; }} style={{ display: "none" }} />
            </div>

            {staged.length > 0 && (
              <div style={{ marginTop: 14, display: "flex", flexDirection: "column", gap: 6 }}>
                {staged.map((f) => (
                  <div key={f.id} style={{ display: "flex", alignItems: "center", gap: 10, padding: "9px 12px", borderRadius: 10, border: `1px solid ${f.status === "error" ? "rgba(248,113,113,0.35)" : "var(--border)"}`, background: "var(--bg-card)" }}>
                    {f.status === "parsing" ? <Spinner size={16} /> : <span style={{ fontSize: 14 }}>{f.status === "error" ? "⚠️" : "📄"}</span>}
                    <div style={{ minWidth: 0, flex: 1 }}>
                      <div style={{ fontSize: 13, fontWeight: 600, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{f.name}</div>
                      <div style={{ fontSize: 11, color: f.status === "error" ? "#f87171" : "var(--text-muted)", fontFamily: "var(--font-mono)", marginTop: 2 }}>
                        {f.status === "parsing" ? "reading…" : f.status === "error" ? f.error
                          : f.parts.length > 1 ? `${f.parts.length} sheets · ${f.parts.reduce((s, p) => s + p.rows.length, 0).toLocaleString()} rows`
                          : `${f.parts[0].rows.length.toLocaleString()} rows`}
                      </div>
                    </div>
                    <button onClick={() => setStaged((s) => s.filter((x) => x.id !== f.id))} title="Remove"
                      style={{ flexShrink: 0, width: 26, height: 26, borderRadius: 7, border: "1px solid var(--border)", background: "none", color: "var(--text-muted)", cursor: "pointer", fontSize: 12 }}>✕</button>
                  </div>
                ))}
              </div>
            )}

            <div style={{ marginTop: 22 }}>
              <label htmlFor="request" style={{ ...label, display: "block", marginBottom: 8 }}>YOUR REQUEST (OPTIONAL)</label>
              <textarea id="request" value={request} onChange={(e) => setRequest(e.target.value)} placeholder={`What dashboard do you want? ${EXAMPLES}`} style={textarea} />
              <p style={{ fontSize: 12, color: "var(--text-muted)", marginTop: 6, lineHeight: 1.6 }}>
                Write in any language. If something is unclear, the AI asks you first, with answers to pick. Left empty, the AI sets one from your data.
              </p>
            </div>

            <div style={{ marginTop: 16, display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
              <label htmlFor="language" style={label}>DASHBOARD LANGUAGE</label>
              <LanguageSelect id="language" value={language} onChange={setLanguage} />
              <span style={{ fontSize: 12, color: "var(--text-muted)" }}>For the dashboard and chart titles — your data stays as it is.</span>
            </div>

            <div style={{ marginTop: 12, display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
              <label htmlFor="theme" style={label}>DASHBOARD COLOURS</label>
              <ThemeSelect id="theme" value={theme} onChange={setTheme} />
              <span style={{ fontSize: 12, color: "var(--text-muted)" }}>You can change them any time — no new AI call.</span>
            </div>

            <div style={{ marginTop: 18, display: "flex", alignItems: "center", gap: 12 }}>
              <button onClick={build} disabled={!ready.length || parsing}
                style={{ ...primary, opacity: !ready.length || parsing ? 0.5 : 1, cursor: !ready.length || parsing ? "default" : "pointer" }}>
                ✦ Build dashboard
              </button>
              {ready.length > 1 && <span style={{ fontSize: 12, color: "var(--text-muted)" }}>{ready.length} files: same columns are stacked, different ones linked by their keys</span>}
            </div>

            {error && <p style={{ fontSize: 13, color: "#f87171", marginTop: 16 }}>{error}</p>}

            {saved.length > 0 && (
              <div style={{ marginTop: 44 }}>
                <h2 style={{ ...label, marginBottom: 12 }}>SAVED ({saved.length})</h2>
                <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                  {saved.map((s) => (
                    <div key={s.id} onClick={() => openSaved(s.id)}
                      style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, padding: "11px 14px", borderRadius: 11, border: "1px solid var(--border)", background: "var(--bg-card)", cursor: "pointer", transition: "border-color .15s" }}
                      onMouseEnter={(e) => (e.currentTarget.style.borderColor = "var(--border-hover)")}
                      onMouseLeave={(e) => (e.currentTarget.style.borderColor = "var(--border)")}>
                      <div style={{ minWidth: 0 }}>
                        <div style={{ fontSize: 13, fontWeight: 600, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                          {s.spec ? "📊 " : "📄 "}{s.name}
                        </div>
                        <div style={{ fontSize: 11, color: "var(--text-muted)", fontFamily: "var(--font-mono)", marginTop: 2, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                          {s.rowCount?.toLocaleString()} rows · {s.tableCount > 1 ? `${s.tableCount} tables · ` : ""}{s.colCount} cols · {new Date(s.createdAt).toLocaleDateString("en-US")}
                          {s.request ? ` · “${s.request.slice(0, 60)}${s.request.length > 60 ? "…" : ""}”` : ""}
                        </div>
                      </div>
                      <button onClick={(e) => removeSaved(s.id, e)} title="Delete"
                        style={{ flexShrink: 0, width: 28, height: 28, borderRadius: 7, border: "1px solid rgba(248,113,113,0.3)", background: "rgba(248,113,113,0.08)", color: "#f87171", cursor: "pointer", fontSize: 13 }}>✕</button>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        {/* ── Dataset loaded ── */}
        {dataset && model && (
          <div style={{ animation: "fadeUp .3s ease both" }}>
            {/* Summary */}
            <div style={{ display: "flex", alignItems: "baseline", gap: 14, marginBottom: 6, flexWrap: "wrap" }}>
              <h1 style={{ fontSize: 22, fontWeight: 700 }}>{dataset.name}</h1>
              <span style={{ fontSize: 13, color: "var(--text-muted)", fontFamily: "var(--font-mono)" }}>
                {totalRows.toLocaleString()} rows · {tables.length > 1 ? `${tables.length} tables` : `${tables[0].columns.length} cols`}
              </span>
            </div>

            {/* Data model: tables + links */}
            {tables.length > 1 && (
              <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 6, marginBottom: 8 }}>
                {tables.map((t) => (
                  <span key={t.name} title={(t.sources || []).join("\n")} style={{ fontSize: 12, padding: "3px 10px", borderRadius: 999, border: "1px solid var(--border)", background: "var(--bg-card)" }}>
                    ▦ {t.name} <span style={{ color: "var(--text-muted)" }}>· {t.rowCount.toLocaleString()} rows{t.sources?.length > 1 ? ` · ${t.sources.length} files stacked` : ""}</span>
                  </span>
                ))}
                {model.relationships.map((r, i) => (
                  <span key={i} title="Linked automatically: many rows on the left match one row on the right" style={{ fontSize: 12, padding: "3px 10px", borderRadius: 999, border: "1px solid var(--accent-border)", color: "var(--text-muted)" }}>
                    🔗 {r.from.table}[{r.from.column}] → {r.to.table}[{r.to.column}]
                  </span>
                ))}
              </div>
            )}
            {tables.length === 1 && tables[0].sources?.length > 1 && (
              <p style={{ fontSize: 12, color: "var(--text-muted)", marginBottom: 8 }}>{tables[0].sources.length} files with the same columns, stacked; the “Source file” column tells them apart.</p>
            )}

            {/* Request */}
            <div style={{ margin: "14px 0 24px", padding: "12px 14px", borderRadius: 11, border: "1px solid var(--border)", background: "var(--bg-surface)" }}>
              {editing ? (
                <>
                  <textarea value={draft} onChange={(e) => setDraft(e.target.value)} placeholder={`What dashboard do you want? ${EXAMPLES}`} style={{ ...textarea, minHeight: 64 }} autoFocus />
                  <div style={{ display: "flex", gap: 8, marginTop: 8, alignItems: "center", flexWrap: "wrap" }}>
                    <button onClick={() => { setEditing(false); rememberLanguage(draftLang); const r = draft.trim(), same = dataset.requestAuto && r === dataset.request; runGenerate({ ...dataset, request: r }, { request: r, answers: [], allowQuestions: !same, auto: same, language: draftLang }); }}
                      disabled={generating} style={{ ...primary, fontSize: 12, padding: "6px 14px" }}>✦ Rebuild</button>
                    <button onClick={() => setEditing(false)} style={btn}>Cancel</button>
                    <span style={{ ...label, fontSize: 11, marginLeft: 6 }}>DASHBOARD LANGUAGE</span>
                    <LanguageSelect value={draftLang} onChange={setDraftLang} />
                  </div>
                </>
              ) : (
                <div style={{ display: "flex", alignItems: "flex-start", gap: 12 }}>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ ...label, fontSize: 11, marginBottom: 4 }}>
                      REQUEST{dataset.requestAuto && <span style={{ textTransform: "none", letterSpacing: 0, marginLeft: 8, color: "var(--accent)" }}>✦ suggested by AI from your data — ✎ Edit to ask for something else</span>}
                    </div>
                    <div style={{ fontSize: 13, color: dataset.request ? "var(--text)" : "var(--text-muted)", lineHeight: 1.6, whiteSpace: "pre-wrap" }}>
                      {dataset.request || "None — the AI chose what to show."}
                    </div>
                    {dataset.answers?.length > 0 && (
                      <div style={{ fontSize: 12, color: "var(--text-muted)", marginTop: 6, lineHeight: 1.6 }}>
                        {dataset.answers.map((a, i) => <div key={i}>↳ {a.question} <b style={{ color: "var(--text)" }}>{a.answer}</b></div>)}
                      </div>
                    )}
                  </div>
                  <button onClick={() => { setDraft(dataset.request || ""); setDraftLang(languageOf(dataset)); setEditing(true); }} disabled={generating} style={btn}>✎ Edit</button>
                </div>
              )}
            </div>

            {/* AI Dashboard */}
            <div style={{ marginBottom: 38 }}>
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 14 }}>
                <h2 style={{ ...label, fontSize: 13 }}>DASHBOARD (AI)</h2>
                {spec && !generating && (
                  <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
                    {retitling && <span style={{ fontSize: 12, color: "var(--text-muted)" }}>Translating titles…</span>}
                    <ThemeSelect value={dataset.theme} onChange={changeTheme} />
                    <LanguageSelect value={languageOf(dataset)} onChange={changeLanguage} disabled={retitling} />
                    <button onClick={() => setExporting(true)} title="Download this dashboard as a Power BI project (.pbip)"
                      style={{ ...btn, color: "var(--accent)", background: "var(--accent-dim)", border: "1px solid var(--accent-border)" }}>
                      ↓ Power BI
                    </button>
                    <button onClick={() => runGenerate(dataset, { request: dataset.request || "", answers: dataset.answers || [], allowQuestions: false, auto: dataset.requestAuto, regenerate: true })} style={btn}>
                      ↻ Regenerate
                    </button>
                  </div>
                )}
              </div>

              {generating && (
                <div style={{ display: "flex", alignItems: "center", gap: 12, padding: "40px 0", justifyContent: "center" }}>
                  <Spinner />
                  <span style={{ fontSize: 14, color: "var(--text-muted)" }}>AI is designing your dashboard...</span>
                </div>
              )}

              {!generating && questions && (
                <Questions request={dataset.request} questions={questions} onSubmit={answer}
                  onSkip={() => runGenerate(dataset, { request: dataset.request, answers: [], allowQuestions: false })} />
              )}

              {!generating && error && <p style={{ fontSize: 13, color: "#f87171", marginBottom: 12 }}>{error}</p>}
              {!generating && note && <p style={{ fontSize: 12, color: "#fbbf24", marginBottom: 12 }}>{note}</p>}

              {!generating && !questions && spec && <Charts spec={spec} model={model} theme={dataset.theme} />}

              {!generating && !questions && !spec && (
                <div style={{ padding: "24px 0" }}>
                  <button onClick={() => runGenerate(dataset, { request: dataset.request || "", answers: [], allowQuestions: true })} style={primary}>
                    ✦ Generate dashboard with AI
                  </button>
                </div>
              )}
            </div>

            {/* Preview */}
            <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 12, flexWrap: "wrap" }}>
              <h2 style={{ ...label, fontSize: 13 }}>PREVIEW (FIRST 20 ROWS)</h2>
              {tables.length > 1 && tables.map((t, i) => (
                <button key={t.name} onClick={() => setPreviewTable(i)}
                  style={{ ...btn, padding: "3px 10px", color: i === previewTable ? "var(--accent)" : "var(--text-muted)", borderColor: i === previewTable ? "var(--accent-border)" : "var(--border)" }}>
                  {t.name}
                </button>
              ))}
            </div>
            {(() => {
              const t = tables[Math.min(previewTable, tables.length - 1)];
              return (
                <div style={{ overflowX: "auto", border: "1px solid var(--border)", borderRadius: 12, background: "var(--bg-card)" }}>
                  <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 12 }}>
                    <thead>
                      <tr>
                        {t.columns.map((col) => (
                          <th key={col.name} style={{ textAlign: "left", padding: "10px 12px", borderBottom: "1px solid var(--border)", color: "var(--text-muted)", fontWeight: 500, whiteSpace: "nowrap", position: "sticky", top: 0, background: "var(--bg-surface)" }}>{col.name}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {t.rows.slice(0, 20).map((row, i) => (
                        <tr key={i} style={{ borderBottom: "1px solid var(--border)" }}>
                          {t.columns.map((col) => (
                            <td key={col.name} style={{ padding: "8px 12px", whiteSpace: "nowrap", color: "var(--text)", maxWidth: 240, overflow: "hidden", textOverflow: "ellipsis" }}>
                              {row[col.name] == null ? <span style={{ color: "var(--text-dim)" }}>—</span> : row[col.name] instanceof Date ? row[col.name].toISOString().slice(0, 10) : String(row[col.name])}
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              );
            })()}
          </div>
        )}
      </main>

      {dataset && model && <ChatPopup model={model} request={dataset.request || ""} language={languageOf(dataset)} spec={spec} onSpecUpdate={applySpec} />}
      {exporting && dataset && spec && <ExportPbip dataset={{ ...modelOf(dataset), name: dataset.name, rowCount: totalRows }} spec={spec} theme={dataset.theme} onClose={() => setExporting(false)} />}
    </div>
  );
}
