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
GEMINI_MODEL = os.getenv("GEMINI_MODEL", "gemini-3.6-flash")
