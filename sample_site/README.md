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
| `catalog.py` | catalogue validation, sku index, picture sniffing |
| `forms.py` | form checks, the 34 provinces, phone normalising, masking |
| `pages.py` | server-rendered HTML; every creator text is in `TEXT` (and `MSG` in `site.js`) |
| `security.py` | rate limiter, token hashing, signed form nonces, log-safe paths |
| `static/` | `site.css`, `boot.js`, `site.js` (ES5, optional: the form works without it) |
| `tools/make_screenshots.py` | screenshots of every creator page with a fake catalogue (dev only; see Pages) |
| `Dockerfile`, `docker-compose.example.yml`, `Caddyfile.example`, `site.env.example` | deployment |

## Pages

As little text as works: the layout says the rest (a counter `已选 0/3`
instead of a cap line, the picked state on the card, field names beside the
fields). One column (640 px max), system fonts, one accent; the only design
system is the custom properties at the top of `site.css` (a dark set too);
widely supported CSS only (no flex gap, `aspect-ratio`, `:has()`, nesting).
State is ARIA state (`aria-pressed` on chips and pick buttons), every control
has a name, and the hooks the tests and agents use are listed at the top of
`pages.py`. Without JavaScript the same form is a list of checkboxes and the
address fields; the first field with an error takes the focus.

Review a change with `python sample_site/tools/make_screenshots.py OUT_DIR`
(every page at 390×844, plus an error, no JS, dark, 1280 px and an empty
catalogue).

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
| `GET` / `PUT /admin/api/catalog` | read / replace the whole catalogue (`version` + 1, unused pictures pruned) |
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
