from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel, Field
from typing import List, Optional, Dict, Any
from datetime import date
from google import genai
from google.genai import types
from config import GEMINI_API_KEY, GEMINI_HTTP_OPTIONS, GEMINI_MODEL
import json
import re

import notify

client = genai.Client(api_key=GEMINI_API_KEY, http_options=GEMINI_HTTP_OPTIONS)
router = APIRouter()

# ── Models ─────────────────────────────────────────────────────────────────────
# The browser sends only a summary of each table (schema, stats, a few sample rows), never the data.

class TableInfo(BaseModel):
    name: str
    columns: List[Dict[str, Any]]            # [{name, type}]
    stats: Dict[str, Any] = {}               # per-column stats
    sample: List[Dict[str, Any]] = []        # a few sample rows
    row_count: int = 0
    sources: List[str] = []                  # file names stacked into this table

class Relationship(BaseModel):
    from_: Dict[str, str] = Field(alias="from")   # {table, column} on the many side
    to: Dict[str, str]                             # {table, column}, unique key

# Dashboard language (user's pick): the dashboard title and chart titles are written in it.
# The data — table/column names and values — is never translated.
LANGUAGES = {"en": "English", "vi": "Vietnamese"}

def _language(code: str) -> str:
    return LANGUAGES.get((code or "en").lower(), "English")

def _title_rule(code: str) -> str:
    name = _language(code)
    return (
        f"Write the dashboard title and every chart title in {name}, whatever the language of the "
        f"request or the data, so they read naturally in {name}: a column is named by its meaning in "
        f"{name} (\"Doanh thu\" → \"Revenue\" in English, \"Revenue\" → \"Doanh thu\" in Vietnamese); "
        f"never write refs, dots or brackets in a title. Data values named in a title (product, company, "
        f"file names, codes) stay as they are. Never translate the data itself: table names, column refs "
        f"(Table[Column]) and filter values in the spec stay exactly as they are in the data."
    )

class GenerateRequest(BaseModel):
    tables: List[TableInfo]
    relationships: List[Relationship] = []
    language: str = "en"                     # dashboard language (titles only)
    request: str = ""                        # what the user wants, in their own words
    answers: List[Dict[str, Any]] = []       # [{question, answer}] from the clarifying page
    allow_questions: bool = True             # false after the user answered once
    regenerate: bool = False                 # the user pressed ↻ Regenerate (always alerts the owner)

class ChatRequest(BaseModel):
    message: str
    tables: List[TableInfo]
    relationships: List[Relationship] = []
    language: str = "en"                     # dashboard language for titles of an updated spec
    request: str = ""
    current_spec: Optional[Dict[str, Any]] = None
    history: Optional[List[Dict[str, str]]] = None   # [{role, content}]

class TitlesRequest(BaseModel):
    language: str                            # target dashboard language
    title: str = ""
    charts: List[str] = []                   # chart titles, in order

# ── Dashboard spec contract (shared with the frontend: lib/model.js, aggregate.js, pbip.js) ──

SPEC_DOC = """
Dashboard spec = JSON object:
{
  "title": "<short dashboard title>",
  "filters": [ <filter>, ... ],   // apply to the WHOLE dashboard (may be empty)
  "links": [ <link>, ... ],       // optional: relationships missing from the list below
  "charts": [ <chart>, ... ]      // 10-14 items total (including KPIs)
}

link = { "from": "Table[Column]", "to": "OtherTable[KeyColumn]" }
  Add a link when two tables are clearly related but that relationship is NOT in the "Relationships"
  list (names in another language or style, e.g. Orders[Mã KH] → Customers[id]). "from" is the many
  side (a column repeating the key), "to" a column with one row per value. The app checks each link
  against the data and ignores wrong ones; charts may use a link you add.

Columns are written "Table[Column]", exactly as listed (e.g. "Orders[Order Date]").

chart = {
  "type": "kpi" | "bar" | "hbar" | "line" | "area" | "pie" | "donut" | "treemap" | "scatter" | "histogram" | "table",
  "title": "<chart title>",
  "x":      "Table[Column]",     // dimension (category/date for most; number for scatter/histogram)
  "y":      "Table[Column]",     // measure (numeric column); omit to count rows
  "agg":    "sum" | "avg" | "count" | "min" | "max",
  "table":  "<table name>",      // only when counting rows (no y): which table's rows to count
  "filters": [ <filter>, ... ],  // optional, this chart only
  "bins":   <int>,               // histogram only (default 20)
  "limit":  <int>,               // grouped charts: keep top-N groups (default 12)
  "sort":   "value_desc" | "value_asc" | "label_asc" | "label_desc"
                                 // grouped charts (bar/hbar/pie/donut/treemap/table): order of the groups
}

Choose "sort" for each grouped chart from what the request and the chart are about:
- rankings, "top/best/most" → "value_desc" (the limit keeps the N largest);
- "least/worst/slowest/bottom" → "value_asc" (the limit then keeps the N SMALLEST);
- periods (dates, months, quarters, years, files per month) or a natural order (sizes, levels, age
  groups, steps) → "label_asc" (oldest → newest / small → large), or "label_desc" for newest first;
- names to look up (alphabetical lists) → "label_asc".
Omit it for the default: date columns in time order, everything else largest first. Line/area charts
are always in x order; histograms in bin order.

filter = { "column": "Table[Column]", "from": <value>, "to": <value> }   // range, both ends included; either end may be omitted
       | { "column": "Table[Column]", "in": [<value>, ...] }              // keep only these values
Dates in filters are "YYYY-MM-DD". Values in "in" must be real values of that column (see the stats/samples).

Rules:
- Each chart aggregates ONE table: the table of y (or "table" when counting rows). x must be a column of
  that same table, or of a table it links to through the relationships listed (many → one, e.g. Orders →
  Customers lets you group Orders[Amount] by Customers[Region]). Never group by a column of a table that
  is not reachable that way.
- A filter only affects charts whose table is the filter's table or links to it (same direction).
- If the request needs data from two tables that are not linked yet (e.g. revenue per subsidiary, where
  revenue is in one table and the subsidiary in another), add the link in "links" and use it.
- "kpi": one headline number. Use y + agg (e.g. total revenue = sum of an amount column). No x.
- "bar": x = a category column, y = numeric measure with agg (or omit y to count rows). Best for short labels.
- "hbar": horizontal bar, better when category names are long.
- "line"/"area": x = a date column (or ordered category), y = numeric measure with agg. Trends over time.
- "pie": proportions of a whole (use when ≤6 groups). "donut": like pie with a hollow center.
- "treemap": composition/share when there are many groups.
- "scatter": x and y both numeric columns of the same table. Shows correlation.
- "histogram": x = a numeric column. Shows distribution.
- "table": x = a category column, y = numeric measure with agg → a small ranked table.
- A table with a "Source file" column was stacked from several files with the same columns (for example
  one file per month, branch or subsidiary): "Source file" says which file each row came from, and is a
  good dimension to compare them.
- Only use tables and columns that exist. VARY the chart types (mix bar/hbar, line/area, donut/pie/treemap).
- Be COMPREHENSIVE: 4-5 KPIs and 7-10 charts (10-14 items total), from many angles: totals, a breakdown
  for each important category, trends over dates, distributions, correlations, top-N rankings.
"""

QUESTION_DOC = """
If (and only if) the user's request is ambiguous in a way that would change the dashboard, you may ask
instead of guessing. Then return:
{ "questions": [ { "id": "q1", "question": "<question>", "options": ["<option>", "<option>", ...] }, ... ] }
- 1 to 3 questions, each with 2 to 5 options the user just clicks. No question that needs typed text.
- Options must be concrete and self-contained, using the real data: actual date ranges ("01/08/2025 – 31/12/2025"),
  actual column names and values. Put the most likely option first.
- Typical reasons to ask: a relative period ("last 5 months") when the latest date in the data is far from
  today (offer both: counted back from the latest date in the data, and from today, with their exact ranges);
  a term that could mean several columns (which column is "revenue"?); a group that could be several
  columns or tables (what is a "subsidiary" here?).
- Write the questions and options in the SAME LANGUAGE as the user's request.
Do not ask when the request is clear enough, when there is no request, or about things that do not
change the dashboard. Otherwise return { "spec": <dashboard spec> }.
"""

def _rels(relationships):
    return [{"from": r.from_, "to": r.to} for r in relationships]

def _build_data_context(tables, relationships, request="", answers=None):
    per_table = 6000 // max(1, len(tables))
    sample_rows = 30 if len(tables) == 1 else 12
    parts = [f"Today is {date.today().isoformat()}.\n"]
    for t in tables:
        cols = "\n".join(f"  - {c['name']} ({c['type']})" for c in t.columns)
        src = f" (stacked from {len(t.sources)} files: {', '.join(t.sources[:12])})" if len(t.sources) > 1 else (f" (from {t.sources[0]})" if t.sources else "")
        parts.append(
            f"TABLE {t.name}{src}: {t.row_count} rows\n"
            f"Columns:\n{cols}\n"
            f"Stats (JSON): {json.dumps(t.stats, ensure_ascii=False, default=str)[:per_table]}\n"
            f"Sample rows (JSON): {json.dumps(t.sample[:sample_rows], ensure_ascii=False, default=str)[:per_table]}\n"
        )
    rels = _rels(relationships)
    parts.append("Relationships (many → one): " + ("; ".join(f"{r['from']['table']}[{r['from']['column']}] → {r['to']['table']}[{r['to']['column']}]" for r in rels) if rels else "none"))
    if request.strip():
        parts.append(f"\n=== USER'S REQUEST ===\n{request.strip()}")
    if answers:
        qa = "\n".join(f"- {a.get('question', '')} → {a.get('answer', '')}" for a in answers)
        parts.append(f"\n=== USER'S ANSWERS TO YOUR QUESTIONS ===\n{qa}")
    return "\n".join(parts)

def _extract_json(text: str):
    raw = re.sub(r"^```(?:json)?\s*", "", text.strip()).rstrip("` \n")
    return json.loads(raw)

# ── Routes ─────────────────────────────────────────────────────────────────────

@router.get("/api/ai-dashboard/health")
async def health():
    return {"status": "ok", "service": "ai-dashboard"}

@router.post("/api/ai-dashboard/generate")
async def generate(req: GenerateRequest, request: Request):
    """Design a dashboard from the tables' summaries and the user's request.
    Returns {"spec": ...}, or {"questions": [...]} when the request needs clarifying first."""
    if not req.tables:
        raise HTTPException(status_code=422, detail="No data.")
    # nginx sets X-Real-IP; uvicorn listens on 127.0.0.1 only, so the header can be trusted
    ip = request.headers.get("x-real-ip") or (request.client.host if request.client else "?")
    notify.visitor(ip, files=sum(max(1, len(t.sources)) for t in req.tables), tables=len(req.tables),
                   rows=sum(t.row_count for t in req.tables), regenerate=req.regenerate)
    has_request = bool(req.request.strip())
    ask = req.allow_questions and has_request and not req.answers
    lang = _title_rule(req.language)
    focus = (
        "Build the dashboard around the user's request: its charts, KPIs and filters must answer it first "
        "(use dashboard filters for a period or a subset it names), then add related views. "
        if has_request else
        # No request: the AI sets one from the data, then builds the dashboard around it.
        "The user gave no request: first decide what the most useful dashboard for this data is, and write "
        f"it as ONE request sentence in {_language(req.language)}, as if the user had asked for it (what to "
        "show and how to break it down, e.g. \"Monthly revenue by region and the best-selling products\"); "
        "name columns by their meaning, without refs or brackets. Then build the dashboard around it. "
    )
    prompt = (
        "You are a data analyst. Design an insightful dashboard for the data below. "
        f"{focus}{lang}\n"
        "Return ONLY valid JSON, no other text.\n"
        + (QUESTION_DOC if ask else
           'Return { "spec": <dashboard spec> }. Do not ask questions.\n' if has_request else
           'Return { "request": "<the request sentence>", "spec": <dashboard spec> }. Do not ask questions.\n')
        + f"\n{SPEC_DOC}\n\n=== DATA ===\n{_build_data_context(req.tables, req.relationships, req.request, req.answers)}"
    )
    try:
        resp = client.models.generate_content(
            model=GEMINI_MODEL,
            contents=[types.Content(role="user", parts=[types.Part(text=prompt)])],
            config=types.GenerateContentConfig(temperature=0.3, max_output_tokens=8192),
        )
        out = _extract_json(resp.text)
    except Exception as e:
        print(f"generate error: {e}")
        raise HTTPException(status_code=500, detail="Couldn't generate the dashboard. Please try again.")

    questions = out.get("questions") if isinstance(out, dict) else None
    if ask and isinstance(questions, list) and questions:
        clean = []
        for i, q in enumerate(questions[:3]):
            opts = [str(o) for o in (q.get("options") or []) if str(o).strip()][:5]
            if q.get("question") and len(opts) >= 2:
                clean.append({"id": str(q.get("id") or f"q{i + 1}"), "question": str(q["question"]), "options": opts})
        if clean:
            return {"questions": clean}
    spec = out.get("spec") if isinstance(out, dict) and "spec" in out else out
    if not isinstance(spec, dict) or not spec.get("charts"):
        raise HTTPException(status_code=500, detail="Couldn't generate the dashboard. Please try again.")
    suggested = out.get("request") if isinstance(out, dict) and not has_request else None
    if isinstance(suggested, str) and suggested.strip():
        return {"spec": spec, "request": suggested.strip()[:300]}
    return {"spec": spec}

@router.post("/api/ai-dashboard/chat")
async def chat(req: ChatRequest):
    """Answer questions about the data. May also return an updated dashboard spec
    when the user asks to change/add/remove charts."""
    system = (
        "You are an AI data analyst assistant for a dashboard tool. You help the user understand "
        "their data and adjust the dashboard. Reply in the same language as the user's message.\n\n"
        "You can SEE: each table's column schema, per-column statistics, a sample of rows and the relationships "
        "between tables, but NOT the full data. For exact aggregate numbers, reason from the provided stats; "
        "if a precise figure isn't available, say so plainly.\n\n"
        "When the user asks to change the dashboard (add/remove/modify a chart, change chart type, group differently, "
        "filter, sort, etc.), return an UPDATED full dashboard spec.\n\n"
        "ALWAYS respond with ONLY valid JSON, no other text:\n"
        '{ "reply": "<your conversational answer>", "spec": <updated dashboard spec> | null }\n'
        "Set \"spec\" to null when the user is only asking for information (not changing the dashboard).\n"
        f"In an updated spec: {_title_rule(req.language)}\n\n"
        f"Dashboard spec format:\n{SPEC_DOC}"
    )
    data_ctx = _build_data_context(req.tables, req.relationships, req.request)
    if req.current_spec:
        data_ctx += f"\n\nCurrent dashboard spec:\n{json.dumps(req.current_spec, ensure_ascii=False)[:5000]}"

    contents = []
    for m in (req.history or [])[-8:]:
        role = "model" if m.get("role") == "assistant" else "user"
        contents.append(types.Content(role=role, parts=[types.Part(text=m.get("content", ""))]))
    contents.append(types.Content(role="user", parts=[types.Part(text=f"{data_ctx}\n\n=== USER MESSAGE ===\n{req.message}")]))

    try:
        resp = client.models.generate_content(
            model=GEMINI_MODEL,
            contents=contents,
            config=types.GenerateContentConfig(system_instruction=system, temperature=0.4),
        )
        result = _extract_json(resp.text)
        return {"reply": result.get("reply", ""), "spec": result.get("spec")}
    except Exception as e:
        print(f"chat error: {e}")
        return {"reply": "Something went wrong. Please try again.", "spec": None}

@router.post("/api/ai-dashboard/titles")
async def titles(req: TitlesRequest):
    """Rewrite a dashboard's title and chart titles in another dashboard language, keeping the
    charts. Column names and data values inside the titles stay as they are."""
    name = _language(req.language)
    items = [req.title] + list(req.charts)
    prompt = (
        f"Translate these dashboard titles into {name}. Keep the meaning and keep them short. "
        "Data values (e.g. product, company or file names, codes, dates) stay "
        "exactly as written; words that name what a column measures or groups by are translated like "
        "any other word. A title already in " + name + " stays as it is.\n"
        'Return ONLY valid JSON: { "titles": [<string>, ...] } with exactly '
        f"{len(items)} items, in the same order.\n\n" + json.dumps(items, ensure_ascii=False)
    )
    try:
        resp = client.models.generate_content(
            model=GEMINI_MODEL,
            contents=[types.Content(role="user", parts=[types.Part(text=prompt)])],
            config=types.GenerateContentConfig(temperature=0.2),
        )
        out = _extract_json(resp.text).get("titles")
    except Exception as e:
        print(f"titles error: {e}")
        out = None
    if not isinstance(out, list) or len(out) != len(items) or not all(isinstance(t, str) and t.strip() for t in out):
        raise HTTPException(status_code=500, detail="Couldn't change the dashboard language. Please try again.")
    return {"title": out[0].strip(), "charts": [t.strip() for t in out[1:]]}

