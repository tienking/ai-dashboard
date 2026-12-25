from dotenv import load_dotenv
import os

load_dotenv()

GEMINI_API_KEY = os.getenv("GEMINI_API_KEY")

# Optional relay for Gemini calls (Cloudflare Worker "gemini-relay"): Google refuses the VPS IP
# ("User location is not supported"). Empty GEMINI_BASE_URL = call Google directly.
GEMINI_BASE_URL = os.getenv("GEMINI_BASE_URL") or ""
GEMINI_RELAY_TOKEN = os.getenv("GEMINI_RELAY_TOKEN") or ""
GEMINI_HTTP_OPTIONS = ({"base_url": GEMINI_BASE_URL, "headers": {"x-relay-token": GEMINI_RELAY_TOKEN}}
                       if GEMINI_BASE_URL else None)
GEMINI_MODEL = os.getenv("GEMINI_MODEL", "gemini-3.7-flash")

# Telegram message to the owner when someone builds a dashboard (notify.py). Empty = off.
TELEGRAM_TOKEN = os.getenv("TELEGRAM_TOKEN", "")
TELEGRAM_CHAT_ID = os.getenv("TELEGRAM_CHAT_ID", "")
# The same message in the owner's phone app (a service on this server). Empty = off.
EVENT_URL = os.getenv("EVENT_URL", "")
EVENT_TOKEN = os.getenv("EVENT_TOKEN", "")
