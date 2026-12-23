// Thin client for the AI backend. Only sends each table's schema + stats + a few sample rows and
// the relationships between tables — never the full data.

const SAMPLE = 30;

function summary(model) {
  return {
    tables: model.tables.map((t) => ({
      name: t.name,
      columns: t.columns,
      stats: t.stats,
      sample: t.rows.slice(0, SAMPLE),
      row_count: t.rowCount,
      sources: t.sources || [],
    })),
    relationships: model.relationships || [],
  };
}

async function post(path, body) {
  const res = await fetch(`/api/ai-dashboard/${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    let detail = "";
    try { detail = (await res.json()).detail; } catch { /* not JSON */ }
    throw new Error(typeof detail === "string" && detail ? detail : "The AI request failed.");
  }
  return res.json();
}

/**
 * → { spec } or { questions: [{ id, question, options }] } (only when allowQuestions and the
 * request needs clarifying). answers: [{ question, answer }].
 */
export function generateDashboard(model, { request = "", answers = [], allowQuestions = true, language = "en", regenerate = false } = {}) {
  return post("generate", { ...summary(model), request, answers, allow_questions: allowQuestions, language, regenerate });
}

export function chatAboutData(model, message, currentSpec, history, request = "", language = "en") {
  return post("chat", { ...summary(model), message, current_spec: currentSpec, history, request, language }); // { reply, spec }
}

/**
 * The spec with its dashboard and chart titles in another language; same charts. Sends titles only
 * (and the AI-suggested request, if any, which follows the dashboard language too).
 * → { spec, request }
 */
export async function retitle(spec, language, request = "") {
  const charts = spec.charts.map((c) => c.title || "");
  const out = await post("titles", { language, title: spec.title || "", charts: request ? [...charts, request] : charts });
  return {
    spec: { ...spec, title: out.title, charts: spec.charts.map((c, i) => ({ ...c, title: out.charts[i] })) },
    request: request ? out.charts[charts.length] : "",
  };
}
