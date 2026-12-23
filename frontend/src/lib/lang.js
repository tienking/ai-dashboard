// Dashboard language: the language of the dashboard title and chart titles (the user's pick).
// The data itself — table/column names and values — is never translated.

export const LANGUAGES = [
  { id: "en", label: "English" },
  { id: "vi", label: "Vietnamese" },
];

const KEY = "ai-dashboard-language";
const VI = /[ăâđêôơưạảấầẩẫậắằẳẵặẹẻẽếềểễệỉịọỏốồổỗộớờởỡợụủứừửữựỳỵỷỹ]/i;

export const isVietnamese = (text) => VI.test(text || "");
export const languageLabel = (id) => (LANGUAGES.find((l) => l.id === id) || LANGUAGES[0]).label;

/** The last language picked on this device (the start screen's default). */
export function lastLanguage() {
  try { const v = localStorage.getItem(KEY); return LANGUAGES.some((l) => l.id === v) ? v : "en"; } catch { return "en"; }
}
export function rememberLanguage(id) {
  try { localStorage.setItem(KEY, id); } catch { /* private mode */ }
}

/** A dataset's dashboard language; dashboards saved before v1.4 have none: guessed from the titles. */
export function languageOf(ds) {
  if (LANGUAGES.some((l) => l.id === ds?.language)) return ds.language;
  const titles = [ds?.spec?.title, ...(ds?.spec?.charts || []).map((c) => c.title)].join(" ");
  return isVietnamese(titles) ? "vi" : "en";
}
