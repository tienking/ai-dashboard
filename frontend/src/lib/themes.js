// Dashboard colour themes (the user's pick, a dropdown like the dashboard language): the page,
// card, text and grid colours plus 8 series colours. Used by the web dashboard (Charts.jsx) and
// the Power BI export (pbip.js → theme.json), so both look the same.
//
// Every palette was checked with the dataviz palette validator against its own card colour:
// OKLCH lightness band of the mode, chroma floor, colour-blind separation of neighbouring
// colours (ΔE ≥ 8), normal-vision separation (ΔE ≥ 15) and ≥ 3:1 contrast — all 20 pass.
// The first colour is the accent: single-series charts and KPI values.

export const THEMES = [
  { id: "ember", name: "Ember (dark orange)", mode: "dark",
    page: "#0f0f0f", card: "#242424", border: "#333333", text: "#f0f0f0", muted: "#9ca3af", axis: "#6b7280", grid: "#2f2f2f",
    palette: ["#ed724a", "#15a4b9", "#52aa3d", "#c577dd", "#139677", "#7b86f0", "#c59616", "#c36597"] },
  { id: "midnight", name: "Midnight (dark blue)", mode: "dark",
    page: "#0b1020", card: "#151c33", border: "#253050", text: "#eef2ff", muted: "#a5b0cc", axis: "#6f7a96", grid: "#222b45",
    palette: ["#47a0f5", "#bf6518", "#cd5a9c", "#ba9c13", "#0cb597", "#9a66bc", "#5da844", "#14a1b3"] },
  { id: "forest", name: "Forest (dark green)", mode: "dark",
    page: "#0b130e", card: "#16231a", border: "#24382a", text: "#ecf5ee", muted: "#9fb5a6", axis: "#6c8274", grid: "#1f3025",
    palette: ["#45b657", "#c15292", "#c69605", "#12aec6", "#bb6720", "#1598f0", "#d96d6d", "#ad6ac1"] },
  { id: "violet", name: "Violet night", mode: "dark",
    page: "#110d19", card: "#1e172d", border: "#2f2545", text: "#f2eefc", muted: "#ada3c4", axis: "#7a7092", grid: "#2a2140",
    palette: ["#aa82ed", "#44ab4a", "#05a4bb", "#c0990d", "#46a0f4", "#dc5f9e", "#d77516", "#0bb597"] },
  { id: "ocean", name: "Ocean (dark teal)", mode: "dark",
    page: "#071316", card: "#102226", border: "#1d363c", text: "#e9f6f7", muted: "#9db8bc", axis: "#6a868a", grid: "#1a2f34",
    palette: ["#06b2ae", "#bd6707", "#099aec", "#cd665c", "#9d65b8", "#60a741", "#7c7cdd", "#bd9a29"] },
  { id: "graphite", name: "Graphite", mode: "dark",
    page: "#121212", card: "#1e1e1e", border: "#2e2e2e", text: "#f2f2f2", muted: "#a3a3a3", axis: "#737373", grid: "#2a2a2a",
    palette: ["#13a9de", "#bb6725", "#d06aa5", "#c49710", "#8b8ff1", "#6ca44b", "#ac68c9", "#d55f54"] },
  { id: "crimson", name: "Crimson night", mode: "dark",
    page: "#140b0c", card: "#241416", border: "#3a2326", text: "#fbeeef", muted: "#c2a2a6", axis: "#8f7175", grid: "#321d20",
    palette: ["#f16a69", "#b475cc", "#63a647", "#0d9aaf", "#be9a02", "#1486d1", "#c8700a", "#8d8ef5"] },
  { id: "amber", name: "Amber night", mode: "dark",
    page: "#13100a", card: "#221d13", border: "#373020", text: "#faf5ea", muted: "#bdb39c", axis: "#8a8169", grid: "#302919",
    palette: ["#cf9029", "#b674c8", "#4b9f47", "#21a5f1", "#c65086", "#7371d9", "#df6863", "#14aec4"] },
  { id: "rose", name: "Rose dusk", mode: "dark",
    page: "#150d12", card: "#261821", border: "#3c2734", text: "#fbeef5", muted: "#c3a3b5", axis: "#907184", grid: "#33202c",
    palette: ["#dd71a9", "#bf6502", "#717ce8", "#c09911", "#009ead", "#419634", "#348fd6", "#d75d52"] },
  { id: "neon", name: "Neon", mode: "dark",
    page: "#09090f", card: "#14141f", border: "#262638", text: "#f0f0ff", muted: "#a6a6c4", axis: "#737391", grid: "#20202f",
    palette: ["#bd7fd2", "#c29804", "#378ddc", "#64b249", "#0fafbe", "#b86a1c", "#c06699", "#918bf8"] },
  { id: "classic", name: "Classic (light)", mode: "light",
    page: "#f3f4f6", card: "#ffffff", border: "#e5e7eb", text: "#111827", muted: "#4b5563", axis: "#6b7280", grid: "#eceef1",
    palette: ["#1a64ad", "#1b6a00", "#119db5", "#994b00", "#7b4a9a", "#a07a07", "#645fc1", "#a43b38"] },
  { id: "corporate", name: "Corporate blue", mode: "light",
    page: "#eef2f7", card: "#ffffff", border: "#dbe3ee", text: "#0f1c2e", muted: "#4a5b72", axis: "#66768c", grid: "#e8edf4",
    palette: ["#0769a0", "#399120", "#783987", "#079eb0", "#b46201", "#696cd2", "#8a3365", "#a07a04"] },
  { id: "fresh", name: "Fresh green", mode: "light",
    page: "#eff6f0", card: "#ffffff", border: "#d9e9dc", text: "#10241a", muted: "#4b6455", axis: "#668070", grid: "#e6f0e8",
    palette: ["#027742", "#a154bc", "#ac5100", "#0768a3", "#ae2e22", "#6771c7", "#9d7b09", "#049eb2"] },
  { id: "sunset", name: "Sunset (light orange)", mode: "light",
    page: "#fbf2ec", card: "#ffffff", border: "#f0dfd3", text: "#2a160c", muted: "#6e5446", axis: "#8a7062", grid: "#f5e9e1",
    palette: ["#9e4601", "#025b97", "#119db2", "#9d7b00", "#7e44a2", "#4a8e1d", "#5961c8", "#06957d"] },
  { id: "berry", name: "Berry", mode: "light",
    page: "#f8eff5", card: "#ffffff", border: "#eedbe7", text: "#2a1020", muted: "#6e4b60", axis: "#8a677c", grid: "#f3e6ee",
    palette: ["#9d3280", "#9d7b0c", "#8d4db1", "#934f07", "#0968a3", "#488e31", "#5346a5", "#089580"] },
  { id: "lavender", name: "Lavender", mode: "light",
    page: "#f3f0fa", card: "#ffffff", border: "#e2dcf2", text: "#1c1430", muted: "#5a5072", axis: "#766c8e", grid: "#ece8f6",
    palette: ["#6052ad", "#049ead", "#9f7a01", "#8e539f", "#418f32", "#8b3264", "#a85504", "#0766aa"] },
  { id: "lagoon", name: "Lagoon (light teal)", mode: "light",
    page: "#edf6f7", card: "#ffffff", border: "#d4e8eb", text: "#0c2226", muted: "#47636a", axis: "#627f86", grid: "#e3f0f2",
    palette: ["#06a0a3", "#9c271b", "#763791", "#ab5302", "#057dd3", "#9d7c09", "#4b4ca0", "#25762c"] },
  { id: "sand", name: "Sand", mode: "light",
    page: "#f5efe4", card: "#fffdf8", border: "#e8dfcd", text: "#2a2216", muted: "#6b6150", axis: "#877c6a", grid: "#f0e9dc",
    palette: ["#b26f06", "#079db5", "#96302f", "#0066ac", "#028f70", "#464ca3", "#428108", "#853ea4"] },
  { id: "slate", name: "Slate", mode: "light",
    page: "#eceff3", card: "#f9fafb", border: "#dde2e8", text: "#151b23", muted: "#4f5a67", axis: "#6c7784", grid: "#e6eaef",
    palette: ["#0f8db3", "#3f8f2e", "#783987", "#03957f", "#5657ae", "#c44f41", "#972061", "#997d08"] },
  { id: "ruby", name: "Ruby (light red)", mode: "light",
    page: "#f9eeef", card: "#ffffff", border: "#efd7da", text: "#2a0e12", muted: "#6e4a4f", axis: "#8a666b", grid: "#f4e4e6",
    palette: ["#a43948", "#9858c2", "#a8550e", "#0068a5", "#00957f", "#494ca0", "#1d8525", "#089db6"] },
];

export const DEFAULT_THEME = "ember";
export const themeOf = (id) => THEMES.find((t) => t.id === id) || THEMES.find((t) => t.id === DEFAULT_THEME);

// Black or white, whichever reads better on a fill (labels inside treemap cells).
export function inkOn(hex) {
  if (typeof hex !== "string" || !/^#[0-9a-f]{6}$/i.test(hex)) return "#ffffff";
  const lin = (c) => { c /= 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
  const n = parseInt(hex.slice(1), 16);
  const L = 0.2126 * lin(n >> 16) + 0.7152 * lin((n >> 8) & 255) + 0.0722 * lin(n & 255);
  return (L + 0.05) / 0.05 > 1.05 / (L + 0.05) ? "#111111" : "#ffffff";
}

const KEY = "ai-dashboard-theme";
export function lastTheme() {
  try { const v = localStorage.getItem(KEY); return THEMES.some((t) => t.id === v) ? v : DEFAULT_THEME; } catch { return DEFAULT_THEME; }
}
export function rememberTheme(id) {
  try { localStorage.setItem(KEY, id); } catch { /* private mode */ }
}
