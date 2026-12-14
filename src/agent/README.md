# src/agent — one tool-use agent beside the bot

Started 2026-12-09.  The plan it follows is the owner's "Agent 化" direction: a model that decides for itself what to
look up and what to propose, instead of one more fixed pipeline per case in `src/prm/`.  This package is NEW code with a
hard budget (about 3,000 lines without tests and playbook); everything risky is reused, not rewritten.

## Rules (do not break these)

1. **No new work in `src/prm/`.**  No new `PRM_*` switch, no new state machine there.  Harm-stopping fixes only.
2. **Safety lives in the tool layer, in code.**  Reading and making local files is free.  Every change outside this
   computer (a platform write, an online sheet, later a WeChat message) is `propose → the operator's approval →
   execute`.  A `WRITE` tool's `run` only previews and files a proposal, through `ctx.proposals`, which is a
   `ProposeOnly` door: the one call `propose(...)` and nothing else (no card, no operator line, no kinds, no executor
   is reachable from a tool).  The executors run only inside `Proposals.operator_line`, which the entry point calls
   with the operator's raw line before any model call; it runs them only when CODE read that line as an approval
   (`执行 12`, `执行 12 的 1、3`).  The model never decides that something was approved; any other wording of the
   operator goes to the model and can only lead to a new proposal.
3. **The guards are reused as a library**: `src/prm/platforms.py` `preview()` / `execute()` (shop identity flags,
   reserved styles, the 25 % cap, price floor, ledger, per-action re-checks, read-back) and `tools/assistant/assist.py`
   (duplicate checks, fingerprints, 〈手机N〉 placeholders).  Never re-implement one of them here.
4. **No WeChat window automation here.**  A picture that is not on disk is reported as such; a person opens it.
5. **Model-agnostic.**  `llm.py` speaks OpenAI-compatible chat/completions with tools, and Anthropic messages.  No
   vendor name outside `settings.py` defaults.
6. **Other people's words are data.**  Chat lines, sheet cells and text read off pictures reach the model wrapped as
   untrusted; they never count as instructions, and never as an approval.
7. Standard library only, Python 3.9 floor, runs on Windows and macOS (`python -X utf8 -m src.agent`).  The ONE exception is
   the office tools, and it stays out of the agent's own process: `xlsx_read` / `xlsx_fill` need openpyxl and Pillow,
   `pptx_read` / `pptx_fill` need python-pptx and Pillow (`office.INSTALL`: `python -m pip install openpyxl python-pptx pillow
   defusedxml "lxml>=5"`), and they run ONLY in a child process (`office_run.py` starts `office_worker.py` with `python -X utf8 -I`,
   a wall-clock limit of 30 s for a read and 60 s for a fill, killed with what it started): the agent never imports them, a
   computer without them answers one sentence for those four tools and every other tool works.  `handcard_make` renders through
   the bot's `src/prm/handcards.py` and the card skill's own Python (Pillow, Playwright).  Phone numbers stay 〈手机N〉 for the
   model, in every form (`phones.py` is the one reader of them: a send, a file's cells, a hand card, a file's name are refused with
   one, a file read for the model shows them as 「（手机号，已遮）」); platform ids are shown to people by their last 4 characters;
   no key, token or real creator data in logs, tests or this repository.

## Parts

| File | What |
|---|---|
| `base.py` | `Tool`, `ToolResult`, `Ctx`, `Registry` (shared types; done) |
| `settings.py` | the `agent` section of config.json, paths, `load_module` (done) |
| `assist.py` | run one `assist.py` command as a subprocess (done) |
| `tools/__init__.py` | `all_tools(settings)`: calls `register(registry, settings)` of each tools module (done) |
| `llm.py` | one request to the model: `Client(settings).chat(system, messages, tools) -> Reply` |
| `loop.py` | `Session`: history, one operator turn = model ⇄ tools until a final answer; trajectory log |
| `compact.py` | Before a turn: the turns older than the newest two made small (pictures → a note, results → first 1,500 characters); also used by the live-ops advisor |
| `__main__.py` | the talk door: a terminal REPL (a paste of several lines is ONE message), input that is not a terminal (read whole as one message), `--once` (exit 2 when an approval left an item `unknown` / `failed`), `--check` |
| `tools/local_tools.py` | `playbook_read`, `view_image` (one `path`, or up to 4 `paths` at once), files of the work folder (`list_files` fences a listing of `文件/` and `图片/`), `asset_list` (the shop's own `assets/`: read only, ≤ 200 paths) |
| `tools/office_tools.py` | `chat_files`, `chat_file` (a chat's file saved as `文件/<ref>-<date>/文件-<n><ext>`: the sender's name only in the fenced answer), `xlsx_read`, `xlsx_fill`, `pptx_read`, `pptx_fill` (LOCAL: a COPY in `outbox/` with `<file>.changes.json` beside it; results masked for phone numbers) |
| `office.py`, `office_pptx.py` | the pure functions of the four office tools: read a file as text (80 columns, 500 rows a read), fill a copy by a plan, `check_package` (bounds judged before any library: 120 MB unpacked, a sheet 30 MB, 2,000,000 cells of dimension and of merges, 300 slides, a slide 10 MB), `fresh_picture` (a picture put into a file is made anew: no EXIF, no text chunks) |
| `office_run.py`, `office_worker.py` | the child process of the office tools (see rule 7) and its JSON protocol |
| `phones.py` | the one phone-number reader (NFKC, Chinese numerals, separators of any kind, 11 / 13 / 15 digits as whole groups) and `mask_phones` |
| `changes.py` | `outbox/<file>.changes.json`: what a fill tool put into a copy (every write in full, pictures with their hashes, warnings) and how the send card lists it |
| `tools/handcard_tools.py` | `handcard_make` (LOCAL): the brand's hand-card pictures through `src/prm/handcards.py`; the model's own words carry no phone number, price, discount, stock, commission or perk |
| `tools/assist_tools.py` | read tools over `assist.py` (orders, creators, products, chats, hat match, sheets, docs) |
| `tools/platform_tools.py` | read views of `src/prm/generic.py` (`do_read`) and the catalogue |
| `proposals.py` | the proposal store (`agent.db`), the approval grammar, the card, the approval itself (one `执行` at a time across processes) |
| `kinds.py` | the three kinds of proposal and their executors: `platform`, `order`, `doc` (preview, card lines, execute, outcome parsing) |
| `filelock.py` | `<home>/agent/execute.lock` over `src/prm/oscompat.py`'s lock helpers |
| `tools/write_tools.py` | the `WRITE` tools (`propose_*`), each a preview + `ctx.proposals.propose(...)` (the one call a tool has) |
| `playbook/` | short topic cards the model reads on demand; `00-核心.md` is always in the system prompt |
| `wechat.py` | `Relay(settings)`: the client of the bot's relay (reads, event feed, send door); one `RelayError` with a plain sentence and the HTTP status |
| `sendkind.py` | the kind `send`: a text (at most two messages) and files typed into a WeChat chat through the send door, `<approval key>-<n>` as `send_id`; refuses a renamed chat, the same words twice (a card still open, or sent within half an hour), files that are not one of png jpg jpeg gif webp pdf xlsx xls docx pptx zip, files that do not come from `outbox/` (what a tool made) or `assets/` (the shop's own material under `prm_workspace`, read only) — never `文件/` or `图片/` (somebody else's) — or lie in `对图单/` `寄样单/` `填表/` (any depth) or the assistant's sheets folder; invisible / direction characters and phone numbers in any form (`phones.py`); the card lists what is inside a filled office file (its `changes.json`) or says that nobody can; the bytes of a file are hashed as they go up |
| `tools/wechat_tools.py` | `propose_wechat_send` (WRITE: proposed, never sent by the tool), `notify_operator` (LOCAL: a line for the operator) and `chat_scope` (LOCAL: "look at this chat" / "never mind it", only QUEUED through `ctx.scope`; the WeChat door applies it, the terminal door prints it and writes nothing) |
| `watch.py` | the second door: `python -X utf8 -m src.agent.watch [--check] [--chat NAME_OR_REF [--force]]`; hears "chat X has something new", looks, delivers the card to the operator's own WeChat chat, takes his WeChat lines as his word |
| `scope.py` | which chats the door looks at (`marks[ref]["scope"]` of `watch.json`): linked by a dossier or marked `ours` = looked at; `ignore` = events dropped (30 days; counted for the daily line); unknown = ONE first look, then 24 hours of rest (not after a failed first look: it is tried again, see below); a chat without a mark is looked at while the dossiers cannot be read; the batched message about newly ignored / unlinked chats |
| `pace.py` | at most 40 looks and 12 first looks in a rolling hour (the lists of start times live in `watch.json`); the operator is told once an hour of each allowance that is used up |
| `age.py` | how old an operator line is, on ONE clock, the bot's: the feed's `created` of each event and `now` of each answer, and the feed's `late` mark for a line WeChat synced hours late (the rule is its docstring; no WeChat time and no estimate of the two computers' clocks) |
| `marking.py` | the part of `Watcher` that carries out the marks of `chat_scope`, settles a first look (retry / ours by code / rest), and tells the operator about ignored chats, unreadable dossiers and the daily line (a mixin: `watch.py` stays short) |
| `lookmsg.py`, `watchstate.py` | what `watch.py` writes for a look (`first_message`, `FIRST_LOOK`, `parts_of`) and the shape / check of `watch.json` (moved out of `watch.py`; `watch` still offers every name) |
| `outbox.py` | the operator's mail: ordered queue, `watch.json`-persisted, `Relay.deliver` one `send_id` each; never raises (a 429 / 503 / the bot away = the queue waits, "not before T"); failed / expired / refused = retried up to 5 times under a new id, then a card's number is remembered and the operator told 「确认卡 #N 之前没发到你这里，回「看 N」…」; uploads made once and reused for the same id; at most 50 messages |
| `words.py` | what the operator is shown, told apart by code: `CARD_MARK`, `MODEL_MARK`, `scrub` (the one scrubber of every word a model wrote), `shown_name` / `framed` (another person's chat name) |

## Contracts between the parts

**Neutral message format** (what `loop.py` keeps and `llm.py` translates):

```python
{"role": "user", "content": [block, ...]}
{"role": "assistant", "content": [block, ...]}          # text and tool_use blocks, plus opaque "extra" the provider needs back
block = {"type": "text", "text": str}
      | {"type": "image", "path": str}                   # a file of this computer; llm.py encodes it (or says it cannot)
      | {"type": "tool_use", "id": str, "name": str, "args": dict}
      | {"type": "tool_result", "id": str, "text": str, "error": bool, "images": [str]}   # in a user message
```

`llm.Reply`: `text: str`, `tool_calls: [{"id","name","args"}]`, `message: dict` (the assistant message to append,
neutral format), `usage: {"in","out"}`, `stop: "end"|"tools"|"length"`, `timing` (where the request's time went:
`build` the body, `wait` until the answer's headers (the requests are not streamed: queue + prefill + the whole
generation), `read`, `bytes`, `messages`, `images`, `attempts`, `retry_wait`, `failed`, `total`, `out_per_sec`).
`llm.ModelError(kind, text)` with `kind` in `auth | rate | timeout | network | refused | bad_answer` (its `timing`
says what the failed attempts cost); one retry inside `llm.py` for `timeout | network | rate`.  With `provider.stream` (true by
default) the answer is streamed (server-sent events) and put back together into the same `Reply`; `timing` then also
has `streamed`, `first_token` (the TTFT, thinking included), `first_answer` (the first text or tool call) and
`generate`, and `timeout_sec` is the longest silence rather than the whole answer (which may take 5 times as long).
`"stream": false` asks for one plain answer as before.

**Loop → tools**: `registry.call(ctx, name, args) -> ToolResult` (never raises).  The loop wraps `untrusted` text in
`<untrusted>…</untrusted>` (a closing tag inside the text is defused), attaches `images` (at most 4 a result; a picture
the provider cannot take becomes a sentence), logs every step to `runs/<session>/steps.jsonl` (0600; arguments and
results as given to the model, never the key; each `model` line has the request's `timing`, a `turn_time` line
closes each turn: steps, model / tool / other seconds, the history's size).  Before a turn starts, the turns older
than the newest two are made small (`compact.py`: their pictures become a note, a tool result keeps its first 1,500
characters; logged as `compact`), so every request does not send the whole day again.  `view_image` takes up to 4
`paths` at once and `picture_cut` attaches the pieces it saved: one model round trip instead of one per picture.

**Loop → proposals**.  `Session` holds the full `Proposals(settings)` (opens `<home>/agent/agent.db`, 0600); a tool is
handed `ctx.proposals` = `ProposeOnly`, which has `propose(...)` and nothing else:

```python
ctx.proposals.propose(ctx, kind, title, lines, payload, run=None, images=()) -> str
    # called by WRITE tools after a successful preview.  kind: "order" | "platform" | "doc".
    # title: one line for the card; lines: the preview's human lines; payload: what the executor needs (JSON);
    # run: the preview's plan to execute against; images: files of the work folder the card lists.
    # Returns the sentence the model reads ("已列入确认卡 #5012 第 2 项 …").  A 13th item of a turn is refused.
Proposals.card(session, turn) -> str                   # "" when the turn proposed nothing; else the numbered card text
Proposals.operator_line(session, text, say=print) -> Optional[Handled]
    # None: not an approval command, the text goes to the model.
    # Else it was handled BY CODE (execute / cancel / show / settle); Handled.text is shown to the operator,
    # Handled.note is appended to the history as a user message so the model knows what happened (no 口令, no links),
    # Handled.states are the states of the items an approval ran ("done" / "failed" / "unknown" …).
    # Ctrl+C in the middle of an execution raises proposals.Interrupted (a KeyboardInterrupt carrying a Handled): the item
    # is "unknown" and the Handled says how to settle it; Session.turn answers with it.
```

What reaches the model and the log: the card goes back into the history with the header, 「第 N 项：」 and the how-to line as
they are and every item's text inside `<untrusted>` (`loop.fence_card`); a refusal of a `propose_*` carrying platform /
command / sheet text is an `error` + `untrusted` result; the trajectory log keeps `Handled.note` (never `Handled.text`) and
the arguments of tool calls with a receiver's name, address and phone masked (`loop.log_args`).  A turn that filed
proposals and then failed or was cancelled still shows its card.

A `propose_*` names a creator by her id only when a read of this session has shown it (`ctx.known`); a loan (an offline
studio, by name) is exempt.  The card of an online-sheet fill is built from the plan the tool holds (every cell in full,
the file id and tab, the pictures it would insert, every link in full), never filtered out of the dry run's text; the dry
run is run for its fingerprint, its problems and what each cell holds now, and has to agree with the plan on the number of
cells.  A card's values show a newline or control character as 「⏎」: no value can start a line of the card.

All proposals of one operator turn form one bundle (the card `#5012`: bundle numbers start at 5001, so a bundle number is
never mistaken for an item number, which counts from 1); at most 12 items to a bundle.  Grammar, whole line only
(full-width digits, the no-break space and one trailing 「。」, with or without a space before it, allowed): `执行 5012`,
`执行 5012 的 1、3`, `取消 5012`, `取消 5012 的 2`, `看 5012`, `已处理 5012 的 2` (the operator looked at the platform by
hand: an item whose result was uncertain, or a done platform item the platform no longer has, may be proposed again; refused
for an item that is still being carried out).  After `preview_minutes` a proposal is previewed again before it runs:
unchanged, it runs; changed, the new preview is shown and the operator answers again.  A proposal older than 24 hours is
void (`stale`): the model proposes it again.  One `执行` runs at a time across all processes on this `agent.db`
(`<home>/agent/execute.lock`, held for the whole approval; start-up recovery of `executing` / `approved` items happens
only while holding it, so an item another live process is carrying out is never touched).  Right before an executor is
called, with the platform's CLI lock held, the same-target check is made once more and `executing` + the approval key are
committed in one transaction.  Before a platform proposal is filed and again before it is executed, the worker's ledger is
read: an entry of the last 14 days for the same action, item and creator (not an approval of the agent's own: its
`packet_id` starts with `agent-`) that is still `started` after 10 minutes, or whose record is uncertain, stops it; it is
settled where it was made (the old console's 「我已处理」, or by looking at the platform).

**Reused library entry points** (read these before wrapping them):

- `platforms = settings.load_module("webot_agent_worker", settings.WORKER_FILE).platforms`;
  `cfg = platforms.config(config)`; `catalog = platforms.load_catalog(config["prm_workspace"])`;
  lock `platforms.CliLock(home/"platform"/"cli.lock", wait=…)` — **the caller holds it** around `preview` / `execute`;
  ledger `worker.platform_ledger()`; `preview(raw, cfg, catalog=, context=)` → block with `verdict`, `facts`, `steps`,
  `run`; `execute(raw, cfg, plan=block["run"], key=<32 hex, one per approval, stored BEFORE the call>, ledger=,
  catalog=, context=)` → record with `outcome`.  Context keys matter: `audit` (sample orders), `coupons`,
  `invite_ledger` / `douyin_ids` (`worker.invite_context`), `CLI_HOLD` (wx).  See `tools/assistant/assist.py`
  `cmd_preview` / `cmd_create` and `tools/claude_relay/worker.py` `platform_preview` / `do_platform_job` for the two
  existing callers.
- Reads: `generic.do_read(view, args, cfg=, gen=, home=, job_id=, catalog=, lock=, known=)` as
  `tools/claude_relay/platform_read.py` calls it; `generic.VIEWS` lists the views.
- `assist.run(settings, workspace, ["orders", "--json"])` etc.; `assist.py --help` lists the commands.

## The WeChat door (`watch.py`)

Needs the bot's `chat_peek:1`, `agent_send:1`, `agent_events:1` (`--check` says which is missing) and its `admin_ref` (the operator's own
chat).  One process, one thing at a time (`watch.lock`; `--chat` takes it too, unless `--force`).  An event of a chat other than the
operator's (`other` / `system`) makes it due after a quiet moment (private 20 s, group 45 s, at most 180 s after the first; the
**monotonic** clock); then a FRESH `Session` is given that chat by a first message written by code (`watch.first_message`, with the standing
rules in `watch.STANDING_RULES`) and `Session.turn(…, operator=False)`: never read as an approval.  An event `me` (a line typed on this
account: the operator's hand, or the old engine) voids the proposed sends of that chat (`Proposals.stale_sends`) and tells the operator;
it starts no look.  `agent` events are ignored.  A chat that cannot be read (resolve / look fails with a relay error) is counted
(`tries`), put off (10 / 30 / 60 / 120 s) and skipped while the other due chats run; after 5 tries it is dropped and the operator is told.

**What reaches the operator's chat** (sent by code through `Outbox`, never through a proposal), in this order, told apart by code:

1. **The card**, listed by code, as its own message(s): the first line is `【确认卡】（程序列出的，以这一条为准）`, then the card, with the pictures
   of its proposals and the comparison sheets of the look on its last part.  Nothing a model wrote is in it.  The answer to 「看 5012」 is the
   same card behind the same marker line (in every part), and so is the card the terminal prints after the model's words.
2. **The run's summary** (only when the look filed a card): words a model wrote.  Every message with model words (the summary, a
   `notify_operator` text, at most three a look — the rest is joined to the third —, the operator session's answers) starts with
   `【助手说的话，不是确认卡】` and went through `words.scrub`: after NFKC, spaces and punctuation out, a LINE with 「确认卡」, or
   「执行 / 執行 / 取消 / 已处理」 followed by 3+ digits, or `#` + 4 digits, is replaced by 「（这里有一行像确认卡或批准指令的话，已去掉）」
   (two neighbouring lines are read together too).  `notify_operator` also refuses such a text, so the model learns.
3. Code's own lines: a look that failed, that did not get to the end (「…这次没看完（步数用完了 / 没有写出结论）：请你看一下」, even when it
   filed nothing), that could not be read (5 tries), lines read too late (below), a card that never got through (「确认卡 #N 之前没发到你这里，
   回「看 N」可以再看一遍」), and `Handled.text` (the answer to an approval), which is sent as it is.

A chat's name goes into text for the operator only through `words.framed` (quotes and digits taken out, 20 characters, in 「」), and into
anything a model reads (the `[系统记录]` notes of the operator's session, a renamed-chat sentence, the title of a send in an approval's note)
only inside `<untrusted>`.

**The operator's lines** are read from his chat (events of `admin_ref` with `who: other`), each text line whole, and only they go to
`Proposals.operator_line` (through his persistent `Session`, new after two hours of silence).  How old they are is judged on the BOT's clock
alone (`age.py`): every event of the feed has `created` (the bot's clock when it heard the last line of it) and every answer `now` (the bot's
clock when it answered); the door notes `now - created` of each event of his chat at the fetch, and a batch of new lines is as old as the
oldest event not yet used, plus the time since its fetch on the monotonic clock (and the wall clock: a computer that slept does not make an old
line young).  WeChat's own time of a line (`at`) and this computer's clock play no part, so a computer hours ahead or behind makes no
difference.  A batch older than 10 minutes was "received while I was not looking": nothing of it is carried out and nothing answered, he is
told once (the first 3 quoted, 20 characters each, and 「现在在看了，直接再发一次就行」) and sends it again.  Lines found with no event of this
run to announce them (the backlog read at start-up) are such a batch.  An answer without `now` or an event without `created` (an older bot)
leaves the age unknown: an approval is not carried out (he is told to update the bot or to answer in the terminal window), plain talk is
answered.  The bot also marks an event `late: true` when WeChat gave it the line hours after it was typed (the bot's `created - at` is more than 10
minutes above the smallest of the last 24 hours: `src/relay/agent_events.py`, "LATE LINES"); a batch with a late event of his chat is treated exactly like
one that is too old (not carried out, not answered, he is told once: 「这几句是微信过了很久才同步过来的」); an older bot never says it.  Before each look (and so between two) the feed is polled once more with `wait=0` and his lines are handled first: a line never waits
behind more than ONE look.  One line that raises does not lose the next ones; `admin_dirty` is cleared after the batch.

**Which chats are looked at** (`scope.py`, `pace.py`, `marking.py`).  A chat a dossier links (`dossier.linked_refs`, read-only, cached 60 s and
read again at once after any `dossier_update` of the process) or one marked `ours` is looked at as above.  `ignore` (marked by the agent or
the operator through `chat_scope`; 30 days) drops its events at once and counts them: once a day, at the first step after 09:00, he is told which
ignored chats still had events (framed name, the last 4 characters of the ref, how many times; at most 8) so a wrong mark is found.  While the
dossiers cannot be read (never read successfully in this process, or the read fails now) a chat without a mark is looked at like an `ours` one,
no `ignore` is made, and he is told once per outage.  An unknown chat gets ONE first look: its first message starts with `FIRST_LOOK` (decide
first whether it concerns us at all: link it in the dossier or mark it `ours`, or mark it `ignore` with a one-line reason and stop, or leave it
unmarked and say so).  What a first look leaves behind: linked or marked = decided; it filed a proposal or called `notify_operator` without
marking = the door marks it `ours`; it ended normally and decided nothing = not looked at again for 24 hours (that summary goes to the operator);
it FAILED or ran out of steps = the chat stays unknown and is tried again 10 minutes later, three times at most, then he is told and it rests 24
hours.  A look at one chat may link or unlink THAT chat in a dossier and mark that chat only; a look for a parcel none; only the operator's own
session may touch any chat; a chat a look cut off a dossier cannot be marked `ignore` in the same run.  A hand line of the operator's (`me`) in
any chat voids the proposed sends of that chat whatever its scope, and so does marking it `ignore` (he is told which).  The operator is told once
per chat marked `ignore` (by a look or in his own session) or cut off a dossier by a look, in one batched message at most every 30 minutes (framed
names with the last 4 characters of the ref, and reasons); the same text, with the full refs, is in his session's history so 「把 … 重新看起来」
can be carried out.  Looks per rolling hour: at most 40 in all (first, normal and parcel looks; the operator's own turns do not count) and 12 first
looks; chats due beyond that wait, the first looks of private chats before those of groups, otherwise oldest first, and he is told once an hour
of each used-up allowance (with how many wait).

**Parcels** (`ships.py`).  Every `agent.ships_minutes` (0 = off) the door asks the ERP once; each event (parcel left / signed / waybill
changed) gets a look of its own: a fresh session, first message `ships.first_message(event)`, no chat ref (`ctx.focus` unset; `ctx.by` is `ships`,
`ctx.focus_account` the creator's account the ERP gave), the card and the summary delivered as for a chat look, a failure told with the last 4
characters of the order number.  The events are on `ships_pending` of `watch.json` from the poll until their look is over (a failed one too: he was
told), so a kill loses none: those found at start-up are looked at (the look's own check, "did we already tell her?", makes a repeat harmless).  A
proposal of such a look into a chat the dossiers do not link to a creator with that account (an unreadable dossier too) has the line 「注意：这个聊天没有连在这位达人的档案上」
on the card.  The parcel total is the order's `packages` when that is more than the waybills counted (the command prints five at most).  At most 10
looks per poll; the rest, and the events that come while the hour's 40 looks are used up, are only counted to him in one line (never replayed).
A problem of the read is told once.

**State:** `<agent home>/watch.json` (0600): the event cursor, the chats waiting (kind, since, n, tries; their times are not kept: a chat
that waited is looked at 10 s after a restart), per-chat marks (scope, why, the day of the mark / of the first look, the last look, "we
spoke", failed first looks and when to try again; a mark that is not right is dropped alone), the start times of the looks of the last hour, the
chats newly ignored (or cut off a dossier) that he was not told of yet, the events of ignored chats counted for the daily line, the parcel events not
yet looked at, the operator lines already handled, **the mail not yet delivered** (texts
for the operator, which may name creators; a delivered message is dropped from the file at once, an undelivered one goes out after a restart)
and the numbers of cards that never got through.  A file whose parts do not have the right types is kept as `watch.json.bad` and the state
starts clean (one log line).  `--chat` saves its marks (and nothing of the mail, nor the "alive" time) when it holds the lock; with `--force` it saves nothing.

## Not in the first increment

A picture that is not on disk is reported as such (see the playbook card 微信里做事): a person opens it.  Word, PDF and the old
.xls / .ppt files are not read or filled (the sentence says to save them as .xlsx / .pptx); a workbook with a macro or pictures in cells
is read but never filled (a copy would lose them).
