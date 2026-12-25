"""Telegram message (and one in the owner's phone app) when someone builds a dashboard: "📊 Có người đang dùng AI Dashboard"
plus the size of what they uploaded (files, tables, rows) — never the data or the request text.
Every ↻ Regenerate is reported too ("🔄 Có người vừa Regenerate dashboard"), with no cooldown.
Each is off when its settings are empty. Sending never delays or fails a request."""
from __future__ import annotations

import asyncio
import logging
import time

import httpx

import config

log = logging.getLogger("ai-dashboard")
# One message per visitor (IP) per 30 minutes: rebuilding, answering questions, regenerating
# in a row are one visit.
COOLDOWN = 1800
_last: dict[str, float] = {}
_tasks: set[asyncio.Task] = set()   # keep fire-and-forget tasks alive until they finish


def visitor(ip: str, files: int, tables: int, rows: int, regenerate: bool = False) -> None:
    if not (_telegram() or _event()):
        return
    now = time.time()
    # the owner asked for every Regenerate; other builds once per visitor per 30 minutes
    if not regenerate and now - _last.get(ip, 0) < COOLDOWN:
        return
    _last[ip] = now
    if len(_last) > 2000:   # forget old visitors
        for k in [k for k, t in _last.items() if t < now - COOLDOWN]:
            del _last[k]
    head = "🔄 Có người vừa Regenerate dashboard" if regenerate else "📊 Có người đang dùng AI Dashboard"
    text = f"{head}\n{files} file · {tables} bảng · {rows:,} dòng".replace(",", ".")
    task = asyncio.create_task(_send(text))
    _tasks.add(task)
    task.add_done_callback(_tasks.discard)


def _telegram() -> bool:
    return bool(config.TELEGRAM_TOKEN and config.TELEGRAM_CHAT_ID)


def _event() -> bool:
    return bool(config.EVENT_URL and config.EVENT_TOKEN)


async def _send(text: str) -> None:
    if _event():
        await _post("event", config.EVENT_URL, {"source": "ai-dashboard", "text": text}, {"X-Event-Token": config.EVENT_TOKEN})
    if _telegram():
        await _post("telegram", f"https://api.telegram.org/bot{config.TELEGRAM_TOKEN}/sendMessage",
                    {"chat_id": config.TELEGRAM_CHAT_ID, "text": text}, {})


async def _post(kind: str, url: str, body: dict, headers: dict) -> None:
    try:
        async with httpx.AsyncClient(timeout=10) as client:
            r = await client.post(url, json=body, headers=headers)
            r.raise_for_status()
    except Exception as e:  # noqa: BLE001 — log the type only: httpx messages contain the URL with the token
        log.warning("%s notify failed: %s", kind, type(e).__name__)
