"""Telegram message to the owner when someone builds a dashboard: "📊 Có người đang dùng AI Dashboard"
plus the size of what they uploaded (files, tables, rows) — never the data or the request text.
Off when TELEGRAM_TOKEN or TELEGRAM_CHAT_ID is empty. Sending never delays or fails a request."""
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


def visitor(ip: str, files: int, tables: int, rows: int) -> None:
    if not (config.TELEGRAM_TOKEN and config.TELEGRAM_CHAT_ID):
        return
    now = time.time()
    if now - _last.get(ip, 0) < COOLDOWN:
        return
    _last[ip] = now
    if len(_last) > 2000:   # forget old visitors
        for k in [k for k, t in _last.items() if t < now - COOLDOWN]:
            del _last[k]
    text = f"📊 Có người đang dùng AI Dashboard\n{files} file · {tables} bảng · {rows:,} dòng".replace(",", ".")
    task = asyncio.create_task(_send(text))
    _tasks.add(task)
    task.add_done_callback(_tasks.discard)


async def _send(text: str) -> None:
    try:
        async with httpx.AsyncClient(timeout=10) as client:
            r = await client.post(f"https://api.telegram.org/bot{config.TELEGRAM_TOKEN}/sendMessage",
                                  json={"chat_id": config.TELEGRAM_CHAT_ID, "text": text})
            r.raise_for_status()
    except Exception as e:  # noqa: BLE001 — log the type only: httpx messages contain the URL with the token
        log.warning("telegram notify failed: %s", type(e).__name__)
