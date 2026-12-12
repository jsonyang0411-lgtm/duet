"""Configuration loading from .env file."""

import os
import re
import sys
from dataclasses import dataclass, field
from pathlib import Path
from urllib.parse import unquote

from dotenv import dotenv_values, load_dotenv


def _decode_wechat_groups(raw: str) -> str:
    """Decode URL-encoded group names from .env WECHAT_GROUPS value.

    We store each group name URL-encoded (via encodeURIComponent / urllib.parse.quote)
    so that commas, equals signs, and newlines in real group names don't break the
    .env format or our comma-separated delimiter.  This function reverses that encoding
    with a fallback: if decoding a chunk doesn't change it (or raises), the original
    is kept — for backward compatibility with old unencoded .env files.
    """
    if not raw or raw.strip() == "*":
        return raw.strip() if raw else "*"
    decoded = []
    for chunk in raw.split(","):
        chunk = chunk.strip()
        if not chunk:
            continue
        try:
            d = unquote(chunk)
            decoded.append(d)
        except Exception:
            decoded.append(chunk)
    return ",".join(decoded) if decoded else "*"


def _sanitize_display_name(name: str) -> str:
    """Remove only truly dangerous characters from a display name.

    This preserves the user's actual name (including quotes, braces, etc.)
    and relies on *usage-point escaping* (``repr()`` in logs, ``_esc()``
    in ``str.format()`` calls) to prevent injection at each call site.

    Only stripped:
    - Control characters (CR/LF → log-line injection)
    - Leading/trailing whitespace + quotes (almost certainly accidental)
    - Excessive length (> 128 chars)
    """
    if not name:
        return "群聊小助手"

    # 1. Strip control chars (except space) — prevents log-line injection
    name = re.sub(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]", "", name)

    # 2. Collapse whitespace and strip
    name = re.sub(r"\s+", " ", name).strip()

    # 3. Truncate to reasonable length
    if len(name) > 128:
        name = name[:128]

    # 4. Fallback
    if not name:
        return "群聊小助手"

    return name


def _resolve_project_root() -> Path:
    app_home = os.getenv("WEBOT_APP_HOME", "").strip()
    if app_home:
        return Path(app_home).expanduser().resolve()

    # In a PyInstaller EXE, __file__ resolves inside the temp extraction dir.
    # We want writable data (.env, data/*) in the EXE directory, not in the temp dir.
    if getattr(sys, "frozen", False):
        return Path(sys.executable).resolve().parent
    return Path(__file__).resolve().parent.parent


PROJECT_ROOT = _resolve_project_root()


def find_env_file() -> Path | None:
    """Find the .env file using a consistent search order.

    Order: WEBOT_ENV_FILE override → EXE directory (frozen) → project root → current working directory.
    Returns the Path if found, or None if no .env exists anywhere.
    """
    explicit_env = os.getenv("WEBOT_ENV_FILE", "").strip()
    if explicit_env:
        explicit_path = Path(explicit_env).expanduser()
        if explicit_path.exists():
            return explicit_path

    locations = [
        PROJECT_ROOT / ".env",
        Path.cwd() / ".env",
    ]
    if getattr(sys, "frozen", False):
        exe_dir = Path(sys.executable).resolve().parent
        locations.insert(0, exe_dir / ".env")

    for loc in locations:
        if loc.exists():
            return loc
    return None


def find_local_env_file() -> Path | None:
    """Find an optional machine-local env override.

    This is useful when the project folder is shared into a VM: common bot
    settings can live in the shared .env, while machine-specific values such
    as WECHAT_DATA_DIR and WCDB_KEY live outside the shared folder.
    """
    explicit_env = os.getenv("WEBOT_LOCAL_ENV_FILE", "").strip()
    if explicit_env:
        explicit_path = Path(explicit_env).expanduser()
        if explicit_path.exists():
            return explicit_path

    locations: list[Path] = []
    appdata = os.getenv("APPDATA", "").strip()
    if appdata:
        locations.append(Path(appdata) / "webot" / ".env.local")
    local_appdata = os.getenv("LOCALAPPDATA", "").strip()
    if local_appdata:
        locations.append(Path(local_appdata) / "webot" / ".env.local")

    try:
        home_local_env = Path.home() / ".webot" / ".env.local"
    except RuntimeError:
        # Minimal/test processes can intentionally clear home-directory
        # variables. Project-local overrides remain available in that case.
        home_local_env = None

    if home_local_env is not None:
        locations.append(home_local_env)
    locations.extend([
        PROJECT_ROOT / ".env.local",
        Path.cwd() / ".env.local",
    ])

    for loc in locations:
        if loc.exists():
            return loc
    return None


_env_path = find_env_file()
_local_env_path = find_local_env_file()

if _env_path:
    load_dotenv(_env_path)
else:
    load_dotenv()

def _load_non_empty_local_env(path: Path) -> None:
    """Load machine-local overrides without letting blank values erase .env."""
    for key, value in dotenv_values(path).items():
        if key and value is not None and str(value).strip():
            os.environ[key] = str(value)


if _local_env_path:
    _load_non_empty_local_env(_local_env_path)

# Log which .env was loaded (helpful for debugging EXE packaging issues)
import logging as _logging
_log = _logging.getLogger(__name__)
if _env_path:
    _log.info("Loaded .env from: %s", _env_path)
else:
    _search_locations = [
        PROJECT_ROOT / ".env",
        Path.cwd() / ".env",
    ]
    if getattr(sys, "frozen", False):
        _search_locations.insert(0, Path(sys.executable).resolve().parent / ".env")
    _log.warning(
        ".env not found in any search path (%s). Using defaults.",
        ", ".join(str(p) for p in _search_locations),
    )
if _local_env_path:
    _log.info("Loaded local env override from: %s", _local_env_path)


@dataclass
class BotConfig:
    """All configuration of the business WeChat gateway (there is no chat model)."""

    # === WeChat Backend ===
    wechat_backend: str = "wcdb"
    # Comma-separated group names to read. "*" = auto-discover all groups.  Group
    # messages are stored, never answered (src/routing/steps.py).
    wechat_groups: str = "*"
    # Read one-on-one WeChat chats (the relay's cc tasks, the creators of the PRM
    # copilot / the edge, the admin's commands).
    private_chat_enabled: bool = False
    # Comma-separated private chat display names/user IDs. "*" = auto-discover.
    private_chats: str = "*"
    # Custom WeChat data directory. Leave empty to auto-detect from Documents.
    # Set to the parent directory containing wxid_* folders (e.g. D:\WeChatData).
    wechat_data_dir: str = ""

    # === Account Identity ===
    # This account's WeChat display name (its own lines are skipped).
    bot_display_name: str = "群聊小助手"
    # Admin wxid (account commands in a private chat; the relay's default user)
    admin_wxid: str = ""

    # === Database ===
    db_path: str = "data/messages.db"

    # === Message Burst Coalescing ===
    # WeChat users often split one thought across multiple short bubbles.
    # Hold same-sender messages briefly so they are handled as one turn.
    message_burst_enabled: bool = True
    message_burst_window_sec: float = 2.2
    message_burst_max_messages: int = 5
    message_burst_max_chars: int = 200

    # === Pictures (src/wechat/media.py) ===
    # How far back a picture the relay forwards is looked for, and the largest one.
    image_vision_lookback_sec: int = 900
    image_vision_max_bytes: int = 5 * 1024 * 1024

    # === Tuning ===
    poll_interval_sec: float = 1.0
    dedup_window_sec: int = 60

    # === Logging ===
    log_level: str = "INFO"
    log_file: str = "data/bot.log"

    # === Voice Recognition ===
    # Master switch (default off — user must opt in)
    voice_asr_enabled: bool = False
    # "local_whisper" (free, offline) | "openai_whisper" (cloud, $0.006/min)
    voice_asr_backend: str = "local_whisper"
    voice_asr_language: str = "zh"
    # OpenAI Whisper API
    voice_openai_api_key: str = ""
    voice_openai_base_url: str = ""
    # Local Whisper model size: tiny / base / small / medium
    voice_local_model: str = "small"
    # Convert traditional Chinese → simplified (opencc t2s)
    voice_asr_to_simplified: bool = True

    # === Observability (observe only — never changes bot behaviour) ===
    # One JSON line per handled message: why the bot replied / stayed silent.
    decision_trace_enabled: bool = True
    decision_trace_path: str = "data/decision_trace.jsonl"
    # Characters of message text kept in each trace record (0 = none).
    decision_trace_content_chars: int = 120

    # === Sending ===
    # ``send_typing_delay`` on: each message waits a few seconds like a person typing.
    send_typing_delay: str = "off"
    # Quiet sending (Windows, src/wechat/quiet_send.py): wait until keyboard and
    # mouse were idle for ``send_idle_sec`` (at most ``send_idle_max_wait_sec``),
    # type into a chat's own window when there is one, then give back the focus
    # and, with ``send_keep_clipboard`` on, the clipboard.
    send_quiet: str = "off"
    send_idle_sec: float = 3.0
    send_idle_max_wait_sec: float = 30.0
    send_keep_clipboard: str = "on"
    # "on" (Windows, src/wechat/window_controller.py): only the wait of quiet sending (the two settings above) before a
    # send or a screenshot takes the window: no focus hand-back, no clipboard restore, no chat window of its own, the
    # activation as before.  With send_quiet on it changes nothing (that waits already).
    send_wait_idle: str = "off"
    # How a picture or file is pasted (Windows): "file" pastes the file (a GIF stays
    # animated), "image" a still picture (for a WeChat that sends pasted files as files).
    sticker_paste: str = "file"
    # One thread sends every message (WCDB backend): a typing pause or the wait for
    # the user to pause (SEND_QUIET) no longer holds a worker thread.
    send_queue: str = "off"
    # "on" (WCDB backend): after WeChat's search opened a chat, its title is read from the screen (Windows
    # OCR) and nothing is pasted into another chat the bot knows of (a name inside another one).
    send_verify_chat: str = "on"
    # "on" (WCDB backend, src/wechat/send_confirm.py): a text the window typed is awaited until the poll reads it back
    # from its chat; one that never shows is sent again in the admin's own chat (ADMIN_WXID), told to the admin otherwise.
    send_confirm: str = "off"

    # === Claude relay (src/relay) ===
    # "on": private messages from claude_relay_wxids (empty = ADMIN_WXID) that
    # start with claude_relay_prefix become jobs for Claude Code on a Mac
    # (tools/claude_relay/worker.py asks for them on host:port with the token);
    # the result comes back as a message.  Needs PRIVATE_CHAT_ENABLED=true.
    claude_relay: str = "off"
    claude_relay_token: str = ""
    claude_relay_host: str = "0.0.0.0"
    claude_relay_port: int = 8790
    claude_relay_prefix: str = "cc"
    claude_relay_wxids: list[str] = field(default_factory=list)
    claude_relay_db: str = "data/claude_relay.db"
    claude_relay_max_chars: int = 1500     # longer results are cut (the Mac keeps the full text)
    # Minutes between progress messages for a running job; a job that waited in the
    # queue also gets "started".  0 = only the receipt and the result.
    claude_relay_progress_min: int = 3
    # "on": a result longer than claude_relay_max_chars goes as a .txt file (backends
    # that can send files: Windows wcdb), with its start in a message; else it is cut.
    claude_relay_long_file: str = "on"
    # "on": every private message of an allowed person is a relay task, "cc" may be
    # left out (the admin's account commands stay commands).  Needs CLAUDE_RELAY=on.
    claude_relay_only: str = "off"
    # 读聊天 (src/relay/peek.py, 2026-11-16): which chats of this account the Mac may read over the relay
    # (GET /relay/chats, /relay/chat, /relay/chat/image; tools/claude_relay/peek.py), read-only.  "" or "off":
    # none (the routes answer as an unknown path); "*" or "on": every chat; else chat names as WeChat shows them,
    # comma-separated (at most 50, each 1-40 characters; compared without spaces and case).  Needs CLAUDE_RELAY=on;
    # never on the Mac's edge side (WECHAT_BACKEND=edge has no database): peek.setting.
    claude_relay_read_chats: str = ""
    # 管理员通知 (POST /relay/notify, 2026-11-19): "on": a worker-side tool (the invite tool's day report, follow's alerts
    # on Windows) may make the bot send one short text to ADMIN_WXID's own private chat, never anywhere else (cut and
    # rate-limited, phone numbers and labelled WeChat ids masked; ``ClaudeRelay.notify``).  "off" (default): the path
    # answers as an unknown one.  Needs CLAUDE_RELAY=on; never on the Mac's edge side (WECHAT_BACKEND=edge).
    claude_relay_notify: str = "off"
    # 发送门 (POST /relay/send, 2026-12-09, src/relay/agent_send.py): "on": the agent (src/agent, a process beside the bot)
    # may ask the bot to send a text / pictures / files into a chat it can name by its 读聊天 ``ref``, through the bot's own
    # sending (WcdbBackend.send_text / send_file), each one noted for the PRM before it goes (an unnoted line would read
    # back as an operator's hand and take the deal over).  Only into chats CLAUDE_RELAY_READ_CHATS allows.  "off" (the
    # default): the paths answer as unknown ones.  Needs CLAUDE_RELAY=on and CLAUDE_RELAY_READ_CHATS; never on the Mac's
    # edge side (WECHAT_BACKEND=edge), never with PRM_EDGE=on.
    agent_send: str = "off"
    # agent 模式 (GET /relay/events, 2026-12-09, src/relay/agent_events.py): "on": the agent (src/agent) is the one that
    # takes the conversation: the bot keeps a small feed of "chat X has something new" events (no text, no names) the agent
    # long-polls, and a message of a chat CLAUDE_RELAY_READ_CHATS allows is handed to the agent INSTEAD of the PRM drafting
    # step (route step ``agent``; the admin's own "cc …" and commands go on as before).  "off" (the default): the bot
    # behaves exactly as without this switch.  Needs CLAUDE_RELAY=on and CLAUDE_RELAY_READ_CHATS; never on the Mac's edge
    # side (WECHAT_BACKEND=edge), never with PRM_EDGE=on.
    agent_mode: str = "off"

    # === PRM copilot (src/prm) ===
    # "on": private messages of the creators registered in the console become silent
    # "prm" jobs of the relay; the Mac worker drafts a reply in its locked-down
    # workspace and the draft waits in the console until an operator sends, edits
    # or drops it.  The creator gets no receipt.  Needs CLAUDE_RELAY=on and
    # PRIVATE_CHAT_ENABLED=true.
    prm_copilot: str = "off"
    prm_db: str = "data/prm.db"
    # PRM_AUTO_REGISTER (2026-10-29): "on": every new friend the new-friend scan finds (src/wechat/new_friends.py:
    # Windows wcdb, copilot mode only, never PRM_EDGE) is registered as a full creator, as if an operator had clicked
    # 登记 (PrmService.new_friend_found -> register_found on PRM's own thread): her messages since she was added become
    # one draft that waits for a person, her later drafts go through the gates and the night window like any creator's.
    # Never the admin or a cc user, never a wxid that has a party already (an operator's 停用 sticks).  "off": as before,
    # registering is a person's click in the console.
    prm_auto_register: str = "off"
    # 微信里审批草稿 (2026-11-09, the user: away from the PC, they copied every draft into WeChat by hand): "on": every
    # draft that waits for a person in 「待审批」 is also told once, as one message, to the admin's private chat
    # (ADMIN_WXID; src/prm/wechat_review.py), and the admin answers there (quoting it: 1 send / 2 drop / 改 + their words;
    # 「发 12」「不发 12」「改 12 …」), the same decision as the console's.  Never for what goes out by itself, a 百应 draft or
    # a holding reply.  A platform action runs from WeChat only by 「执行」 quoting its notification (or 「执行 12」), only
    # the preview that notification showed whole (one it could not list whole, whose 要注意 it cut, held for its photo
    # check or for pictures that did not come stays the console's 批准并执行); 1 / 好 / 发 never run one, and its reply is
    # edited in the console only.  A draft that changes after its notification (her recall, a new 要注意, group lines it
    # did not hear) is told again (「#12 草稿（第 2 次通知）」); an answer to the older one does nothing.  On without
    # ADMIN_WXID, or with a group's id or a registered creator's wxid in it, it does nothing (the console says why).
    # "off" (the default): nothing of it.
    prm_wechat_review: str = "off"
    # 合作单指令 (src/prm/admin_commands.py, 2026-11-11): "on": in the admin's one-to-one chat (ADMIN_WXID) a typed line
    # 「做手卡 <达人>」「补发货盘 <达人>」「写开场白 <达人>」「签收 <达人>」「备注 <达人> <文字>」「接管 <达人>」「副驾驶 <达人>」
    # 「合作单 <达人>」 runs the console's deal button for her deal (found by her whole 称呼; a piece of it, or namesakes:
    # listed first, 「选 N」), with its checks, and is answered in one line; 「指令」 lists them.  Nothing is sent to a
    # creator by it: what a button makes (a draft job, a note, a stage, a mode) waits as when clicked (a 开场白 ordered
    # here always waits for a person).  Not on the Mac's edge side.
    # "off" (the default): nothing of it, every line goes where it went before.
    prm_wechat_commands: str = "off"
    # 掉线提醒 (src/prm/platform_alerts.py, 2026-11-19; the user: 「那个网页一掉线就发个微信通知我」): "on": a platform round
    # the bot runs already (聚水潭 sample status PRM_SAMPLE_SYNC_MIN, 百应私信 PRM_BUYIN_SYNC_MIN, 选款网站
    # PRM_SAMPLE_SITE_MIN; 抖店 and 千帆 by an hourly read-only check of their own; the drafts worker not heard from for
    # 10 minutes) that could not read its page is told
    # once in the admin's chat (ADMIN_WXID): a login lapsed,
    # a risk check, another account, a CLI or worker too old at once; the debug Chrome not reachable (one line for both
    # pages), the 私信 tab closed and other failures after 2 rounds in a row.  Reminded every 4 hours (never 23:00-08:00
    # Beijing time), one line when it works again.  Not on the Mac's edge side; nothing without an admin's own chat.
    # "off" (the default): nothing of it.
    prm_wechat_alerts: str = "off"
    # An operator's own WeChat reply in a creator's chat (or the console) gives the chat to
    # a person for this long: the creator's messages are only recorded meanwhile.
    prm_takeover_min: int = 120
    # A draft waiting this long gets one holding reply per round of the creator's
    # messages (8.1); 0 = never.
    prm_holding_min: int = 10
    prm_holding_text: str = "收到，我确认一下马上回您"
    # 开场白没人处理就自动发 (2026-11-02, the user: a friend who accepts after the operators went home heard nothing all
    # weekend): our first line to a new friend (a 开场白, or the first draft of a new friend's messages from before she was
    # registered) that passes the night checks (src/prm/service.py ``_opening_auto``) goes out by itself when it has waited
    # this many minutes in 待审批 with nobody deciding on it; in the 下班时段 or 自动模式 at once.  0 = off: it waits for a
    # person, as before.  Never a 老板拉的群's 开场白 (the boss reads it).
    prm_opening_auto_min: int = 0
    # A reply goes out as up to this many WeChat messages, one per paragraph of its draft (a blank line between
    # two), a typing pause apart (src/prm/service.py reply_parts); 1 = one message, as before.
    prm_reply_parts: int = 3
    # 发得慢一点 (2026-11-04, the user: 「回消息的时候尽量别一口气发一堆过去」): a reply's messages go out at a person's pace
    # (src/prm/service.py ``_deliver``: 2-5 s between its text messages by length, 3-6 s before its first file after
    # the text, 2-4 s between files); off = as before (a 0.4-3.5 s typing pause between text messages, files at once).
    prm_send_pace: str = "on"
    # 下班时段自动回复 ("18:00-09:00", may pass midnight; empty = off): inside it, by this PC's clock, a creator-reply
    # draft whose kind has not earned "auto" still goes out by itself when every night rule holds (src/prm/gates.py
    # night_reason: no complaint, nothing plain_reason minds, no commission above 25 % or 坑位 / 保底 …, a flagged
    # draft only as one holding line); holding replies inside it say prm_night_holding_text.
    prm_night_auto_hours: str = ""
    prm_night_holding_text: str = "收到～您说的我都记下啦，明早第一时间回复您哈～"
    # 不发托底回复 (2026-11-29, the user: 自动模式下机器人两次发了一模一样的托底回复，「遇到不懂的就直接发信息给我」):
    # "on": a draft the model flagged (needs_attention) never goes out by itself, in the 下班时段 and 自动模式 too (no
    # holding line of the model's: gates.night_reason ``holding``), and no holding reply 「稍等」 is sent at all
    # (prm_holding_min's, the night's and 自动模式's words alike): it waits in 待审批 (PRM_WECHAT_REVIEW tells the admin).
    # The draft jobs say so (``meta.night.flagged_wait``: the Mac writes the full reply, not one holding line).  "off"
    # (the default): as before.
    prm_no_holding: str = "off"
    # A delivered deal's receiving details (address, phone and ID numbers) are cleared
    # everywhere this many days after delivery (8.2).
    prm_retention_days: int = 90
    # When a sample order's products get their 专属佣金 drafted: "delivered" (the creator signed
    # for the sample: the deal is marked delivered) or "created" (as soon as the order is made).
    prm_commission_after: str = "delivered"
    # A creator's message read more than 5 minutes late (it came in while the bot was not
    # reading WeChat: stopped, updated, the database re-opened) is still drafted up to this many
    # hours old, its draft always reviewed; an older one is only recorded and the deal asks a
    # person to look.  After a restart the Windows backend hands such messages on
    # (wcdb_backend._catchup_plan).  0 = the old rule: older than 5 minutes is history.
    prm_catchup_hours: int = 12
    # Where the sample orders the bot made stand in 聚水潭 (jst samples, read-only on the Mac): asked once
    # this many minutes (0 = off); a waybill fills the deal like the console's 填运单号 (the shipping notice
    # always waits for a person), 已签收 marks it like the console's (the 专属佣金 chain starts).  The deal
    # says so when an order is not sent PRM_SAMPLE_WAYBILL_DAYS after it was made, or is not signed for
    # PRM_SAMPLE_SIGN_DAYS after it was sent (聚水潭's list gives no waybill as yet: the deal asks for one).
    prm_sample_sync_min: int = 60
    prm_sample_waybill_days: int = 3
    prm_sample_sign_days: int = 10
    # 分包的单号一包一包告诉达人 (src/prm/parcels.py, 2026-12-01, the owner: 「分包的单号一包一包告诉达人」): "on": an order the
    # warehouse sends in several packages is told one batch at a time as its packages really leave (a waybill and a
    # send time): the first makes the deal 已寄出, each batch one shipping notice (waits for a person) with its waybills,
    # how many hats and which when 聚水潭's items tell it, how many are still to come; the last says everything is out.
    # 聚水潭's 已签收 counts for the deal (已签收, 专属佣金, 签收后问一句) only once every package left and every hat is
    # signed for.  The sync's job asks the Mac for the items (``meta.items``).  "off" (the default): the notice waits
    # for every package, as before (2026-11-06, 「等发货单全了再说」).
    prm_ship_each_package: str = "off"
    # 签收后问一句 (2026-11-07, the user: 「可以加」): an order the sync above sees signed for in 聚水潭 (the bot's own, or one
    # of ours made by hand whose waybill went into her deal) and she has not said she got it: one draft job asks her how
    # the samples suit her (kb 场景 D2, 「聚水潭显示签收」), only inside PRM_SIGNED_HELLO_HOURS by this PC's clock (a
    # signature outside waits for them).  It waits PRM_SIGNED_HELLO_DELAY_HOURS after the signature first (default 24:
    # a parcel left at a station is not asked about at once; 0 = ask at once, the old behaviour).  By day its draft
    # always waits in 待审批, whatever its kind's gate; in the night window or 自动模式 the night's rules judge it, like
    # a reply draft's.  "off" (the default): nothing of it.
    prm_signed_hello: str = "off"
    prm_signed_hello_hours: str = "10:00-20:00"
    prm_signed_hello_delay_hours: int = 24
    # 到样跟进名单 (src/prm/followup_daily.py, 2026-12-01, the owner 2026-11-28: 「每天早上在微信里给你到样跟进名单（没说收到、
    # 没开播），附起草好的话」): "on": once a day at PRM_FOLLOWUP_DAILY_AT (this PC's clock, 05:00-11:59; a bot off then: once
    # when it comes up that morning, never after noon) the admin's own chat gets one list, built from the bot's own store
    # (no model, no platform): the creators whose samples were signed for (or went out 5 days ago with no signed state)
    # and who went quiet (没说收到 / 收到了没下文 / 快到 45 天 / 到 45 天: the return), at most 8, each with a fixed line;
    # 「跟进 1 3」 sends those lines through the normal send path, 「跟进 2 改 <你的话>」 the admin's own words, 「跟进 2
    # 不用」 lists her no more for those samples.  Nothing goes to a creator by itself.  Not on the Mac's edge side; only
    # with an admin's own chat.  "off" (the default): nothing of it.
    prm_followup_daily: str = "off"
    prm_followup_daily_at: str = "09:30"
    # 直播手卡 (2026-11-09, the user: the bot makes the cards itself, a person still looks first): every WeChat draft job
    # tells the Mac it may make cards when she asks for them (``meta.handcards_ok``; the Mac's handcards.json and the
    # skill live-handcard make them, src/prm/handcards.py), and each deal has 「做手卡」.  A draft with cards always waits
    # for a person.  "off" (the default): nothing of it.
    prm_handcards: str = "off"
    # 起草的上下文 (2026-11-09, PRM_DRAFT_CONTEXT): a creator's draft jobs carry ``meta.draft_context`` (the 聚水潭 sample
    # orders her deal knows, her 抖音号 / 小红书号): the Mac reads her sample orders in 聚水潭 by them (<sample_status>),
    # matches the pictures she sent against its hat photo index (<photo_matches>), and checks a draft's sample order by
    # photo (a hat with no picture behind it is not ready; the side-by-side sheet shows on the draft, for the operators
    # only).  "off" (the default): nothing of it, the Mac's prompts as before (src/prm/draft_context.py).
    prm_draft_context: str = "off"
    # 起草时带上最近的聊天原话 (2026-11-20, PRM_DRAFT_RECENT_CHAT): a creator's draft jobs (her message's, private chat or
    # group; a 开场白's, a 补发货盘's, a 做手卡's, a 签收后问一句's, a 专属佣金 step's) carry the chat's last this many messages
    # word for word (``meta.recent_chat``, read off WeChat's database: src/prm/recent_chat.py; the Mac's <recent_chat>),
    # and a message of hers that quotes another (WeChat 引用) says what it quotes.  0 (the default) = off: the jobs and
    # the Mac's prompts as before.  0-60.
    prm_draft_recent_chat: int = 0
    # 认出图片里的字给起草用 (2026-11-23, PRM_PICTURE_TEXT): the words in a creator's pictures (and in the pictures inside a
    # forwarded 聊天记录 of a chat the bot drafts in) read by Windows.Media.Ocr on this PC and put in the draft job,
    # masked like her words: 「[图片]（图里的字：…）」 (src/prm/picture_text.py); for a text-only drafting model.  Windows
    # only.  "off" (the default): nothing of it, the jobs as before.
    prm_picture_text: str = "off"
    # 聊天记录里的图也交给起草 (2026-11-23, PRM_RECORD_PICTURES): the draft job that answers a forwarded 聊天记录 (hers, her
    # side's, a boss's record that is an ask, one a boss forwarded privately for a group's 开场白) also carries the files
    # of the record's pictures (at most 4 a record, only a file proven to be that picture: WcdbBackend.record_picture),
    # marked as context (``meta.record_pictures``: which item, who wrote it), never her attachments: the Mac's model may
    # look at them and its hat index matches them (src/prm/record_files.py).  Windows only.  "off" (the default):
    # nothing of it, the jobs as before.
    prm_record_pictures: str = "off"
    # 窗口里点开没下载的图 (2026-12-03, PRM_OPEN_PICTURES; src/prm/open_pictures.py, src/wechat/chat_chores.py): a picture the
    # bot needs for a draft job, a 「做事」 task or a forwarded 聊天记录's pictures whose file WeChat has not downloaded is
    # opened in the WeChat window by the bot itself (a record: its card, the record's viewer; a picture: found in the chat
    # by its own thumbnail, the picture's viewer), under the window lock, every step checked by OCR / window title, then
    # looked for again; only for the chats it drafts for, 2 tries a picture, one opening every 20 s, 12 an hour.  Windows
    # only.  "off" (the default): nothing of it, every job as before.
    prm_open_pictures: str = "off"
    # 取图排队 (2026-12-08, PRM_PICTURE_FETCH; src/prm/picture_fetch.py): a picture (or a forwarded 聊天记录 with pictures)
    # in a chat the bot drafts for whose full file is not on this PC is queued the moment it is read, and PRM's sender
    # thread fetches it until the file is on disk: looks by name (every minute for an hour, then every 10 minutes, 48 h
    # from the message), and with PRM_OPEN_PICTURES on the window too (its chat opened, then the picture clicked / the
    # record opened; at once, +2 min, +15 min, +2 h; capped an hour).  Windows only.  "off" (the default): nothing of it.
    prm_picture_fetch: str = "off"
    # 卡片上的运单号 (2026-11-27, PRM_CARD_WAYBILL): the line of a link or mini program card a creator shares (a courier's:
    # 「您的好友分享了一条快递信息」) says its waybills, 「[小程序·顺丰速运+] …（卡片上的运单号：SF…）」: out of the card's XML, else
    # read off the card's own picture on this PC (Windows.Media.Ocr; only a file proven to be that message's), with the
    # words read 「（卡片上的字：…）」 masked like 图里的字; WeChat's useless fallback address is left out; the Mac's rule says
    # never to ask her for the waybill again, and it goes into jst.return_order (src/prm/card_waybill.py).  Windows only.
    # "off" (the default): nothing of it, the jobs as before.
    prm_card_waybill: str = "off"
    # The 抖音百应 private messages (精选联盟私信) of the creators invited by 邀约带货: asked of the Mac once this many
    # minutes (0 = off, the default; the Mac's `dy buyin im-inbox`, read-only, is still to be written: until then the
    # console says it cannot be read).  A registered creator's new lines become a 百应 draft in 待审批 that an operator
    # copies and sends in 百应 by hand; the bot never sends it.
    prm_buyin_sync_min: int = 0
    # 选款网站 (sample_site/, CODEBASE_REFERENCE 功能「选款网站」, 2026-11-13): every PRM_SAMPLE_SITE_MIN minutes (2-1440,
    # 0 = off, the default) the Mac takes the creators' new submissions from the site and each becomes a sample
    # order's draft in 待审批 (no photo check: she picked our own codes); 「发选款链接」 / 「选款链接 <达人>」 needs it on too.
    # PRM_SAMPLE_SITE_AUTO "on" (off by default): such an order whose preview is ready is made (and audited) without a
    # person's 批准并执行.
    prm_sample_site_min: int = 0
    prm_sample_site_auto: str = "off"
    # PRM_SAMPLE_SITE_TIERS "on" (off by default; needs the site on, else it only does nothing): a personal link's
    # 「最多选几顶」 follows her 档位 (src/influencer/tiers.py, SampleSite.tier_of: the edge's 达人名单 looks them up, a
    # co-pilot bot asks its worker, op tier_lookup): 一档「3 款」 3, 二档「问专场」 / 三档「不限」 10 (her conditions asked
    # first: the console and the draft's card say so, the draft always waits for a person), 「无销售数据」 or no 档位
    # known: no link (refused on the spot, saying what is missing; an unknown one is looked up first).  A general link
    # keeps the Mac's default; its order's card says her 档位.  "off": as before (the Mac's max_items for every link).
    prm_sample_site_tiers: str = "off"
    # A general link's submission whose 抖音号 nobody on the list has: given up (and acked, so the site drops its
    # receiver) after this many days (1-90).  Such an order is never made by PRM_SAMPLE_SITE_AUTO: the 抖音号 is
    # whatever the submitter typed.
    prm_sample_site_unmatched_days: int = 7
    # 加百应达人微信 (src/prm/friend_adds.py, CODEBASE_REFERENCE 功能 R): "on" lets an operator turn the contact a creator
    # left in 百应 into ONE WeChat friend request (the console's 「添加该达人微信」, or the admin's 加达人 N) through the
    # friend manager's add_friend (Windows: the WeChat window), at most prm_friend_add_daily_max a day and
    # prm_friend_add_gap_sec apart; WeChat's risk prompt pauses it with the auto-accept.  Off (the default): nothing of
    # it is kept or done.  The greeting: {昵称} her 百应 nickname, {品牌} prm_friend_add_brand (this PC's .env only).
    prm_friend_add: str = "off"
    prm_friend_add_daily_max: int = 10
    prm_friend_add_gap_sec: int = 120
    prm_friend_add_greeting: str = "您好，我是{品牌}，百应上联系您的～"
    prm_friend_add_brand: str = ""
    # The remark (备注) she gets in our WeChat when the bot adds her: {昵称} her 百应 nickname (her 抖音号 when it has
    # none or a masked number), at most 16 characters once filled in; "" (PRM_FRIEND_ADD_REMARK= in .env) = no remark.
    prm_friend_add_remark: str = "抖音-{昵称}"
    # 加微信: 是她就自己关联 (src/prm/friend_add_wechat.py, 2026-11-16; the operator: going to the console just to click
    # 「是她」 is a nuisance): "on" (with prm_friend_add): a new friend judged 确定是她 for exactly one record (no other new
    # friend as sure for it, never a stopped creator, the 抖音号 linked to nobody else) is linked a minute later as
    # 「是她，登记并关联」 does it, by the bot (the deal's record says so and on which evidence), and the admin is told
    # once in WeChat (ADMIN_WXID) with how to undo it: 「不是她 <编号>」.  Never on 很可能 / 可能.  Not on the Mac's edge
    # side, nothing while ADMIN_WXID is no admin's own chat.  "off" (the default): linking is a person's click, as before.
    prm_friend_add_auto_link: str = "off"
    # 加微信: 在微信里问 (src/prm/friend_add_wechat.py, 2026-11-16): "on" (with prm_friend_add): a new friend who may be
    # a record's creator (很可能 / 可能, and 确定 while prm_friend_add_auto_link is off or cannot link her) is asked about
    # once in the admin's chat; the admin answers 「是她 <编号>」 (= 「是她，登记并关联」) or 「不是她 <编号>」 (= 「不是她」).
    # The console's buttons stay.  Not on the Mac's edge side.  "off" (the default): the console only, as before.
    prm_friend_add_wechat: str = "off"
    # 加微信: 自动加 (src/prm/friend_adds.py ``auto_sweep``, 2026-11-20; the operator: 「控制台显示了发起邀约的微信号就自动去
    # 添加好友，不用我人去手动点一次」): "on" (with prm_friend_add): a contact the 百应 inbox offers from now on (a card or her
    # typed 微信号 / 手机号 in a conversation of ours) is added by the bot itself, as 「添加该达人微信」 does it (the same
    # gap, daily cap, pause, one request a record), only inside prm_friend_add_auto_hours by this PC's clock; one that
    # must wait (the gap, the cap, another add, the pause, the hours) waits for a later round; the admin hears one line
    # when a request went out and one when it did not work.  Never a record an operator typed (paste), dropped, edited
    # or looked at in full, never the ones there before it was on.  Not on the Mac's edge side.  "off" (the default):
    # each add is a person's click, as before.
    prm_friend_add_auto: str = "off"
    prm_friend_add_auto_hours: str = "09:00-22:00"
    # 三方群 (src/prm/three_party.py, 2026-10-30): who goes into the group of 「拉三方群」 besides her and this account, by
    # their names in this account's contacts (their 备注), comma-separated, at most 3 (this PC's .env only, never the
    # repo); "" (the default) = no 「拉三方群」.  The group name the console suggests: {品牌} prm_friend_add_brand, {昵称}
    # her 称呼 (the bot does not rename the group itself).
    prm_group_with: str = ""
    prm_group_name: str = "{品牌}×{昵称}"
    # 老板拉的群 (src/prm/boss_groups.py, 2026-10-31): "on": a group a boss of PRM_GROUP_WITH makes with a creator and this
    # account (found after the switch first ran; at most prm_boss_group_max members) is taken over: with exactly one
    # person besides us and the boss she is registered and our first line in the group is drafted (it waits for a
    # person); else the console asks which member she is.  Her lines there are drafted like her private ones (the
    # gates, 下班时段 and 自动模式 alike; no holding reply in a group); the boss's and the other members' lines are only
    # context, every other group stays silent.  Needs PRM_COPILOT=on and PRM_GROUP_WITH (the console says so otherwise).
    # "off" (the default): nothing of it.
    prm_boss_groups: str = "off"
    prm_boss_group_max: int = 6
    # 老板拉的群里机器人自己选人 (src/prm/boss_groups.py ``_pick_pending``, 2026-11-13; the user: 「我是觉得有点多余」): "on"
    # (with prm_boss_groups and prm_group_her_side on): a 老板拉的群 that waits for 「是她」 only because more than one
    # person besides us and the boss may be her is taken over by the scan itself: the deal hangs on the one member whose
    # name the group's name has (exactly one), else on the first of her side to speak there, else it waits until one
    # speaks; the deal's 称呼 comes from the group's name.  Every draft there (and of that member's private chat) waits
    # for a person until one confirms; the admin is told once in WeChat.  "off" (the default): the console's 「是她」.
    prm_boss_group_pick: str = "off"
    # 运营拉的新群机器人自己接 (src/prm/boss_groups.py ``operator_hook``, 2026-12-02; real use: an agency's operator the pick
    # had hung a deal on pulled a second group for another creator, and it waited for 「是她」): "on" (with
    # prm_boss_groups, prm_boss_group_pick and prm_group_her_side on): a registered creator the scan hung a deal on as
    # the first of her side to speak (nobody moved it since) is taken for an agency's operator: a 老板拉的群 whose only
    # registered people are such operators is taken over as a new deal of a new party (the member the group's name
    # names, else the first of the others to speak, else the first of the others in the member list once an operator
    # spoke), a group without the boss too while prm_groups_auto_all is on, and an operator's lines in a linked group of
    # another deal are drafted as her side's.  "off" (the default): such a group waits for 「是她」, as before.
    prm_group_operators: str = "off"
    # 合作单挂在群上 (2026-12-02; the owner: 「合作单跟着达人走，不跟着微信联系人走」): "on" (with prm_boss_groups,
    # prm_boss_group_pick and prm_group_her_side on): a new group's deal hangs on the member the group's name names, or the
    # one person there who is no party yet, else on the group itself (the party's wxid the group's anchor, no WeChat id:
    # nothing is sent, read or looked up under it; whatever the bot starts goes to that group), taken at once; everybody
    # of her side there speaks for that creator, registered people of other deals too; registered people refuse it only
    # when the group's name names their own deal.  "off" (the default): as before (the anchors made stay).
    prm_group_anchor: str = "off"
    # 对接人的私聊 (2026-12-02, phase 2 of 「合作单跟着达人走」; src/prm/staff_chat.py): "on" (while 她那边的人,
    # prm_group_her_side, runs): the private chat of somebody of her side in a linked group the bot drafts in (an
    # agency's 运营 / 商务, a 对接人) is read and is one more chat of that creator's deal: each burst there is given to ONE of
    # the deals she carries (one candidate, a name in it, the chat's last deal within 30 minutes, else one DeepSeek call of
    # the worker's op ``route``); one it cannot tell is drafted nowhere, the admin is told; every draft of such a chat
    # waits for a person.  "off" (the default): as before (such a chat is a stranger's, or the private chat of the deal
    # that hangs on her).
    prm_staff_chat: str = "off"
    # What the Mac is told the boss is called (1-10 characters): the boss's names (PRM_GROUP_WITH) never leave this PC;
    # a group job says this instead (its ``meta.group.boss``, and in the group's name and the lines it is told).
    prm_boss_call: str = "老板"
    # 接手任何合作群 (「接群」, decision 2026-11-10): "off" (the default): a draft for a group an operator linked by hand
    # always waits for a person (no kind gate, 下班时段, 自动模式, 开场白自动发 or 签收后问一句 sends one: everybody in the
    # group reads it).  "on": such a group's drafts go by them as a 老板拉的群's do, but for the first one of the lines
    # that waited at 接群 (it always waits).
    prm_linked_groups_auto: str = "off"
    # 老板拉的群在微信里选 (src/prm/group_link.py, 2026-11-16; a real group waited two days on the console's card): "on"
    # (with prm_boss_groups): a 老板拉的群 that waits for 「是她」 on the console's 「老板拉的群」 card can be chosen in the
    # admin's chat: 「接群 <群名>」 lists the card's people, 「是 N」 is the card's 「是她」 for that one, 「不接」 only drops
    # the question (never 「这个群不是达人」); and the admin is told once in WeChat when such a group starts waiting (not
    # the ones there when the switch first ran, nor one where nothing was said since).  Not on the Mac's edge side.
    # "off" (the default): 「接群」 sends the admin to the card, as before.
    prm_groups_wechat_pick: str = "off"
    # 群自己接上 (src/prm/boss_groups.py ``auto_scan``, 2026-11-11): "on": every group chat of this account with at most
    # prm_boss_group_max members, old ones too, is looked at by the scan: exactly one member is an active registered
    # creator (no other linked group of hers) -> the group is linked to her deal as a link by hand is (no 开场白, the
    # talk there its context, one draft when her side waits, and that one always waits for a person), the admin is told
    # once in WeChat; two or more registered creators -> the console asks, the admin is told once; none -> nothing, and
    # one WeChat line for a group that appeared or was active after the switch first ran.  A group a person stopped or
    # refused is never linked by it.  "off" (the default): nothing of it.  Needs PRM_COPILOT=on.
    prm_groups_auto_link: str = "off"
    # 没有登记达人的群也自己接手 (src/prm/boss_groups.py ``_all_group``, 2026-11-18; the operator: in their groups our own
    # people are only them and the boss, so link them all, the ones there now, the ones made later and the ones the boss
    # pulls us into): "on" (with prm_groups_auto_link and prm_group_her_side on; never on the Mac's edge side): a group of
    # at most prm_boss_group_max members in which nobody she may be is a registered creator at all (active, stopped or
    # cleaned up) is taken by the scan itself once one of her side wrote there within 14 days (WeChat's clock; old groups
    # too): the deal hangs on the one of them whose name the group's name has, else the first of them to speak who is in
    # no other group the bot read, else the first member in no other such group, else the first to speak (that member
    # is registered, the deal named after the group); every draft there and of that member's private chat waits until a
    # person confirms the group; the admin is told once in WeChat; at most 3 such groups a scan.  Also: a group with one registered creator the bot
    # registered as a new friend is linked without asking; with several, the one a person treated as a creator, else the
    # one the group's name has; a 老板拉的群 that waits only because it is not certainly new is taken as the pick does
    # (prm_boss_group_pick).  "off" (the default): as before.
    prm_groups_auto_all: str = "off"
    # 她那边的人 (PrmService._group_message, 2026-11-11): "on": in a linked group (a 老板拉的群, one linked by hand or by
    # the scan) of at most prm_boss_group_max members, a line of a member who is not ours (us, a boss, the admin, a cc
    # user) nor another registered creator is
    # drafted as her own line is (her assistant, her 商务: the same job, gates, 下班时段, 自动模式), marked 〔她那边的人〕
    # for the Mac (never that person's name).  "off" (the default): such a line is context only, as before.
    prm_group_her_side: str = "off"
    # 发在她那边最近说话的地方 (PrmService._reaching, 2026-11-11): "on": what the bot starts itself (a shipping notice, a
    # 专属佣金 / 专属链接 step, the console's 开场白, 补发货盘 and 做手卡, 签收后问一句) goes to a linked group she is still in
    # (one the bot drafts in, never a read-only 三方群) when the latest line of her side on the deal (hers; with
    # prm_group_her_side on her side's other people's too) was in that group, even when she has a private chat with us;
    # her latest line in private, or none: as before.  Decided when the message is made.  "off" (the default): her private
    # chat when she has one, else the group, as before.
    prm_reach_last_spoke: str = "off"
    # 物流消息发在她的群里 (PrmService._reaching ``logistics``, 2026-11-29, the user: 「物流消息这些提醒也直接发在群里面，不要发到
    # 私信去」): "on": the shipping notice (发货通知) and 签收后问一句 go to a linked group she is still in (one the bot
    # drafts in, at most prm_boss_group_max members; the one her side last spoke in, else the newest), even when she
    # has a private chat with us; no such group: as before.  "off" (the default): as before.
    prm_logistics_group: str = "off"
    # 群里的话都先审 (PrmService._hand_hold, 2026-11-13; the user: 「群里的消息都经过审批再发…私信依旧可以自动回复」): "on":
    # nothing goes into a group chat by itself: every draft for a group (a 老板拉的群, one linked by hand or by the scan,
    # confirmed or not, her own line's or her side's, and what the bot starts itself there: a shipping notice, a 专属佣金
    # / 专属链接 step, an opening, 补发货盘, 做手卡, 签收后问一句) waits in 待审批 whatever the gates, 下班时段, 自动模式,
    # 开场白自动发 and prm_linked_groups_auto say.  Private chats as before.  "off" (the default): as before.
    prm_groups_review: str = "off"
    # 自动模式也管群里的话和她那边的人 (PrmService._auto_lifts, 2026-11-23; the boss wants the chats to run without a
    # person): "on": while 自动模式 (the console's switch) is on, prm_groups_review holds no group draft, and a draft job
    # with a line of her side's other people (prm_group_her_side) is not held for that: both go as a draft of her own
    # lines does (the kind's gate, the night rules, and every other hold: a group nobody confirmed, one linked by hand
    # without prm_linked_groups_auto, the lines that waited at 接群).  自动模式 off (the 下班时段 too): both hold as
    # before.  "off" (the default): as before.
    prm_auto_mode_groups: str = "off"
    # 老板在群里 @ 我们交代的事 (PrmService._asks_us, 2026-11-23; the boss hands work over in a group: the premise forwarded,
    # then 「@<this account> 做下专属链接」): "on": in a group the bot drafts in, a text line of a boss (PRM_GROUP_WITH) that
    # @-mentions this account is a draft job, as a line of her side's is (never her speaking); its draft waits for a
    # person unless 自动模式 lifts the holds (prm_auto_mode_groups).  A 聊天记录 a boss forwards into the group is his ask
    # too, no @ needed; before this account has a line there it is the group's 开场白 that answers it (waits for a
    # person, no ack).  "off" (the default): as before (context only).
    prm_boss_asks: str = "off"
    # ... the line the bot itself says in the group at once when such a draft may go without a person (at most 30
    # characters; "" none), at most once every 10 minutes a group
    prm_boss_ask_ack: str = "好的稍等"
    # 老板私聊转来的聊天记录也算前提 (src/prm/premise.py, 2026-11-23; the boss forwards his chat with her side to this
    # account privately, then makes the group): "on": when the bot starts drafting in a group with a boss in it (a 老板拉的群
    # taken over, a group linked by hand or by the scan), the 聊天记录 a boss of it forwarded to this account in his private
    # chat (the day before) that name somebody of her side are kept as the group's context, as if forwarded there; the
    # 小红书号 / 抖音号 / 抖音 UID they name (their words, or a picture's with PRM_PICTURE_TEXT) are kept on her deal and
    # told with each of her draft jobs (a deal linked before: looked for at a draft job, 14 days back, at most hourly).
    # Only his forwarded records are read (the read-only reader of 读聊天), never his other words.  "off" (the default):
    # as before.
    prm_boss_premise: str = "off"
    # 老板私聊交代的事 (src/prm/boss_dm.py, 2026-11-25; the boss hands a creator over in his PRIVATE chat with this account:
    # a forwarded 聊天记录 / pictures, then one line 「照图给她建寄样单」, and only afterwards makes the group): "on": his
    # private chat is read (the read-only reader of 读聊天, nothing marked read, never routed); a text line of his with
    # material of his (15 minutes before to 5 after) is an ask: one ack in his chat (prm_boss_dm_ack), her creator found
    # (or registered) by the platform account the material names, one draft job whose draft always waits for a person
    # and whose reply goes to HIM; what cannot be a task is one line in the admin's chat.  Once its sample order is
    # verified her side is owed one 「寄样已安排」 notice in her group (always reviewed).  "off" (the default): as before.
    prm_boss_dm: str = "off"
    # ... the line said in his chat at once (at most 30 characters; "" none)
    prm_boss_dm_ack: str = "好的老板"
    # 群里亲手回话不转人工接管 (PrmService._own_line, 2026-11-17; the user: 「把群的副驾驶一直打开吧，下班了我是管不了群聊
    # 消息的，有时候我顺手回复他变成人工驾驶我还不知道」): "on": a line an operator types by hand in a group the bot drafts
    # in (a 老板拉的群 it took over, one linked by hand or by the scan) never takes her deal over (no 人工接管, a takeover
    # under way is not made longer): the line is recorded and told to her next draft job; her draft for that group that
    # waits in 待审批 (or is being written) did not hear it, so it is drafted again with it (the Mac is told the operator
    # answered by hand: what he answered is not answered twice).  Her private chat is untouched: a line typed there by
    # hand takes the deal over as before.  "off" (the default): as before, a line by hand in such a group takes over too.
    prm_group_keep_copilot: str = "off"
    # 群里等她那边说完再起草 (PrmService._submit, 2026-11-20; a busy group: each new line of her side put the draft waiting for
    # the admin out of date within a minute): in a group the bot drafts in, a draft job for the lines of her side is
    # handed to the Mac only once nobody of her side has written for this many seconds (the relay's ``ready_at``, kept
    # in its database: a restart in between loses nothing), so a burst is one job and one draft.  The boss's and the
    # others' lines said meanwhile are told to that job; an operator's 「重新起草」 and the console's own jobs are never
    # held back, private chats are untouched.  0 (the default) = off: the 8 s of before.  0-300; a value under 8 is the
    # 8 s of before too.
    prm_group_settle_sec: int = 0
    # 人工接管期间她说话时提醒管理员 (src/prm/takeover_tell.py, 2026-11-24; production data: 14 of 53 deals were in 人工接管
    # after a hand-typed reply, one creator's four lines sat there unseen): "on": while her deal is in 人工接管 and she (or
    # her side in a group, when PRM_GROUP_HER_SIDE counts them) writes, the admin's own chat gets one line for that deal
    # (how many lines, when the latest; never her words), once per takeover; and when the takeover runs out by the clock
    # while lines of hers from it are unanswered, one draft job of them (its draft always waits for a person: she may have been left unanswered on purpose).  Not on the
    # Mac's edge side; the line only with an admin's own chat.  "off" (the default): nothing of it.
    prm_takeover_tell: str = "off"
    # 老板在群里 @ 我们没人管时提醒管理员 (src/prm/boss_at_tell.py, 2026-11-25; a real case 2026-11-24: the boss @-mentioned
    # this account twice in a group the bot had not linked yet, nothing came of it, nobody was told): "on": a boss's @ of
    # this account in any group whose lines reach the PRM service, read on time, is looked at prm_boss_at_tell_min
    # minutes later (2-120, default 10); nothing said there by us since (the bot's ack alone is none), no draft of it
    # waiting for a person or sent: one line in the admin's own chat (the group, when, his first words, why as far as the
    # bot knows).  Whatever PRM_BOSS_ASKS says.  Not on the Mac's edge side; only with an admin's own chat.  "off" (the
    # default): nothing of it.
    prm_boss_at_tell: str = "off"
    prm_boss_at_tell_min: int = 10
    # 说了「稍等」以后没下文时提醒管理员 (src/prm/owed_tell.py, 2026-11-25; the operator: with automatic replies on, does
    # the bot say 「稍等」 and then nothing follows?  A real case of that day: the bot's ack went out in a group, its draft
    # (a promise to check with the boss) waited for a person, nothing knew we had promised to come back): "on": a line
    # of ours that promises to come back (the bot's holding reply or ack whatever it says, a sent draft or a line typed
    # by hand whose words promise: words only) with no real answer there prm_owed_tell_min minutes later
    # (5-240, default 20):
    # one line in the admin's own chat (who, since when, our words, hers, what draft waits for the admin);
    # prm_owed_tell_again_min minutes later (0 = never, else 30-720; default 120) still open: one shorter line, then
    # silence.  Not on the Mac's edge side; only with an admin's own chat; nothing ever to a creator or a boss.  "off"
    # (the default): nothing of it.
    prm_owed_tell: str = "off"
    prm_owed_tell_min: int = 20
    prm_owed_tell_again_min: int = 120
    # ... and its quiet hours (this PC's clock, HH:MM-HH:MM, may pass midnight): a line due inside them is held and goes
    # when they end (the first and the second alike).  "" = never held.  Not the 下班时段 (PRM_NIGHT_AUTO_HOURS: creators
    # go live in the evening).
    prm_owed_tell_quiet: str = "23:00-08:00"
    # 达人的平台号自己找 (src/prm/account_find.py, 2026-11-26; measured: 156 drafts and not one platform action, 13 of the
    # 16 creators holding samples linked to no account): "on": a creator the bot drafts for whose 小红书号 / 抖音号 it does
    # not know is looked up in 聚水潭's 达人广场 by the name she goes by (the worker's `jst find`, no model; one name at
    # most once a week), only exact nickname matches kept, and the admin's own chat asked ONE question (「是这个号 N」 /
    # 「不是这个号 N」); nothing found: her next draft asks her once.  An account she types in a chat is kept (not
    # verified) and looked up the same way.  Not on the Mac's edge side; only with an admin's own chat; nothing ever sent
    # to a creator or a group.  "off" (the default): nothing of it.
    prm_account_find: str = "off"
    # 主页短链接认号 (src/prm/link_resolve.py, 2026-12-02; part of 达人的平台号自己找: only with PRM_ACCOUNT_FIND on, on the
    # WCDB backend): "on": a 小红书 short link (xhslink.com) she or her side shares (a link card, a link of a forwarded
    # 聊天记录, an address in her words) is asked where it goes (one request a hop, its redirect never followed by itself,
    # at most 3 hops, 5 s each, only 小红书's hosts, https, at most 12 an hour, each address once), to learn the profile's
    # user id; the candidate of 聚水潭 whose UID is that id is the profile's account.  Nothing of an address is kept or
    # logged.  "off" (the default): not one request, nothing of it.
    prm_link_resolve: str = "off"
    # 达人资料卡 · 平台号 (src/prm/account_card.py, 2026-12-02; the owner: her ID was sent long before, in the boss's
    # private chat, a group or her private chat, and the bot asked her for it again): "on": every 抖音号 / 抖音 UID /
    # 小红书号 said in a chat of hers (her private chat, her groups, what a boss forwards privately; also read back once
    # from 90 days of history) or on her sample orders is kept on her 资料卡 (prm.db ``creator_facts``) and checked in
    # 聚水潭 by the number (the worker's `jst find`, no model, a few an hour); two different ones: the admin's own chat is
    # asked once (「号 <名字> 1」 / 「号 <名字> 不对」); 「资料卡 <名字>」 shows it, 「号 <名字> 抖音号 <号码>」 sets it.  Not on
    # the Mac's edge side; nothing ever sent to a creator or a group.  "off" (the default): nothing of it.
    prm_account_card: str = "off"
    # 「做事」这一段 (src/prm/tasks.py, 2026-11-26; measured on four weeks of production: 156 drafts, zero platform
    # actions, a person did all 56 real jobs by hand after the bot's 「好的稍等~」): "shadow": a narrow DeepSeek judgement
    # (the worker's ``task_spot``) spots a request of hers that we must do in the back office; a sample order's is
    # prepared to a previewed 聚水潭 order or one exact question (the worker's ``task_prepare``: steps in code, DeepSeek
    # only for one-shot judgements); every notice goes to the admin's own chat only, its first line 「（试运行）」, no
    # draft enters 待审批 and nothing is ever executed: for a trial week against what people do by hand.  "on": the
    # prepared order is a draft waiting for 「执行 N」, the gaps are 「任务 T」 questions, the drafting answer may carry
    # ``task``.  "off" (the default): nothing of it exists at run time.  Phase 1: sample orders only (other kinds are
    # counted, not prepared).  Windows copilot only, never on the Mac's edge side; without PRM_DRAFT_CONTEXT on (the photo
    # gate and its 「对过图」) it stays off and the log says why once.
    prm_tasks: str = "off"
    # 「做事」：管理员说大白话改任务 (src/prm/task_words.py, 2026-12-01; the owner: 「在微信里说话就能改」): "on" while PRM_TASKS is
    # shadow / on: the admin quotes a 「任务 T」 notice, or the 「#N 草稿」 notice of an order a task prepared, and writes
    # what is wrong in his own words (or types 「任务 T <words>」); words no fixed answer takes go to ONE worker job
    # (``task_words``): DeepSeek translates them into operations of a fixed vocabulary (picture N is these codes / this
    # candidate, its colour, add, remove, courier, prepare again, give up), the worker checks each against the catalogue
    # and the task, the bot answers 「任务 T 我理解为：…」 and changes nothing until he quotes that line with 「确认」; the
    # changes then go through the fixed answers' own path.  Ten minutes, another answer, a new preparation: out of date.
    # "off" (the default): such words get the help line as before.
    prm_task_words: str = "off"
    # 万能工具 (src/prm/generic.py, 2026-12-03; the owner: 「能用什么工具直接去用，不要被我们的自动化流程给限死」): "on": this
    # bot takes a draft's ``cli.run`` (one platform write the draft model composes itself: a 小红书 定向计划 / 加款, an 抖音
    # 指定达人专属佣金), held to the families' rules in code, always previewed, run only after 「执行」; it announces
    # ``cli.run:1`` and each family it knows to the workers.  "off" (the default): such an action is refused as before.
    prm_platform_generic: str = "off"
    # 大脑试运行 (src/prm/plan.py, 2026-12-01; the owner: 「我们没有一个大脑去控制我们做的这些工具」): "shadow": every burst of
    # her lines (her side's while PRM_GROUP_HER_SIDE makes them hers, a boss's ask in a group the bot drafts in) is also
    # sent, with what the bot knows of her deal (orders, the open 「做事」 task, drafts waiting, 专属佣金 / 专属链接, 口令,
    # 退样单, what went to her, masked), to ONE deciding step on the worker (``plan``) that says what it would reply and do;
    # the plan is only recorded (table ``plans``), compared ten minutes later with what the existing flows did, and where
    # the two disagree one line goes to the admin's own chat (「（试运行）大脑看 …」, at most one a creator per 30 minutes
    # and six an hour).  Nothing is ever started, sent to her or changed in the existing flows.  "on" (大脑正式版,
    # 2026-12-02; the owner: 「别再搞这些试运行了」): the plan comes FIRST and binds what follows: the draft job of the same
    # lines waits for it (at most PLAN_WAIT_SEC) and carries it (``meta.plan``), the bot starts what lives outside the
    # draft through the existing pipelines (「做事」's sample task, 「建链接」, the account finder, a question to the
    # admin), every write still behind the existing preview and 「执行」; no answer: the old flows, as with "off".
    # "off" (the default): nothing of it.  Windows copilot only, never on the Mac's edge side.
    prm_plan: str = "off"
    # 群还没有群名 (PrmService._waits_for_name, 2026-11-21; real use 2026-11-20: the boss made a group with no name, the bot
    # reaches a chat only by its name in WeChat's search, every approved draft for it failed): an approved draft for a
    # group the bot drafts in that WeChat gives no name waits up to this many hours for the name (kept in prm.db: a
    # restart in between loses nothing) and goes out by the normal send once there is one; still none: it fails as
    # before.  Out of date, 「不发」 or the group closed meanwhile: as a waiting draft.  0 (the default): as before, the send
    # is tried and fails at once.  0-72.
    prm_group_name_wait_hours: int = 0
    # 新群自动起名 (2026-12-03, PRM_GROUP_AUTO_NAME; src/prm/group_auto_name.py, src/wechat/chat_chores.py): a group the bot
    # drafts in that WeChat gives no name is named by the bot through the WeChat window (opened from the session list by
    # the name WeChat makes of its members, its info panel's 「群聊名称」), PRM_GROUP_NAME_TEMPLATE filled in; it counts once
    # WeChat's database says so (the admin told 「已给新群起名「…」」); one try a group a day; WeChat refusing: the admin's
    # line about a group with no name as before.  Windows only.  "off" (the default): nothing of it.
    prm_group_auto_name: str = "off"
    # ... the name: {品牌} PRM_FRIEND_ADD_BRAND, {称呼} her name on the deal (numbers and ids taken out); 16 characters at
    # most filled in (her name cut).  {称呼} once, {品牌} at most once, at most 10 other characters.
    prm_group_name_template: str = "{品牌}&{称呼}"
    # 我们自己的人 (src/prm/boss_groups.py, 2026-11-11): the names of our own people (colleagues) in creators' groups, by
    # their names in this account's contacts (their 备注), comma-separated, at most 10 (this PC's .env only, never the
    # repo), resolved as PRM_GROUP_WITH's bosses are: never "who is she" (the scan, 接群, the boss scan), never her side
    # (prm_group_her_side), their lines context.  A name no one contact has: the console warns and no group is linked or
    # taken over by itself until it is put right.  "" (the default) = none.
    prm_group_ours: str = ""
    # === WeChat edge (src/edge, edge-protocol.md) for the Mac business service ===
    # "on": Windows only receives and sends WeChat messages for the creators the Mac lists;
    # the Mac pulls /edge/* on the relay's port with PRM_EDGE_TOKEN.  Not with PRM_COPILOT.
    prm_edge: str = "off"
    prm_edge_token: str = ""
    edge_db: str = "data/edge.db"
    edge_send_min_gap_sec: int = 3
    edge_send_per_hour: int = 60
    edge_seen_text_sec: int = 1800
    edge_seen_file_sec: int = 600
    edge_keep_days: int = 7
    # Mac 端（WECHAT_BACKEND=edge）：不连本机微信，通过 Windows 的微信边缘收发（D18）。
    # EDGE_URL 是 Windows 边缘的地址，如 http://192.168.1.20:8790；口令同样用 PRM_EDGE_TOKEN
    edge_url: str = ""

    # === OCR fallback (src/wechat/ocr), macOS mac_hybrid backend only ===
    # "on": when the WeChat database cannot be read ocr_fallback_after times in a row, the
    # open chat is read from the screen (Apple Vision) every ocr_poll_sec seconds until the
    # database works again.  Groups only; the speaker of a line is not known.
    ocr_fallback: str = "off"
    ocr_fallback_after: int = 3
    ocr_poll_sec: float = 4.0

    # === Friend management ===
    # AUTO_ACCEPT_FRIENDS=on: every auto_accept_interval_sec seconds the bot opens "新的朋友" in
    # the WeChat window and accepts the pending requests (Windows wcdb backend only).  It takes
    # the screen, so it is off unless asked for; the admin commands 添加好友 / 同意好友 work either way.
    auto_accept_friends: str = "off"
    auto_accept_interval_sec: int = 300
    # It must not get in the way of the person at the computer: every interval it first looks, silently,
    # for a new red badge in WeChat's rail (auto_accept_watch) and does nothing if there is none; a check that
    # needs the screen waits until keyboard and mouse have been still for auto_accept_idle_sec (0 = do not wait);
    # a check is forced every auto_accept_full_check_sec even without a new badge (0 = never).
    auto_accept_idle_sec: int = 60
    auto_accept_watch: str = "on"
    auto_accept_full_check_sec: int = 900
    # At most this many requests accepted automatically a day (WeChat holds back accounts that take on
    # friends in bulk); a risk prompt (「操作过于频繁」) pauses it until the admin switches it on again.
    auto_accept_daily_max: int = 50


def _group_name_template_ok(template: str) -> bool:
    """PRM_GROUP_NAME_TEMPLATE (新群自动起名): {称呼} once, {品牌} at most once, no other brace, at most 10 other
    characters, no line break."""
    template = template.strip()
    rest = template.replace("{称呼}", "").replace("{品牌}", "")
    return (template.count("{称呼}") == 1 and template.count("{品牌}") <= 1 and "{" not in rest and "}" not in rest
            and len(rest) <= 10 and "\n" not in template)


def _validate_config(kwargs: dict) -> None:
    """Validate numeric config values.  Prints clear errors and exits on bad values."""
    errors: list[str] = []

    # poll_interval_sec
    poll_interval_sec = kwargs.get("poll_interval_sec", 1.0)
    if poll_interval_sec < 0.1:
        errors.append(
            f"POLL_INTERVAL_SEC must be >= 0.1, got {poll_interval_sec}"
        )

    # dedup_window_sec
    dedup_window_sec = kwargs.get("dedup_window_sec", 60)
    if dedup_window_sec < 10:
        errors.append(
            f"DEDUP_WINDOW_SEC must be >= 10, got {dedup_window_sec}"
        )

    message_burst_window_sec = kwargs.get("message_burst_window_sec", 2.2)
    if not (0.2 <= message_burst_window_sec <= 8.0):
        errors.append(
            "MESSAGE_BURST_WINDOW_SEC must be between 0.2 and 8.0, "
            f"got {message_burst_window_sec}"
        )

    message_burst_max_messages = kwargs.get("message_burst_max_messages", 5)
    if not (1 <= message_burst_max_messages <= 10):
        errors.append(
            "MESSAGE_BURST_MAX_MESSAGES must be between 1 and 10, "
            f"got {message_burst_max_messages}"
        )

    message_burst_max_chars = kwargs.get("message_burst_max_chars", 200)
    if not (20 <= message_burst_max_chars <= 1000):
        errors.append(
            "MESSAGE_BURST_MAX_CHARS must be between 20 and 1000, "
            f"got {message_burst_max_chars}"
        )

    image_vision_lookback_sec = kwargs.get("image_vision_lookback_sec", 900)
    if not (60 <= image_vision_lookback_sec <= 7200):
        errors.append(
            "IMAGE_VISION_LOOKBACK_SEC must be between 60 and 7200, "
            f"got {image_vision_lookback_sec}"
        )

    image_vision_max_bytes = kwargs.get("image_vision_max_bytes", 5 * 1024 * 1024)
    if not (1024 <= image_vision_max_bytes <= 20 * 1024 * 1024):
        errors.append(
            "IMAGE_VISION_MAX_BYTES must be between 1024 and 20971520, "
            f"got {image_vision_max_bytes}"
        )

    decision_trace_content_chars = kwargs.get("decision_trace_content_chars", 120)
    if not (0 <= decision_trace_content_chars <= 1000):
        errors.append(
            "DECISION_TRACE_CONTENT_CHARS must be between 0 and 1000, "
            f"got {decision_trace_content_chars}"
        )

    for send_setting in ("send_typing_delay", "send_quiet", "send_keep_clipboard", "send_queue", "send_verify_chat",
                         "send_wait_idle", "send_confirm"):
        if kwargs.get(send_setting, "off") not in ("off", "on"):
            errors.append(f"{send_setting.upper()} must be off or on, got {kwargs.get(send_setting)}")
    send_idle_sec = kwargs.get("send_idle_sec", 3.0)
    if not (0 <= send_idle_sec <= 60):
        errors.append(f"SEND_IDLE_SEC must be between 0 and 60, got {send_idle_sec}")
    if kwargs.get("sticker_paste", "file") not in ("file", "image"):
        errors.append(f"STICKER_PASTE must be file or image, got {kwargs.get('sticker_paste')}")
    send_idle_max_wait_sec = kwargs.get("send_idle_max_wait_sec", 30.0)
    if not (0 <= send_idle_max_wait_sec <= 600):
        errors.append(
            f"SEND_IDLE_MAX_WAIT_SEC must be between 0 and 600, got {send_idle_max_wait_sec}"
        )

    claude_relay = kwargs.get("claude_relay", "off")
    if claude_relay not in ("off", "on"):
        errors.append(f"CLAUDE_RELAY must be off or on, got {claude_relay}")
    elif claude_relay == "on":
        # Anyone who can reach the port and knows the token can make the Mac run things.
        if len(str(kwargs.get("claude_relay_token", ""))) < 16:
            errors.append("CLAUDE_RELAY=on needs CLAUDE_RELAY_TOKEN (at least 16 characters, random)")
        # Mac 端（WECHAT_BACKEND=edge）的中转只给本机起草 worker 用，微信里没人能发 cc
        if not (kwargs.get("claude_relay_wxids") or kwargs.get("admin_wxid")) and kwargs.get("wechat_backend") != "edge":
            errors.append("CLAUDE_RELAY=on needs CLAUDE_RELAY_WXIDS or ADMIN_WXID (who may use it)")
        if not re.fullmatch(r"[^\s]{1,10}", str(kwargs.get("claude_relay_prefix", ""))):
            errors.append("CLAUDE_RELAY_PREFIX must be 1-10 characters without spaces")
    if not (1 <= int(kwargs.get("claude_relay_port", 8790)) <= 65535):
        errors.append(f"CLAUDE_RELAY_PORT must be between 1 and 65535, got {kwargs.get('claude_relay_port')}")
    ocr_fallback = kwargs.get("ocr_fallback", "off")
    if ocr_fallback not in ("off", "on"):
        errors.append(f"OCR_FALLBACK must be off or on, got {ocr_fallback}")
    if not (1 <= int(kwargs.get("ocr_fallback_after", 3)) <= 20):
        errors.append(f"OCR_FALLBACK_AFTER must be between 1 and 20, got {kwargs.get('ocr_fallback_after')}")
    if not (1 <= float(kwargs.get("ocr_poll_sec", 4.0)) <= 60):
        errors.append(f"OCR_POLL_SEC must be between 1 and 60, got {kwargs.get('ocr_poll_sec')}")
    claude_relay_only = kwargs.get("claude_relay_only", "off")
    if claude_relay_only not in ("off", "on"):
        errors.append(f"CLAUDE_RELAY_ONLY must be off or on, got {claude_relay_only}")
    elif claude_relay_only == "on" and kwargs.get("claude_relay", "off") != "on":
        errors.append("CLAUDE_RELAY_ONLY=on needs CLAUDE_RELAY=on (it only lets cc be left out)")
    if kwargs.get("claude_relay_long_file", "on") not in ("off", "on"):
        errors.append(f"CLAUDE_RELAY_LONG_FILE must be off or on, got {kwargs.get('claude_relay_long_file')}")
    read_chats = read_chats_names(kwargs.get("claude_relay_read_chats", ""))
    if read_chats is not None:
        if kwargs.get("claude_relay", "off") != "on":
            errors.append("CLAUDE_RELAY_READ_CHATS needs CLAUDE_RELAY=on (the Mac reads over the relay)")
        if len(read_chats) > READ_CHATS_MAX:
            errors.append(f"CLAUDE_RELAY_READ_CHATS must name at most {READ_CHATS_MAX} chats (comma-separated), "
                          f"or be * for every chat")
        elif any(not 1 <= len(name) <= READ_CHATS_NAME_CHARS for name in read_chats):
            errors.append(f"CLAUDE_RELAY_READ_CHATS: each chat name must be 1-{READ_CHATS_NAME_CHARS} characters")
    claude_relay_notify = kwargs.get("claude_relay_notify", "off")
    if claude_relay_notify not in ("off", "on"):
        errors.append(f"CLAUDE_RELAY_NOTIFY must be off or on, got {claude_relay_notify}")
    elif claude_relay_notify == "on" and kwargs.get("claude_relay", "off") != "on":
        errors.append("CLAUDE_RELAY_NOTIFY=on needs CLAUDE_RELAY=on (the tools ask over the relay)")
    agent_send = kwargs.get("agent_send", "off")
    if agent_send not in ("off", "on"):
        errors.append(f"AGENT_SEND must be off or on, got {agent_send}")
    elif agent_send == "on":
        if kwargs.get("claude_relay", "off") != "on":
            errors.append("AGENT_SEND=on needs CLAUDE_RELAY=on (the agent asks over the relay)")
        if read_chats_names(kwargs.get("claude_relay_read_chats", "")) is None:
            errors.append("AGENT_SEND=on needs CLAUDE_RELAY_READ_CHATS (* or chat names): the agent may send only into "
                          "the chats it may read")
        if kwargs.get("wechat_backend") == "edge":
            errors.append("AGENT_SEND=on cannot go on the Mac's edge side (WECHAT_BACKEND=edge): there is no WeChat "
                          "there to send with")
        if kwargs.get("prm_edge", "off") == "on":
            errors.append("AGENT_SEND=on cannot go with PRM_EDGE=on (the Mac would take the agent's lines for an "
                          "operator's hand)")
    agent_mode = kwargs.get("agent_mode", "off")
    if agent_mode not in ("off", "on"):
        errors.append(f"AGENT_MODE must be off or on, got {agent_mode}")
    elif agent_mode == "on":
        if kwargs.get("claude_relay", "off") != "on":
            errors.append("AGENT_MODE=on needs CLAUDE_RELAY=on (the agent asks over the relay)")
        if kwargs.get("wechat_backend") == "edge":
            errors.append("AGENT_MODE=on cannot go on the Mac's edge side (WECHAT_BACKEND=edge): there is no WeChat "
                          "database there to hear the chats from")
        if read_chats_names(kwargs.get("claude_relay_read_chats", "")) is None:
            errors.append("AGENT_MODE=on needs CLAUDE_RELAY_READ_CHATS (* or chat names): the agent hears and reads only "
                          "the chats it may read")
        if kwargs.get("prm_edge", "off") == "on":
            errors.append("AGENT_MODE=on cannot go with PRM_EDGE=on (the Mac's business service would answer the chats "
                          "the agent hears)")
    if not (0 <= int(kwargs.get("claude_relay_progress_min", 3)) <= 120):
        errors.append(
            f"CLAUDE_RELAY_PROGRESS_MIN must be between 0 and 120, got {kwargs.get('claude_relay_progress_min')}"
        )
    if not (20 <= int(kwargs.get("claude_relay_max_chars", 1500)) <= 5000):
        errors.append(
            f"CLAUDE_RELAY_MAX_CHARS must be between 20 and 5000, got {kwargs.get('claude_relay_max_chars')}"
        )
    prm_copilot = kwargs.get("prm_copilot", "off")
    if prm_copilot not in ("off", "on"):
        errors.append(f"PRM_COPILOT must be off or on, got {prm_copilot}")
    elif prm_copilot == "on":
        if kwargs.get("claude_relay", "off") != "on":
            errors.append("PRM_COPILOT=on needs CLAUDE_RELAY=on (the drafts are written on the Mac)")
        # Only when the caller knows it (the console's advanced page checks its own keys only).
        if "private_chat_enabled" in kwargs and not kwargs["private_chat_enabled"]:
            errors.append("PRM_COPILOT=on needs PRIVATE_CHAT_ENABLED=true (creators write in private chats)")
    # (on without PRM_COPILOT, or with PRM_EDGE, it only does nothing: Bot._start_new_friends logs so.  Not refused:
    # turning the copilot off in a hurry must not stop the bot from starting.)
    if kwargs.get("prm_auto_register", "off") not in ("off", "on"):
        errors.append(f"PRM_AUTO_REGISTER must be off or on, got {kwargs.get('prm_auto_register')}")
    # (on without ADMIN_WXID it only does nothing: 「待审批」 says why.  Not refused, as PRM_BOSS_GROUPS is not.)
    if kwargs.get("prm_wechat_review", "off") not in ("off", "on"):
        errors.append(f"PRM_WECHAT_REVIEW must be off or on, got {kwargs.get('prm_wechat_review')}")
    if kwargs.get("prm_wechat_commands", "off") not in ("off", "on"):
        errors.append(f"PRM_WECHAT_COMMANDS must be off or on, got {kwargs.get('prm_wechat_commands')}")
    if kwargs.get("prm_wechat_alerts", "off") not in ("off", "on"):
        errors.append(f"PRM_WECHAT_ALERTS must be off or on, got {kwargs.get('prm_wechat_alerts')}")
    if not (5 <= int(kwargs.get("prm_takeover_min", 120)) <= 1440):
        errors.append(f"PRM_TAKEOVER_MIN must be between 5 and 1440, got {kwargs.get('prm_takeover_min')}")
    if not (0 <= int(kwargs.get("prm_holding_min", 10)) <= 120):
        errors.append(f"PRM_HOLDING_MIN must be between 0 and 120, got {kwargs.get('prm_holding_min')}")
    if not (1 <= len(str(kwargs.get("prm_holding_text", "收到，我确认一下马上回您")).strip()) <= 60):
        errors.append("PRM_HOLDING_TEXT must be 1-60 characters")
    if not (0 <= int(kwargs.get("prm_opening_auto_min", 0)) <= 1440):
        errors.append(f"PRM_OPENING_AUTO_MIN must be between 0 and 1440, got {kwargs.get('prm_opening_auto_min')}")
    if not (1 <= int(kwargs.get("prm_reply_parts", 3)) <= 5):
        errors.append(f"PRM_REPLY_PARTS must be between 1 and 5, got {kwargs.get('prm_reply_parts')}")
    if kwargs.get("prm_send_pace", "on") not in ("off", "on"):
        errors.append(f"PRM_SEND_PACE must be off or on, got {kwargs.get('prm_send_pace')}")
    if str(kwargs.get("prm_night_auto_hours", "") or "").strip():
        from src.prm.gates import night_window

        try:
            night_window(kwargs["prm_night_auto_hours"])
        except ValueError:
            errors.append("PRM_NIGHT_AUTO_HOURS must be HH:MM-HH:MM (like 18:00-09:00, may pass midnight; "
                          f"empty = off), got {kwargs.get('prm_night_auto_hours')}")
    if not (1 <= len(str(kwargs.get("prm_night_holding_text", "收到～您说的我都记下啦，明早第一时间回复您哈～")).strip())
            <= 60):
        errors.append("PRM_NIGHT_HOLDING_TEXT must be 1-60 characters")
    if not (1 <= int(kwargs.get("prm_retention_days", 90)) <= 365):
        errors.append(f"PRM_RETENTION_DAYS must be between 1 and 365, got {kwargs.get('prm_retention_days')}")
    if kwargs.get("prm_commission_after", "delivered") not in ("delivered", "created"):
        errors.append(f"PRM_COMMISSION_AFTER must be delivered or created, got {kwargs.get('prm_commission_after')}")
    if not (0 <= int(kwargs.get("prm_catchup_hours", 12)) <= 72):
        errors.append(f"PRM_CATCHUP_HOURS must be between 0 and 72, got {kwargs.get('prm_catchup_hours')}")
    sync_min = int(kwargs.get("prm_sample_sync_min", 60))
    if not (sync_min == 0 or 10 <= sync_min <= 1440):
        errors.append(f"PRM_SAMPLE_SYNC_MIN must be 0 (off) or between 10 and 1440, got {kwargs.get('prm_sample_sync_min')}")
    if not (1 <= int(kwargs.get("prm_sample_waybill_days", 3)) <= 30):
        errors.append(f"PRM_SAMPLE_WAYBILL_DAYS must be between 1 and 30, got {kwargs.get('prm_sample_waybill_days')}")
    if not (1 <= int(kwargs.get("prm_sample_sign_days", 10)) <= 60):
        errors.append(f"PRM_SAMPLE_SIGN_DAYS must be between 1 and 60, got {kwargs.get('prm_sample_sign_days')}")
    if kwargs.get("prm_signed_hello", "off") not in ("off", "on"):
        errors.append(f"PRM_SIGNED_HELLO must be off or on, got {kwargs.get('prm_signed_hello')}")
    if kwargs.get("prm_ship_each_package", "off") not in ("off", "on"):
        errors.append(f"PRM_SHIP_EACH_PACKAGE must be off or on, got {kwargs.get('prm_ship_each_package')}")
    if kwargs.get("prm_handcards", "off") not in ("off", "on"):
        errors.append(f"PRM_HANDCARDS must be off or on, got {kwargs.get('prm_handcards')}")
    if kwargs.get("prm_draft_context", "off") not in ("off", "on"):
        errors.append(f"PRM_DRAFT_CONTEXT must be off or on, got {kwargs.get('prm_draft_context')}")
    if not (0 <= int(kwargs.get("prm_draft_recent_chat", 0)) <= 60):
        errors.append(f"PRM_DRAFT_RECENT_CHAT must be between 0 (off) and 60, got {kwargs.get('prm_draft_recent_chat')}")
    if kwargs.get("prm_picture_text", "off") not in ("off", "on"):
        errors.append(f"PRM_PICTURE_TEXT must be off or on, got {kwargs.get('prm_picture_text')}")
    if kwargs.get("prm_record_pictures", "off") not in ("off", "on"):
        errors.append(f"PRM_RECORD_PICTURES must be off or on, got {kwargs.get('prm_record_pictures')}")
    if kwargs.get("prm_open_pictures", "off") not in ("off", "on"):
        errors.append(f"PRM_OPEN_PICTURES must be off or on, got {kwargs.get('prm_open_pictures')}")
    if kwargs.get("prm_picture_fetch", "off") not in ("off", "on"):
        errors.append(f"PRM_PICTURE_FETCH must be off or on, got {kwargs.get('prm_picture_fetch')}")
    if kwargs.get("prm_card_waybill", "off") not in ("off", "on"):
        errors.append(f"PRM_CARD_WAYBILL must be off or on, got {kwargs.get('prm_card_waybill')}")
    hello_hours = str(kwargs.get("prm_signed_hello_hours", "10:00-20:00") or "").strip()
    if hello_hours:                                    # (empty: the default, 10:00-20:00)
        from src.prm.gates import night_window

        try:
            night_window(hello_hours)
        except ValueError:
            errors.append(f"PRM_SIGNED_HELLO_HOURS must be HH:MM-HH:MM (like 10:00-20:00), got {hello_hours}")
    if not (0 <= int(kwargs.get("prm_signed_hello_delay_hours", 24)) <= 72):
        errors.append("PRM_SIGNED_HELLO_DELAY_HOURS must be between 0 (at once) and 72, got "
                      f"{kwargs.get('prm_signed_hello_delay_hours')}")
    if kwargs.get("prm_followup_daily", "off") not in ("off", "on"):
        errors.append(f"PRM_FOLLOWUP_DAILY must be off or on, got {kwargs.get('prm_followup_daily')}")
    daily_at = str(kwargs.get("prm_followup_daily_at", "09:30") or "").strip()
    if daily_at:                                       # (empty: the default, 09:30)
        hm = re.fullmatch(r"(\d{1,2}):(\d{2})", daily_at)
        if not hm or int(hm.group(2)) > 59 or not (5 * 60 <= int(hm.group(1)) * 60 + int(hm.group(2)) < 12 * 60):
            errors.append("PRM_FOLLOWUP_DAILY_AT must be HH:MM between 05:00 and 11:59 (the list goes in the morning), "
                          f"got {daily_at}")
    buyin_min = int(kwargs.get("prm_buyin_sync_min", 0))
    if not (buyin_min == 0 or 5 <= buyin_min <= 1440):
        errors.append(f"PRM_BUYIN_SYNC_MIN must be 0 (off) or between 5 and 1440, got {kwargs.get('prm_buyin_sync_min')}")
    site_min = int(kwargs.get("prm_sample_site_min", 0))
    if not (site_min == 0 or 2 <= site_min <= 1440):
        errors.append(f"PRM_SAMPLE_SITE_MIN must be 0 (off) or between 2 and 1440, got {kwargs.get('prm_sample_site_min')}")
    if kwargs.get("prm_sample_site_auto", "off") not in ("off", "on"):
        errors.append(f"PRM_SAMPLE_SITE_AUTO must be off or on, got {kwargs.get('prm_sample_site_auto')}")
    # (on with PRM_SAMPLE_SITE_MIN 0 it only does nothing: no link is made at all.  Not refused, as PRM_SAMPLE_SITE_AUTO
    # is not.)
    if kwargs.get("prm_sample_site_tiers", "off") not in ("off", "on"):
        errors.append(f"PRM_SAMPLE_SITE_TIERS must be off or on, got {kwargs.get('prm_sample_site_tiers')}")
    if not (1 <= int(kwargs.get("prm_sample_site_unmatched_days", 7)) <= 90):
        errors.append("PRM_SAMPLE_SITE_UNMATCHED_DAYS must be between 1 and 90, got "
                      f"{kwargs.get('prm_sample_site_unmatched_days')}")
    friend_add = kwargs.get("prm_friend_add", "off")
    if friend_add not in ("off", "on"):
        errors.append(f"PRM_FRIEND_ADD must be off or on, got {friend_add}")
    if not (1 <= int(kwargs.get("prm_friend_add_daily_max", 10)) <= 30):
        errors.append(f"PRM_FRIEND_ADD_DAILY_MAX must be between 1 and 30, got {kwargs.get('prm_friend_add_daily_max')}")
    if not (30 <= int(kwargs.get("prm_friend_add_gap_sec", 120)) <= 3600):
        errors.append(f"PRM_FRIEND_ADD_GAP_SEC must be between 30 and 3600, got {kwargs.get('prm_friend_add_gap_sec')}")
    if not (1 <= len(str(kwargs.get("prm_friend_add_greeting", "您好，我是{品牌}，百应上联系您的～")).strip()) <= 60):
        errors.append("PRM_FRIEND_ADD_GREETING must be 1-60 characters")
    if len(str(kwargs.get("prm_friend_add_brand", "") or "").strip()) > 20:
        errors.append("PRM_FRIEND_ADD_BRAND must be at most 20 characters")
    remark = str(kwargs.get("prm_friend_add_remark", "抖音-{昵称}") or "").strip()
    if remark and (remark.count("{昵称}") != 1 or len(remark.replace("{昵称}", "")) > 10):
        errors.append("PRM_FRIEND_ADD_REMARK must be empty (no remark) or hold {昵称} once and at most 10 other characters")
    # (on without PRM_FRIEND_ADD, or without ADMIN_WXID, they only do nothing: the console says so.  Not refused, as
    # PRM_BOSS_GROUP_PICK is not.  PRM_FRIEND_ADD_AUTO without PRM_FRIEND_ADD the same: the setting and the log say so.)
    for field, name in (("prm_friend_add_auto_link", "PRM_FRIEND_ADD_AUTO_LINK"),
                        ("prm_friend_add_wechat", "PRM_FRIEND_ADD_WECHAT"),
                        ("prm_friend_add_auto", "PRM_FRIEND_ADD_AUTO")):
        if kwargs.get(field, "off") not in ("off", "on"):
            errors.append(f"{name} must be off or on, got {kwargs.get(field)}")
    auto_hours = str(kwargs.get("prm_friend_add_auto_hours", "09:00-22:00") or "").strip()
    if auto_hours:                                     # (empty: the default, 09:00-22:00)
        from src.prm.gates import night_window

        try:
            night_window(auto_hours)
        except ValueError:
            errors.append(f"PRM_FRIEND_ADD_AUTO_HOURS must be HH:MM-HH:MM (like 09:00-22:00), got {auto_hours}")
    group_raw = str(kwargs.get("prm_group_with", "") or "")
    group_names = [" ".join(n.split()) for n in re.split(r"[,，、;；]", group_raw) if n.strip()]
    if len(group_names) > 3 or len(set(group_names)) != len(group_names):
        errors.append("PRM_GROUP_WITH must name at most 3 different people (comma-separated)")
    elif any(len(n) > 20 or not any(ch.isalnum() for ch in n) for n in group_names):
        errors.append("PRM_GROUP_WITH: each name must be 1-20 characters with a letter, a digit or a Chinese character")
    group_name = str(kwargs.get("prm_group_name", "{品牌}×{昵称}") or "").strip()
    if group_name.count("{昵称}") != 1 or len(group_name.replace("{昵称}", "").replace("{品牌}", "")) > 12:
        errors.append("PRM_GROUP_NAME must hold {昵称} once and at most 12 other characters ({品牌} aside)")
    # (on without PRM_COPILOT or PRM_GROUP_WITH it only does nothing: the console says why.  Not refused, as
    # PRM_AUTO_REGISTER is not.)
    if kwargs.get("prm_boss_groups", "off") not in ("off", "on"):
        errors.append(f"PRM_BOSS_GROUPS must be off or on, got {kwargs.get('prm_boss_groups')}")
    if not (3 <= int(kwargs.get("prm_boss_group_max", 6)) <= 20):
        errors.append(f"PRM_BOSS_GROUP_MAX must be between 3 and 20, got {kwargs.get('prm_boss_group_max')}")
    # (on without PRM_BOSS_GROUPS or PRM_GROUP_HER_SIDE it only does nothing: the console and 「接群」 say why)
    if kwargs.get("prm_boss_group_pick", "off") not in ("off", "on"):
        errors.append(f"PRM_BOSS_GROUP_PICK must be off or on, got {kwargs.get('prm_boss_group_pick')}")
    # (on without PRM_BOSS_GROUPS, PRM_BOSS_GROUP_PICK or PRM_GROUP_HER_SIDE it only does nothing, as the pick does)
    if kwargs.get("prm_group_operators", "off") not in ("off", "on"):
        errors.append(f"PRM_GROUP_OPERATORS must be off or on, got {kwargs.get('prm_group_operators')}")
    # (on without PRM_BOSS_GROUPS, PRM_BOSS_GROUP_PICK or PRM_GROUP_HER_SIDE it only does nothing, as the pick does)
    if kwargs.get("prm_group_anchor", "off") not in ("off", "on"):
        errors.append(f"PRM_GROUP_ANCHOR must be off or on, got {kwargs.get('prm_group_anchor')}")
    # (on without PRM_GROUP_HER_SIDE it only does nothing: 对接人 are of her side by its rule)
    if kwargs.get("prm_staff_chat", "off") not in ("off", "on"):
        errors.append(f"PRM_STAFF_CHAT must be off or on, got {kwargs.get('prm_staff_chat')}")
    boss_call = " ".join(str(kwargs.get("prm_boss_call", "老板") or "").split())
    if not 1 <= len(boss_call) <= 10:
        errors.append(f"PRM_BOSS_CALL must be 1 to 10 characters, got {len(boss_call)}")
    if kwargs.get("prm_linked_groups_auto", "off") not in ("off", "on"):
        errors.append(f"PRM_LINKED_GROUPS_AUTO must be off or on, got {kwargs.get('prm_linked_groups_auto')}")
    if kwargs.get("prm_groups_auto_link", "off") not in ("off", "on"):
        errors.append(f"PRM_GROUPS_AUTO_LINK must be off or on, got {kwargs.get('prm_groups_auto_link')}")
    # (on without PRM_GROUPS_AUTO_LINK or PRM_GROUP_HER_SIDE it only does nothing: the setting and the log say why.  Not
    # refused, as PRM_BOSS_GROUP_PICK is not.)
    if kwargs.get("prm_groups_auto_all", "off") not in ("off", "on"):
        errors.append(f"PRM_GROUPS_AUTO_ALL must be off or on, got {kwargs.get('prm_groups_auto_all')}")
    # (on without PRM_BOSS_GROUPS it only does nothing: there is no card)
    if kwargs.get("prm_groups_wechat_pick", "off") not in ("off", "on"):
        errors.append(f"PRM_GROUPS_WECHAT_PICK must be off or on, got {kwargs.get('prm_groups_wechat_pick')}")
    if kwargs.get("prm_group_her_side", "off") not in ("off", "on"):
        errors.append(f"PRM_GROUP_HER_SIDE must be off or on, got {kwargs.get('prm_group_her_side')}")
    ours_names = [" ".join(n.split()) for n in re.split(r"[,，、;；]", str(kwargs.get("prm_group_ours", "") or ""))
                  if n.strip()]
    if len(ours_names) > 10 or len(set(ours_names)) != len(ours_names):
        errors.append("PRM_GROUP_OURS must name at most 10 different people (comma-separated)")
    elif any(len(n) > 20 or not any(ch.isalnum() for ch in n) for n in ours_names):
        errors.append("PRM_GROUP_OURS: each name must be 1-20 characters with a letter, a digit or a Chinese character")
    if kwargs.get("prm_reach_last_spoke", "off") not in ("off", "on"):
        errors.append(f"PRM_REACH_LAST_SPOKE must be off or on, got {kwargs.get('prm_reach_last_spoke')}")
    if kwargs.get("prm_logistics_group", "off") not in ("off", "on"):
        errors.append(f"PRM_LOGISTICS_GROUP must be off or on, got {kwargs.get('prm_logistics_group')}")
    if kwargs.get("prm_no_holding", "off") not in ("off", "on"):
        errors.append(f"PRM_NO_HOLDING must be off or on, got {kwargs.get('prm_no_holding')}")
    if kwargs.get("prm_groups_review", "off") not in ("off", "on"):
        errors.append(f"PRM_GROUPS_REVIEW must be off or on, got {kwargs.get('prm_groups_review')}")
    if kwargs.get("prm_auto_mode_groups", "off") not in ("off", "on"):
        errors.append(f"PRM_AUTO_MODE_GROUPS must be off or on, got {kwargs.get('prm_auto_mode_groups')}")
    if kwargs.get("prm_boss_asks", "off") not in ("off", "on"):
        errors.append(f"PRM_BOSS_ASKS must be off or on, got {kwargs.get('prm_boss_asks')}")
    boss_ack = " ".join(str(kwargs.get("prm_boss_ask_ack", "好的稍等") or "").split())
    if len(boss_ack) > 30:
        errors.append(f"PRM_BOSS_ASK_ACK must be at most 30 characters (empty: none), got {len(boss_ack)}")
    if kwargs.get("prm_boss_premise", "off") not in ("off", "on"):
        errors.append(f"PRM_BOSS_PREMISE must be off or on, got {kwargs.get('prm_boss_premise')}")
    if kwargs.get("prm_boss_dm", "off") not in ("off", "on"):
        errors.append(f"PRM_BOSS_DM must be off or on, got {kwargs.get('prm_boss_dm')}")
    dm_ack = " ".join(str(kwargs.get("prm_boss_dm_ack", "好的老板") or "").split())
    if len(dm_ack) > 30:
        errors.append(f"PRM_BOSS_DM_ACK must be at most 30 characters (empty: none), got {len(dm_ack)}")
    if kwargs.get("prm_group_keep_copilot", "off") not in ("off", "on"):
        errors.append(f"PRM_GROUP_KEEP_COPILOT must be off or on, got {kwargs.get('prm_group_keep_copilot')}")
    if kwargs.get("prm_takeover_tell", "off") not in ("off", "on"):
        errors.append(f"PRM_TAKEOVER_TELL must be off or on, got {kwargs.get('prm_takeover_tell')}")
    if kwargs.get("prm_boss_at_tell", "off") not in ("off", "on"):
        errors.append(f"PRM_BOSS_AT_TELL must be off or on, got {kwargs.get('prm_boss_at_tell')}")
    if not (2 <= int(kwargs.get("prm_boss_at_tell_min", 10)) <= 120):
        errors.append(f"PRM_BOSS_AT_TELL_MIN must be between 2 and 120 minutes, got {kwargs.get('prm_boss_at_tell_min')}")
    if kwargs.get("prm_owed_tell", "off") not in ("off", "on"):
        errors.append(f"PRM_OWED_TELL must be off or on, got {kwargs.get('prm_owed_tell')}")
    if not (5 <= int(kwargs.get("prm_owed_tell_min", 20)) <= 240):
        errors.append(f"PRM_OWED_TELL_MIN must be between 5 and 240 minutes, got {kwargs.get('prm_owed_tell_min')}")
    again = int(kwargs.get("prm_owed_tell_again_min", 120))
    if again != 0 and not (30 <= again <= 720):
        errors.append(f"PRM_OWED_TELL_AGAIN_MIN must be 0 (no second line) or between 30 and 720 minutes, got {again}")
    quiet = str(kwargs.get("prm_owed_tell_quiet", "23:00-08:00") or "").strip()
    if quiet:                                          # (empty: never held)
        from src.prm.gates import night_window

        try:
            night_window(quiet)
        except ValueError:
            errors.append("PRM_OWED_TELL_QUIET must be HH:MM-HH:MM (like 23:00-08:00, may pass midnight; empty = "
                          f"never held), got {quiet}")
    if kwargs.get("prm_account_find", "off") not in ("off", "on"):
        errors.append(f"PRM_ACCOUNT_FIND must be off or on, got {kwargs.get('prm_account_find')}")
    if kwargs.get("prm_link_resolve", "off") not in ("off", "on"):
        errors.append(f"PRM_LINK_RESOLVE must be off or on, got {kwargs.get('prm_link_resolve')}")
    if kwargs.get("prm_account_card", "off") not in ("off", "on"):
        errors.append(f"PRM_ACCOUNT_CARD must be off or on, got {kwargs.get('prm_account_card')}")
    if kwargs.get("prm_tasks", "off") not in ("off", "shadow", "on"):
        errors.append(f"PRM_TASKS must be off, shadow or on, got {kwargs.get('prm_tasks')}")
    if kwargs.get("prm_task_words", "off") not in ("off", "on"):
        errors.append(f"PRM_TASK_WORDS must be off or on, got {kwargs.get('prm_task_words')}")
    if kwargs.get("prm_platform_generic", "off") not in ("off", "on"):
        errors.append(f"PRM_PLATFORM_GENERIC must be off or on, got {kwargs.get('prm_platform_generic')}")
    if kwargs.get("prm_plan", "off") not in ("off", "shadow", "on"):
        # (2026-12-02: 「on」 built, 大脑正式版: src/prm/plan.py)
        errors.append(f"PRM_PLAN must be off, shadow or on, got {kwargs.get('prm_plan')}")
    if not (0 <= int(kwargs.get("prm_group_settle_sec", 0)) <= 300):
        errors.append(f"PRM_GROUP_SETTLE_SEC must be between 0 (off) and 300 seconds, got "
                      f"{kwargs.get('prm_group_settle_sec')}")
    if not (0 <= int(kwargs.get("prm_group_name_wait_hours", 0)) <= 72):
        errors.append(f"PRM_GROUP_NAME_WAIT_HOURS must be between 0 (off) and 72 hours, got "
                      f"{kwargs.get('prm_group_name_wait_hours')}")
    if kwargs.get("prm_group_auto_name", "off") not in ("off", "on"):
        errors.append(f"PRM_GROUP_AUTO_NAME must be off or on, got {kwargs.get('prm_group_auto_name')}")
    # (only while the switch is on: a typo in an unused template never stops the bot, review 2026-12-03 #11)
    if (kwargs.get("prm_group_auto_name", "off") == "on"
            and not _group_name_template_ok(str(kwargs.get("prm_group_name_template", "") or "").strip()
                                            or "{品牌}&{称呼}")):
        errors.append("PRM_GROUP_NAME_TEMPLATE must hold {称呼} once, {品牌} at most once and at most 10 other characters")
    prm_edge = kwargs.get("prm_edge", "off")
    if prm_edge not in ("off", "on"):
        errors.append(f"PRM_EDGE must be off or on, got {prm_edge}")
    elif prm_edge == "on":
        if kwargs.get("claude_relay", "off") != "on":
            errors.append("PRM_EDGE=on needs CLAUDE_RELAY=on (/edge/* is served on the relay's port)")
        if "private_chat_enabled" in kwargs and not kwargs["private_chat_enabled"]:
            errors.append("PRM_EDGE=on needs PRIVATE_CHAT_ENABLED=true (creators write in private chats)")
        if prm_copilot == "on":
            errors.append("PRM_EDGE and PRM_COPILOT cannot both be on (the edge hands everything to the Mac)")
        edge_token = str(kwargs.get("prm_edge_token", "") or "")
        if len(edge_token) < 32:
            errors.append("PRM_EDGE=on needs PRM_EDGE_TOKEN of at least 32 characters")
        elif edge_token == str(kwargs.get("claude_relay_token", "") or ""):
            errors.append("PRM_EDGE_TOKEN must differ from CLAUDE_RELAY_TOKEN")
    if kwargs.get("wechat_backend") == "edge":
        # Mac 端：去连 Windows 的边缘，自己不是边缘
        edge_url = str(kwargs.get("edge_url", "") or "")
        if not edge_url.startswith(("http://", "https://")):
            errors.append("WECHAT_BACKEND=edge needs EDGE_URL, e.g. http://<Windows 的局域网 IP>:8790")
        if len(str(kwargs.get("prm_edge_token", "") or "")) < 32:
            errors.append("WECHAT_BACKEND=edge needs PRM_EDGE_TOKEN (the same token as on Windows, 32+ characters)")
        if prm_edge == "on":
            errors.append("WECHAT_BACKEND=edge is the Mac side; PRM_EDGE=on is the Windows side - not both")
        if claude_relay == "on" and str(kwargs.get("claude_relay_host", "0.0.0.0")).strip() not in (
                "127.0.0.1", "localhost", "::1"):
            # 起草 worker 在本机，中转不给局域网：别人连上来就能让这台 Mac 跑 Claude
            errors.append("WECHAT_BACKEND=edge with CLAUDE_RELAY=on needs CLAUDE_RELAY_HOST=127.0.0.1 "
                          "(the drafting worker runs on this Mac)")
    for key, low, high, default in (("edge_send_min_gap_sec", 0, 60, 3), ("edge_send_per_hour", 1, 1000, 60),
                                    ("edge_seen_text_sec", 60, 86400, 1800), ("edge_seen_file_sec", 60, 86400, 600),
                                    ("edge_keep_days", 1, 30, 7)):
        if not (low <= int(kwargs.get(key, default)) <= high):
            errors.append(f"{key.upper()} must be between {low} and {high}, got {kwargs.get(key)}")
    auto_accept = kwargs.get("auto_accept_friends", "off")
    if auto_accept not in ("off", "on"):
        errors.append(f"AUTO_ACCEPT_FRIENDS must be off or on, got {auto_accept}")
    if not (10 <= int(kwargs.get("auto_accept_interval_sec", 300)) <= 86400):
        errors.append(
            f"AUTO_ACCEPT_INTERVAL_SEC must be between 10 and 86400, got {kwargs.get('auto_accept_interval_sec')}"
        )
    if not (0 <= int(kwargs.get("auto_accept_idle_sec", 60)) <= 3600):
        errors.append(f"AUTO_ACCEPT_IDLE_SEC must be between 0 and 3600, got {kwargs.get('auto_accept_idle_sec')}")
    auto_watch = kwargs.get("auto_accept_watch", "on")
    if auto_watch not in ("off", "on"):
        errors.append(f"AUTO_ACCEPT_WATCH must be off or on, got {auto_watch}")
    full_check = int(kwargs.get("auto_accept_full_check_sec", 900))
    if full_check != 0 and not (60 <= full_check <= 86400):
        errors.append(f"AUTO_ACCEPT_FULL_CHECK_SEC must be 0 or between 60 and 86400, got {full_check}")
    if not (1 <= int(kwargs.get("auto_accept_daily_max", 50)) <= 300):
        errors.append(f"AUTO_ACCEPT_DAILY_MAX must be between 1 and 300, got {kwargs.get('auto_accept_daily_max')}")

    if errors:
        msg = "配置值无效:\n" + "\n".join(f"  - {err}" for err in errors)
        raise RuntimeError(msg)


def _parse_tasks(raw: str) -> str:
    """PRM_TASKS: off / shadow / on (the usual yes / no spellings of on and off; anything else is left for validation)."""
    value = str(raw or "").strip().lower()
    return "shadow" if value == "shadow" else _parse_switch(value)


def _parse_switch(raw: str) -> str:
    """An off/on switch; accepts the usual yes/no spellings (anything else is left for validation)."""
    value = str(raw or "").strip().lower()
    if value in ("on", "true", "1", "yes", "y"):
        return "on"
    if value in ("", "off", "false", "0", "no", "n", "none"):
        return "off"
    return value


def _split_names(raw: str) -> list[str]:
    return [
        name.strip() for name in re.split(r"[,，]", str(raw or "")) if name.strip()
    ]


READ_CHATS_MAX = 50              # CLAUDE_RELAY_READ_CHATS: chat names at most
READ_CHATS_NAME_CHARS = 40       # ... each at most this long


def read_chats_names(raw) -> list[str] | None:
    """CLAUDE_RELAY_READ_CHATS as written: None = off ("" / "off", or only commas); ``["*"]`` = every chat ("*" /
    "on", any case); else the chat names, each one's runs of white space one space (src/relay/peek.py compares them
    without spaces and case).  Only the format: whether it counts (CLAUDE_RELAY, the edge side) is peek.setting's."""
    value = str(raw or "").strip()
    if value.lower() in ("", "off"):
        return None
    if value.lower() in ("*", "on"):
        return ["*"]
    names = [" ".join(name.split()) for name in _split_names(value)]
    return ["*"] if "*" in names else (names or None)        # (「老板测试,*」: every chat all the same)


def load_config() -> BotConfig:
    """Load configuration from environment variables.

    Returns a validated BotConfig instance.
    Raises RuntimeError if required configuration is missing.
    """
    kwargs: dict = {
        "wechat_backend": os.getenv("WECHAT_BACKEND", "wcdb").strip(),
        "wechat_groups": _decode_wechat_groups(os.getenv("WECHAT_GROUPS", "*")),
        "private_chat_enabled": os.getenv("PRIVATE_CHAT_ENABLED", "false").strip().lower() == "true",
        "private_chats": _decode_wechat_groups(os.getenv("PRIVATE_CHATS", "*")),
        "wechat_data_dir": os.getenv("WECHAT_DATA_DIR", "").strip(),
        "bot_display_name": _sanitize_display_name(os.getenv("BOT_DISPLAY_NAME", "群聊小助手")),
        "admin_wxid": os.getenv("ADMIN_WXID", "").strip(),
        "db_path": os.getenv("DB_PATH", "data/messages.db").strip(),
        "poll_interval_sec": float(os.getenv("POLL_INTERVAL_SEC", "1.0")),
        "dedup_window_sec": int(os.getenv("DEDUP_WINDOW_SEC", "60")),
        "message_burst_enabled": os.getenv("MESSAGE_BURST_ENABLED", "true").strip().lower() == "true",
        "message_burst_window_sec": float(os.getenv("MESSAGE_BURST_WINDOW_SEC", "2.2")),
        "message_burst_max_messages": int(os.getenv("MESSAGE_BURST_MAX_MESSAGES", "5")),
        "message_burst_max_chars": int(os.getenv("MESSAGE_BURST_MAX_CHARS", "200")),
        "image_vision_lookback_sec": int(os.getenv("IMAGE_VISION_LOOKBACK_SEC", "900")),
        "image_vision_max_bytes": int(os.getenv("IMAGE_VISION_MAX_BYTES", str(5 * 1024 * 1024))),
        "log_level": os.getenv("LOG_LEVEL", "INFO").strip(),
        "log_file": os.getenv("LOG_FILE", "data/bot.log").strip(),
        # Voice recognition
        "voice_asr_enabled": os.getenv("VOICE_ASR_ENABLED", "false").strip().lower() == "true",
        "voice_asr_backend": os.getenv("VOICE_ASR_BACKEND", "local_whisper").strip(),
        "voice_asr_language": os.getenv("VOICE_ASR_LANGUAGE", "zh").strip(),
        "voice_openai_api_key": os.getenv("VOICE_OPENAI_API_KEY", "").strip(),
        "voice_openai_base_url": os.getenv("VOICE_OPENAI_BASE_URL", "").strip(),
        "voice_local_model": os.getenv("VOICE_LOCAL_MODEL", "small").strip(),
        "voice_asr_to_simplified": os.getenv("VOICE_ASR_TO_SIMPLIFIED", "true").strip().lower() == "true",
        # Observability (decision trace)
        "decision_trace_enabled": os.getenv("DECISION_TRACE_ENABLED", "true").strip().lower() == "true",
        "decision_trace_path": os.getenv("DECISION_TRACE_PATH", "data/decision_trace.jsonl").strip() or "data/decision_trace.jsonl",
        "decision_trace_content_chars": int(os.getenv("DECISION_TRACE_CONTENT_CHARS", "120")),
        "send_typing_delay": _parse_switch(os.getenv("SEND_TYPING_DELAY", "off")),
        "send_quiet": _parse_switch(os.getenv("SEND_QUIET", "off")),
        "send_idle_sec": float(os.getenv("SEND_IDLE_SEC", "3")),
        "send_idle_max_wait_sec": float(os.getenv("SEND_IDLE_MAX_WAIT_SEC", "30")),
        "send_keep_clipboard": _parse_switch(os.getenv("SEND_KEEP_CLIPBOARD", "on")),
        "send_wait_idle": _parse_switch(os.getenv("SEND_WAIT_IDLE", "off")),
        "sticker_paste": os.getenv("STICKER_PASTE", "file").strip().lower() or "file",
        "send_queue": _parse_switch(os.getenv("SEND_QUEUE", "off")),
        "send_verify_chat": _parse_switch(os.getenv("SEND_VERIFY_CHAT", "on")),
        "send_confirm": _parse_switch(os.getenv("SEND_CONFIRM", "off")),
        "claude_relay": _parse_switch(os.getenv("CLAUDE_RELAY", "off")),
        "claude_relay_token": os.getenv("CLAUDE_RELAY_TOKEN", "").strip(),
        "claude_relay_host": os.getenv("CLAUDE_RELAY_HOST", "0.0.0.0").strip() or "0.0.0.0",
        "claude_relay_port": int(os.getenv("CLAUDE_RELAY_PORT", "8790")),
        "claude_relay_prefix": os.getenv("CLAUDE_RELAY_PREFIX", "cc").strip(),
        "claude_relay_wxids": _split_names(os.getenv("CLAUDE_RELAY_WXIDS", "")),
        "claude_relay_db": os.getenv("CLAUDE_RELAY_DB", "data/claude_relay.db").strip() or "data/claude_relay.db",
        "claude_relay_max_chars": int(os.getenv("CLAUDE_RELAY_MAX_CHARS", os.getenv("CLAUDE_RELAY_LONG_CHARS", "1500"))),
        "claude_relay_only": _parse_switch(os.getenv("CLAUDE_RELAY_ONLY", "off")),
        "claude_relay_progress_min": int(os.getenv("CLAUDE_RELAY_PROGRESS_MIN", "3")),
        "claude_relay_long_file": _parse_switch(os.getenv("CLAUDE_RELAY_LONG_FILE", "on")),
        "claude_relay_read_chats": os.getenv("CLAUDE_RELAY_READ_CHATS", "").strip(),
        "claude_relay_notify": _parse_switch(os.getenv("CLAUDE_RELAY_NOTIFY", "off")),
        "agent_send": _parse_switch(os.getenv("AGENT_SEND", "off")),
        "agent_mode": _parse_switch(os.getenv("AGENT_MODE", "off")),
        "prm_copilot": _parse_switch(os.getenv("PRM_COPILOT", "off")),
        "prm_db": os.getenv("PRM_DB", "data/prm.db").strip() or "data/prm.db",
        "prm_auto_register": _parse_switch(os.getenv("PRM_AUTO_REGISTER", "off")),
        "prm_wechat_review": _parse_switch(os.getenv("PRM_WECHAT_REVIEW", "off")),
        "prm_wechat_commands": _parse_switch(os.getenv("PRM_WECHAT_COMMANDS", "off")),
        "prm_wechat_alerts": _parse_switch(os.getenv("PRM_WECHAT_ALERTS", "off")),
        "prm_takeover_min": int(os.getenv("PRM_TAKEOVER_MIN", "120")),
        "prm_holding_min": int(os.getenv("PRM_HOLDING_MIN", "10")),
        "prm_holding_text": os.getenv("PRM_HOLDING_TEXT", "收到，我确认一下马上回您").strip() or "收到，我确认一下马上回您",
        "prm_opening_auto_min": int(os.getenv("PRM_OPENING_AUTO_MIN", "0")),
        "prm_reply_parts": int(os.getenv("PRM_REPLY_PARTS", "3")),
        "prm_send_pace": _parse_switch(os.getenv("PRM_SEND_PACE", "on")),
        "prm_night_auto_hours": os.getenv("PRM_NIGHT_AUTO_HOURS", "").strip(),
        "prm_night_holding_text": (os.getenv("PRM_NIGHT_HOLDING_TEXT", "收到～您说的我都记下啦，明早第一时间回复您哈～").strip()
                                   or "收到～您说的我都记下啦，明早第一时间回复您哈～"),
        "prm_retention_days": int(os.getenv("PRM_RETENTION_DAYS", "90")),
        "prm_commission_after": os.getenv("PRM_COMMISSION_AFTER", "delivered").strip().lower() or "delivered",
        "prm_catchup_hours": int(os.getenv("PRM_CATCHUP_HOURS", "12")),
        "prm_sample_sync_min": int(os.getenv("PRM_SAMPLE_SYNC_MIN", "60")),
        "prm_sample_waybill_days": int(os.getenv("PRM_SAMPLE_WAYBILL_DAYS", "3")),
        "prm_sample_sign_days": int(os.getenv("PRM_SAMPLE_SIGN_DAYS", "10")),
        "prm_ship_each_package": _parse_switch(os.getenv("PRM_SHIP_EACH_PACKAGE", "off")),
        "prm_signed_hello": _parse_switch(os.getenv("PRM_SIGNED_HELLO", "off")),
        "prm_signed_hello_hours": os.getenv("PRM_SIGNED_HELLO_HOURS", "").strip() or "10:00-20:00",
        "prm_signed_hello_delay_hours": int(os.getenv("PRM_SIGNED_HELLO_DELAY_HOURS", "24")),
        "prm_followup_daily": _parse_switch(os.getenv("PRM_FOLLOWUP_DAILY", "off")),
        "prm_followup_daily_at": os.getenv("PRM_FOLLOWUP_DAILY_AT", "").strip() or "09:30",
        "prm_handcards": _parse_switch(os.getenv("PRM_HANDCARDS", "off")),
        "prm_draft_context": _parse_switch(os.getenv("PRM_DRAFT_CONTEXT", "off")),
        "prm_draft_recent_chat": int(os.getenv("PRM_DRAFT_RECENT_CHAT", "0")),
        "prm_picture_text": _parse_switch(os.getenv("PRM_PICTURE_TEXT", "off")),
        "prm_record_pictures": _parse_switch(os.getenv("PRM_RECORD_PICTURES", "off")),
        "prm_open_pictures": _parse_switch(os.getenv("PRM_OPEN_PICTURES", "off")),
        "prm_picture_fetch": _parse_switch(os.getenv("PRM_PICTURE_FETCH", "off")),
        "prm_card_waybill": _parse_switch(os.getenv("PRM_CARD_WAYBILL", "off")),
        "prm_buyin_sync_min": int(os.getenv("PRM_BUYIN_SYNC_MIN", "0")),
        "prm_sample_site_min": int(os.getenv("PRM_SAMPLE_SITE_MIN", "0")),
        "prm_sample_site_auto": _parse_switch(os.getenv("PRM_SAMPLE_SITE_AUTO", "off")),
        "prm_sample_site_tiers": _parse_switch(os.getenv("PRM_SAMPLE_SITE_TIERS", "off")),
        "prm_sample_site_unmatched_days": int(os.getenv("PRM_SAMPLE_SITE_UNMATCHED_DAYS", "7")),
        "prm_friend_add": _parse_switch(os.getenv("PRM_FRIEND_ADD", "off")),
        "prm_friend_add_daily_max": int(os.getenv("PRM_FRIEND_ADD_DAILY_MAX", "10")),
        "prm_friend_add_gap_sec": int(os.getenv("PRM_FRIEND_ADD_GAP_SEC", "120")),
        "prm_friend_add_greeting": os.getenv("PRM_FRIEND_ADD_GREETING", "").strip() or "您好，我是{品牌}，百应上联系您的～",
        "prm_friend_add_brand": os.getenv("PRM_FRIEND_ADD_BRAND", "").strip(),
        "prm_friend_add_remark": os.getenv("PRM_FRIEND_ADD_REMARK", "抖音-{昵称}").strip(),   # set but empty: no remark
        "prm_friend_add_auto_link": _parse_switch(os.getenv("PRM_FRIEND_ADD_AUTO_LINK", "off")),
        "prm_friend_add_wechat": _parse_switch(os.getenv("PRM_FRIEND_ADD_WECHAT", "off")),
        "prm_friend_add_auto": _parse_switch(os.getenv("PRM_FRIEND_ADD_AUTO", "off")),
        "prm_friend_add_auto_hours": os.getenv("PRM_FRIEND_ADD_AUTO_HOURS", "").strip() or "09:00-22:00",
        "prm_group_with": os.getenv("PRM_GROUP_WITH", "").strip(),
        "prm_group_name": os.getenv("PRM_GROUP_NAME", "").strip() or "{品牌}×{昵称}",
        "prm_boss_groups": _parse_switch(os.getenv("PRM_BOSS_GROUPS", "off")),
        "prm_boss_group_max": int(os.getenv("PRM_BOSS_GROUP_MAX", "6")),
        "prm_boss_group_pick": _parse_switch(os.getenv("PRM_BOSS_GROUP_PICK", "off")),
        "prm_group_operators": _parse_switch(os.getenv("PRM_GROUP_OPERATORS", "off")),
        "prm_group_anchor": _parse_switch(os.getenv("PRM_GROUP_ANCHOR", "off")),
        "prm_staff_chat": _parse_switch(os.getenv("PRM_STAFF_CHAT", "off")),
        "prm_boss_call": " ".join(os.getenv("PRM_BOSS_CALL", "").split()) or "老板",
        "prm_linked_groups_auto": _parse_switch(os.getenv("PRM_LINKED_GROUPS_AUTO", "off")),
        "prm_groups_wechat_pick": _parse_switch(os.getenv("PRM_GROUPS_WECHAT_PICK", "off")),
        "prm_groups_auto_link": _parse_switch(os.getenv("PRM_GROUPS_AUTO_LINK", "off")),
        "prm_groups_auto_all": _parse_switch(os.getenv("PRM_GROUPS_AUTO_ALL", "off")),
        "prm_group_her_side": _parse_switch(os.getenv("PRM_GROUP_HER_SIDE", "off")),
        "prm_reach_last_spoke": _parse_switch(os.getenv("PRM_REACH_LAST_SPOKE", "off")),
        "prm_logistics_group": _parse_switch(os.getenv("PRM_LOGISTICS_GROUP", "off")),
        "prm_no_holding": _parse_switch(os.getenv("PRM_NO_HOLDING", "off")),
        "prm_groups_review": _parse_switch(os.getenv("PRM_GROUPS_REVIEW", "off")),
        "prm_auto_mode_groups": _parse_switch(os.getenv("PRM_AUTO_MODE_GROUPS", "off")),
        "prm_boss_asks": _parse_switch(os.getenv("PRM_BOSS_ASKS", "off")),
        "prm_boss_ask_ack": " ".join(os.getenv("PRM_BOSS_ASK_ACK", "好的稍等").split()),
        "prm_boss_premise": _parse_switch(os.getenv("PRM_BOSS_PREMISE", "off")),
        "prm_boss_dm": _parse_switch(os.getenv("PRM_BOSS_DM", "off")),
        "prm_boss_dm_ack": " ".join(os.getenv("PRM_BOSS_DM_ACK", "好的老板").split()),
        "prm_group_keep_copilot": _parse_switch(os.getenv("PRM_GROUP_KEEP_COPILOT", "off")),
        "prm_group_settle_sec": int(os.getenv("PRM_GROUP_SETTLE_SEC", "0")),
        "prm_takeover_tell": _parse_switch(os.getenv("PRM_TAKEOVER_TELL", "off")),
        "prm_boss_at_tell": _parse_switch(os.getenv("PRM_BOSS_AT_TELL", "off")),
        "prm_boss_at_tell_min": int(os.getenv("PRM_BOSS_AT_TELL_MIN", "10")),
        "prm_owed_tell": _parse_switch(os.getenv("PRM_OWED_TELL", "off")),
        "prm_owed_tell_min": int(os.getenv("PRM_OWED_TELL_MIN", "20")),
        "prm_owed_tell_again_min": int(os.getenv("PRM_OWED_TELL_AGAIN_MIN", "120")),
        "prm_owed_tell_quiet": os.getenv("PRM_OWED_TELL_QUIET", "23:00-08:00").strip(),   # (set empty: never held)
        "prm_account_find": _parse_switch(os.getenv("PRM_ACCOUNT_FIND", "off")),
        "prm_link_resolve": _parse_switch(os.getenv("PRM_LINK_RESOLVE", "off")),
        "prm_account_card": _parse_switch(os.getenv("PRM_ACCOUNT_CARD", "off")),
        "prm_tasks": _parse_tasks(os.getenv("PRM_TASKS", "off")),
        "prm_task_words": _parse_switch(os.getenv("PRM_TASK_WORDS", "off")),
        "prm_platform_generic": _parse_switch(os.getenv("PRM_PLATFORM_GENERIC", "off")),
        "prm_plan": _parse_tasks(os.getenv("PRM_PLAN", "off")),
        "prm_group_name_wait_hours": int(os.getenv("PRM_GROUP_NAME_WAIT_HOURS", "0")),
        "prm_group_auto_name": _parse_switch(os.getenv("PRM_GROUP_AUTO_NAME", "off")),
        "prm_group_name_template": os.getenv("PRM_GROUP_NAME_TEMPLATE", "").strip() or "{品牌}&{称呼}",
        "prm_group_ours": os.getenv("PRM_GROUP_OURS", "").strip(),
        "prm_edge": _parse_switch(os.getenv("PRM_EDGE", "off")),
        "prm_edge_token": os.getenv("PRM_EDGE_TOKEN", "").strip(),
        "edge_url": os.getenv("EDGE_URL", "").strip(),
        "edge_db": os.getenv("EDGE_DB", "data/edge.db").strip() or "data/edge.db",
        "edge_send_min_gap_sec": int(os.getenv("EDGE_SEND_MIN_GAP_SEC", "3")),
        "edge_send_per_hour": int(os.getenv("EDGE_SEND_PER_HOUR", "60")),
        "edge_seen_text_sec": int(os.getenv("EDGE_SEEN_TEXT_SEC", "1800")),
        "edge_seen_file_sec": int(os.getenv("EDGE_SEEN_FILE_SEC", "600")),
        "edge_keep_days": int(os.getenv("EDGE_KEEP_DAYS", "7")),
        "ocr_fallback": _parse_switch(os.getenv("OCR_FALLBACK", "off")),
        "ocr_fallback_after": int(os.getenv("OCR_FALLBACK_AFTER", "3")),
        "ocr_poll_sec": float(os.getenv("OCR_POLL_SEC", "4")),
        "auto_accept_friends": _parse_switch(os.getenv("AUTO_ACCEPT_FRIENDS", "off")),
        "auto_accept_interval_sec": int(os.getenv("AUTO_ACCEPT_INTERVAL_SEC", "300")),
        "auto_accept_idle_sec": int(os.getenv("AUTO_ACCEPT_IDLE_SEC", "60")),
        "auto_accept_watch": _parse_switch(os.getenv("AUTO_ACCEPT_WATCH", "on")),
        "auto_accept_full_check_sec": int(os.getenv("AUTO_ACCEPT_FULL_CHECK_SEC", "900")),
        "auto_accept_daily_max": int(os.getenv("AUTO_ACCEPT_DAILY_MAX", "50")),
    }

    _validate_config(kwargs)

    return BotConfig(**kwargs)


def is_onboarding_done() -> bool:
    """Check if onboarding has been completed without loading full config.

    Uses find_env_file() plus the optional machine-local override. In VM
    deployments, WCDB_KEY can live in .env.local while shared .env keeps the
    common settings.
    """
    onboarding_value = None
    has_real_wcdb_key = False

    for env_path in (find_env_file(), find_local_env_file()):
        if not env_path or not env_path.exists():
            continue
        for line in env_path.read_text(encoding="utf-8").splitlines():
            stripped = line.strip()
            if stripped.startswith("ONBOARDING_DONE="):
                onboarding_value = stripped.split("=", 1)[1].strip().lower()
            elif stripped.startswith("WCDB_KEY="):
                key = stripped.split("=", 1)[1].strip()
                if key and "***" not in key:
                    has_real_wcdb_key = True

    if onboarding_value == "true":
        return True

    # If the key is already present, don't send the user back through the
    # key-extraction flow just because an old shared ONBOARDING_DONE flag says
    # false. Bot startup will still validate the rest of the config.
    if has_real_wcdb_key:
        return True

    return False
