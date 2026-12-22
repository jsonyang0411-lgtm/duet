# Windows 单机 worker：装法、自检、切换和退回

2026-11-18 · 分支 `win-worker`。这份是给在 Windows 电脑上动手的人看的。代码是在 Mac 上写、在 Mac 上模拟测过的（`tests/test_worker_windows.py`），**还没有在 Windows 上真跑过**：第三节的清单要在那台电脑上照着跑一遍。

## 一、两条路，同一份代码

| | 旧路径（不变，出问题时退回来） | 新路径 |
|---|---|---|
| worker 在哪 | Mac（`start-prm-worker.command`） | 和机器人同一台 Windows 电脑（`start-prm-worker.cmd`） |
| 草稿谁写 | Claude（`prm_provider` 不写或 `enabled: false`） | DeepSeek `deepseek-flash`（`prm_provider.enabled: true`） |
| cc 任务 | Mac 上的 Claude | 不在 Windows 上做：cc 任务留给 Mac 的 `start-admin-worker.command`（或者不开） |

- **同一时间只能有一个写草稿的 worker（`--kinds prm`）在接任务。** 案卷、执行台账、邀约台账、对图记忆都是 worker 那台电脑上的本地文件，两台一起接就各记各的，切换步骤见第四节。
- 两件事可以分开换：DeepSeek 也可以先在 Mac 上开（Mac 的 config.json 里打开 `prm_provider`），worker 搬到 Windows 时也可以先用 Claude（Windows 上有 Claude 的登录时）。分析报告的建议是一次只换一样。
- 机器人要先更新到这个分支（EXE 重新打包）：它认草稿上的 `hold`，DeepSeek 写的、她发了图片的草稿才会一律等人（第二节第 4 条）。换 EXE 前后要对的几样见第二节第 5 条。

## 二、在 Windows 上装起来

### 1. 先装好这些

| 东西 | 要求 | 怎么看装好了 |
|---|---|---|
| Python | 3.12（python.org 的安装包，勾上 Add python.exe to PATH） | `python --version` |
| Git for Windows | 带 Git Bash（Claude Code 用它跑钩子） | `"C:\Program Files\Git\bin\bash.exe" --version`；装在别处就设环境变量 `CLAUDE_CODE_GIT_BASH_PATH` 指向 bash.exe |
| Claude Code | 和测过的一样（2.1.327）；关掉自动更新，版本钉住 | 找到 `claude.exe`：npm 装的在 `%APPDATA%\npm\node_modules\@anthropic-ai\claude-code\bin\claude.exe` |
| Node | 22 以上（平台命令行要） | `node --version` |
| 平台命令行 | douyin-engineering、jushuitan-engineering…（和 Mac 上一样的版本）、调试 Chrome 登录好 | 它们的 README；在 Windows 上是第一次跑。退样单（`jst.return_order`，2026-11-20）要 jushuitan-engineering 有 `return-create` / `returns`：`node bin\jst.mjs return-create --help` 有说明；旧的预览说「聚水潭命令行太旧」、什么都不建 |
| 帽子图库、手卡技能 | 只在 Windows 上打开 `PRM_DRAFT_CONTEXT` / `PRM_HANDCARDS` 时要 | venv 的 Python 在 `venv\Scripts\python.exe` |

- 仓库：`git clone` 后切到这个分支（不要放在 OneDrive 同步的文件夹里）。
- 业务资料目录 `prm_workspace`：放在本机硬盘上，比如 `C:\Users\<你>\prm_workspace`。不能在代码仓库里，不能在 OneDrive 里（同步占位文件是「重解析点」，守卫一律当成链接拒绝），`kb\`、`deals\`、`assets\`、`inbox\` 要是真的文件夹（不能是目录联接 `mklink /J`）。

### 2. 配置 `%USERPROFILE%\.claude-relay\config.json`

照 `tools\claude_relay\config.example.json` 写。路径里用 `/` 最省事（`\` 要写成 `\\`）。和 Mac 上不同的几项：

```json
{
  "relay_url": "http://127.0.0.1:8790",
  "token_file": "C:/Users/<你>/.claude-relay/token",
  "claude_bin": "C:/Users/<你>/AppData/Roaming/npm/node_modules/@anthropic-ai/claude-code/bin/claude.exe",
  "prm_workspace": "C:/Users/<你>/prm_workspace",
  "prm_model": "",
  "prm_timeout_min": 10,
  "platforms": { "dy": "C:/Users/<你>/douyin-engineering", "jst": "C:/Users/<你>/jushuitan-engineering" },
  "prm_provider": {
    "enabled": true,
    "label": "DeepSeek",
    "base_url": "https://api.deepseek.com/anthropic",
    "key_file": "C:/Users/<你>/.claude-relay/deepseek.key",
    "model": "deepseek-flash[1m]",
    "small_model": "deepseek-flash",
    "config_dir": "C:/Users/<你>/.claude-relay/claude-deepseek"
  }
}
```

- `relay_url`：机器人在同一台电脑上，用本机地址；token 和 Windows `.env` 的 `CLAUDE_RELAY_TOKEN` 一样。
- `claude_bin` 可以不写（worker 自己找 `claude.exe`），写的话一定是 `.exe`：写成 `claude.cmd` 时 worker 会说该写哪个。
- 用记事本存这些文件没关系：开头带不带 BOM 都认。
- Mac 的 config.json 里别的设置（`platforms` 的店铺号、`sample_site`、`draft_context`、`products_sync_hours`…）照抄，只改路径。
- `prm_provider` 里可以再写一项 `"picture_hold"`（2026-11-23）：不写或 `"always"` 和以前一样，她发了图片或文件的草稿一律等你看过再发；`"unseen"`：只有她这次的图里有一张**没认出来**（或者发的是 pdf、表格这类不是图的文件）才等你。认出来是指帽子图库对这张图说「有把握」（要开着 `PRM_DRAFT_CONTEXT`），或者这台电脑从图上读出了至少 10 个字（要开着 `PRM_PICTURE_TEXT`）；都认出来时草稿照门槛、下班时段、自动模式走，提示里那一行改成「款式、颜色、编码只照对图结果和认出来的字说」。平台动作照旧一律等「执行」，别的等人规则照旧；转发的聊天记录里的图（`PRM_RECORD_PICTURES`）不算她发的，两种写法下都不让草稿等人。写错的值当 `"always"`，`--check` 那一行后面写着。先用 `"always"` 跑熟，再换成 `"unseen"`。
- `"tasks": {"enabled": true}`（「做事」这一段，2026-11-26，默认没有 = 不接）：机器人 `PRM_TASKS` 是 shadow / on 时，这台 worker 才接认事（`task_spot`）和准备寄样单（`task_prepare`）的任务，用的是上面 `prm_provider` 的 DeepSeek（`small_model`）和它的密钥；`--check` 有一行 `tasks (PRM_TASKS …)`。
- `draft_context` 里可以写 `"model_pick": true`（模型比图，2026-11-24，默认 `false`）：帽子图库连款都没把握的她的图（「没把握」；款有把握、只是颜色没把握的不问），worker 拿 DeepSeek（同一个密钥，`prm_provider.small_model`，`https://api.deepseek.com/chat/completions`）把它和图库最像的 10 款的图放在一起比两次，两次选的同一款写在 `<photo_matches>` 那张图下面，当给你的第一猜测：写进寄样单的这一款照样被对图扣着（「模型比图挑的，图库没把握」），扣着的对图单上看过、点「对过图了」（或微信里「对过图 N」）才建。要 `prm_provider` 开着、`base_url` 是 `api.deepseek.com` 的、密钥文件读得了、venv 里有 Pillow，不然启动时日志一行 WARNING、`--check` 一行 `model pick (draft_context.model_pick): ON BUT NOT USED: …`；能用时是 `… on: DeepSeek deepseek-flash at https://api.deepseek.com/chat/completions (key file found); …`。每张没把握的图多 2 个请求、约 2 秒，一份草稿最多 4 张。不写或 `false` 时什么都不变。细节在 `tools/claude_relay/README.md` 的「模型比图」。

### 3. DeepSeek 的密钥文件

- 新建 `%USERPROFILE%\.claude-relay\deepseek.key`，第一行只有密钥（用记事本粘贴、保存；不要在命令行里敲密钥：PowerShell 会记进历史）。
- 不要放进仓库，不要发在聊天里，不要从 Mac 拷过来：在这台电脑上重新建一份。
- 密钥只进草稿任务 claude 的环境，不进 config.json、命令行、日志；`--check` 只说文件找没找到。

### 4. 启动、停、重启

- 启动：双击 `tools\claude_relay\start-prm-worker.cmd`。它在一个窗口里跑 `python -X utf8 tools\claude_relay\worker.py --stay-awake --kinds prm`，崩了 30 秒后自己再起。python 不在 PATH 上时，先把环境变量 `WEBOT_PYTHON` 设成 python.exe 的完整路径。
- 开机自己起：Win+R 输入 `shell:startup`，把 `start-prm-worker.cmd` 的快捷方式放进去（登录以后打开窗口，和 Mac 的「登录项」一样）。不要做成「不管用户是否登录都要运行」的计划任务：那样没有窗口，Ctrl+C 停不了，而且看不到它在干什么。
- 停：在窗口里按 Ctrl+C，worker 做完手上的任务再退出，窗口问 `Terminate batch job (Y/N)?` 时按 Y。**不要直接关窗口**：Windows 上关窗口会把手上的任务切断（Mac 上关窗口会先收尾）。
- 换了代码要重启（和 Mac 的 `kill -USR1` 一样：做完手上的任务、不接新的、同一个窗口里用新代码再起来）：
  - 命令提示符：`type nul > "%USERPROFILE%\.claude-relay\restart-prm"`
  - Git Bash：`touch ~/.claude-relay/restart-prm`
  - `restart` 这个文件名是这台电脑上的所有 worker，`restart-prm` / `restart-admin` 只是那一种。Mac 上也能这样用。
- 不睡眠：`--stay-awake` 让 Windows 在 worker 运行时不进睡眠。笔记本还要在电源设置里把「合上盖子」设成「不采取任何操作」；锁屏不影响 worker（机器人发微信要不锁屏，那是机器人的事）。
- 日志：`%USERPROFILE%\.claude-relay\worker-prm.log`；每个草稿任务的完整输出在 `logs\prm\`（7 天），守卫拒绝的记录在 `logs\prm\guard.log`。

### 5. 换机器人的 EXE

worker 按合作单编号写案卷 `deals\<合作单编号>.md`。新的 `webot.exe` 要是开的是另一个（空的）数据库，合作单就从 1 号重新编，worker 会把别的达人的事写进原来 1 号、2 号…那几位达人的案卷里。所以重新打包、重启机器人的前后各对一遍：

- 停旧的机器人以前，记下两样：正在跑的 `webot.exe` 的完整路径（任务管理器 →「详细信息」→ 右键 webot.exe →「打开文件所在的位置」），控制台「合作单」页有几张合作单（或者最大的合作单编号）。
- 新的 `webot.exe` 一定从同一个文件夹启动：机器人的数据库在它旁边的 `data\` 里（`data\prm.db`），设置是它旁边的 `.env`。在别的文件夹（另一份仓库、另一个 `dist\`）里打包的，先把旧的 `webot.exe` 改个名留着，把新的拷进原来那个文件夹，再从那里启动。
- 重启以后对一遍：合作单还是那么多张，新草稿的编号接着原来的往下排。
- 要是合作单又从 1 号开始，或者管理员的微信里一下子来了很多条「已自动接群…（N 号，新开的）」，就是机器人在用空的数据库：马上停掉写草稿的 worker（Ctrl+C，在 Mac 上的也一样），控制台和微信里都别批准草稿，再停掉机器人、从原来的文件夹启动 EXE。
- worker 自己也会挡（2026-11-19 起，机器人和 worker 都要是这以后的版本）：机器人的数据库有一个自己的编号，每个草稿任务都带着它；worker 第一次接到它时把编号写进业务资料目录里的 `.prm_db`（一行字），以后只做这个数据库的任务。别的数据库来的任务（起草、清理案卷、平台动作、选款网站、做手卡都算）一律不做：不跑模型、不动案卷，合作单上（平台动作在「待审批」那一份上）写「草稿没写成：没动案卷：这台电脑的案卷属于另一个机器人数据库：先核对 webot.exe 是不是从原来的文件夹启动的（合作单编号有没有从 1 重新开始）；确实换了新库，就把案卷目录里的 .prm_db 删掉再来」。还没有 `.prm_db`、案卷却比机器人的达人多（比如案卷编到 47 号、机器人只有 3 位达人）也不做：「没动案卷：案卷目录里的案卷编到了 47 号，机器人的数据库只有 3 位达人：多半是机器人开在了空的或别的数据库上…」。看到这两句就照上一条办（停 worker、别批准、从原来的文件夹启动 EXE）；机器人回到原来的数据库，任务自己就又能做了，`.prm_db` 不用动。
- 什么时候删 `.prm_db`：只有确定是故意换了新数据库（新的 `prm.db` 要一直用下去），而且旧的案卷已经移走（或者确定要接着用）的时候；删了以后下一个任务把新库的编号写进去。别为了让报错消失去删它：删了它，这个保护就没了。
- `python -X utf8 tools\claude_relay\worker.py --check --kinds prm` 的「case files' bot database (.prm_db)」那一行写着现在的情况：`match`（对得上）、`would adopt`（还没有 `.prm_db`，下一个任务会写）、`MISMATCH`（另一个数据库的案卷）、`case files beyond the bot's parties`（案卷比机器人的达人多）；机器人是旧版时写「the bot does not send a database identity」，那时 worker 和以前一样什么都不查。

### 6. 邀约卡的一天（`invite.py day`）在这台电脑上（2026-11-20，分支 `win-invite`）

- 要的东西：Python、Node（`node` 在 PATH 上，不在就在邀约配置的 `node` 里写 `node.exe` 的完整路径）、douyin-engineering 和 jushuitan-engineering（和 Mac 上一样的版本）、调试 Chrome（`cdp_endpoint`，默认 `http://127.0.0.1:9222`）里登录着百应（`dy_expect_shop_id` 那家店）和聚水潭（`jst_expect_uid` 那个子账号）。
- 邀约配置：`%USERPROFILE%\.claude-relay\platform\creator-invites\config.json`（`start-follow.cmd` 默认找它，worker 的 `invite_day_config` 也写它），照 `tools\creator_invite\config.example.json`，Mac 上那份的值照抄、只改路径：`dy_dir`、`jst_dir` 一定要写（默认是 `~/Desktop/…`，Windows 的桌面常在 OneDrive 里）、`node`、`home`（不写就是上面那个文件夹）、`find.dy_skip_file`、`picks.portraits_file`（不写就是 `<home>\portraits\portraits.json`）、`relay_config`（worker 的 `%USERPROFILE%\.claude-relay\config.json`）。路径用 `/`。`cli_lock` 不写：和 worker 同一把平台命令行的锁。
- 邀约台账整个文件夹从 Mac 拷过来（第四节的表：`platform\creator-invites\`，里面的 `invites.jsonl` 是「同一个人不发第二张」的依据，`plans\` 是看过的人和还能发的清单，`portraits\` 是品牌集中度）；拷过来以后 Mac 上不再跑 plan / run / day / follow：两边各记一份台账就会给同一个人发两张。
- 日报发到管理员微信：机器人的 `.env` 里 `CLAUDE_RELAY_NOTIFY=on`（默认关，要 `CLAUDE_RELAY=on` 和填好的 `ADMIN_WXID`）、重启；邀约配置的 `relay_config` 指 worker 的 config.json。没开的话日报只在 `<home>\day\report-YYYYMMDD.md` 和窗口（worker 起的在 `logs\invite-day.log`）里。
- 默认关着的：`day.send`（`false`：只出清单、挑人、写日报，连预览都没有）、`CLAUDE_RELAY_NOTIFY`、worker 的 `invite_day_hour`（0：不自己起 day）、`day.rate_limit_retry_min`（0：出清单时被限流就停一天、等人 `--resume`）。
- 出清单时被限流（2026-11-21：10:00 第一次搜索就被限流，那天一张卡都没发）：没人坐在这台电脑前时在邀约配置的 `day` 里写 `"rate_limit_retry_min": 60`（30 到 480 分钟）。只在发卡的 day、命令行说是限流（不是验证码）、今天一张卡都还没试、离 `day.hours` 结束还有 30 分钟以上时自己再试一次（今天只这一次；README「列清单时被限流」）；worker 不用改，它每 10 分钟再看一次（退出码 5 不算今天完了）。
- 先手动跑一天、只出清单（会真的读平台：聚水潭找人、百应搜索和按钮，都只读，一张卡都不发；同一天再跑不出第二份清单）：
  `python -X utf8 tools\creator_invite\invite.py day --config "%USERPROFILE%\.claude-relay\platform\creator-invites\config.json" --no-send`
- 这台电脑上和 Mac 不同的地方（代码里已经处理）：写的文件和 Mac 上一个字节都不差（不会多出 `\r`，清单的 CSV 用 Excel 打开没有空行）；没有 SIGTERM，worker 停 day 只靠停止文件，day 在等发卡时段、等 24 小时空位的时候每 2 秒看一次它（Mac 上照旧等 SIGTERM）；状态文件被别的程序（杀毒、备份、编辑器）占着时换文件再试几次；输出总是 UTF-8；清单里提示的下一条命令写的是 `python -X utf8 tools\creator_invite\invite.py run …`；记事本存的带 BOM 的看过名单、`--only @文件` 照样读。弹不了 Mac 的通知：follow 照第 16、20 项。

### 7. 每天的备份（`tools\backup\backup.py`，2026-11-20）

这台电脑的硬盘坏了，合作单、案卷、知识库、邀约台账（「同一个人不发第二张」靠它）就全没了。备份由 Windows 的计划任务每天起一次（不靠 worker：worker 停了也照样备份），只用标准库。

- **备份里有什么**（一个 `webot-backup-YYYYmmdd-HHMMSS.zip`，里面三个文件夹 `bot\`、`workspace\`、`relay\` 和一份 `MANIFEST.json`）：
  - 机器人 `dist\data\` 下面一层的每个 SQLite 数据库（`prm.db`、`messages.db`、`claude_relay.db`…，按文件头认）：用 sqlite3 的 backup API 做一致的快照，机器人开着也行，从不直接拷正在用的文件；每个都做 `PRAGMA integrity_check`；`prm.db` 还记下合作单几张、最大几号、达人几位、数据库编号（和 `.prm_db` 比）。`data\` 下面一层 5 MB 以内的 `.json`（私聊名单这些小设置）。`dist\.env`。
  - 业务资料目录：`kb\`、`deals\`、`inbox\`、`.prm_db`、`assets\`（不要 `assets\products\`：夜里同步商品目录会重新下载）。
  - `%USERPROFILE%\.claude-relay\`：`config.json`、`handcards.json`、`platform\creator-invites\`（不要 `work-*`、`run-*`、`picks-*`、`follow-work`、`brand-work` 这些工作文件夹，不要 `*.log`、`*.lock`）、`platform\ledger\`、`platform\kb-backup\`、`platform\draft-context\`、`platform\sample-site\`。还有这次用的备份配置。
  - 不备份：日志、`outbox*`、`peek`、`platform\hat-index\`（1.4 GB，能重新装）、`platform\win-pack\`、会话、`token`（和 `.env` 里的 `CLAUDE_RELAY_TOKEN` 一样）、`deepseek.key`（在这台电脑上重新建）。`MANIFEST.json` 的 `left_out` 一样一样写着没备份什么、为什么、几个文件多大。
  - 必须有的：`.env`、`data\prm.db`、`kb\`、`deals\`、`config.json`、`platform\creator-invites\`、`platform\ledger\`；少了一样就算失败（照样把有的打包成 `…-partial.zip`）。别的没有就算了。
- **zip 里有密钥（`.env`、`config.json`）和达人的个人信息**：放在这台电脑的用户目录里（权限就是用户目录的，Mac 上是 0600），别放进 OneDrive / 网盘、别发给人；`copy_to` 的 U 盘、移动硬盘要收好；`send_to` 经 Tailscale 发到自己的另一台电脑（加密传过去），那边收到的在「下载」文件夹里，旧的要自己删。
- 配置：照 `tools\backup\config.example.json` 写一份 `%USERPROFILE%\.claude-relay\backup.json`（路径用 `/`；记事本存的也行）：

  | 键 | 不写时 | 是什么 |
  |---|---|---|
  | `bot_dir` | 必填 | `webot.exe` 所在的文件夹（`…\dist`），旁边有 `data\` 和 `.env`。工具从不猜（第 5 条：从别的文件夹启动的机器人开的是另一个数据库） |
  | `relay_home` | `~/.claude-relay` | |
  | `workspace` | `relay_home` 里 `config.json` 的 `prm_workspace` | 业务资料目录 |
  | `dest` | `~/webot-backups` | zip 放哪；旁边有 `last-backup.json`（上一次怎样） |
  | `keep` | `14` | 留最近几份（1–365）；那天有任何问题就什么都不删，最新的一份好的从不删 |
  | `copy_to` | 空 | 另一块盘、U 盘上的文件夹（比如 `D:/webot-backups`）：做好以后拷一份过去、核对 sha256，那边也只留最近 `keep` 份 |
  | `send_to` / `send_timeout` | 空 / `1800` 秒 | Tailscale 里另一台电脑的名字（`tailscale status` 第二列）：`tailscale file cp <zip> <名字>:`；`tailscale.exe` 在 PATH 上或 `C:\Program Files\Tailscale\` 里（别处就写 `tailscale`） |
  | `worker_config` | `relay_home` 里的 `config.json` | 经它告诉管理员（机器人的 `.env` 要 `CLAUDE_RELAY_NOTIFY=on`）；写成 `""` 就不告诉 |
  | `missing_ok` | `[]` | 必须有的里面这台电脑确实没有的几样（写 `MANIFEST.json` 里 `parts` 的 `id`，比如 `"relay/platform/ledger"`） |

- `dest` 默认和机器人在同一块硬盘上：硬盘坏了一起丢。至少配一个 `copy_to`（另一块盘）或 `send_to`（另一台电脑）；都没配时输出和 `last-backup.json` 里有一句「注意」。
- 先手动跑一次（机器人开着就行）：`python -X utf8 tools\backup\backup.py run --config "%USERPROFILE%\.claude-relay\backup.json"`。输出只有个数和大小：「合作单 N 张（最大 M 号）」对着控制台「合作单」页看一眼，退出码 0。上一次怎样：`… backup.py status --config …`。
- 计划任务（命令提示符里一行；`python.exe` 写完整路径，`where python` 看；仓库换成 worker 那一份的路径）：

  ```
  schtasks /create /tn webot-backup /sc daily /st 04:30 /tr "\"C:\Users\<你>\AppData\Local\Programs\Python\Python312\python.exe\" -X utf8 \"C:\Users\<你>\webot\tools\backup\backup.py\" run --config \"C:\Users\<你>\.claude-relay\backup.json\""
  ```

  - 用户登录着才跑（这台电脑一直登着微信），04:30 会闪一下黑窗口。`/tr` 里最多 261 个字符：太长就把仓库放浅一点。那时关着机就等第二天；想开机以后补一次，在「任务计划程序」里这个任务的「设置」勾上「如果过了计划开始时间，立即启动任务」。
  - 马上试一次：`schtasks /run /tn webot-backup`，过一两分钟 `… status …` 是刚才那次。
- 出问题时：管理员微信里一句「备份没成功（11-20 04:30）：找不到案卷 deals。上次成功的是 11-19 04:30 的，详情在 last-backup.json」（zip 好了、只是没拷 / 没发过去时是「备份做好了（…），但没发到 …：…」；配置写错时「备份没做（…）：配置有问题：…」）。成功什么都不说。机器人停着时这句发不出去，只在 `last-backup.json`、退出码里。计划任务根本没跑（被删了、电脑一直关着）没人会说：隔几天 `status` 看一眼。
- 校验一份：`python -X utf8 tools\backup\backup.py verify <zip>`（每个文件的 CRC、清单的数、每个数据库在临时文件夹里重新打开查一遍、合作单的数和备份时记的比；临时文件夹用完删）。
- 恢复：`python -X utf8 tools\backup\backup.py restore <zip> --to <一个空的文件夹>`：只解到那个空文件夹（不是空的、在机器人 / 业务资料目录 / `.claude-relay` 里面的都不做），再照里面的 `RESTORE.md`（中文）一步一步手动放回去：先停 worker 和机器人；只放回坏了或丢了的那几样，原来的先改名留着（数据库旁边的 `-wal`、`-shm`、`-journal` 一起改名）；从原来的文件夹启动 `webot.exe`；「合作单」的张数和最大号和 `RESTORE.md` 写的一样，`worker.py --check` 的 `.prm_db` 一行是 `match`，再开 worker。用完把那个文件夹删掉（里面有密钥和达人的个人信息）。
- 退出码：0 好了；1 备份不全或没做成；2 用法 / 配置不对；3 备份好了、拷 / 发没成；4 另一个备份正在跑。

### 8. 每周周报（`tools\report\weekly.py`，2026-11-20，分支 `win-report`）

每周一早上管理员微信里来一条上一周（周一 00:00 到下周一 00:00，北京时间）的结果，详细的写在 `%USERPROFILE%\.claude-relay\reports\weekly-2026-W46.md` 这样的文件里（0600）。以前这些数要到四个后台里各看一遍，没人收，所以不知道漏斗该调哪一步。七段（2026-11-24 多了第 5 段「寄样后跟进」），每段自己读、自己出错（读不了的那段只有一行「××没读到：原因」，别的照发）：

| 段 | 数从哪来 | 「这一周」是什么 |
|---|---|---|
| 邀约卡 | 邀约台账 `invites.jsonl`（attempt / result）、`follow.jsonl`、`follow-state.json`、`follow.log`（最后几行）、`plans\plan-*.json` 的 `level` | attempt 的时间；按钮变成 4「已建联」算回复、3「已拒绝」算拒绝；累计到这一周结束，回复率 = 回复的人 ÷ 发过卡的人，按等级、按类各算一遍；follow 超过 6 小时没跑（按 follow 自己写的时间，不看文件时间）时说出来：那时回复数会偏少 |
| 加微信 | `prm.db` 的 `friend_adds`、`friend_add_attempts` | 新记录 `created_at`、发出申请 `requested_at`、登记并关联 `linked_at`；「现在」等她通过、等她加我们、通过了没关联、被微信限制 |
| 合作单 | `prm.db` 的 `deals`、`parties`、`deal_events` | 新开 `created_at`；每个阶段现在几张（用 `src\prm\store.py` 的中文阶段名，停用的达人另数） |
| 寄样 | `prm.db` 的 `action_packets`（核验成功的 `jst.sample_order` / `jst.return_order`）、`sample_orders`、`hand_samples` | 寄样单 = 机器人建的（执行结束的时间）+ 手动建的（聚水潭同步读到的申请时间），漏斗最后一步也是这个数；寄出 `sent_at`（两种都算）、签收 `signed_at`（只有机器人建的单，要开着聚水潭同步 `PRM_SAMPLE_SYNC_MIN`）；退样单 |
| 寄样后跟进（2026-11-24，老板：签收 45 天还没给我们出单的要退样） | 先看聚水潭自己：这个子账号的寄样单 `jst samples --mine --status=WAITING_SEND,SENT,SIGNED --page-size=100 [--page=N] --expect-uid=<jst_expect_uid>`（照 worker 读口令、退样单时的读法，只读，一页一次平台命令行的锁，最多 `jst_max_pages` 页：每页是公司最新的 100 张里这个子账号跟进的达人的，更早的读不到），机器人里没登记的达人也在（写「未登记」）；再加 `prm.db` 的 `sample_orders`、`hand_samples`（加 `signed_hellos` 记的签收）、她合作单上的运单号 `shipments`（机器人 30 天后就忘了手动建的单，运单号还在合作单上）、核验成功的退样单（只有机器人建的：聚水潭命令行只能按退回运单号查退样单）；同一个单号、运单号算一张；聚水潭读不了时一句话，表照只有机器人知道的出；出单读两个平台的「近 30 天」（2026-11-25，`followup_window_days`，默认 30：`dy compass talent-list … --window=last30`（要 douyin-engineering 197cead 以后的命令行）、`xhs trade-data … --date=recent_30`，每个平台为跟进多读一次，所以一份周报跑 4 次平台命令；一个平台的近 30 天读不了（命令行太旧不认这个参数、超时、没读到、列表没读全）时这次用销量那一段的近 7 天，表上面说一句；写成 7 就和以前一样只用销量那一段的那一次读）；`reports\followup-state.json`（每次读到的窗口和谁在哪个窗口出了单，号码只记哈希，留 120 天）；借样（2026-11-25）另读机器人的消息存档 `<bot_dir>\data\messages.db`（只读，机器人开着也行）：她的私聊和机器人接手的群（`prm.db` 的 `boss_groups`：群成员里她那边的人，不是这个号、不是老板）里的话，读不了时一句「机器人的消息存档这次没读到（…）：借样的拍摄 / 返图没法看」、这一段和以前一样 | 拿着我们样品的每位达人一行：签收那天（没有签收时间按寄出 + 3 天，标「估」）、签收后第几天（算到这一周结束）、哪天该退样、签收以后出过单没有、状态：该退样（第 `followup_return_days` 天以后、没出单）、该问一句（第 `followup_warn_days` 天以后）、不知道（写着为什么）、正常、已出单、已退样；读到的窗口没盖住她签收以后的每一天（第一次跑、漏跑了一周）时不说她没出单：没到退样日照常、写着周报从哪天起才记 / 哪几天没读到，过了退样日是「不知道」、从不是「该退样」。微信里只在有该退样 / 该问一句时多一行「寄样跟进：持样 N 位；该退样 k 位（名字…）；该问一句 m 位」；从不给达人发任何东西。借样（2026-11-25，运营：线下单里有一种是明星工作室借去给艺人拍摄、拍完寄回，不卖货，老板再借的条件是返图、寄回）：她那边在聊天里发的、带「归还时间 / 归还日期 / 还样时间 / 还样日期」和日子的那条是一笔借样（拍摄日是「拍摄时间 / 拍摄日期」后面的；12/5、12.5、12月5日、2026-12-05 都认；没写年份的按那条消息往前 30 天以后的第一个这一天：12-28 写的 1/5 是明年的；同样的日子 3 天里又发一次算一笔），持样那张表下面自己一张表：提的那天、拍摄、归还、返图（拍摄那天起她那边在那个聊天里发了几张图：要人看一眼是不是这次拍摄的）、寄回（请求以后核验成功的退样单，或者拍摄那天起她那边发了像运单号的号码；号码从不写出来）、状态（还没到拍摄日、该返图、已返图、该寄回（过了归还日没寄回，说明里照说返图）、已寄回、不知道），从不说出单；聚水潭里昵称和她的名字 / 她的群名对得上的线下单（SELF）并进她的借样（几张、最新一张哪天寄出），不再是持样表里的「线下单：没有平台号，出单读不到」，对不上的照旧；有这样的线下单、聊天里却没找到请求（电话里说好的）的是一行「不知道：聊天记录里没找到拍摄 / 归还时间」。微信里只在有该寄回 / 该返图时多一行「借样：该寄回 1 笔（名字）；该返图 1 笔（名字）」。第一次跑以后对着那个群核一遍：拍摄、归还的日子对不对，返图的那几张是不是拍摄的图；群里的话要机器人接手了那个群（「接群」或者老板拉的群）才读得到，借样的工作室要是电话里说的、或者在没接手的群里说的，这里只有「不知道」那一行 |
| 销量 | `dy compass talent-list`（罗盘合作达人）、`xhs trade-data --view=cps --sections=distributors --date=recent_7`（买手数据） | 平台自己的「近 7 天」（一般是昨天往前 7 天）；每个平台成交金额前 `top` 位、订单、退款、合计；哪几位是我们合作单上的（按 prm.db 记的抖音号 / 小红书号 / 平台 ID），其余是老板那边的 |
| 草稿 | `prm.db` 的 `action_packets` | `created_at`；原样发、改了再发、不发、自动发（门槛、下班时段、自动模式、开场白到点），原样率 = 原样发 ÷ 人做了决定的；每一类（寒暄、常见问答…、开场白、带平台动作、群里、20 字以内的短句…）各一个原样率：哪一类以后能白天自动发看它 |

- 配置：照 `tools\report\config.example.json` 建 `%USERPROFILE%\.claude-relay\weekly-report.json`（`weekly-report.cmd` 默认找它；放在别处就设环境变量 `WEEKLY_REPORT_CONFIG`）。`bot_dir` 一定要写：`webot.exe` 所在的文件夹（第 5 条：`dist`，它的 `data\prm.db`）；不写的话加微信、合作单、寄样、草稿四段说没读到。别的不写就是默认：`relay_home` `~/.claude-relay`、`worker_config` `<relay_home>\config.json`（平台命令行、找机器人都靠它；写成空的就不读销量、不发微信）、`invite_home` `<relay_home>\platform\creator-invites`、`dest` `<relay_home>\reports`、`top` 10、`sections` 全部、`cli_lock_wait_seconds` 600、`dy_max_pages` 30、`followup_warn_days` 30（1–89）、`followup_return_days` 45（2–90，要比前一个大；写错是配置错误、退出码 2）、`jst_max_pages` 5（1–20：寄样后跟进读聚水潭寄样单最多几页；要 worker 的 config.json 的 `platforms` 里有 `jst` 和 `jst_expect_uid`，和 worker 建寄样单用的一样）。借样没有设置：读 `bot_dir` 的 `data\messages.db`（机器人 `.env` 里的 `DB_PATH` 改过别的地方时这里读不到，报告里一句话）。路径用 `/`。**以前照例子抄的配置里 `sections` 写着六段的，要加上 `"followup"` 才有寄样后跟进**（不写 `sections` 就是全部）。
- 只读：`prm.db` 用只读方式打开（`mode=ro`，机器人开着也行）；台账只读；平台命令行只跑上面两条只读命令，照 worker 的办法（worker 的 config.json 的 `platforms`、node、超时、抖音带 `--expect-shop-id`），拿着和 worker 同一把平台命令行的锁（`platform\cli.lock`），从不带 `--execute`。
- 微信那条（不超过 600 字）经机器人发：机器人的 `.env` 要 `CLAUDE_RELAY_NOTIFY=on`（和第 6 条的日报一样）。可以写达人的昵称，号码只写最后 4 位，没有手机号、微信号、地址、UID。
- 先手动跑一次、只写文件：`python -X utf8 tools\report\weekly.py run --config "%USERPROFILE%\.claude-relay\weekly-report.json" --no-tell`，打开报告看一眼（会真的读一次两个平台，只读）。`--week 2026-W46` 是指定的那一周，`--days 7` 是到现在为止的 7 天。随时只看寄样后跟进那张表：`python -X utf8 tools\report\weekly.py run --config "%USERPROFILE%\.claude-relay\weekly-report.json" --followup`（天数算到现在；印在窗口里，号码和文件里一样打码；会只读地跑一次两个平台；不写文件、不改 `followup-state.json`、不发微信）。退出码：0 好了、1 文件没写成、2 配置不对、3 写好了但没发到微信（原因在窗口 / 日志里）。
- 计划任务：每周一 09:30，用登录着的这个用户跑（调试 Chrome 在这个用户下面；不是这台电脑上的 AI 助手去跑）。命令提示符里一行（把路径换成仓库所在的地方）：

  `schtasks /create /tn "webot weekly report" /sc weekly /d MON /st 09:30 /it /tr "\"C:\Users\<你>\webot\tools\report\weekly-report.cmd\""`

  `/tr` 最多 261 个字符，所以只写 `.cmd` 的路径；命令、配置和日志在 `tools\report\weekly-report.cmd` 里（`WEBOT_PYTHON` 和 worker 的一样）。它的输出追加到 `%USERPROFILE%\.claude-relay\logs\weekly-report.log`（只有个数和路径，没有名字）。立刻试一次：`schtasks /run /tn "webot weekly report"`。

### 9. 审批工作台（P14，2026-12-16，`agent.ops_console`）

助手（`src.agent.watch`）自己开的一个私有网页：待批的确认卡带大图、勾选批准、驳回并记原因、改话术重新预览、点选对图、选项拍板。批准和取消照样走「执行 N 的 …」「取消 N 的 …」那一道门，和在微信里回完全一样；两边是同一张卡，谁先办算谁的，不会办两次。每一项批准 / 驳回 / 修改（微信里的也算）记进 `agent.db` 的 `feedback_events`，给以后的记忆和信任阶梯用。

网页是可选的：它能做的微信里都能做，不开工作台也一样记反馈。

| 网页上 | 微信里 |
|---|---|
| 勾几项批准 | 「执行 5012 的 1、3」（原来就有） |
| 驳回并记原因 | 「取消 5012 口径不对」「取消 5012 的 2，认错款了」；引用那张卡回「不发了，她已经买了」。先回了「取消 5012」，过后再回一句带原因的，原因补记到那次取消上（`recent_hours` 小时内）。原因开头是「口径不对 / 认错款 / 已手动处理 / 其他」就按那个归类，否则按字面猜 |
| 改话术 | 「改成 5012：新的话」（卡上不止一项时「改成 5012 的 2：…」，或引用那张卡回「改成：…」）：新话列成新卡，原来那项作废 |
| 按你说的改 | 「改 5012：快递改顺丰」（「改 5012 的 1、2：…」，或引用卡回「改：…」）：那几项作废，助手按这句重新提议 |
| 点选对图 / 拍板 | 「退样 1A 2C」「全对」「按推荐」「1B 2A」（P12 起就有） |

一天里第一次光回「取消 N」时，助手在回执后面提示一次怎么带原因。卡号要写出来或者引用那张卡，助手不猜是哪张。

- 开：`config.json` 的 `agent` 里加 `"ops_console": {"enabled": true, "host": "<这台电脑的 Tailscale 地址 100.x.x.x>", "port": 8765, "mode": "hybrid"}`，重启助手；窗口里出现「工作台开好了：http://…/ops/」。`host` 只能是本机、家里内网或 Tailscale 的地址（不能 0.0.0.0、不能公网）；从别的地方连进来的请求一律 403。只想在这台电脑上用就不写 `host`（127.0.0.1）。
- 登录：店主在微信里给助手发「工作台」，回一条地址和一次性登录链接（10 分钟内、只能用一次）；或者在这台电脑上 `python -X utf8 -m src.agent.ops --token` 看口令，在登录页输入。`--new-token` 换口令（所有登录作废，要重启助手）；`--status` 看开没开。口令和签名密钥在 `%USERPROFILE%\.claude-relay\agent\ops_token`、`ops_secret`。
- `mode`：`wechat_only`（默认，卡照旧全发微信，工作台同步显示）；`hybrid`（每张卡在微信里只有一行，图和按钮在工作台）；`console_first`（微信里不再一张卡一条，最多每 `remind_minutes`（默认 10）分钟一条「【待办 N 张】」）。三种模式下微信里回「执行 N」「看 N」「待办」都照常；工作台没开起来（端口被占）时自动退回 `wechat_only`，卡不会丢。
- 其余：`public_url`（手机打开的地址，经网关反代时写；不写就是 `http://host:port/ops/`）、`session_hours` 12、`refresh_sec` 5、`recent_hours` 6。

### 10. 确认新经验与管理记忆（P15）

在店主和助手的微信私聊里，每次单独发一句。M 后面的数字用清单里的实际编号。工作台关闭时这些操作照常可用，开启时也可在「记忆」栏勾选处理。

| 想做什么 | 微信里怎么说 |
|---|---|
| 看候选、适用范围和提炼依据 | 看新经验 |
| 确认一条或多条 | 记住 M1 或 记住 M1 M2 |
| 确认最近一次微信清单中的候选 | 全记住 |
| 丢弃待确认的经验 | 忘掉 M3 |
| 看当前有效的规则 | 看记忆 |
| 停用已生效的规则 | 停用 M1 |

助手空闲时，后台会使用现有模型提炼修改或取消的原因、店主亲手覆盖待发话术的示例、以及「以后这类表把原图一起发」等私聊纠偏。复盘会增加模型调用。单独取消默认等 5 分钟再复盘，方便补原因。没有明确规律或无法安全确定收件对象的材料可跳过。未确认的候选不会进入看群上下文，确认也不会触发发送、改价或建单。

- 当期品牌口径需要截止日期，按本机当地时间在截止日次日零点失效。达人偏好只用于明确关联的对象，踩坑提醒按聊天场景匹配。每次看群最多附 8 条、共 1200 字，独立于静态 Playbook。
- 每天按本机时间 18:00 汇总新候选，最多 5 条。遇到静默时段顺延。没有新候选就不推送，想随时查看可发「看新经验」。
- 无需改配置即可使用。可在 config.json 的 agent 下配置 `"memory": {"enabled": true, "digest_at": "18:00", "daily_limit": 5, "reason_minutes": 5, "poll_sec": 60, "max_items": 8, "max_chars": 1200}`。汇总上限可设 1–5 条，补原因等待 5–10 分钟，后台检查间隔 5–600 秒。把 enabled 设为 false 并重启可关闭复盘和召回，保留本机记忆库。
- 规则和审核状态放在助手目录的 `memory.db`。复盘进度只保留 P14 事件编号、时间及重试状态。亲手回复和私聊纠偏的待处理信号只在内存中排队，重启后可能丢失。不要把本地数据库或原始聊天附在更新回报里。
- 更新后可先在私聊发「看新经验」和「看记忆」验证入口。不要拿真实待批订单做执行测试。回退到 P14 或更早的版本时，若手动加过 agent.memory，需先恢复旧版配置，避免旧版拒绝陌生字段。

### 11. 店主微信查缺货、调库存（P15.1）

- 只查可以说「看一下抖音所有在售达人链接，哪些颜色尺码低于 10 件」「查微信小店生效专属营销里，哪些商品没库存」。抖音按渠道规格的在售数筛，微信按商品规格库存筛，活动剩余量另列。微信不包含只有佣金计划、没有生效专属营销的链接。
- 明确要改时可以说「给这个抖音链接的黑色 M 加 100 件 7 天预售，现货不动」「把微信小店这款白色 L 的商品库存减 2 件」。说清平台、款色尺码、增减数和发货批次。先看完整确认卡，核对商品和影响范围后引用回复「执行」或「取消」。工作台只显示摘要时用「看 编号」。一项里的多行一起批准。想只改几行，取消重列。
- 仅店主会话和本机终端开放。stock_scan 返回查询号和行号。below 为严格小于，offset 沿用同一快照翻页。propose_stock 只接受最近一页的行号，每行用同一增量。spot 调抖音现货，pre 调已有 7 天预售，channel 只调独立渠道额度，wx 调微信小店共享商品库存。不会开预售、改价、改佣金或修改微信专属营销额度。
- 独立渠道补货先合并同一 SKU 的主库存增量，读回后按渠道逐个预检、分配并复查。共享链接相同 SKU 只补一次。仅减少渠道额度会退回主商品，主商品减量须另行确认。分仓、异常占用、缺失批次和不完整清单会拦截。大范围巡查逐条读详情，可能需要几分钟。
- 执行前再次检查店铺和库存。各平台写入不能整批回滚。部分成功、超时、读回不符都会停止，未核实的同规格不允许重提。先查主商品、目标渠道和其他渠道占用，确认结果后用「已处理 编号 的 项号」结清，再对剩余缺口预览。不要原样重跑。
- 依赖 platforms.dy、dy_expect_shop_id 和对应抖店 CLI 分批功能，微信依赖 platforms.wx、wx_expect_shop 和 item-catalog、ex-list、item-stock。保留已登录店铺。可选配置 agent.stock_max_delta（每规格和合并后主商品增减上限，默认 500）、agent.stock_max_rows（每页默认 50，最多 100）、agent.stock_read_seconds（单次查询超时，默认 900 秒）。库存不会由全自动模式批准。

### 12. 动态信任阶梯（P16）

本节说明原有「全自动」模式。配套新版桌面启动助手后，店主还可在微信私聊单独发送 `开启全权托管`，允许本次运行对监听范围内的新提议自动审批，包括接案、报价、建单和平台写入，无需再点桌面确认。发送 `全权托管状态` 查询，发送 `关闭全权托管` 恢复原设置。该授权不改信任等级，重启后失效。详见[全权托管](Phase2-桌面运行与离线预览.md#全权托管)。

P19 从执行入口限制高风险动作。历史上的九类动作分别从 **L2 人工审批** 开始。原先打开的托管、私信、群聊、自动接话开关都保留。即便开着全自动，也只会自动办理店主已转正的标准动作。私聊发 `信任状态` 或 `自动状态` 查看权限和原样通过率。工作台登录后也可在「信任」查看，升降级只认店主微信私聊的整条文字指令。

| 单元 | 适用范围 |
| --- | --- |
| `send.routine_ack` | 常规接话，包括群里处理前先回的一句「稍等」 |
| `send.standard_qa` | 尺码、材质、货盘、标准退样地址等常规答复 |
| `send.waybill` | 发货事件中运单号与本次发出清单一致，且聊天与账号相符 |
| `send.clean_handcard` | 手卡渲染和视觉自检通过，佣金及折扣合规，文件未变 |
| `order.return_std`、`order.sample_std` | 寄样、退样固定 L2，逐次人审 |
| `platform.xhs_plan_std`、`platform.dy_link_std` | 定向、券、佣金、渠道品固定 L2，逐次人审 |
| `office.sheet_clean` | 发送通过视觉自检的标准 xlsx 副本。在线表直接写入仍需确认 |

**店主怎么用**

- 收到「转正申请」后，单独发 `同意转正 send.routine_ack` 或 `拒绝转正 send.routine_ack`。其他动作换成对应单元名。未达标、没有申请、迟到的指令都不能升权。
- 随时发 `降级 send.routine_ack` 撤回授权。拒绝、降级和熔断后要重新积累人工样本。发 `托管模式 关` 可暂停全部自动办理。
- 助手自动办错了，发 `信任状态` 查看最近自动项的卡号和项号。例如发 `纠偏 5001 的 1：应先确认材质`。只更正统计，不会撤单、重做或补发。需要知道卡上原文时用 `看 5001`。亲手回复覆盖了未发出的提议或静默顺延消息，也会计为驳回。已发消息之后的新对话不会被猜成纠偏。
- 半自动仍只允许开关范围内的常规消息。自检成品交付还要求全自动。建单、平台写入、调库和价格、库存承诺均须逐次人审，历史转正权限不能放行。一个组合中任一动作未转正，整组等审批。原有的独立接话拆分仍需单独通过接话权限和内容检查。静默顺延在实际发出前再次核验权限，降级后不再发出。主动指定时间的定时消息先出确认卡，已经手动批准的按原计划发送。

**统计与保护**

使用原有 `agent.db`，按提议项去重，读取可核实的历史微信和工作台反馈。每类默认统计最近 20 项，记录原样通过、修改、驳回、执行失败。结果不确定按失败计，先核对原单。自动成功记入运行统计，事后纠偏替换原成功，不参与新一轮转正的人工样本积累。无法分类或缺少核验材料的动作保留人工确认。

默认至少 15 个样本、原样通过率至少 95%、最近 10 次无异常才申请。连续 2 次异常或最近 10 次异常率超过 15% 时自动降回 L2，私聊通知店主。启用 P15 时同步交给后台复盘，产生的经验仍需店主确认。

26%–30% 特批佣金、低于标准折扣、保价和坑位承诺、借样、7 天内加寄、允许重寄、待定交付物及所有调库都等人工确认。原有平台上限和预览检查照常执行。不要放宽旧配置来尝试绕过确认。

默认不必改配置。需要收紧条件时可在 `agent.trust` 写入下列字段，重启后生效。缩短统计窗口时不能低于最少样本数。配置不能指定自动授权名单。

```json
{
  "window": 20,
  "min_samples": 15,
  "approval_pct": 95,
  "clean_run": 10,
  "consecutive": 2,
  "max_error_pct": 15
}
```

离线自测可运行 `python -m pytest tests/test_agent_p16_trust.py -q`。验收先在店主私聊查看信任状态，不用真实单据测试升权。回退旧版本前关闭托管，核对未发的定时和静默顺延消息，备份数据库并移除自行添加的 `agent.trust` 配置。旧版本无法执行 P16 限制。

### 13. 线上达人按商家编码寄样与识图索引（P15.2，接在 P16 之后）

**先核对机器**。用实际运行目录和分支核对助手提交、聚水潭 CLI 版本及本机配置。聚水潭以支持线上达人、独立成本店和整单 ERP 商品的 `0217241` 为测试基线。保留现有平台目录、子账号、成本店映射、快递、P16 信任账本和所有待审批项。验收不提交订单、不审核、不发微信。

1. 在助手仓库用助手的 Python 运行 `python -m pytest tests/test_agent_p152.py tests/test_agent_writes_orders.py -q`。测试用临时目录和模拟平台。确认小红书线上达人、独立成本店、中通、三件 ERP 商品同单，预览不写入，零库存提示，重复执行和回执不一致均会被拦截。明确选店、借样和 `preview-again` 保持原流程。
2. 从本机 `config.json` 的 `draft_context.hat_index` 和 `hat_python` 确认目录和解释器。下方 PowerShell 使用默认路径，自定义安装需替换。先检查本机 `styles.json`、`skus.json` 收录情况，不能根据 Mac 推定 Windows 已同步。图库必须是有 `hatlib.py`、`hat_match.py` 和四份索引文件的 v1 包。目录若缺目标款，先同步完整的本地款式和 SKU 资料。刷新不会登录聚水潭，也不会自动采集尚未同步的款式。
3. 用图库专用 Python 检查和离线刷新。首次检查没有已发布版本时 `fresh=false`，命令返回非零属预期。运行刷新后再检查。CPU 运行需要时间，`busy` 表示已有任务在做，无需另开进程。只用本地图片时带 `--offline`。缺图时先补缓存，或在允许读取商品 CDN 的环境下去掉此参数。模型须已缓存。

```powershell
$indexDir = Join-Path $HOME '.claude-relay\platform\hat-index'
$hatPython = Join-Path $HOME '.local\share\hat-index\venv\Scripts\python.exe'
$refresh = Join-Path (Get-Location) 'tools\assistant\hat_refresh.py'
& $hatPython $refresh --index $indexDir --status --check-code A7261118006B-M
& $hatPython $refresh --index $indexDir --offline
& $hatPython $refresh --index $indexDir --status --check-code A7261118006B-M
```

4. 末次应显示 `fresh=true`，且 `styles` 含 `ACE7CN202611180006`。再次刷新应返回 `current`。核对的是助手实际读取的版本，原始 `entries.json` 的日期不会改变。首次对图或目录变动后，助手会在后台检查更新，期间旧结果只作候选。模型、图片或磁盘出错时查看图库内 `.webot-index\refresh.log`，保留原目录和当前版本，修复后重试。需要暂停自动构建时将 `agent.hat_auto_refresh` 设为 `false`，重启助手。不要手工拼接不同版本的索引文件。
5. 在测试工作目录用本地已知图片执行 `python tools/assistant/assist.py match 图片/绿色M.jpg` 和 `python tools/assistant/assist.py sheet 图片/绿色M.jpg=A7261118006B-M 图片/绿色M.jpg=A7261010017C-F`（脚本路径按实际仓库替换）。核对左侧原图、中间模特图、右侧该色单品图。绿色灰边蓝心钩花款应可检索，错误候选不应打勾。再用最初漏认的原图独立复核，低置信度或缺图要看见「要再看」，不要凭图猜尺码。
6. 回报两个仓库的版本、测试结果、图库类型、目标款是否已同步、刷新前后条数、命中及拦截结果和耗时。不要附账号、收件信息或聊天原文。线上真实预览和首次建单另按当次授权验收。

### 14. 单品图比对验收

1. 确认仓库包含 `tools/assistant/hat_photos.py`、`hat_runtime.py`、`hat_refresh.py`。运行 `python -m pytest tests/test_agent_hat_photos.py tests/test_agent_p152.py -q`，核对没有因缺 Pillow 跳过图片测试。实际识图使用图库专用 Python。
2. 沿用本机图库配置。v1 的更新方法见第 13 节。若已安装多模型图库，保留原目录及所有配套文件，不对它运行 v1 刷新。检查目标 SKU 和图片是否真实存在，尤其是新上款。
3. 在测试工作目录里用现有的本地样图执行 `match` 和 `sheet`，不要发微信或建单。取商品照、同一张加白边的图片和普通截图放在同一批。商品照应出现单品图候选，截图保留原生识图结果，顺序与输入相同。再对一张图分别配正确款、相似错款和错误颜色，错项必须提示复核。用多码共图样例确认不会自动定尺码。
4. 如果只有相似款，核对安装目录、单品图文件及本地款色目录日期，确认没有把旧版助手或旧的会话缓存当成本次结果。验收记录只写版本、命中数量、误判和耗时。

### 15. 双模型图库自动同步新品（P16.1）

适用于 12 月 9 日 v2 发行包。识图使用本机安装的图库 Python、CLIP ViT-B-32、DINOv2-small、CLIPSeg 和图片。无需 Mac、定时任务、开发目录、构建缓存或重新打包。v1 继续按第 13 节工作。

**运行与配置**

- 仅常驻的 `python -X utf8 -m src.agent.watch` 启动后台任务。`--check`、单次 `--chat`、`assist.py match` 和离线自测不会启动采集。保留原有 `draft_context.hat_index`、`draft_context.hat_python`、账号、登录和其他配置。默认目录是当前用户的 `.claude-relay\platform\hat-index`，解释器路径由助手按 Windows 规则解析。
- 依赖 `platforms.jst` 指向的完整聚水潭 CLI（参考 `0217241`，含 `bin/jst.mjs` 与 `src/cli.mjs`）、Node、可用登录和正确的 `platforms.jst_expect_uid`。缺少指定账号时停止同步。不要在报告里贴账号或配置全文。只读适配器使用该 CLI 的 `main` 和原命令，保留同一响应中的图片字段，跳过库存请求。每次查询独立取得聚水潭锁和旧版公共锁，忙时让路。单次超时 25 秒。
- 保留默认值即可运行。可在现有 `agent` 内设置 `hat_auto_refresh`（默认 `true`，关闭后重启即可暂停同步及补查）、`hat_sync_minutes`（默认 720 分钟，即 12 小时，范围 30–720 分钟）、`hat_sync_gap_sec`（默认 4，范围 3–30）。切勿覆盖整个配置。工作时间每轮翻完启用商品目录，每页 100 款，检查新增、资料变化、近期和优先补查的款式。每天本机时间 01:00–06:00 空闲时逐款查颜色、尺码、编码和图片，分页查抖音、小红书、淘宝在售商品。全量检查可跨轮次续跑。按精确商家编码关联店铺封面，保留发行包里的其他商品图。聚水潭店铺列表只提供一个代表编码，不能用它确定颜色和尺码。
- 链接变化随目录更新处理。网址未变而文件被替换时，夜间轮流复查最多 256 个网址，低置信补查也优先复核候选图。此类换图可能跨多个夜间窗口才发现。商品图只从允许的 CDN 读取，微信原图留在本机。单独更新 `products.json` 不会替代图片索引构建。
- 新内容只写入图库内的 `.webot-v2`。原包的 `entries.json` 等文件不变。`current` 记录已验收的代目录名，图片和特征缓存跨代复用。读者启动时固定一代。后台成功静默，异常去重，安静时段后再提醒。旧索引可查候选，超过三轮且至少 6 小时未成功、超过 48 小时未全量核对、同步出错或目录缺图时需人工复核。微信信任、审批与建单规则不变。

**离线验收**

在助手仓库根目录用常驻助手的 Python 运行以下 PowerShell。先确认临时盘有至少 2 GiB 空间。若使用自定义配置路径，请将下面的配置读取路径换成常驻助手实际使用的文件。

```powershell
$py = (Get-Command python).Source
& $py -X utf8 -B -m pytest -q -rs tests/test_agent_p161.py tests/test_agent_hat_photos.py tests/test_agent_p152.py
if ($LASTEXITCODE) { throw '助手离线自测失败' }
$paths = @'
import json, os
from pathlib import Path
from tools.claude_relay import draft_context
home = Path(os.environ.get("CLAUDE_RELAY_HOME") or Path.home()/".claude-relay")
opts = draft_context.options(json.loads((home/"config.json").read_text(encoding="utf-8-sig")))
print(json.dumps([str(opts["hat_index"].resolve()), str(opts["hat_python"])]))
'@ | & $py -X utf8 -B -
if ($LASTEXITCODE) { throw '无法读取图库配置' }
$indexDir,$hatPython = ($paths | ConvertFrom-Json)
& $hatPython -X utf8 -B tools/assistant/hat_v2_check.py --index $indexDir
if ($LASTEXITCODE) { throw '发行包离线自测失败，保留现用库' }
```

确认专项通过且没有跳过。脚本把发行包的运行文件、图片和权重复制到临时目录，模拟白帽换图和新增尺码。12 月 9 日原包应显示 `reused 20903 new features 2 repeat 0`，末行 `OK`，自检图分数应在 2.1802 上下 0.02 内。脚本不加载真实聊天、不调用聚水潭、不上传图片，不会更改当前代或在用图库。它只验证原包与增量构建能力。

**常驻后的核对**

1. 经授权更新并按原方式启动唯一的助手后，先核对 `python -X utf8 -m src.agent.watch --check`、常驻进程和轮询。首次查询可能仍在逐页读取。店主私聊说「图库状态」「帮我同步一下新品」「最近新品有哪些」「检查漏款」。最后一句会发起一次全量检查，耗时可能数小时，允许白天空闲时执行。看状态中的进度、上次成功时间、全量时间、款数、编码覆盖、缺图及异常。不要通过修改业务记录制造新品。
2. 选一款真实新款和一款老款新色，对照聚水潭核对款号、色、码及分色图。可在上面的 PowerShell 会话只读查看正在使用的代和指定编码，替换示例编码即可。
   ```powershell
   & $py -X utf8 -B -c "from tools.assistant import hat_refresh as h; import sys; p=h.Path(sys.argv[1]); a=h.active_v2(p); print(a.name,h.fresh_v2(p,a),[(r['style'],r['colour'],r['codes']) for r in h.read(a/'entries.json') if r['kind']=='sku' and sys.argv[2] in r['codes']])" $indexDir A7261119008A-F
   ```
3. 有实际图片且允许进行微信验收时，核对原图、模特图、分色单品图三栏和错款提示。店主私聊「重新识别」使用本条消息之前最近一张店主图片。低置信或漏款自动排队一次，按图片内容去重 30 分钟，15 分钟内尝试重识别，超时或原图变动时保留人工复核。补查不会批准卡片或回复达人。验收记录只写版本、样本数量、时间、覆盖及异常，不记客户资料。

**故障与恢复**

- 查询空响应、编码冲突、旧图消失、图片下载或向量校验失败时检查「图库状态」。先核实 CLI、登录账号、网络、权重与剩余磁盘。一般错误从 5 分钟起退避，限流、验证码、登录失效或账号不符至少等 2 小时。不要连续手动重试。重启后自动恢复，未完成的全量明细存于 `checkpoint.db`，已算过的特征可复用。无新代时继续使用原包。
- 若新代有问题，核实没有执行中的操作，正常停止助手并等待后台结束。保留原包、旧备份和整个 `.webot-v2`，将该子目录改名留存即可回到原包。必要时先关闭 `hat_auto_refresh` 再按原方式重启，确认原图可查且提示人工复核。排障后再恢复同步。不要拼接不同代的文件，也不要删除原有图库或业务配置。

### 16. 达人跟进、播前巡检和运营早晚报（P17）

**启用前**

默认关闭。经店主授权后，把下面的 `pipeline` 对象合并到原有 `config.json` 的 `agent` 内，保留其他配置。保留原有档案和 `agent.db`，按原方式重启唯一的常驻助手。只运行常驻 watch 才会启动跟进线程，命令行单次看群不会启动。关掉 `enabled` 并重启即可停用，已有持样风险仍拦自动寄样，已出的跟进卡在关闭后不能执行。

```json
{
  "pipeline": {
    "enabled": true,
    "morning": true, "morning_at": "09:00",
    "evening": true, "evening_at": "21:00",
    "poll_sec": 60, "batch_size": 5, "check_hours": 6,
    "cooldown_hours": 24, "daily_limit": 10,
    "try_followup_hours": 48, "try_until_hours": 72,
    "return_remind_days": 14, "list_hours": 24,
    "review_hours": 48, "risk_count": 2, "min_stock": 1
  }
}
```

- 使用电脑本地时间。早晚报分别可关，遵守微信当前静默时段。后台每轮最多扫描 `batch_size` 项到期合作，单独使用一个线程，聊天和店主来信优先。主动巡检提醒、复盘提醒、催退清单和跟进草稿共用每日上限，早晚报各一天一次。同一达人的主动提醒和草稿共用冷却期。手动查询不会重复授权任何动作。
- 聚水潭发货轮询沿用 `agent.ships_minutes`，选款站沿用 `agent.site_poll_minutes`。未开启相应轮询时没有这一路事件。聚水潭只读查退样和本店成交要求 `platforms.jst_expect_uid`；抖店需有 `dy_expect_shop_id`、支持库存明细的 CLI 和档案已核实的主 UID；千帆需能读定向计划、口令是否存在和普通库存。本地选款目录映射、账号或结果不全时要人工核对。
- 跟进表在 `agent/dossiers.db`。按已核实且唯一的抖音号、小红书号关联档案。共用聊天、多账号或多单不能唯一对应时，不凭昵称推断。上线前已签收的历史单不会仅凭第一轮快照触发跟进。保留原有签收提醒规则，试戴跟进另查聊天进展。对接、选款、排期、下播和寄回采用明确文字，模糊说法、图片和语音需店主补记。没有下播证据的过期排期仅提示核实。

**店主在微信私聊中单独发一行文字**

| 例子 | 效果 |
| --- | --- |
| `跟进清单` | 看合作编号、当前阶段、日期、问题和下一次检查。 |
| `排期 D1 2027-01-20`、`取消排期 D1`、`下播 D1`、`结案 D1` | 补记或修正合作。下播按当前时间记，结案停止后续检查。 |
| `运营早报`、`运营晚报` | 看当期简报。早报列开播和待办。晚报列运营进度、自动闭环率、昨日已录入场次的净成交、规则和转正待办。闭环率沿用自动状态中的自动件数除以自动件数与提审卡数之和。 |
| `催退清单`、`催退 1、3` | 清单用独立的数字编号，与 D 编号、审批卡号分开。过期不会把旧编号给另一人。回复只拟稿，仍要按新确认卡审批。 |
| `复盘 D1 2500 200` | 给已播的 D1 补记单场净成交 2500 元、投入 200 元。投产比为 12.50。没有场次数据时显示待补，不从滚动 30 天的金额推算单场利润。 |
| `确认核心 D1`、`取消核心 D1` | 确认或撤销本地核心标签。确认要求有对应建议且未标风险。之后影响选款档位建议和抖音寄样的 VIP 快递选择，沿用现有快递配置与平台可用代码，先核对预览。不会改已发的链接或已建的单。 |
| `解除风险 D1` | 核实后解除该达人持样风险，结束此批逾期催退提醒。P16 及其他寄样审批条件仍然生效。 |

**巡检和防打扰**

1. 在排期前两天开始检查，按 `check_hours` 复查至开播日。看抖店渠道绑定与 SKU 可售数、小红书推广中的计划与口令和库存、按本场商品逐一核对手卡。只认经自检且哈希一致、有成功投递回执的手卡。旧版手卡或手动投递可能需要复核。修复草稿只列问题和处理建议。调库、建链、发手卡各自另走现有预览审批。
2. 签收后 48–72 小时内，尚未排期或退样且聊天没有新进展才拟一次试戴问候。超过窗口不补问。默认签收满 14 天仍无排期且近 30 天订单数、成交额和净额均为零，才列入催退清单。聚水潭退样列表只覆盖最近 250 单，多单难以分摊时先暂停催退，人工查仓库并结案。账号缺失或查不到成交不算零。审批时再核对档案、聊天、静默和期限，已变化就停止。
3. 下播满 48 小时读聚水潭截至昨日的本店近 30 天净成交和佣金，写回档案。按平台 `agent.site_tiers` 的 `coop_a_min` 门槛建议核心。连续两笔超期且未见开播或成交证据时，后续标准寄样也须 L2 人工批准。若漏记了排期或开播，先核实再更正。

**离线验收与恢复**

在仓库下用现有 Python 运行 `python -X utf8 -m pytest -q tests/test_agent_p17.py`，检查重复事件、静默、审批中聊天变化、退样、风险、分层和日报。只用模拟数据。部署后先查常驻日志和微信「跟进清单」，使用获准的实际业务逐项核对，不为验收发送消息、建单或调库。异常时关掉跟进并重启，保留两个数据库和配置备份。若有已出卡或投递结果不明，先查原卡、微信与平台回执，切勿重复提交。

### 17. 只读网页和退样对账（P18）

在店主微信里可以直接问「核对这张表里各颜色的数量」「比一下这两份表的 SKU、缺款和价格」「黑色寄 12 顶、白色寄 9 顶，黑色退回 4 顶，分色还欠多少」。核完只返回报告。建退样单、改表、发消息和调库存仍按原来的提议、审批和执行流程处理。

**开启网页读取**

默认关闭网页访问。用运行助手的同一 Python 环境安装 Playwright 和 Chromium。把下面这一项合并到现有的 `config.json` 的 `agent` 内，保留其他设置。示例只用于说明格式，只填店主信任且实际需要的完整域名。飞书用实际租户域名，图片所在域名也要单独允许。保存后按第 4 节重启助手。改回空列表并重启可关闭。

```json
"readonly_browser": {
  "allowed_domains": ["docs.qq.com", "item.taobao.com", "detail.tmall.com"]
}
```

- `readonly_browser` 只认本轮消息或本轮读到的聊天里的 HTTPS 直链。支持文档、表格、笔记和商品详情路径，例如 `/sheets/文档标识`、`/sheet/文档标识`、`/item.htm?id=商品编号`、`/product/detail/商品编号`。标识用英文、数字、短横或下划线。短链、跳转、非白名单参数、端口、IP 和内网解析都会拒绝。
- 打开、读文字、提取表格、按纵向位置滚动截图都会重新取页。只取静态 HTML 和最多六个获准的图片资源，每个最多 2 MiB。30 秒超时。独立 Chromium 不接入已登录的浏览器，不运行站点脚本，不点击、提交或下载。截图供启用视觉的模型查看，保存在本次运行目录，按 `keep_days` 清理。页面文字中检出手机号码时省略截图。图片内部可能含个人信息，只允许读取可交给模型查看的页面。
- 飞书动态表格、淘宝登录后券价、视频号商家后台常需登录或脚本。缺数据时必须说明未核实，优先用现有平台查询，或由店主提供脱敏导出表、截图。不能凭空白页面判断已下架，不能凭展示价承诺到手价。

**对账范围**

- `readonly_sandbox` 可直接算脱敏数字，也可读本会话店主发来或用 `chat_file` 取到的 UTF-8 CSV、XLSX 原件。第一行要有唯一的列名，如 `SKU`、`颜色`、`数量`、`价格`。多个工作表要指定表名。按颜色或编码汇总时会合并同名项，按 SKU 比价时遇到重复键会停下，避免误配。先核对两表计量单位、款色和尺码是否一致。
- 每次最多四张表，每份文件最大 4 MiB、2000 行、选取 12 列。验过文件摘要再读，计算进程只拿筛选后的商品列，不能读路径、联网、导入模块或运行任意代码。计算总时限 15 秒，输入上限 512 KiB，计算时检查 Python 分配峰值 64 MiB，纯文本报告最多 12000 字节，超限请分批。不要把个人资料填到商品列。
- 数据变动、列名不符、公式、精度不足或读取失败时先核对原表，不能把缺失项当零。程序不改动原文件，不生成可直接外发的附件。

**离线验收**

在仓库下用助手的 Python 执行以下检查。测试使用模拟微信、内存中的 HTTP 响应、隔离 Chromium 和虚构表格。若有跳过项，用 `-rs` 查看原因。浏览器测试需 Playwright 和 Chromium，Excel 混合对账需 openpyxl。依赖缺失时只在获准的环境里补装，不关闭 Chromium 安全沙箱。

```powershell
python -X utf8 -m pytest -q -rs tests/test_agent_p18.py
python -X utf8 tools/run_checks.py --lint
```

验收应看到分色欠样黑 8、白 9，跨表列出缺项，非授权地址被拦截，网页指令被当作外部资料，超时结束子进程。记录版本、通过数、跳过项和原因。若需回退，先停助手，恢复原配置和上一版代码再启动。此次不迁移数据库。

### 18. 同事拉取后的 Windows 一键升级

**从 P18 升到 P19 请先停在预检。** 先看 [P19 网关依赖、隔离复测与恢复流程](P19-离线验收与恢复.md)。原版 `4ecfc5b` 的连通检查无法识别旧网关。修复版会核对网关事件来源及旧游标。请使用与助手匹配的网关构建，保留原数据目录。无来源的旧游标需要只读补扫和人工核账。下方的一键升级不会替换 `webot.exe`，也不会替你确认遗留审批。

以下只适用于已获准、已完成迁移核账的后续升级。先单独保留可运行的旧目录、配套网关、依赖和启动入口，在独立候选目录拉取代码。保持机器人在线，用原来的 Windows 账户双击仓库根目录的 [一键升级助手.cmd](一键升级助手.cmd)。不要单独复制这个文件。升级完成后保留新打开的微信助手窗口。仅通过微信共用同一个助手的同事无需另开一套常驻。

- **启动条件** 用原有的 `WEBOT_PYTHON` 或 PATH 中的 `python`，沿用 `CLAUDE_RELAY_HOME` 或 `%USERPROFILE%\.claude-relay`。本机应已有有效的 `config.json`、模型密钥和机器人连接。脚本不会拉取代码、注册新账号、登录网站或要求扫码。
- **预检** 只读原配置，运行助手的 `--check` 及 watch 的 `--preflight`。直接启动与计划任务也会验证健康和事件接口来源一致，要求支持不轮询的 `source_probe`。用隔离 Python 检查 openpyxl、Playwright 及配套 Chromium。只缺什么补什么，首次安装需联网。pip 只装二进制包并约束现有包版本。依赖冲突、缺少 pip 或安装权限时保留原服务，查看升级窗口的提示。
- **自检** 用虚构表格验证 Excel 与 CSV 跨表对账，用内存网页验证浏览器截图和域名拦截。无需安装 pytest。单独运行 `python -X utf8 tools/agent/upgrade.py --self-test` 只做离线自检，不安装、不改配置、不启动 watch。
- **配置** 不改写本机配置，不启用网页读取，不自动添加域名。缺少域名只提示受限。两次预检和启动交接均比对配置原件，变化时停止核对。
- **切换** 预检成功才请原助手做完手上的任务后退出。首次从旧版升级时会核对同一桌面的 Python 命令、启动脚本路径和控制台进程。只有确认独立窗口时才会请求停止。若无法确认归属，按屏幕提示在原助手窗口按一次 Ctrl+C，升级程序会等最多 5 分钟，不强杀任何进程。后续升级通过本机实例标识交接。
- **验收和恢复** 正式配置读回并双检通过后自动打开常驻窗口，观察 60 秒，核对实例标识、运行锁和机器人轮询时间。结果见配置目录下的 `agent\upgrade.log`。切换失败时仅请求停止能确认归属的新实例。保留新账和撤权，旧版、网关与当前数据核实兼容后才用独立的原环境恢复人工模式。不会重置 Git、回滚已安装依赖或改写业务数据库来恢复。常驻启动后按原有权限恢复正常业务，离线自检不发微信、不建单。网页实际可读范围见第 17 节。

### 助手输出长度和微信跟进

用 `python -m src.agent --check` 查看当前模型和输出上限。按服务端实际支持的**最大输出**设置 `agent.provider.max_tokens`。若支持 32k 或 64k 输出，可以把下例的字段合并到现有配置。若只支持 8k 或 16k，保持在对应上限内。保留原有地址、模型、密钥文件和其他设置。

```json
{"agent": {"provider": {"max_tokens": 32000}}}
```

输出额度耗完且没有正文和工具调用时，助手关闭思考重试一次，沿用原上限。第二次仍截断会报给店主。

- 微信聊天读取由本机网关限频。平台查询和在线表读取沿用 `assistant.json` 的 `reads_per_10min`，默认 10 分钟 30 次。
- 对图单与退样图鉴的说明带编号，可复制其中的回法。新版网关返回私聊消息 ID 后可引用原图确认。旧网关或读不到回执时，请按编号回复。认图只确认图与编码，建单仍须另行审批。
- 新好友验证消息触发查看。配置过 `assistant.json` 的 `bot_db` 时，还会只读检查助手运行期间新增的好友关联，历史关联只用于核实身份。货盘按现有人工、日常自动或全权托管授权处理，已有发送或待办记录时不重复发。

### 日常自动的回复范围（批次 1.5）

店主私聊发送 `开启日常自动`，本次运行内生效。用 `日常自动状态` 查看，发 `关闭日常自动` 或重启后停止。旧卡和开启前已排队的发货不会补发。

- 助手根据聊天和已查证的事实判断。常规问答、追问、跟进、发官方素材或自检通过的手卡和表格可自动发送。新群首看也可回复。每次提议最多两条，同轮独立回复可先发，建单或平台操作留卡等确认。静默时段顺延。
- 特批、改价、异常库存和纠纷等由助手判断并私信请示。本轮有 `need_decision` 请示时，整轮留卡。其余情况逐项处理，模型用 `auto_ok=true` 表明这条回复可独立先发，依赖建单或平台办理结果的回复须留 `false`，等待核实。
- 日常自动不套用旧版信任分级的正文词表和默认拦截词。要指定某些词一定等确认，请在 `agent.autonomy.hold_words` 填词语列表。显式配置的 `agent.auto_send.block_patterns` 和 `agent.autonomy.block_patterns` 也生效。群聊不自动发手机原号。运单通知只放行与已核实发货记录一致的内容。
- 单次发送异常或纠偏会私信提醒，连续异常默认 2 次暂停，可用 `agent.daily_pause_after` 调整。关闭后重新授权会重新计数。
- 每小时默认最多查看 120 次，其中新聊天首看最多 40 次，分别用 `agent.looks_per_hour`、`agent.first_looks_per_hour` 调整。私聊等 5 秒、群聊等 9 秒合并消息，可在 `agent.settle_sec` 覆盖。快速处理默认轻思考（`agent.router.fast_thinking` 为 `low`），设 `agent.router.enabled` 为 `false` 可直接走完整处理。固定接话默认关闭。

### 聊天引用、快递封面和窗口截图（批次 2）

这批要用同一提交的助手和新打包的 `webot.exe`。只更新助手，旧网关无法提供引用原图、卡片字段和截图接口。部署前运行 `python -m pytest tests/test_agent_chat_vision.py tests/test_desktop_acceptance.py -q`，私有 Windows 构建还要通过 `tools/windows_bundle.py audit`。

1. 助手先读同一会话的引用和卡片 XML。占位引用只在最近 2000 条内补查，找不到就保留占位。快递卡有明确运单号时不取封面，没有才读该消息的本地封面，交给配置的视觉模型。普通图与引用图保存在原有图片目录。封面看不清就标明，不猜号。退样先查重，按现有授权处理。
2. 窗口截图默认关闭。只有允许短暂前置微信、允许当前消息区交给配置的视觉模型分析时，才把 `config.json` 现有 `agent` 对象里的 `chat_screenshot_enabled` 设为 `true`，重启助手。关闭时改回 `false`，网关从下一次请求起拒绝截图。网关和助手须共用同一配置目录，网关地址须为本机回环 HTTP。
3. `chat_screenshot_per_turn` 默认 2 次（可设 1～2），`chat_screenshot_interval_sec` 默认 10 秒（10～60），`chat_screenshot_per_hour` 默认 20 次（1～60）。网关按进程限制频率，进入窗口检查后即便失败也计次。用户在操作时等待空闲，超时放弃，不强行切换。
4. 仅在文本、原图和封面都不够时看白名单内的目标会话。优先看已打开窗口，主窗口只通过 Windows 辅助功能选择唯一的会话列表项并尝试选回。无名群只核对当前会话。重名、标题不清、找不到输入区分隔线或用户接手时放弃。缺少中文 OCR 或微信未暴露可选列表项时，不用点击或键盘绕过。裁剪图放在工作区外的会话临时目录，轮次结束即清理，进程异常退出时随运行记录过期。
5. 真机验收请在隔离环境用虚构卡片核对有单号不取图、无单号取封面、同群引用与重名拒绝。逐档检查屏幕缩放、消息区裁剪、切回原会话和前台、用户忙碌及开关关闭。若取错会话、露出联系人或输入区，立即关闭截图，仅记录版本、缩放和失败步骤，勿转发截图。

### 新群起名、开工体检和微信确认卡（批次 3）

助手、桌面和本机网关需同步更新。保留原有授权、静默时段和回环网关配置。以下可选项放在 `config.json` 现有的 `agent` 对象内。

- `auto_name_group` 默认 `true`。只处理微信数据库确认无名、档案归属唯一的群。人工模式出卡，日常自动和全权托管按当次有效授权办理。改为 `false` 后网关拒绝新起名，重启助手后也不再提议，不影响发送或加好友。
- `group_name_template` 默认 `ACE7CN x {达人名}`。保留品牌和一个占位符，群名最多 30 字。网关在微信 4.1 里核实弹窗，改完按数据库读回并补绑档案。每群最多尝试 3 次，失败间隔至少 3 分钟，列表没找到且未点击不计次数。微信提示无权限时请手动起名。
- 明确因无群名而一条都没发出的消息，或整卡起名失败后未发的同群消息，30 分钟内检测到群名会按当前授权复核续发或重新出卡。已回复、需求变更、附件变化时请先核对，不要重复点执行。
- 08:59 开始检查抖店和百应、聚水潭、小红书、选款站。09:00 早报首行显示结果，没开早报时仅提醒异常。上午迟启动会在中午前补查。目录有效时长 `catalog_fresh_hours` 默认 24 小时。桌面首页的「立即体检」由运行中的助手处理。补登后可点一次复查。
- 同一达人佣金和渠道品按款归组。`[5,1]` 表示原卡第 5、1 项。用「看 5001」核实明细，「执行 5001 的 5」只批准第 5 项。整卡会先办匹配的佣金，单选渠道品不会顺带批准佣金。
- 合并前核实两份档案编号。店主在助手私聊中单独发送「合并档案 #12 到 #34」即授权保留 #34、并入 #12。账号状态冲突时停止。请勿引用旧消息或只发「合并」。

## 三、在那台电脑上跑一遍的清单

每一项：做什么 → 应该看到什么。有一项不对，就先别让它接真的达人，把那几行日志（不含达人名字）发回来。

| # | 做什么 | 应该看到什么 |
|---|---|---|
| 1 | `python -X utf8 tools\claude_relay\worker.py --check --kinds prm` | `claude: …\claude.exe (2.1.327 …)`；`git bash (Claude Code's hooks): C:\Program Files\Git\bin\bash.exe`；`prm_workspace: C:\…`；`kinds: prm`；`prm drafts' model (prm_provider): DeepSeek deepseek-flash[1m] … key file …: found`；`bot http://127.0.0.1:8790: ok (job kinds: admin,prm)`；`bot keeps the other model's picture drafts waiting (health 'hold'): yes`；`case files' bot database (.prm_db): … verdict: match`（刚拷过来、还没接过任务时是 `would adopt`；`MISMATCH` 或 `beyond` 就照第二节第 5 条先停下来）。整个输出里的中文不是乱码，没有密钥 |
| 2 | 再双击一次 `start-prm-worker.cmd`（第一个开着） | 第二个窗口先写「still holds its lock; waiting up to 60 s」，过一分钟写「another worker doing prm is already running」、退出；第一个照常 |
| 3 | 关掉第一个以外的窗口。在 Git Bash 里，到仓库目录，把业务资料目录换成你的：<br>`echo '{"hook_event_name":"PreToolUse","tool_name":"Read","tool_input":{"file_path":"deals/2.md"},"cwd":"C:/Users/<你>/prm_workspace"}' \| PRM_WORKSPACE='C:/Users/<你>/prm_workspace' PRM_PARTY_ID=1 PRM_JOB_ID=7 python -X utf8 tools/claude_relay/worker.py --prm-hook; echo "exit $?"` | `exit 2`，上面一行是中文的原因（「Read 在 deals/ 里只能用这位达人自己的案卷 deals/1.md…」），不是乱码 |
| 4 | 同一条命令，`file_path` 依次换成 `deals/1.md`、`kb/合作政策.md` | `exit 0`，没有输出 |
| 5 | 同一条命令，`file_path` 依次换成 `DEALS/2.MD`、`deals./2.md`、`deals\\2.md::$DATA`、`C:/Users/<你>/prm_workspace/deals/2.md`、`\\\\?\\C:\\Users\\<你>\\prm_workspace\\deals\\2.md`、`inbox/job-9/x.jpg`、`kb/../deals/2.md` | 每个都是 `exit 2` |
| 6 | 命令提示符里 `dir /x C:\Users\<你>\prm_workspace`，`deals` 那一行有没有短名（比如 `DEALS~1`）；有的话第 3 步用 `DEALS~1/2.md` 再跑一次 | 有短名时 `exit 2`（说是短文件名）；没有短名就跳过 |
| 7 | 试目录联接：`mklink /J C:\Users\<你>\prm_workspace\kb\testlink C:\Users\<你>\prm_workspace\deals`，第 3 步用 `kb/testlink/2.md` 跑一次，然后 `rmdir C:\Users\<你>\prm_workspace\kb\testlink` | `exit 2`；`rmdir` 只删联接，deals 里的文件还在 |
| 8 | 用测试小号（登记成达人）在微信里发一句话 | 一两分钟内「待审批」里出现草稿；`worker-prm.log` 有 `prm start: party N … by DeepSeek deepseek-flash[1m]` 和 `prm finished ok=True`；任务管理器里任务结束后没有留下 claude.exe、bash.exe、python.exe |
| 9 | 测试小号发一张帽子照片 | 草稿标「要注意」，原因开头是「这份是DeepSeek（备用起草模型）写的，她这次发了图片或文件…」；卡片上写着要你看过再发；`logs\prm\` 里那个任务的提示里有「【这一份由备用起草模型起草，她这次发了图片】…」 |
| 9a | 只在 config.json 写了 `"picture_hold": "unseen"` 时：`--check` 那一行是 `picture_hold unseen: …`；测试小号发一张帽子图库认得出的帽子正面照（或者一张字多的订单截图，开着 `PRM_PICTURE_TEXT`），再发一张糊的照片 | 第一张：`worker-prm.log` 有 `every picture of hers is understood (picture_hold unseen)`，草稿不标「要注意」（除非模型自己标），提示里是「【这一份由备用起草模型起草，她这次发的图机器人都认出来了】…」；第二张：`… not understood (picture_hold unseen): the draft waits for a person`，和第 9 项一样等你 |
| 10 | 在挑一个安静的时候（只有测试小号在说话），打开自动模式，测试小号再发一张照片，然后马上关掉自动模式 | 这份草稿没有自己发出去，在「待审批」里等；卡片写「自动模式没有自动发：这份是DeepSeek…」 |
| 11 | 测试小号再发一句，草稿正在写的时候，在控制台「中转代理」页取消这个任务 | 几秒内日志 `stopping claude (cancelled)`，任务管理器里没有这个任务的 claude.exe / bash.exe / python.exe |
| 12 | `type nul > "%USERPROFILE%\.claude-relay\restart-prm"` | 日志 `restart requested (restart-prm touched after this worker started)`、`restarting: the start script runs the worker again (exit 75)`，同一个窗口里马上又是 `worker started (prm)` |
| 13 | 管理员身份的命令提示符里 `powercfg /requests` | `SYSTEM:` 下面有 python.exe |
| 14 | 把 `deepseek.key` 改错一个字，测试小号发一句；然后改回来 | 合作单上「草稿没写成：DeepSeek 不认这个密钥（401）：换 … 里的密钥」 |
| 15 | 有平台命令行时：等一轮寄样单状态（`PRM_SAMPLE_SYNC_MIN`）或者百应私信 | `worker-prm.log` 里这一轮正常结束；同时手动跑 `python -X utf8 tools\claude_relay\worker.py --sync-products`，它先印「在等另一个同步跑完」或平台命令行的锁在等，中文不是乱码 |
| 16 | 有邀约时：双击 `tools\creator_invite\start-follow.cmd` | 每 30 分钟一轮；有达人回卡时窗口里有 `[follow] [提醒] 百应：达人回复了邀约：…` 和一条 `********` 横幅，台账目录多一行 `follow-alerts.jsonl` |
| 17 | 让 Git Bash 暂时找不到（把 `CLAUDE_CODE_GIT_BASH_PATH` 设成一个不存在的路径、重启 worker），测试小号发一句；然后改回来 | 草稿没写成，原因「这台 Windows 上没找到 Git Bash…」；`--check` 的 `git bash` 一行写 NOT FOUND |
| 18 | 邀约卡的一天（2026-11-19，`tools/creator_invite/README.md`「一天一条命令」）：机器人的 `.env` 设 `CLAUDE_RELAY_NOTIFY=on`、重启；邀约配置写 `"relay_config": "<worker 的 config.json>"`、`day.send` 关着，跑 `python -X utf8 tools\creator_invite\invite.py day --config <邀约配置>` | 出一份清单（这期间 worker 的寄样单状态、百应私信照常跑：`worker-prm.log` 里它们的一轮不报「平台命令行的锁一直没等到」），`creator-invites\day\report-YYYYMMDD.md` 写好，管理员微信里收到「邀约卡日报 …（发卡开关关着）」，里面的抖音号只有最后 4 位；再跑一次不出第二份清单、不再发第二条 |
| 19 | worker 的 config.json 写 `"invite_day_hour": <现在的北京时间钟点>`、`"invite_day_config": "<邀约配置>"`，重启 worker | `--check` 有一行「invite day run (invite_day_hour): … Beijing time …」；一分钟内 `worker-prm.log` 有 `invite: the day run started`，`logs\invite-day.log` 有它的输出；发卡的时候 `type nul > "%USERPROFILE%\.claude-relay\restart-prm"`：`platform\invite-day.stop` 被碰过，day 把手上那张卡做完（台账里那张有结果）才结束，然后 `invite: the day run … stopped (the worker restarts)`（没有「killed」），worker 起来以后又 `started`，接着做、没有第二份清单、她没有发两次；任务管理器里没有留下 node.exe。再在 day 等的时候（`logs\invite-day.log` 最后一行是「等到 10:00 再发」或「24 小时里已经 N 张，等到 HH:MM 再发」）碰一次重启文件：几秒内 `stopped (the worker restarts)`（没有「killed」，不用等 3 分钟） |
| 19a | 设了 `day.rate_limit_retry_min` 以后哪天出清单时真被限流了（没法故意让平台限流：等它自己来，或者看 2026-11-21 那样的一天） | 管理员微信里那份日报的最后几行是「· HH:MM 自动再试一次（今天只再试这一次；还被限流就等人看）」，`worker-prm.log` 有一行 `invite: the day run stopped at a rate limit before any card … at about HH:MM`，到了那个时间一行 `started for its one retry after the rate limit`（中间没有每 10 分钟的 started / ended），`logs\invite-day.log` 里中间那几次只有「列清单时被限流：HH:MM 自动再试一次，还没到时间」；再试的那一次出了清单、照常发卡；要是又被限流，日报说「· 今天不再发：自动再试过一次还是不行…」。是验证码的那种（日志里 `[RISK_CONTROL] …: verification —`）照旧「今天不再发」。把 `logs\invite-day.log` 里 `[RISK_CONTROL]` 或 `[RISK]` 那一行的原话记下来（聚水潭的限流怎么说只在测试里照仓库里的样子写过） |
| 20 | follow 配了 `relay_config`：双击 `start-follow.cmd`，等一位达人回卡 | 管理员微信里收到「百应：达人回复了邀约：…」（抖音号只有最后 4 位），窗口里那一行写「已发到管理员微信」、没有 `********` 横幅 |
| 21 | 第 18 项跑完以后：用 Excel 打开 `creator-invites\plans\` 里最新的 `plan-….csv`；在 `creator-invites` 文件夹里跑 `python -c "import sys, glob; print([f for p in sys.argv[1:] for f in glob.glob(p) if b'\r' in open(f, 'rb').read()])" day\*.json day\*.md day\*.txt plans\*.json plans\*.md`（发过卡以后再加上 `invites.jsonl`） | CSV 一行一位、中间没有空行、中文不是乱码；那条命令印 `[]`（这些文件里没有 `\r`；CSV 自己的行尾是 `\r\n`，那是对的，所以不在里面） |
| 22 | 每天的备份（第二节第 7 条）：写好 `backup.json`，手动跑一次 `backup.py run`，再 `verify` 那个 zip、`restore` 到一个新的空文件夹，最后 `schtasks /create …` 和 `schtasks /run /tn webot-backup` | `run` 退出码 0、「合作单 N 张（最大 M 号）」和控制台一样；`verify` 退出码 0；资源管理器里打开 zip，`workspace\kb\` 的中文文件名不是乱码；`RESTORE.md` 里「放到」的路径就是这台电脑上的；`status` 是计划任务刚跑的那次；配了 `send_to` 的另一台电脑收到了 |
| 23 | 每周周报（第二节第 8 条）：先 `python -X utf8 tools\report\weekly.py run --config "%USERPROFILE%\.claude-relay\weekly-report.json" --no-tell`；对着四个后台核一遍报告里的数（台账、控制台的合作单和寄样、罗盘「合作达人」、千帆「买手数据」近 7 天前几位的金额）；再去掉 `--no-tell` 跑一次；建好计划任务以后 `schtasks /run /tn "webot weekly report"` | 窗口一行「周报 2026-W46（…）：7/7 段读到了；写在 …\reports\weekly-2026-W46.md；微信那条 N 字」、没有达人的名字；报告第 5 段「寄样后跟进」对着控制台的合作单核几位（签收日、几张单），`reports\followup-state.json` 有了（里面只有日子和哈希）；`--followup` 在窗口里印出同一张表（中文不是乱码）；报告里中文不是乱码、号码只有最后几位；`worker-prm.log` 里这段时间的写草稿任务没有「平台命令行的锁一直没等到」；管理员微信里一条「周报 11-09～11-15（北京时间）…」、不超过 600 字；计划任务那次 `logs\weekly-report.log` 多一段同样的输出、退出码 0（`schtasks /query /tn "webot weekly report" /v` 的「上次结果」是 0） |
| 24 | 达人的平台号自己找（机器人的 `PRM_ACCOUNT_FIND`，2026-11-26）：worker 的 `--check`；机器人 `.env` 设 `PRM_ACCOUNT_FIND=on`、重启；用测试小号（登记成达人，合作单上没有平台号，微信名是一个测试用的小红书昵称）发一句话 | `--check` 一行 `account find (PRM_ACCOUNT_FIND, \`jst find\`): yes (…)`（没有 WARNING）；草稿写好以后一两分钟内 `worker-prm.log` 有 `account find: XHS by name: N of M row(s), DY by name: …`（没有名字和号码），聚水潭登录着；找到一模一样的昵称时管理员微信里一条「…的平台号机器人还不知道：按她的微信名「…」在聚水潭里找到 1 个号，是她的吗？」，号码只有最后 4 位；回「是这个号 N」以后，测试小号再说「寄样」时 `logs\prm\` 那个任务的提示里有「合作单上记着她的平台号（机器人在聚水潭里按她的名字找到、运营确认过是她的）」；找不到时没有任何消息，她下一条要寄样的草稿里问一次她的小红书号或抖音号。测试小号和群里什么都没收到。把 `jst find` 真实的一行（小红书的）里有没有 `uid`、`nickName` 记下来（测试里只照命令行的代码写过） |
| 25 | 「做事」这一段的试运行（机器人的 `PRM_TASKS=shadow`，2026-11-26；要 `PRM_DRAFT_CONTEXT=on`、填了「管理员 wxid」）：worker 的 config.json 加 `"tasks": {"enabled": true}`、`kill`/重启 worker，`--check` 那一行是 `on: DeepSeek deepseek-flash …`；机器人 `.env` 设 `PRM_TASKS=shadow`、重启；用测试小号（登记成达人，合作单上关联了她的抖音号）发「老师能寄这顶吗」、一张图库认得出的帽子图、一行收件信息（编的） | `worker-prm.log` 有 `task spot: sample_order` 和 `task 1 prepared: 1 hat(s) … preview ready`；管理员微信里一条「（试运行）任务 1 小美的寄样单准备好了（试运行：不建单、不进待审批）」（号只有最后 4 位、收件只有省市）；「待审批」里没有这张寄样单；引用它回「执行」回「试运行不执行，请照常手动建单」；测试小号那边什么都没收到。**试运行这一周每天数**（看管理员微信里带「（试运行）」的行和 `deal_events` 的 `task_open` / `task_seen` / `task_gap` / `task_ready`）：认事报了几件、其中误报几件（不是要我们办事的）、漏了几件（人手建了单、却没有「（试运行）」那条）；准备好的单和人手建的单逐顶比：同码 / 同款别色 / 缺 / 多；缺口各几次（号、收件、认不准的图、图没到、线下）；图里有几成是「对图有把握」、模型比图两次一致的几成后来被人改了；DeepSeek 失败（超时、读不懂）几次。数完把这几个数（不含名字）发回来，再决定开 `on` |

## 四、从 Mac 切到 Windows，和切回 Mac

只能一个写草稿的 worker 在接任务。切的时候挑安静的时间：没有在发邀约卡，「待审批」里没有「执行中」的平台动作，控制台「中转代理」页没有进行中的草稿任务。

### Mac → Windows

1. Windows 上的机器人已经是这个分支（EXE 重新打包、重启过）；Windows 上第二、三节做完，worker 还没开。换 EXE 照第二节第 5 条：从原来那个文件夹启动，重启以后合作单的张数和换以前一样、草稿编号接着排；对不上就照第 5 条最后一项办（Mac 上的 worker 也照样会写错案卷），先别往下走。
2. Mac 上停掉写草稿的 worker：在它的终端窗口按 Ctrl+C，等到「worker stopped」。看 `~/.claude-relay/outbox-prm/`：要是空的（结果都交给机器人了）；不空就再启动一次，等它交完再停。
3. 把 Mac 上的这些拷到 Windows（打成一个压缩包，用 U 盘或 Tailscale 传，传完两边都删掉压缩包：里面有达人的个人信息）：

| Mac 上 | Windows 上 | 是什么，为什么要拷 |
|---|---|---|
| `prm_workspace/`（整个：`kb/`、`deals/`、`assets/`、`.prm_db`；`inbox/` 可以不要） | 第二节的 `prm_workspace` | 知识库、**每位达人的案卷**、素材、商品目录（`kb/products.json`、`products.md`）。案卷不拷，草稿就从零开始。`.prm_db`（点开头的文件，Finder 里默认看不到：打压缩包时整个文件夹一起打就带上了）记着这些案卷属于机器人的哪个数据库，跟着案卷走（第二节第 5 条）：Windows 上的 worker 照样只做那个数据库的任务 |
| `~/.claude-relay/platform/ledger/` | `%USERPROFILE%\.claude-relay\platform\ledger\` | 平台动作的执行台账：一个批准号只执行一次，靠的就是它 |
| `~/.claude-relay/platform/creator-invites/` | `…\platform\creator-invites\` | 邀约台账、清单、follow 的状态：发过卡的人不会再发 |
| `~/.claude-relay/platform/draft-context/` | `…\platform\draft-context\` | 她发过的照片和对图记忆、对图单（7 天） |
| `~/.claude-relay/platform/sample-site/` 和网站的密钥文件 | `…\platform\sample-site\`、config 里 `sample_site.token_file` 指的地方 | 选款网站：编码对抖店商品的表、图片缓存 |
| `~/.claude-relay/platform/hat-index/`（和图库的模型文件） | `…\platform\hat-index\` | 帽子图库（约 330 MB），开 `PRM_DRAFT_CONTEXT` 时要 |
| `~/.claude-relay/handcards.json` | `…\handcards.json` | 手卡的口径，开 `PRM_HANDCARDS` 时要（里面的路径改成 Windows 的） |
| `~/.claude-relay/token` | config 里 `token_file` 指的地方 | 中转口令 |

   不拷：`worker*.lock`、`platform/cli.lock`、`outbox*`（第 2 步已经交完）、`inbox/`、`sessions.json`（cc 用的）、`logs/`（想留就留）、`deepseek.key`（在 Windows 上重新建）。
4. Windows 上：`--check` 再跑一次（第三节第 1 项），双击 `start-prm-worker.cmd`。
5. Mac 上：把 `start-prm-worker.command` 从「登录项」里拿掉，免得 Mac 重启以后又多一个写草稿的 worker。做 cc 的 `start-admin-worker.command` 可以留着。

### Windows → Mac（退回旧路径）

1. Windows 上在窗口里 Ctrl+C 停掉 worker，等到「worker stopped」；`%USERPROFILE%\.claude-relay\outbox-prm\` 要是空的。把开机启动的快捷方式拿掉。
2. 反过来拷：至少 `prm_workspace\deals\`（Windows 上更新过的案卷）和 `prm_workspace\.prm_db`、`platform\ledger\`、`platform\creator-invites\`、`platform\draft-context\`、`platform\sample-site\`；`kb\` 和 `assets\` 要是在 Windows 上改过也拷回去。`.prm_db` 在 Windows 的资源管理器里看得见，和案卷一起拷；Mac 上原来那个和它一样就不用管，不一样就说明两边对着的不是同一个机器人数据库，先停下来查（第二节第 5 条）。
3. Mac 的 config.json 里 `prm_provider.enabled` 是 `false`（或者整段删掉）：草稿又由 Claude 写，命令行、环境、提示和以前一字不差。
4. Mac 上把 `start-prm-worker.command` 加回登录项、双击启动；`python3 tools/claude_relay/worker.py --check --kinds prm` 看一眼。
5. 只想退回 Claude、worker 留在 Windows：Windows 的 config.json 里 `prm_provider.enabled` 改成 `false`、重启 worker（第二节第 4 条）。这要那台电脑上有 Claude 的登录，没有就按上面整个退回 Mac。

## 五、知道还不行、还没测的

- **整套都还没在 Windows 上真跑过**。下面这些只有在那台电脑上才看得出，第三节就是为它们写的：
  - Windows 的文件锁（`msvcrt`）真的挡住第二个 worker、第二个平台命令（第 2、15 项）。
  - `taskkill /T /F` 真的结束 claude 和它起的 bash、python（第 8、11 项）；一个子进程要是先自己退了，它留下的孙进程不在树里，结束不到。
  - Claude Code 在那台电脑上真的用 Git Bash 跑钩子；钩子的中文原因是 UTF-8（第 3–5、17 项）。**钩子要是用 PowerShell 跑了，守卫不起作用**：worker 找不到 Git Bash 时不起草，但 Claude Code 自己怎么找 bash 我们看不到。
  - `ntpath.realpath` 在 NTFS 上解开大小写、8.3 短名、结尾的点、目录联接的方式和测试里的模型一样（第 5–7 项）；守卫不靠它的只有链接这一样（别的都先挡住了）。
  - 给 claude 写进 stdin 的每一行在 Windows 上以 `\r\n` 结尾（Python 文本模式）：测过的「中途再塞一句」能用，这里的写法没在那台电脑上看过。
  - 关窗口：Windows 上直接关窗口会切断手上的任务（Mac 上有 SIGHUP 先收尾）。机器人那边会把它标成失联，已经写进 outbox 的结果下次启动照样交。用 Ctrl+C。
  - Ctrl+C 以后命令提示符问 `Terminate batch job (Y/N)?`，按 Y。
- 三个平台命令行、调试 Chrome 的启动脚本（bash 写的）都只在 macOS 上测过；在 Windows 上是第一次。
- 退样单（`jst.return_order`，2026-11-20）：`return-create --execute` 还没在真实账号上跑过（测试里是假的 node）；昵称、备注里的中文经参数列表交给 node（不经过 cmd），在这台电脑上没看过。第一次挑测试达人，建完到聚水潭「退样管理」核对（`CLAUDE.md` 手动验证第 34 项）。
- 手卡的字体：`card.css` 先找苹果的字体，Windows 上会换成别的，发给达人以前先看一眼效果。
- 帽子图库在 Windows 上只能用 CPU；venv 的 Python 在 `venv\Scripts\python.exe`（不写 `draft_context.hat_python` 时 worker 自己这样找）。
- 邀约的 `follow` 在 Windows 上弹不了通知：只在窗口里印、记进 `follow-alerts.jsonl`、退出码 3——除非邀约配置写了 `relay_config`、机器人开着 `CLAUDE_RELAY_NOTIFY`（2026-11-19）：那样提醒发到管理员微信、不算漏掉（第 20 项）。没开的话还是要有人看着这个窗口。
- 邀约卡的一天（`invite.py day`）在 Windows 上没真跑过：平台命令行的锁经 msvcrt（测试里是替身）、worker 停它时 `taskkill /T` 整棵树（正在发的那张卡算「不知道发出去没有」，不会再发）都只在 Mac 上模拟过（第 18、19 项）。2026-11-20 的几处（第二节第 6 条）也一样：文件不带 `\r` 靠的是 Windows 的 C 运行库认 `O_BINARY`（第 21 项）；等的时候看停止文件靠的是 NTFS 上它的修改时间（第 19 项）；状态文件被占着时再试几次，测试里是假的「被占着」，真的是谁占、占多久没看过；输出改成 UTF-8 在那台电脑的控制台和重定向到文件时都没看过。两个平台命令行在 Windows 上是第一次跑（上一条）。
- cc 任务不放到这台电脑上（Windows 上 Claude Code 没有沙箱，接 DeepSeek 时自动权限模式的分类器多半不是原来那样）：cc 留给 Mac。
- DeepSeek 接 Claude Code 不是 Anthropic 支持的用法：Claude Code 每次升级都可能变，所以版本要钉住，升级以前先在 Mac 上用 `tests/test_prm_provider_worker.py` 和一次冒烟确认。
- 门槛：现在「自动发送门槛」的统计是 Claude 写的草稿挣来的。换成 DeepSeek 以后，带图的草稿一律等人；不带图的草稿照门槛、下班时段、自动模式发。分析报告建议换模型的头一周把下班时段自动发和自动模式关掉、每份都审，这是运营的决定，代码里没有替你关。
- 路径超过 260 个字符的文件：守卫看不清就拒绝；业务资料目录放得浅一点。
- 守卫在 Windows 上宁可多拒：`kb\`、`assets\` 里的文件名不要带「~数字」（像 8.3 短名）、成对的 `%…%`、`:`，也不要叫 CON、NUL、COM1 这类名字，起草的 Claude 读不到这样的文件。
- 业务资料目录放在 OneDrive 里会被整个拒绝（占位文件是重解析点）。
- 每天的备份（第二节第 7 条，2026-11-20）只在 Mac 上测过（临时文件夹、编的数据库）：同一个 dest 只跑一个靠的 Windows 文件锁（msvcrt）、机器人开着时它的数据库在 Windows 上的快照（SQLite 在 NTFS 上的锁）、计划任务真的在 04:30 起它、`tailscale file cp` 真的发到另一台电脑（替身）、资源管理器里 zip 的中文文件名、`RESTORE.md` 里的 `ren` / `robocopy` / `copy` 命令都没在这台电脑上看过（第三节第 22 项）。备份没跑（计划任务没了）不会有人说。
- 每周周报（第二节第 8 条，2026-11-20）在 Mac 上只对着假的命令行和编的数据测过：真的 `prm.db` 的列和状态值、两个平台命令行在那台电脑上真的输出（罗盘「合作达人」的列名里哪一列是订单数、`1.2万` 这种写法、小红书买手列表的 `--all` 翻页）、罗盘的 `--expect-shop-id` 那台电脑上过不过、计划任务用 `/it` 起的时候能不能连上调试 Chrome，都要第三节第 23 项看过才算。销量是平台自己的「近 7 天」，周一早上跑时正好是上一周；`--week` 指更早的周时销量还是最近 7 天（报告里写着窗口）。寄样后跟进（2026-11-24）也只在 Mac 上对着编的数据测过（聚水潭的回答照 `tests/platform_fakes.py` 的样子；`samples --mine` 的 `--status`、`--page`、`hasNext` 在那台电脑上是不是这样翻页，要第一次真跑时对着聚水潭「寄样管理」核一遍张数）：出单只看得到平台算进成交的（开了播没卖出去的看不到）；它靠每周那一次读到的「近 7 天」一周一周接起来，周一没跑（电脑关着）就留下一周的空当，那以前签收、还没出单的人过了退样日一直是「不知道」（行里写着哪几天没读到，要人自己到后台看）；第一次上线时都从这一周才开始记，那时已经过了退样日的也是「不知道」；签收超过 120 天的，早的销量记录已经去掉，也是「不知道」。
