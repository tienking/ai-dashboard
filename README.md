# AI Dashboard

Upload one or more data files (CSV, Excel, JSON…), say what you want to see, and get an
AI-generated, interactive dashboard — with a chatbot that answers questions about your data
and edits the charts on request. Files are parsed entirely in the browser, so your data
never leaves your device.

🔗 **Live:** [tienmai.space/projects/ai-dashboard](https://tienmai.space/projects/ai-dashboard)

---

## What it does

1. **Upload several files at once** — `.csv` `.tsv` `.txt` `.xlsx` `.xlsm` `.xls` `.json`
   `.jsonl` `.ndjson`, mixed freely. Parsed in the browser via a Web Worker (PapaParse /
   SheetJS), so large files don't freeze the UI and the raw data never leaves the device.
   Every non-empty Excel sheet counts as a part; JSON may be an array, an object holding a
   record array, or JSON Lines (nested objects become `a.b` columns).
2. **Automatic data model** (`lib/combine.js`) — parts with the same columns are stacked
   into one table with a `Source file` column (the part of the file name that differs,
   e.g. `2025-06`); different columns stay separate tables, linked like Power BI
   relationships (many → one) when a column's values are found in another table's unique
   key — by name (`customer_id` → `customers[id]`, `Mã KH` → `id`) or, with stricter checks,
   by values alone. A key must pass Power BI's rules: no blank rows and no value twice, compared
   case-insensitively as Power BI does; long texts (reviews, comments) are never keys. Links
   match case-insensitively on the web too, so the numbers agree with Power BI. Column types and stats are computed client-side.
3. **Your request** (optional, any language) — e.g. *"Revenue over the last 5 months per
   subsidiary"*. If it can be read several ways ("last 5 months" of the data, or up to
   today?), the AI first asks 1–3 questions **with ready answers to click** (A / B / C, no
   typing), in the request's language; "Skip" lets the AI decide. The request and answers
   are shown above the dashboard; ✎ Edit → Rebuild changes them. **Left empty**, the AI sets
   a request from the data (one sentence, in the dashboard language), builds around it and
   shows it marked "✦ suggested by AI from your data"; ↻ Regenerate keeps it, ✎ Edit replaces it.
4. **Dashboard language** (dropdown: English / Vietnamese, the last pick is remembered) —
   the language of the dashboard title and chart titles, whatever the request's language.
   The data is never translated: axes, values, table headers and filters show it as it is
   in the files. Changing it on a finished dashboard rewrites only the titles (only the
   titles go to the AI); the charts stay the same.
   **Dashboard colours** (dropdown, 10 dark + 10 light themes, the last pick is remembered) —
   page, card, text and 8 series colours; changing them is instant (no AI) and the Power BI
   download uses the same theme. Every palette passed a colour check against its own card:
   lightness band, chroma, colour-blind and normal-vision separation of neighbouring colours,
   ≥ 3:1 contrast.
5. **AI dashboard** — per table: schema + stats + a 30-row sample, plus the links, the
   request and today's date go to Gemini, which returns a dashboard spec (charts, columns,
   aggregations, filters; titles in the dashboard language). It may also propose a link the
   app missed; the app takes it only if the data agrees. The frontend checks the spec
   against the model (charts that don't fit are left out, with a note), aggregates the full
   data client-side and renders with Recharts.
6. **Chatbot** (bottom-right) — answers questions about the data and can modify the
   dashboard on request (AI returns an updated spec applied live).
7. **Saved dashboards** — datasets + specs persist in IndexedDB (client-side only,
   0 bytes on the VPS). Reopen or delete from the start screen.
8. **Download for Power BI** — the "↓ Power BI" button builds a Power BI Project
   (`.pbip`, zipped) of the dashboard on the page, in the browser. See
   [Power BI export](#power-bi-export).

> Privacy/cost by design: the VPS stores no uploaded data and the AI only ever
> receives a compact summary (schema + stats + small sample per table), never the full rows.

---

## Tech Stack

| Layer | Tool |
|-------|------|
| Backend | Python / FastAPI · Uvicorn (port **8002**) · google-genai (Gemini `gemini-3.7-flash`) |
| Frontend | React 19 + Vite (base `/projects/ai-dashboard/`) |
| Parsing | PapaParse (CSV/TSV) + SheetJS/xlsx (Excel) + JSON/JSON Lines in a Web Worker |
| Charts | Recharts · client-side aggregation engine |
| Storage | IndexedDB (`idb`) — datasets + specs, client-side only |
| Export | Power BI Project (PBIR report + TMDL model), zipped with `fflate` in the browser |
| Fonts | Inter (app) · Segoe UI (dashboard, as in Power BI) · JetBrains Mono (labels) |
| Hosting | Hostinger VPS (shared), Nginx, systemd, GitLab CI/CD |

---

## Project Structure

```
ai-dashboard/
├── main.py                  # FastAPI entry point
├── api.py                   # Routes (namespaced /api/ai-dashboard/*)
├── config.py                # Env loader
├── notify.py                # Telegram alert to the owner when someone builds a dashboard
├── requirements.txt
├── .env.example
├── .gitlab-ci.yml           # CI/CD (deploy on push to main)
├── deploy/
│   ├── ai-dashboard.service # systemd unit (port 8002)
│   └── nginx-snippet.conf   # Nginx location blocks
└── frontend/
    ├── index.html
    ├── vite.config.js       # base "/projects/ai-dashboard/", proxy → 8002
    ├── public/
    │   └── favicon.svg      # 📊 chart icon
    └── src/
        ├── main.jsx
        ├── App.jsx          # Files + request → model → (questions) → dashboard; saved list
        ├── index.css        # Dark theme CSS vars + fonts
        ├── components/
        │   ├── Charts.jsx       # Recharts renderer (kpi/bar/hbar/line/area/
        │   │                    # pie/donut/treemap/scatter/histogram/table)
        │   ├── ChatPopup.jsx    # Bottom-right chatbot (Q&A + live chart edits)
        │   ├── Questions.jsx    # The AI's clarifying questions, answers to click
        │   └── ExportPbip.jsx   # "Download for Power BI" dialog
        └── lib/
            ├── parse.js         # Promise wrapper around the parse worker
            ├── parse.worker.js  # CSV/Excel/JSON parsing off the main thread → parts
            ├── analyze.js       # Column type inference + per-column stats
            ├── combine.js       # Parts → tables (stacked or separate) + relationships
            ├── model.js         # Table[Column] refs, links, filters; checks a spec
            ├── look.js          # Shared font, grid, value labels, sort, date/bin rules
            ├── themes.js        # The 20 dashboard colour themes (web + Power BI theme)
            ├── aggregate.js     # Spec → aggregated chart data (client-side)
            ├── pbip.js          # Spec + data → zipped Power BI project
            ├── db.js            # IndexedDB save/list/get/delete
            └── ai.js            # API client (sends only schema+stats+sample)
```

---

## Local Development

```bash
# Backend
python -m venv ai-dashboard-venv
source ai-dashboard-venv/bin/activate    # Windows: ai-dashboard-venv\Scripts\activate
pip install -r requirements.txt
cp .env.example .env                      # set GEMINI_API_KEY
uvicorn main:app --port 8002

# Frontend (separate terminal)
cd frontend
npm install
npm run dev                              # proxies /api/ to http://127.0.0.1:8002
```

---

## API

| Method | Path | Description |
|--------|------|-------------|
| GET | `/api/ai-dashboard/health` | Health check → `{status, service}` |
| POST | `/api/ai-dashboard/generate` | tables (schema+stats+sample) + links + request/answers → `{spec}` (+ `request` the AI set when none was given) or `{questions}` |
| POST | `/api/ai-dashboard/chat` | Q&A about the data; may return an updated spec |
| POST | `/api/ai-dashboard/titles` | titles + language → the same titles in that language |

`generate` and `chat` take `language` (`en` / `vi`): the dashboard language of the titles.

All routes are namespaced under `/api/ai-dashboard/` so Nginx can route this
project's API to port 8002 without clashing with other projects on the domain.
The backend is a thin Gemini proxy — it never receives or stores raw data.

### Dashboard spec (shared contract between AI and the renderer)

```json
{ "title": "...",
  "filters": [ { "column": "Sales[Order Date]", "from": "2025-04-01", "to": "2025-08-31" } ],
  "links":   [ { "from": "Orders[Mã KH]", "to": "Customers[id]" } ],
  "charts": [
  { "type": "kpi|bar|hbar|line|area|pie|donut|treemap|scatter|histogram|table",
    "title": "...", "x": "Customers[Region]", "y": "Sales[Amount]",
    "agg": "sum|avg|count|min|max", "table": "Sales", "limit": 12, "bins": 20,
    "sort": "value_desc|value_asc|label_asc|label_desc",
    "filters": [ { "column": "Customers[Company]", "in": ["A", "B"] } ] }
]}
```

- Columns are written `Table[Column]`. A chart's values come from y's table (or `table` when
  counting); x may be in that table or in one it reaches through many → one links.
- `filters` at the top apply to the whole dashboard (shown as chips under the title);
  a chart's own `filters` apply to it alone (⏷ next to its title). A filter is a range
  (`from` / `to`, numbers or dates) or a list (`in`). As in Power BI, a filter only affects
  charts whose table is the filter's table or links to it.
- `sort` (grouped charts) is chosen by the AI from the request: rankings largest first,
  "least / worst" smallest first (`value_asc`: the limit then keeps the N smallest), periods
  and natural orders by label (oldest → newest), name lists A→Z. Omitted: date columns in
  time order, everything else largest first. Line/area follow x, histograms their bins.
- `links` (optional) are relationships the AI proposes; they join the model only when the
  key is unique and ≥ 80 % of the values are found in it, and never form a loop.

The AI generates a comprehensive dashboard (4-5 KPIs + 7-10 varied charts) and the
chatbot can return an updated spec to edit it live. Every type has a Power BI twin;
`radial` was dropped in v1.2.0 (Power BI has none) and old saved specs show it as `hbar`.

---

## Power BI export

The web dashboard and the downloaded project are built from the same rules (`lib/look.js`,
`lib/model.js`), so what the page shows is what Power BI shows: the same charts, numbers,
layout and colours.

- **Model:** one table per web table (each with a hidden unique `Row` index), the links as
  relationships (many → one, single direction), key columns as text on both sides.
- **Filters:** dashboard filters become page filters, chart filters visual filters (range
  = Advanced filter `>=` / `<=`, list = Basic filter).

| Web chart | Power BI visual | Fields |
|-----------|-----------------|--------|
| kpi | Card (`cardVisual`) | Data = value |
| bar / hbar | Clustered column / bar | Category = x, Y = value |
| line / area | Line / Area | Category = x, Y = value |
| pie / donut | Pie / Donut (legend on top, no labels) | Category = x, Y = value |
| treemap | Treemap | Group = x, Values = value |
| table | Table (`tableEx`) | x + value |
| scatter | Scatter, one point per row | Details = hidden `Row`, X / Y = Sum |
| histogram | Clustered column on a `<x> (bins)` calculated column | Y = count |

- **Values** are aggregations of a column, named like Power BI names them: `Sum of x`,
  `Average of x`, `Min of x`, `Max of x`; `count` is `Count of rows` (count of the hidden
  `Row` index column).
- **Same rules on both sides:** rows with a blank category are left out (a "not blank"
  visual filter), grouped charts keep the top N groups by value (a Top N visual filter; bottom N
  for `value_asc`) and are ordered by `sort` (the visual's sort definition), dates group by day and show as `yyyy-mm-dd` (Auto date/time
  is off), histogram bins are labelled by their start, rounded alike, empty bins not shown.
- **Layout:** one page 1280 px wide, KPI cards in one row, then charts in 3 columns; the
  page grows with the number of charts (Fit to width).
- **Theme:** `StaticResources/RegisteredResources/AIDashboardTheme.json` carries the chosen
  dashboard theme (`lib/themes.js`): page and card colours, series colours in the web's order,
  and Segoe UI.
- **Data, the user's choice:**
  - *inside the project*: the cleaned rows, deflate-compressed + base64 in the M query
    (`Binary.Decompress(..., Compression.Deflate)` + `Json.Document`), like Power BI's
    "Enter data". Heavy above ~50k rows, so the dialog suggests the CSV option then;
  - *separate CSV files* (`data/<table>.csv`): the M queries read them from the
    `DataFolder` parameter, which the user points to the folder once (steps in the zip's
    `README.txt`).
- **What differs:** Power BI's tooltips and axis ticks, cross-filtering on click (web: none),
  and line/area date axes are continuous in Power BI (gaps between dates show as distance).
- Needs Power BI Desktop (Windows). After opening, Refresh loads the data.

Requires `GEMINI_API_KEY` in `.env` (reuses the tienmai-space key). Model is set via
`GEMINI_MODEL` (default `gemini-3.7-flash`). Optional `GEMINI_BASE_URL` / `GEMINI_RELAY_TOKEN` send the calls
through a relay (see below); empty = call Google directly.

**Owner alert.** When someone builds a dashboard, the owner gets a Telegram message
"📊 Có người đang dùng AI Dashboard" with only the size of the upload (files · tables · rows) —
never the data or the request. One message per visitor (IP) per 30 minutes, except
↻ Regenerate, which is reported every time ("🔄 Có người vừa Regenerate dashboard"); sending never
delays or fails a request. Set `TELEGRAM_TOKEN` / `TELEGRAM_CHAT_ID` in `.env`; empty = off.
The same message goes to the owner's phone app when `EVENT_URL` / `EVENT_TOKEN` are set.

**Gemini relay.** Google refuses Gemini calls from the Racknerd VPS IP ("User location is not supported"), so on the VPS all Gemini calls go through a Cloudflare Worker relay (its URL is `GEMINI_BASE_URL`). It forwards `/v1beta/...` to `generativelanguage.googleapis.com` only when the `x-relay-token` header matches its `RELAY_TOKEN` secret; the Gemini key still travels as usual. Leave `GEMINI_BASE_URL` empty to call Google directly (local development).

---

## Deployment

> **Which version is live?** The UI shows `v<x.y.z>` in the bottom-left corner of every page — the `version` from `frontend/package.json`, bumped on every code change. After the CI pipeline finishes it should match `package.json` on `main` — if not, the deploy didn't run or the build failed.

Auto-deploy via GitLab CI/CD on push to `main`. On the VPS:

```bash
# /usr/local/bin/deploy-ai-dashboard.sh
cd /root/projects/ai-dashboard
git pull origin main
source ai-dashboard-venv/bin/activate
pip install -r requirements.txt --quiet
cd frontend && npm install --silent && npm run build && cd ..
systemctl restart ai-dashboard
```

Add the blocks from `deploy/nginx-snippet.conf` to the tienmai Nginx server block.

The service (`deploy/ai-dashboard.service`) runs as its own system user `ai-dashboard`, not root; it reads only its `.env` and writes no files. One-time setup:

```bash
useradd --system --no-create-home --home-dir /nonexistent --shell /usr/sbin/nologin ai-dashboard
chown root:ai-dashboard /root/projects/ai-dashboard/.env && chmod 640 /root/projects/ai-dashboard/.env
cp deploy/ai-dashboard.service /etc/systemd/system/ && systemctl daemon-reload && systemctl enable --now ai-dashboard
```
