# AI Dashboard

Upload an Excel or CSV file and get an AI-generated, interactive dashboard — with a
chatbot that answers questions about your data and edits the charts on request. Files
are parsed entirely in the browser, so your data never leaves your device.

🔗 **Live:** [tienmai.space/projects/ai-dashboard](https://tienmai.space/projects/ai-dashboard)

---

## What it does

1. **Upload** an Excel/CSV file — parsed entirely in the browser via a Web Worker
   (PapaParse / SheetJS), so large files (100k+ rows) don't freeze the UI and the
   raw data never leaves the device.
2. **Auto schema + stats** — column types (number/date/category/text) and per-column
   statistics computed client-side.
3. **AI dashboard** — schema + stats + a 30-row sample are sent to Gemini, which
   returns a dashboard spec (which charts, which columns, how to aggregate). The
   frontend aggregates the full dataset client-side and renders with Recharts.
4. **Chatbot** (bottom-right) — answers questions about the data and can modify the
   dashboard on request (AI returns an updated spec applied live).
5. **Saved dashboards** — datasets + specs persist in IndexedDB (client-side only,
   0 bytes on the VPS). Reopen or delete from the start screen.
6. **Download for Power BI** — the "↓ Power BI" button builds a Power BI Project
   (`.pbip`, zipped) of the dashboard on the page, in the browser. See
   [Power BI export](#power-bi-export).

> Privacy/cost by design: the VPS stores no uploaded data and the AI only ever
> receives a compact summary (schema + stats + small sample), never the full rows.

---

## Tech Stack

| Layer | Tool |
|-------|------|
| Backend | Python / FastAPI · Uvicorn (port **8002**) · google-genai (Gemini `gemini-3.6-flash`) |
| Frontend | React 19 + Vite (base `/projects/ai-dashboard/`) |
| Parsing | PapaParse (CSV) + SheetJS/xlsx (Excel) in a Web Worker |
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
        ├── App.jsx          # Upload → schema → AI dashboard → preview; saved list
        ├── index.css        # Dark theme CSS vars + fonts
        ├── components/
        │   ├── Charts.jsx       # Recharts renderer (kpi/bar/hbar/line/area/
        │   │                    # pie/donut/treemap/scatter/histogram/table)
        │   ├── ChatPopup.jsx    # Bottom-right chatbot (Q&A + live chart edits)
        │   └── ExportPbip.jsx   # "Download for Power BI" dialog
        └── lib/
            ├── parse.js         # Promise wrapper around the parse worker
            ├── parse.worker.js  # CSV/Excel parsing off the main thread
            ├── analyze.js       # Column type inference + per-column stats
            ├── look.js          # Shared colours, font, grid, value labels, date/bin rules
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
| POST | `/api/ai-dashboard/generate` | schema+stats+sample → dashboard spec |
| POST | `/api/ai-dashboard/chat` | Q&A about the data; may return an updated spec |

All routes are namespaced under `/api/ai-dashboard/` so Nginx can route this
project's API to port 8002 without clashing with other projects on the domain.
The backend is a thin Gemini proxy — it never receives or stores raw data.

### Dashboard spec (shared contract between AI and the renderer)

```json
{ "title": "...", "charts": [
  { "type": "kpi|bar|hbar|line|area|pie|donut|treemap|scatter|histogram|table",
    "title": "...", "x": "<col>", "y": "<col>", "agg": "sum|avg|count|min|max",
    "limit": 12, "bins": 20 }
]}
```

The AI generates a comprehensive dashboard (4-5 KPIs + 7-10 varied charts) and the
chatbot can return an updated spec to edit it live. Every type has a Power BI twin;
`radial` was dropped in v1.2.0 (Power BI has none) and old saved specs show it as `hbar`.

---

## Power BI export

The web dashboard and the downloaded project are built from the same rules (`lib/look.js`),
so what the page shows is what Power BI shows: the same charts, numbers, layout and colours.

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
  visual filter), grouped charts keep the top N groups by value (a Top N visual filter, only
  when there are more groups), dates group by day and show as `yyyy-mm-dd` (Auto date/time
  is off), histogram bins are labelled by their start, rounded alike, empty bins not shown.
- **Layout:** one page 1280 px wide, KPI cards in one row, then charts in 3 columns; the
  page grows with the number of charts (Fit to width).
- **Theme:** `StaticResources/RegisteredResources/AIDashboardTheme.json` carries the page
  colours (dark, orange accent), series colours in the web's order, and Segoe UI.
- **Data, the user's choice:**
  - *inside the project*: the cleaned rows, deflate-compressed + base64 in the M query
    (`Binary.Decompress(..., Compression.Deflate)` + `Json.Document`), like Power BI's
    "Enter data". Heavy above ~50k rows, so the dialog suggests the CSV option then;
  - *separate `data.csv`*: the M query reads it from the `DataFile` parameter, which the
    user points to the file once (steps in the zip's `README.txt`).
- **What differs:** Power BI's tooltips and axis ticks, cross-filtering on click (web: none),
  and line/area date axes are continuous in Power BI (gaps between dates show as distance).
- Needs Power BI Desktop (Windows). After opening, Refresh loads the data.

Requires `GEMINI_API_KEY` in `.env` (reuses the tienmai-space key). Model is set via
`GEMINI_MODEL` (default `gemini-3.6-flash`). Optional `GEMINI_BASE_URL` / `GEMINI_RELAY_TOKEN` send the calls
through a relay (see below); empty = call Google directly.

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
