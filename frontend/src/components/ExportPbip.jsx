import { useState } from "react";
import { buildPbip } from "../lib/pbip";

// "Download for Power BI": the user picks how the data travels (inside the project, or as
// separate CSV files), then gets a zipped Power BI project of the dashboard on the page.

const BIG_ROWS = 50000; // above this, embedding makes a heavy project: suggest the CSV option

const MODES = [
  { id: "embed", title: "Data inside the project", text: "One folder, opens with the data in it. Best for small and medium files." },
  { id: "csv", title: "Separate CSV files", text: "Lighter project: one CSV per table in a data folder. On first open, point the DataFolder parameter to it (steps in README.txt)." },
];

export default function ExportPbip({ dataset, spec, theme, onClose }) {
  const big = dataset.rowCount > BIG_ROWS;
  const [mode, setMode] = useState(big ? "csv" : "embed");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const download = () => {
    setBusy(true); setError("");
    // let the button show "Building…" before the (synchronous) work starts
    setTimeout(() => {
      try {
        const { blob, fileName } = buildPbip({ dataset, spec, mode, theme });
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url; a.download = fileName;
        document.body.appendChild(a); a.click(); a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 10000);
        onClose();
      } catch (e) {
        setError(e.message || "Couldn't build the Power BI project.");
        setBusy(false);
      }
    }, 30);
  };

  return (
    <div onClick={onClose} style={{ position: "fixed", inset: 0, zIndex: 50, background: "rgba(0,0,0,0.6)", display: "flex", alignItems: "center", justifyContent: "center", padding: 16 }}>
      <div onClick={(e) => e.stopPropagation()} style={{ width: "100%", maxWidth: 460, background: "var(--bg-surface)", border: "1px solid var(--border-hover)", borderRadius: 14, padding: 22 }}>
        <h3 style={{ fontSize: 16, fontWeight: 700, marginBottom: 6 }}>Download for Power BI</h3>
        <p style={{ fontSize: 13, color: "var(--text-muted)", lineHeight: 1.6, marginBottom: 16 }}>
          A Power BI project (.pbip) with this dashboard: the same charts, numbers and colours.
          Open it in Power BI Desktop (Windows). Built in your browser; nothing is uploaded.
        </p>

        <div style={{ display: "flex", flexDirection: "column", gap: 8, marginBottom: 14 }}>
          {MODES.map((m) => (
            <label key={m.id} style={{ display: "flex", gap: 10, padding: "11px 12px", borderRadius: 10, cursor: "pointer",
              border: `1px solid ${mode === m.id ? "var(--accent-border)" : "var(--border)"}`, background: mode === m.id ? "var(--accent-dim)" : "var(--bg-card)" }}>
              <input type="radio" name="pbip-mode" checked={mode === m.id} onChange={() => setMode(m.id)} style={{ accentColor: "var(--accent)", marginTop: 3 }} />
              <span>
                <span style={{ display: "block", fontSize: 13, fontWeight: 600 }}>{m.title}</span>
                <span style={{ display: "block", fontSize: 12, color: "var(--text-muted)", marginTop: 2, lineHeight: 1.5 }}>{m.text}</span>
              </span>
            </label>
          ))}
        </div>

        {big && mode === "embed" && (
          <p style={{ fontSize: 12, color: "#fbbf24", marginBottom: 12, lineHeight: 1.5 }}>
            {dataset.rowCount.toLocaleString()} rows: an embedded project gets heavy and slow to open. The CSV option is recommended.
          </p>
        )}
        {error && <p style={{ fontSize: 12, color: "#f87171", marginBottom: 12 }}>{error}</p>}

        <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
          <button onClick={onClose} style={{ fontSize: 13, padding: "8px 16px", borderRadius: 8, border: "1px solid var(--border)", background: "none", color: "var(--text-muted)", cursor: "pointer", fontFamily: "var(--font-display)" }}>Cancel</button>
          <button onClick={download} disabled={busy} style={{ fontSize: 13, padding: "8px 16px", borderRadius: 8, border: "none", background: "var(--accent)", color: "#fff", cursor: busy ? "wait" : "pointer", opacity: busy ? 0.7 : 1, fontFamily: "var(--font-display)" }}>
            {busy ? "Building…" : "Download .zip"}
          </button>
        </div>
      </div>
    </div>
  );
}
