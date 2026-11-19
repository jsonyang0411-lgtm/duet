# sample_site — 达人选样品网站

A small public website where a creator picks the sample hats she wants and
leaves her shipping details. Python standard library only (3.9+), one process,
one SQLite file, plain WSGI. Deploying it: see **DEPLOY.md** (Chinese, for
whoever runs the server).

## Files

| File | What |
|---|---|
| `app.py` | WSGI app (`create_app(Config)`), creator pages, admin API, threaded stdlib server (`python3 app.py`) |
| `wsgi.py` | `application` for gunicorn / waitress (optional) |
| `config.py` | `Config` and `Config.from_env()` (`SAMPLE_SITE_*` variables) |
| `store.py` | SQLite (WAL, one locked connection, `BEGIN IMMEDIATE` writes) |
| `catalog.py` | catalogue validation (a style's optional extra pictures `images`, at most 8; its optional number on the 货盘 picture `no`, 1–999, one style each, and `group`, ≤ 12 characters, e.g. 上新), sku index, picture sniffing |
| `forms.py` | form checks, the 34 provinces, phone normalising, masking |
| `pages.py` | server-rendered HTML; every creator text is in `TEXT` (and `MSG` of `site.js`); the hooks tests and agents use are listed at its top |
| `security.py` | rate limiter, token hashing, signed form nonces, log-safe paths |
| `static/` | `site.css`, `boot.js`, `site.js` (ES5, optional: the form works without it). With it: colours are ticks (several at once), one size per style, one 「选这顶」 adds a hat per ticked colour; a style's pictures swipe (CSS scroll snapping, also without JS), a tap / Enter / → shows the next one (wrapping), ← the one before, colour chips show theirs; a thin strip under every picture has dots (tappable) or 「3/10」 for more than 8 (`pages.DOTS_MAX`); state is `aria-pressed` |
| `static/huopan.css`, `static/huopan.js` | only on the pick page of a catalogue with 货盘 numbers (every other page is byte for byte as before): 「货盘 05」 above each name, a heading per group, and a search / jump box (ES5, `hidden` without JS): a number (5, 05, 货盘5, 第 25 款, several: 5 7 12) shows those styles, other words the styles whose label and name hold them all; it only hides cards, picks stay |
| `tools/make_screenshots.py` | screenshots of every creator page with a fake catalogue, also a form error, no JS, 1280 px, an empty catalogue and a style's portrait picture (dev only; the way to review a page change) |
| `Dockerfile`, `docker-compose.example.yml`, `Caddyfile.example`, `site.env.example` | deployment |

## Run locally

```bash
cd sample_site
python3 -c "import secrets; print(secrets.token_urlsafe(32))" > /tmp/token && chmod 600 /tmp/token
SAMPLE_SITE_ADMIN_TOKEN_FILE=/tmp/token python3 app.py
```

In-process (tests):

```python
from sample_site.app import create_app
from sample_site.config import Config
app = create_app(Config(admin_token="any-32+-char-token-with-8+-distinct-chars", db_path="/tmp/t/site.db"))
```

Tests: `tests/test_sample_site.py` (WSGI in-process, plus the script on the
system Python) and `tests/test_sample_site_flow.py` (Playwright, phone viewport).

## Admin API (`Authorization: Bearer <token>`, JSON)

| Call | Does |
|---|---|
| `GET /admin/api/status` | catalogue version, active links, submission counts (`time` = server clock) |
| `GET /admin/api/images` / `PUT /admin/api/images/<key>` | picture keys / upload (JPEG/PNG/WebP ≤ 400 KB, key = first 32 hex of sha256) |
| `GET` / `PUT /admin/api/catalog` | read / replace the whole catalogue (`version` + 1, unused pictures pruned); a style may carry `"images": [key, …]` (≤ 8, uploaded first like the colours' own), shown after its colours' pictures; a style without it is stored as before; also optional `"no"` (its number on the 货盘 picture) and `"group"` (e.g. "上新") |
| `POST /admin/api/links` / `GET /admin/api/links?owner=` | make a personal or general link (token shown once) / list (no tokens) |
| `POST /admin/api/links/<id>/revoke` | revoke |
| `POST /admin/api/submissions/pull` | `new` → `taken`, return every un-acked submission of the owner |
| `POST /admin/api/submissions/ack` | `taken` → `acked`; receiver reduced to masked remnants |

Additive fields beyond the contract: `status.time`; links list `ask_account`,
`max_uses`, `parent_id` (personal links made from a general link carry its
id); pull `purged` (true when the retention purge already masked it).
A request body that does not arrive within 10 s (`Config.body_deadline`) is
answered `408` (`"error": "timeout"`). After ack / purge the stored receiver is
`{"name": "", "phone": "<last 4 digits>", "province", "city", "district": "", "address": ""}`.
