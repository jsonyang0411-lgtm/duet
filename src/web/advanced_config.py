"""Advanced switches the console can read and write (GET/POST /api/advanced).

The main settings page goes through /api/config, which only knows a fixed set
of keys. The switches of sending, the Claude relay, the PRM copilot, the OCR
fallback and the decision trace are edited here. This module is the allow-list
for them: type, range, default, a Chinese label and help text, what each one
depends on, and where it has an effect. The ranges follow
``src/config.py::_validate_config``; ``validate_updates`` checks each value
against this table and then runs ``_validate_config`` on the merged result, so a
value the bot would refuse at startup is never written.
"""

from __future__ import annotations

import re

from src.config import _parse_switch, _split_names, _validate_config

ONOFF = ("off", "on")
WCDB_ONLY = "只对 Windows（WCDB 直读）有效，macOS 后端会忽略"
OCR_BACKENDS = "macOS 的 mac_hybrid 后端和 Windows 的 WCDB 直读后端有效，mac_ui 后端不读数据库，会忽略"

# type: onoff | bool | enum | int | float | text | names | secret

GROUPS: list[dict] = [
    {
        "id": "send", "code": "SEND", "title": "发送方式",
        "desc": "中转回执、结果和审批过的消息怎么发出去。",
        "fields": [
            {"key": "SEND_TYPING_DELAY", "type": "onoff", "default": "off", "label": "像打字一样停一下",
             "help": "每条发出前按长度等 0.4–3.5 秒。"},
            {"key": "SEND_QUIET", "type": "onoff", "default": "off", "label": "安静发送", "platform": WCDB_ONLY,
             "help": "等你停下键盘鼠标再发；单独弹出的聊天窗口直接输入；发完把焦点还给你原来的窗口。"},
            {"key": "SEND_WAIT_IDLE", "type": "onoff", "default": "off", "label": "发之前等你停手", "platform": WCDB_ONLY,
             "help": "只要安静发送的那一步：每次发之前等键盘鼠标停下（下面两项），别的照旧（不还焦点、不还剪贴板、不用单独弹出的聊天窗口）。"
                     "开着安静发送时不用开（它本来就等）。"},
            # (no "requires": they count with SEND_QUIET or SEND_WAIT_IDLE on, and a requirement is one key's value)
            {"key": "SEND_IDLE_SEC", "type": "float", "min": 0, "max": 60, "default": "3", "label": "等你停手多久", "unit": "秒",
             "help": "安静发送或「发之前等你停手」打开时才用。0 = 不等。"},
            {"key": "SEND_IDLE_MAX_WAIT_SEC", "type": "float", "min": 0, "max": 600, "default": "30", "label": "最多等多久", "unit": "秒",
             "help": "安静发送或「发之前等你停手」打开时才用。到时间就照样发。"},
            {"key": "SEND_KEEP_CLIPBOARD", "type": "onoff", "default": "on", "label": "发完还原剪贴板",
             "help": "机器人的文字也不进 Win+V 剪贴板历史。", "requires": [{"key": "SEND_QUIET", "is": "on", "text": "安静发送打开时才用"}]},
            {"key": "SEND_QUEUE", "type": "onoff", "default": "off", "label": "排队发送", "platform": WCDB_ONLY,
             "help": "所有消息由一个线程按顺序发，等待时不占住其他聊天。建议和安静发送、打字停顿一起开。"},
            {"key": "SEND_CONFIRM", "type": "onoff", "default": "off", "label": "核对发出去的字", "platform": WCDB_ONLY,
             "help": "每条字发出去以后，等机器人从聊天里读回自己的这一行；读这个聊天 45 秒还没看到：管理员自己的聊天里再发一次"
                     "（最多再发 2 次），发给别人的不再发、在管理员的聊天里说一句（一小时最多 3 句）。文件和图片不核对。"},
            {"key": "STICKER_PASTE", "type": "enum", "options": ["file", "image"], "default": "file",
             "labels": {"file": "粘贴文件（GIF 能动）", "image": "粘贴静态图片"}, "label": "图片怎么粘贴", "platform": WCDB_ONLY,
             "help": "发图片时，微信把粘贴的文件当附件发的话，换成静态图片。"},
        ],
    },
    {
        "id": "relay", "code": "CC", "title": "Claude 中转",
        "desc": "你在微信里私聊机器人发「cc 任务」，机器人把任务放进队列，Mac 上的 worker（tools/claude_relay/worker.py）"
                "来取走、交给 Claude Code 执行，结果再由机器人发回私聊。需要在「微信连接」里打开私聊。",
        "fields": [
            {"key": "CLAUDE_RELAY", "type": "onoff", "default": "off", "label": "打开中转",
             "help": "打开后机器人会开一个端口等 Mac 来取任务。必须同时填好下面的 token 和「谁能用」。"},
            {"key": "CLAUDE_RELAY_ONLY", "type": "onoff", "default": "off", "label": "只做中转",
             "help": "打开后，能用中转的人在私聊里发的每句话都算任务，不用打 cc；管理员的「添加好友」「查状态」这类命令照常是命令。"
                     "不管开没开，群聊和别人的私聊机器人都不回。",
             "requires": [{"key": "CLAUDE_RELAY", "is": "on", "text": "中转打开时才能用"}]},
            {"key": "ADMIN_WXID", "type": "text", "default": "", "label": "管理员 wxid",
             "help": "你自己的微信 wxid（形如 wxid_xxx）。下面「谁能用」不填时，只有这个人能用中转。"},
            {"key": "CLAUDE_RELAY_WXIDS", "type": "names", "default": "", "label": "谁能用",
             "help": "能用 cc 指令的人的 wxid，逗号分隔；不填 = 只有管理员。只认这些人的私聊；群里的 cc 和别人发的一律不回。",
             "requires": [{"key": "CLAUDE_RELAY", "is": "on", "text": "中转打开时才用"}]},
            {"key": "CLAUDE_RELAY_TOKEN", "type": "secret", "default": "", "label": "token", "generate": True,
             "help": "Mac 来取任务时要带的密码，至少 16 个字符。点「随机生成」后，把同一串填进 Mac 的 ~/.claude-relay/token。"
                     "不要发到聊天里。",
             "requires": [{"key": "CLAUDE_RELAY", "is": "on", "text": "中转打开时才用"}]},
            {"key": "CLAUDE_RELAY_PORT", "type": "int", "min": 1, "max": 65535, "default": "8790", "label": "端口",
             "help": "Mac 连这台电脑的这个端口。Windows 防火墙要放行它（只放行局域网）。",
             "requires": [{"key": "CLAUDE_RELAY", "is": "on", "text": "中转打开时才用"}]},
            {"key": "CLAUDE_RELAY_HOST", "type": "text", "default": "0.0.0.0", "label": "监听地址",
             "help": "0.0.0.0 = 所有网卡；只想让局域网某一块网卡能连时填它的 IP。",
             "requires": [{"key": "CLAUDE_RELAY", "is": "on", "text": "中转打开时才用"}]},
            {"key": "CLAUDE_RELAY_PREFIX", "type": "text", "default": "cc", "label": "指令前缀",
             "help": "私聊里以它开头的消息才算任务，例如「cc 跑一下测试」。",
             "requires": [{"key": "CLAUDE_RELAY", "is": "on", "text": "中转打开时才用"}]},
            {"key": "CLAUDE_RELAY_MAX_CHARS", "type": "int", "min": 20, "max": 5000, "default": "1500", "label": "结果最长", "unit": "字",
             "help": "结果超过就截断，完整内容在 Mac 的 ~/.claude-relay/logs/ 里（打开下面的「长结果发文件」时改成发文件）。",
             "requires": [{"key": "CLAUDE_RELAY", "is": "on", "text": "中转打开时才用"}]},
            {"key": "CLAUDE_RELAY_LONG_FILE", "type": "onoff", "default": "on", "label": "长结果发文件",
             "help": "结果超过上面的字数时，把完整结果存成 txt 文件发到微信里，再发一条带开头摘要的消息。"
                     "只有 Windows（数据库直读）能发文件，其他情况照样截断。",
             "requires": [{"key": "CLAUDE_RELAY", "is": "on", "text": "中转打开时才用"}]},
            {"key": "CLAUDE_RELAY_PROGRESS_MIN", "type": "int", "min": 0, "max": 120, "default": "3",
             "label": "进度提醒间隔", "unit": "分钟",
             "help": "任务做得久时，每隔这么久发一条进度（做到第几步、正在改哪个文件）；排过队的任务开始时也说一声。填 0 = 只发回执和结果。",
             "requires": [{"key": "CLAUDE_RELAY", "is": "on", "text": "中转打开时才用"}]},
            # 读聊天 (src/relay/peek.py, 2026-11-16)
            {"key": "CLAUDE_RELAY_READ_CHATS", "type": "text", "default": "", "empty_ok": True, "platform": WCDB_ONLY,
             "placeholder": "空着：Mac 读不了这个号的聊天", "label": "Mac 能读哪些聊天",
             "help": "Mac 上的 Claude 用 tools/claude_relay/peek.py 直接读这个微信号的聊天（只读：看老板转来的聊天记录、"
                     "图片，不用再转发、截图）。填 * = 所有聊天；或者写聊天在微信里显示的名字（备注、群名），逗号隔开，"
                     "最多 50 个，就只能读这几个；空着 = 关，和以前一样。读的时候什么都不改：不算看过、不起草、不回。"
                     "改完要重启机器人。",
             "requires": [{"key": "CLAUDE_RELAY", "is": "on", "text": "中转打开时才用"}]},
        ],
    },
    {
        "id": "prm", "code": "PRM", "title": "达人副驾驶",
        "desc": "已登记达人的私聊：机器人不回任何话，把消息静默交给 Mac 上的 worker 起草回复"
                "（只能读写 prm_workspace 里的知识库和案卷，不能运行命令），草稿进「待审批」，运营点「发送」才会发出去。"
                "要同时打开 Claude 中转和「微信连接」里的私聊；Mac 的 config.json 要配好 prm_workspace。",
        "fields": [
            # No "requires": CLAUDE_RELAY lives in another group; saving checks it (_validate_config).
            {"key": "PRM_COPILOT", "type": "onoff", "default": "off", "label": "打开达人副驾驶",
             "help": "打开后在上面登记达人的 wxid；没登记的人照旧。要先打开 Claude 中转，改完要重启机器人。"},
            {"key": "PRM_AUTO_REGISTER", "type": "onoff", "default": "off", "label": "新好友自动登记成达人",
             "platform": WCDB_ONLY,
             "help": "打开后，机器人认出的每个新加的好友（我们加她、她加我们、机器人自动通过的都算）都自动登记成正式达人，"
                     "和点「登记」一样：加好友以来她发的消息合成一份草稿，在「待审批」里等人看过再发；之后的草稿和别的达人一样"
                     "走自动发送门槛和下班时段自动回复。注意：客户、快递、同事这些不是达人的人也会被登记、收到草稿，第一份审过以后"
                     "夜里还可能被自动回复；在上面的名单里点「停用」去掉一个，停用的不会再被自动登记。管理员和能用 cc 的人从不登记。"
                     "关着 = 和以前一样，由人点「登记」。改完要重启机器人；Mac 上的 worker 不用动。",
             "requires": [{"key": "PRM_COPILOT", "is": "on", "text": "达人副驾驶打开时才用"}]},
            # 微信里审批草稿 (src/prm/wechat_review.py, 2026-11-09)
            {"key": "PRM_WECHAT_REVIEW", "type": "onoff", "default": "off", "label": "微信里审批草稿", "platform": WCDB_ONLY,
             "help": "打开后，每份在「待审批」里等人的草稿也发一条到管理员的微信私聊（要先在「中转代理」页的设置里填「管理员 wxid」），"
                     "人不在电脑前也能在手机上审：引用那条通知回 1 发出、2 不发、「改 你的话」直接发你改的（别的话先记成改稿，"
                     "机器人问一句，引用那一问回 1 才发；「妥」「安排」这类很短的只回一句怎么回）；不引用就回「发 12」「不发 12」「改 12 你的话」；机器人在这个私聊里最后"
                     "说的是通知或那一问、而且只有这一份在等时，直接回 1 / 2 也行（只做中转时不行：那是 Claude 的）。带平台动作的（寄样单、专属佣金…）"
                     "通知里列出要做什么，引用回「执行」（或者回「执行 12」）就是「批准并执行」。和在控制台点是同一个决定，先到的算；"
                     "语音不算。自动发出去的、百应私信的草稿、先回的那句话不发到微信；第一次打开时，更早（12 小时以前）就在等的"
                     "留在控制台。关着 = 和以前一样，只在控制台审。改完要重启机器人。",
             "requires": [{"key": "PRM_COPILOT", "is": "on", "text": "达人副驾驶打开时才用"}]},
            # 合作单指令 (src/prm/admin_commands.py, 2026-11-11)
            {"key": "PRM_WECHAT_COMMANDS", "type": "onoff", "default": "off", "label": "微信里发合作单指令",
             "platform": WCDB_ONLY,
             "help": "打开后，管理员在和这个号的微信私聊里（要先在「中转代理」页的设置里填「管理员 wxid」）打字发「做手卡 名字」"
                     "「补发货盘 名字」「写开场白 名字」「签收 名字」「备注 名字 文字」（「备注 名字 清空」清掉）「接管 名字」"
                     "「副驾驶 名字」，就和在合作单里点那个按钮一样（同样的检查，不行的话回一句为什么）；「合作单 名字」只看她的合作单"
                     "现在怎样，「指令」列出这些。名字写她在名单里的名字：写全了直接做；只写一部分、或者有同名的，机器人先列出来，"
                     "回「选 编号」才做（只看合作单的话一部分也直接看）。换备注时回答里有原来的和现在的，「备注 名字 撤销」能放回去（只记在内存里，重启机器人以后就撤销不了）；「备注 名字 文字」的文字像问话时不改，要写这样的备注用冒号「备注 名字：文字」。"
                     "这些指令自己不给达人发任何话：派出去的草稿进「待审批」，做手卡、补发货盘、写开场白的一律等你看过再发（微信里写的"
                     "开场白不会到点自己发）。语音、引用的消息、微信过了好几分钟才读到的不算。要交给 Claude 的话前面加 cc。"
                     "关着 = 和以前一样，只在控制台点。改完要重启机器人。",
             "requires": [{"key": "PRM_COPILOT", "is": "on", "text": "达人副驾驶打开时才用"}]},
            # 掉线提醒 (src/prm/platform_alerts.py, 2026-11-19)
            {"key": "PRM_WECHAT_ALERTS", "type": "onoff", "default": "off", "label": "网页掉线发微信提醒",
             "platform": WCDB_ONLY,
             "help": "打开后，机器人定时读的网页读不了时，发一条到管理员的微信私聊（要先在「中转代理」页的设置里填「管理员 wxid」）："
                     "聚水潭（寄样单状态）、百应「精选联盟私信」页、选款网站（这几样各自的同步打开时才看），还有抖店、千帆（每小时各读一行，看还登录着没有）；写草稿的 worker 10 分钟没露面也说（机器人启动后头 10 分钟不算）。登录失效、要验证（滑块 / 短信）、"
                     "登录的不是我们的账号、worker 或命令行太旧，马上说；调试 Chrome 连不上（几个页面一起只说一条）、私信页没开着、"
                     "别的出错，连着两轮才说。一件事只说一次，没恢复每 4 小时再提醒一次（23:00–08:00 不提醒，到 8 点再说），"
                     "恢复了说一句「…恢复了」。这些提醒不是草稿通知，回 1 / 2 不会发任何草稿。「待审批」页照旧显示这些问题。"
                     "关着 = 和以前一样，只在控制台看。改完要重启机器人；抖店、千帆的检查要那台电脑上的 worker 也更新、重启一次（没更新时只是不查这两个）。",
             "requires": [{"key": "PRM_COPILOT", "is": "on", "text": "达人副驾驶打开时才用"}]},
            {"key": "PRM_TAKEOVER_MIN", "type": "int", "min": 5, "max": 1440, "default": "120",
             "label": "人工接管多久", "unit": "分钟",
             "help": "运营用这个微信号亲手回了达人（手机或电脑上），或在合作单里点「人工接管」，这段时间里达人的消息只记录、"
                     "不起草；时间到了自动回到副驾驶，也可以随时点「恢复副驾驶」。"},
            # 群里亲手回话不转人工接管 (PrmService._kept_line; 2026-11-17)
            {"key": "PRM_GROUP_KEEP_COPILOT", "type": "onoff", "default": "off", "label": "群里亲手回话不转人工接管",
             "platform": WCDB_ONLY,
             "help": "打开以后，你用这个微信号在机器人接手的群里（老板拉的、手动接的、自动接的）亲手打的话不再把她的合作单切到"
                     "人工接管：副驾驶一直开着，她之后在群里说的话照常起草。你打的话会记下来告诉下一份草稿；她在这个群里等审的草稿"
                     "（或者正在写的）没听到你这句，会带上你的话马上重写一份，你已经回答过的不再重复回答，正在写的那份不会自己发出去；"
                     "补发货盘、做手卡、开场白、签收后问一句这些没有她的话的草稿不会因为你这一句不见，照旧在「待审批」里等你。"
                     "她的私聊照旧：在私聊里亲手回她，还是切到人工接管（上面的时长）。关着（默认）时和以前一样。改完要重启机器人；"
                     "Mac 上的 worker 也要更新、重启一次，草稿任务里才会写明是运营在群里亲手回的。",
             "requires": [{"key": "PRM_COPILOT", "is": "on", "text": "达人副驾驶打开时才用"}]},
            # 群里等她那边说完再起草 (PrmService._settle_sec; 2026-11-20)
            {"key": "PRM_GROUP_SETTLE_SEC", "type": "int", "min": 0, "max": 300, "default": "0",
             "label": "群里等她那边说完再起草", "unit": "秒", "platform": WCDB_ONLY,
             "help": "接手的群里（老板拉的、手动接的、自动接的）她那边一句接一句地说时，每来一句以前写好的草稿就过时了，你在微信里"
                     "看到的草稿一份接一份作废。设成 N 以后，她那边的话要等她那边 N 秒没人再说话才交给 Mac 起草：一阵话只起草一份、"
                     "只发一条通知。等的时候老板和别人在群里说的话也会告诉这份草稿；机器人重启了也不丢，重启以后照样起草。"
                     "你点「重新起草」、控制台点的开场白 / 补发货盘 / 做手卡、接群时那几句都不等，她的私聊不受影响。"
                     "建议 60–120。0 = 关（默认），和以前一样（8 秒内的话算一份）；小于 8 也是 8 秒。改完要重启机器人。",
             "requires": [{"key": "PRM_COPILOT", "is": "on", "text": "达人副驾驶打开时才用"}]},
            # 人工接管期间她说话时提醒管理员 (src/prm/takeover_tell.py; 2026-11-24)
            {"key": "PRM_TAKEOVER_TELL", "type": "onoff", "default": "off", "label": "人工接管期间她说话时提醒管理员",
             "platform": WCDB_ONLY,
             "help": "你亲手回过达人以后，她的合作单是人工接管（上面的时长），这段时间她说的话机器人只记下、不起草，以前也不告诉你。"
                     "打开以后：人工接管期间她（群里她那边的人也算，要「她那边的人」开着）说了话，管理员微信里收到一条（她的称呼、"
                     "几句、最新一句几点，不带她的原话），她连着说的几句只算一条：她第一句以后等 1 分钟，你最后亲手回她以后至少 "
                     "5 分钟才说（你正在和她聊就不打扰）。一次接管只说一次；你又亲手回了她、她又说话，或者接管结束以后又接管了，才再说。"
                     "你先回了她就不说。读晚了的话、老板的话、微信自己的提示不算。人工接管按时间到期时，她接管期间的话还没人回，"
                     "机器人就替这几句起草一份，这份草稿一律等你看过再发（你可能是故意先不回的；门槛、下班时段、自动模式都不会让它自己发，也不会自动回「稍等」）；"
                     "你点「恢复副驾驶」（或者在微信里回「副驾驶 名字」）时，她接管期间没人回的话也马上起草一份。要先在「中转代理」页的设置里"
                     "填「管理员 wxid」才会提醒。关着（默认）时和以前一样。改完要重启机器人。",
             "requires": [{"key": "PRM_COPILOT", "is": "on", "text": "达人副驾驶打开时才用"}]},
            # 群还没有群名 (PrmService._waits_for_name; 2026-11-21)
            {"key": "PRM_GROUP_NAME_WAIT_HOURS", "type": "int", "min": 0, "max": 72, "default": "0",
             "label": "没有群名的群：批准的草稿等多久", "unit": "小时", "platform": WCDB_ONLY,
             "help": "机器人只能在微信的搜索里打群名找到群；老板拉的、接手的群还没起群名时，草稿发不进去。设成 N 以后，"
                     "批准了的群草稿先不发、等着：群一有名字（在微信里起好群名，机器人自己会认出来，不用重启）就照常发出去，"
                     "N 小时还没有群名就算没发出去。等的时候她又说了话、有了新草稿、有人在群里亲手回了、你回了「不发」，"
                     "这一份就和在等的草稿一样作废，不会再发。机器人重启了也接着等。0 = 关（默认），和以前一样：批准了马上"
                     "试着发，发不进去就算没发出去。不管设多少，群没有群名时机器人都会在管理员微信里说一次。改完要重启机器人。",
             "requires": [{"key": "PRM_COPILOT", "is": "on", "text": "达人副驾驶打开时才用"}]},
            {"key": "PRM_HOLDING_MIN", "type": "int", "min": 0, "max": 120, "default": "10",
             "label": "草稿等多久先回一句", "unit": "分钟",
             "help": "草稿在「待审批」里放了这么久还没人处理，先自动回达人一句下面的话（达人每发一轮消息最多一次），草稿继续等。0 = 不回。"},
            {"key": "PRM_HOLDING_TEXT", "type": "text", "default": "收到，我确认一下马上回您", "label": "先回的那句话",
             "help": "1–60 个字。"},
            {"key": "PRM_NIGHT_AUTO_HOURS", "type": "text", "default": "", "label": "下班时段自动回复",
             "help": "填运营下班的时段，例如 18:00-09:00（可以跨过半夜，按这台电脑的时间）；空着 = 关，和以前一样按门槛先审。"
                     "这个时段里 Mac 写好的回复要满足夜间的全部安全条件才直接发给达人：不是投诉；佣金不超过 25%，"
                     "不提坑位费、保底、返现、定金、专属价这类；占位符、kb/ 出处、运单号、文件都对得上；"
                     "模型要求注意的只能是一句不带任何数字的过渡话（合作单上留一条提醒，点「已处理」才消失）。"
                     "平台动作、补读的消息、新好友、撤回、人工接管的照旧等运营；这台电脑的时间和微信对不上时一律不自动发。"
                     "改完要重启机器人；Mac 上的 worker 也要重启一次，草稿任务里才会写明现在是下班时段。"},
            {"key": "PRM_NIGHT_HOLDING_TEXT", "type": "text", "default": "收到～您说的我都记下啦，明早第一时间回复您哈～",
             "label": "下班时段先回的那句话",
             "help": "1–60 个字。下班时段里草稿等了「草稿等多久先回一句」那么久还没人处理，先回达人这一句（上班时段还是上面那句）。"},
            {"key": "PRM_OPENING_AUTO_MIN", "type": "int", "min": 0, "max": 1440, "default": "0",
             "label": "开场白没人处理多久自动发", "unit": "分钟",
             "help": "给新好友的第一句话（她通过了我们的申请、没说话时的开场白；她加我们时只说了一句「我是…」的第一份回复；"
                     "合作单里点「写开场白」写的）在「待审批」里放了这么久，没人点「发送」或「不发」，就照原样发给她；"
                     "下班时段或者自动模式开着时，写好就发。发之前照样检查：佣金超过 25%、坑位费 / 返现这类、说到寄样包邮、"
                     "模型要求注意、文件没收全、她撤回过消息的，照旧等你，卡片上写着为什么。老板拉的群里的开场白一律等你。"
                     "0 = 关，和以前一样开场白一律等你。改完要重启机器人；Mac 上的 worker 也要重启一次，起草时才知道可能自动发。",
             "requires": [{"key": "PRM_COPILOT", "is": "on", "text": "达人副驾驶打开时才用"}]},
            {"key": "PRM_REPLY_PARTS", "type": "int", "min": 1, "max": 5, "default": "3",
             "label": "一条回复最多分几条发", "unit": "条",
             "help": "像真人发微信那样，一条回复分成几条短消息发：草稿里空一行就是分开发，两条之间停一两秒（按字数，像在打字）；"
                     "Mac 写草稿时会被告知最多能分几条。超出的段落并进最后一条。1 = 和以前一样整段一条发。改完要重启机器人。",
             "requires": [{"key": "PRM_COPILOT", "is": "on", "text": "达人副驾驶打开时才用"}]},
            {"key": "PRM_SEND_PACE", "type": "onoff", "default": "on", "label": "发得慢一点",
             "help": "一份回复有好几条、带着图时，像人一样一条一条发，不一口气全进去：两条字之间按字数停 2～5 秒，字发完停 3～6 秒"
                     "再发图，图和图之间停 2～4 秒（一份两条字两张图的回复大概二十秒发完）。关掉就和以前一样：字之间停一两秒，"
                     "图紧跟着一张接一张。改完要重启机器人。",
             "requires": [{"key": "PRM_COPILOT", "is": "on", "text": "达人副驾驶打开时才用"}]},
            {"key": "PRM_HANDCARDS", "type": "onoff", "default": "off", "label": "自动做直播手卡",
             "help": "达人要手卡（直播手卡、上播手卡）时，Mac 照老板模板把她要的款做成图片版手卡（一款一张：价格按商品目录、"
                     "直播价 9 折、库存写「充足」、发货口径照 Mac 上的 handcards.json），附在草稿里；合作单里也多一个「做手卡」。"
                     "带手卡的草稿一律等你看过再发（门槛、下班时段、自动模式都不自动发）；没做成的一张都不附，话也不能原样发。"
                     "Mac 上要装好 live-handcard 技能、建好 ~/.claude-relay/handcards.json"
                     "（照 tools/claude_relay/handcards.example.json）。改完要重启机器人。",
             "requires": [{"key": "PRM_COPILOT", "is": "on", "text": "达人副驾驶打开时才用"}]},
            # 选款网站按档位 (src/prm/sample_site.py; the site's own switches are .env only: sample-site.md)
            {"key": "PRM_SAMPLE_SITE_TIERS", "type": "onoff", "default": "off", "label": "选款链接按档位定能选几顶",
             "help": "要先打开选款网站（.env 的 PRM_SAMPLE_SITE_MIN 不是 0）。关着：每个专属链接都是 Mac 设置里的统一上限（默认 3 顶）。"
                     "打开以后按「达人名单」里她的档位：一档「3 款」最多选 3 顶；二档「问专场」、三档「不限」最多 10 顶"
                     "（想选多少选多少：先在合作单里问清条件——开不开专场、哪天播——再点「发选款链接」，按钮和「待审批」里那份草稿都会提醒）；"
                     "「无销售数据」、或者查不到她的档位的，不发链接，当场说缺什么。档位按她的抖音号 / 小红书号从聚水潭查："
                     "Mac 端（WECHAT_BACKEND=edge）的达人名单自己查；这里请 worker 查（达人名单、寄样单、加微信关联里的号码都算），"
                     "点「发选款链接」时还不知道就先查、一分钟后再点一次，后台也每分钟查一位、一天重查一次。"
                     "老板发群里的通用链接照旧统一上限，她提交的单在草稿上写她的档位。"
                     "链接草稿照旧一律等你看过再发。改完要重启机器人。",
             "requires": [{"key": "PRM_COPILOT", "is": "on", "text": "达人副驾驶打开时才用"}]},
            {"key": "PRM_DRAFT_RECENT_CHAT", "type": "int", "min": 0, "max": 60, "default": "0",
             "label": "起草时带上最近几条聊天", "unit": "条",
             "help": "每份草稿都是重新起草的，以前只看得到案卷里记的和我们最近发的几条。设成 N 以后，起草时把这个聊天（她的私聊，"
                     "或者接手的群）最近 N 条原话一起交给起草的模型（她的、我们的都有，按时间排，最多 7 天以内；图片、文件、"
                     "语音写成「[图片]」「[文件] 名字」；号码照样打码），她说「这个」「上面那个」时知道指的是什么，也不会把说过的"
                     "再说一遍。她引用了一条消息回复时，草稿任务里也写明她引用的是什么（「她引用了一张我方发的图片」）。"
                     "30 条大约多一两千个字的提示。0 = 关，和以前一样。改完要重启机器人。",
             "requires": [{"key": "PRM_COPILOT", "is": "on", "text": "达人副驾驶打开时才用"}]},
            # 认出图片里的字给起草用 (src/prm/picture_text.py; 2026-11-23)
            {"key": "PRM_PICTURE_TEXT", "type": "onoff", "default": "off", "label": "认出图片里的字给起草用",
             "platform": WCDB_ONLY,
             "help": "只在 Windows 这台电脑上起作用（用 Windows 自带的文字识别，Mac 上什么都不读）。打开以后，她发来的图片"
                     "（订单截图、后台截图、地址截图…）上的字由这台电脑认出来，写在草稿任务里那张图的后面：「[图片]（图里的字：…）」，"
                     "只会读字、看不了图的起草模型也知道图上写了什么；她（或者老板、群里的人）转发的「聊天记录」里的图也读，"
                     "最多 4 张，这台电脑上还没下载的写「还没有，读不了」。认出来的字和她打的字一样打码（手机号、证件号换成占位，"
                     "带标签的微信号打码，群里老板的名字换成称呼），可能有错字、漏字。每张图最多等 8 秒、一份草稿最多 20 秒，"
                     "所以有图的草稿会晚几秒开始写。关着（默认）时和以前一样。改完要重启机器人；Mac 上的 worker 也要更新、"
                     "重启一次，起草的模型才知道怎么用这几个字。",
             "requires": [{"key": "PRM_COPILOT", "is": "on", "text": "达人副驾驶打开时才用"}]},
            # 聊天记录里的图也交给起草 (src/prm/record_files.py; 2026-11-23)
            {"key": "PRM_RECORD_PICTURES", "type": "onoff", "default": "off",
             "label": "聊天记录里的图也交给起草（对图库、模型看图）", "platform": WCDB_ONLY,
             "help": "只在 Windows 这台电脑上起作用。打开以后，回她转发的「聊天记录」的那份草稿任务（她自己转的、她那边的人转的、"
                     "老板转进群里交代事情的、老板私聊转来给群的开场白用的）把记录里的图也带上：每份记录最多 4 张，只带这台电脑上"
                     "能证明就是那张图的文件，还没下载的不带（「认出图片里的字」那一行照旧说读不了）。这些图只是参考，不算她发的附件："
                     "写明是记录里第几条、谁发的，起草的模型可以打开看，Mac 的帽子图库也拿它们对图；不会发回给她，也不算"
                     "「她这次发了图」（备用起草模型不会因为它们等人）。建寄样单时，只有记录里她（或她那边的人）发的图才算她的照片，"
                     "老板和我们发的不算。关着（默认）时和以前一样。改完要重启机器人；worker 也要更新、重启一次。",
             "requires": [{"key": "PRM_COPILOT", "is": "on", "text": "达人副驾驶打开时才用"}]},
            {"key": "PRM_CATCHUP_HOURS", "type": "int", "min": 0, "max": 72, "default": "12",
             "label": "没在读时收到的消息补多久", "unit": "小时",
             "help": "机器人停着（更新 EXE、重启）或数据库重新打开的那段时间里达人发来的消息，重新读到时照样交给副驾驶："
                     "这么多小时以内的照常起草，但一律先审，合作单上会注明是没在读时收到的；更早的只记下，合作单提示有几条没起草、"
                     "请人看一下。那段时间里运营在手机上亲手回的话也会记下。0 = 和以前一样，晚到 5 分钟以上的都当历史不处理。"
                     "改完要重启机器人。"},
            {"key": "PRM_RETENTION_DAYS", "type": "int", "min": 1, "max": 365, "default": "90",
             "label": "处理完多久清除收件信息", "unit": "天",
             "help": "合作单签收满这么多天，或者这么多天没有任何动静（没有消息、没有改动，比如结案、审批没通过），"
                     "地址只留省市、手机号和证件号只留打码的，聊天记录、草稿、中转记录、Mac 上的案卷都一起清。"},
            # 加百应达人微信 (src/prm/friend_adds.py, CODEBASE_REFERENCE 功能 R)
            {"key": "PRM_FRIEND_ADD", "type": "onoff", "default": "off", "label": "加百应达人微信", "platform": WCDB_ONLY,
             "help": "百应邀约来的达人留了微信号 / 手机号：在「合作单」页手动登记，到「待审批 › 加微信」确认一次，机器人就用好友管理"
                     "发一次好友申请（不会自动重试；微信提示操作频繁时自动同意好友也暂停，管理员发「自动同意好友 开」才继续）。"
                     "她通过以后点「是她，登记并关联」。关着时什么都不记、不加。改完要重启机器人。"},
            {"key": "PRM_FRIEND_ADD_DAILY_MAX", "type": "int", "min": 1, "max": 30, "default": "10",
             "label": "每天最多加几个", "unit": "个",
             "help": "控制台和管理员「加达人 编号」加起来，每调一次加好友算一个（没发出去的也算）。管理员自己的「添加好友」不算。",
             "requires": [{"key": "PRM_FRIEND_ADD", "is": "on", "text": "加百应达人微信打开时才用"}]},
            {"key": "PRM_FRIEND_ADD_GAP_SEC", "type": "int", "min": 30, "max": 3600, "default": "120",
             "label": "两次加好友至少隔多久", "unit": "秒",
             "requires": [{"key": "PRM_FRIEND_ADD", "is": "on", "text": "加百应达人微信打开时才用"}]},
            {"key": "PRM_FRIEND_ADD_GREETING", "type": "text", "default": "您好，我是{品牌}，百应上联系您的～",
             "label": "默认附言",
             "help": "{品牌} 是下面的品牌名；填好以后最多 30 个字，加之前可以改。默认不带她的昵称（只说「您好」，2026-11-03），"
                     "每个人的附言一样，她通过以后靠下面的备注认出是谁；写上 {昵称}（她百应昵称的前 8 个字，昵称里有号码时不用）"
                     "附言就各不相同，也能按附言认人。还没发出去的旧附言（「您好〈昵称〉，…」）重启时换成这里的。",
             "requires": [{"key": "PRM_FRIEND_ADD", "is": "on", "text": "加百应达人微信打开时才用"}]},
            {"key": "PRM_FRIEND_ADD_BRAND", "type": "text", "default": "", "label": "附言里的品牌名",
             "help": "只存在这台电脑的 .env 里，不进代码仓库；不填时附言里的「我是{品牌}，」整段不写。最多 20 个字。",
             "requires": [{"key": "PRM_FRIEND_ADD", "is": "on", "text": "加百应达人微信打开时才用"}]},
            {"key": "PRM_FRIEND_ADD_REMARK", "type": "text", "default": "抖音-{昵称}", "empty_ok": True,
             "placeholder": "空着：不设备注", "label": "加好友时给她的备注",
             "help": "她在我们微信里显示的名字（微信的「备注」）。{昵称} 是她的百应昵称（没有昵称、昵称里有号码时用抖音号），"
                     "填好以后最多 16 个字，和别的记录一样时后面加「-抖音号后 4 位」；{昵称} 以外最多 10 个字。机器人在「申请添加朋友」"
                     "窗口里认出「备注」栏才填，认不出就不填、申请照发。她通过以后显示的就是这个名字，认人更准，发消息也不会和别人同名。"
                     "清空保存 = 不设备注。",
             "requires": [{"key": "PRM_FRIEND_ADD", "is": "on", "text": "加百应达人微信打开时才用"}]},
            # 加微信在微信里 (src/prm/friend_add_wechat.py; 2026-11-16)
            {"key": "PRM_FRIEND_ADD_AUTO_LINK", "type": "onoff", "default": "off", "label": "确定是她就自己关联",
             "platform": WCDB_ONLY,
             "help": "她通过以后，机器人「确定是她」（她在我们这边显示的名字就是加她时写的备注、她给的微信号就是这个新好友、"
                     "我方打招呼和附言一字不差）而且只对得上这一条时，不用再到控制台点「是她，登记并关联」：过一分钟机器人自己登记"
                     "并关联（合作单上写着是机器人自己关联的、凭什么），管理员微信里收到一条「加微信 #编号 已自动关联…」，不对就回"
                     "「不是她 编号」撤销（取消抖音号的关联、这位新好友不再当作这一条的人、这一条重新打开；她登记的达人身份不撤）。"
                     "「很可能是她」「可能是她」、两个新好友一样对得上、停用过的达人、抖音号已经关联了别的达人：都不自己关联。"
                     "要先填好「管理员 wxid」。改完要重启机器人。",
             "requires": [{"key": "PRM_FRIEND_ADD", "is": "on", "text": "加百应达人微信打开时才用"}]},
            {"key": "PRM_FRIEND_ADD_WECHAT", "type": "onoff", "default": "off", "label": "认人的事在微信里问",
             "platform": WCDB_ONLY,
             "help": "她通过以后机器人拿不准是不是她（「很可能是她」「可能是她」，上一项关着时「确定是她」也算）：管理员微信里收到"
                     "一条「加微信 #编号：新好友「…」很可能是百应达人「…」…」，回「是她 编号」就是登记并关联，回「不是她 编号」就是"
                     "不是她。每位新好友只问一次；语音、引用的消息、微信过了几分钟才读到的不算。控制台的按钮照旧能用。"
                     "要先填好「管理员 wxid」。改完要重启机器人。",
             "requires": [{"key": "PRM_FRIEND_ADD", "is": "on", "text": "加百应达人微信打开时才用"}]},
            # 自动加 (src/prm/friend_adds.py auto_sweep; 2026-11-20)
            {"key": "PRM_FRIEND_ADD_AUTO", "type": "onoff", "default": "off", "label": "百应达人留了号就自动加",
             "platform": WCDB_ONLY,
             "help": "打开以后，百应私信里我们邀约的达人留了微信号 / 手机号（联系方式卡片或者她打的字），不用再到控制台点"
                     "「添加该达人微信」：机器人自己发一次好友申请，规矩和点按钮一样（两次之间的间隔、每天的上限、一次只加一个、"
                     "微信提示「操作过于频繁」就全部暂停、从不自动重试）。轮不到的（间隔没到、到了上限、不在下面的时段、自动同意"
                     "好友暂停着）就等着，卡片上写着在等什么；管理员微信里收到一条「加微信 #编号 已自动发好友申请…」，没加上时"
                     "收到原因。打开以前就在的、运营手动填的、点过「不加」「改号」「显示完整」的不自动加。控制台的按钮照旧能用："
                     "先点了就照点的加，机器人不会再加一次。关掉以后在等的变回普通的、要人点。改完要重启机器人。",
             "requires": [{"key": "PRM_FRIEND_ADD", "is": "on", "text": "加百应达人微信打开时才用"}]},
            {"key": "PRM_FRIEND_ADD_AUTO_HOURS", "type": "text", "default": "09:00-22:00", "label": "自动加的时段",
             "platform": WCDB_ONLY,
             "help": "按这台电脑的时间，例如 09:00-22:00（可以跨过半夜）；空着就是 09:00-22:00。时段以外不自动加，"
                     "在等的留到时段开始再加（控制台的按钮不受它管）。",
             "requires": [{"key": "PRM_FRIEND_ADD_AUTO", "is": "on", "text": "百应达人留了号就自动加打开时才用"}]},
            # 三方群 (src/prm/three_party.py, 2026-10-30)
            {"key": "PRM_GROUP_WITH", "type": "text", "default": "", "empty_ok": True, "platform": WCDB_ONLY,
             "placeholder": "空着：合作单上没有「拉三方群」", "label": "拉三方群时一起拉进群的人",
             "help": "合作单上点「拉三方群」，机器人在电脑微信的「发起群聊」里搜她和这里的人，各自恰好搜到一个才勾上，读一遍已选的人"
                     "没错才点「完成」。写他们在这个微信号通讯录里的名字（设了备注就写备注），多个用逗号隔开，最多 3 个，比如老板。"
                     "只存在这台电脑的 .env 里，不进代码仓库。机器人只建群：不在群里说话，也不改群名。改完要重启机器人。",
             "requires": [{"key": "PRM_COPILOT", "is": "on", "text": "达人副驾驶打开时才用"}]},
            {"key": "PRM_GROUP_NAME", "type": "text", "default": "{品牌}×{昵称}", "label": "建议的群名",
             "help": "群建好以后，合作单上提示你在手机上把群名改成这个（旁边有「复制群名」）。{品牌} 是「附言里的品牌名」，"
                     "{昵称} 是她在名单里的称呼；{昵称} 要有一次，其余最多 12 个字。",
             "requires": [{"key": "PRM_COPILOT", "is": "on", "text": "达人副驾驶打开时才用"}]},
            # 老板拉的群 (src/prm/boss_groups.py, 2026-10-31)
            {"key": "PRM_BOSS_GROUPS", "type": "onoff", "default": "off", "label": "接手老板拉的群", "platform": WCDB_ONLY,
             "help": "老板（上面「拉三方群时一起拉进群的人」里的人）拉了一个有他、达人和这个号的小群，机器人就接手这位达人："
                     "群里除了我们和老板只有一个人时，自动把她登记成达人、写一份在群里打招呼的开场白（一律先审）；有好几个人时，"
                     "在「合作单」页顶上问你哪个是她。之后她在群里说的话照样起草，草稿发在群里（老板也看得到），审批、自动发送门槛、"
                     "下班时段、自动模式都和私聊一样，群里不回「稍等」；老板和别人在群里说的话只给草稿当背景，不回。别的群照旧一律不回。"
                     "只认打开以后新出现的群。改完要重启机器人。",
             "requires": [{"key": "PRM_COPILOT", "is": "on", "text": "达人副驾驶打开时才用"}]},
            {"key": "PRM_BOSS_CALL", "type": "text", "default": "老板", "label": "跟 Mac 怎么称呼老板",
             "help": "老板的名字（「拉三方群时一起拉进群的人」）不出这台电脑：交给 Mac 起草时，群名里、群里的话里他的名字都换成这个"
                     "称呼，草稿里也只这么叫他。1–10 个字，比如「老板」「大老板」。改完要重启机器人。",
             "requires": [{"key": "PRM_BOSS_GROUPS", "is": "on", "text": "接手老板拉的群打开时才用"}]},
            {"key": "PRM_BOSS_GROUP_MAX", "type": "int", "min": 3, "max": 20, "default": "6",
             "label": "老板拉的群最多几个人", "unit": "人",
             "help": "人数超过这个的群当成老板平时的群，不接手。",
             "requires": [{"key": "PRM_BOSS_GROUPS", "is": "on", "text": "接手老板拉的群打开时才用"}]},
            # 老板拉的群里机器人自己选人 (src/prm/boss_groups.py ``_pick_pending``; 2026-11-13)
            {"key": "PRM_BOSS_GROUP_PICK", "type": "onoff", "default": "off", "label": "老板拉的群里机器人自己选人",
             "platform": WCDB_ONLY,
             "help": "老板拉的群里除了老板和我们不止一个人（她本人、助理、商务…）时，不用再到「合作单」页顶上点「是她」：群名里恰好有"
                     "其中一个人的名字，合作单就挂在这个人身上；认不出来就等她那边有人在群里说话，挂在第一个说话的人身上。合作单的名字"
                     "取群名（去掉品牌、老板和我们的人的名字、抖音 / 达人 / 合作这类字）。她那边的人说的话都一样起草，私聊只算挂着的"
                     "那个人的。在你确认以前（发出去一份、回「确认接群 群名」、或者合作单上点「是她的群」），这个群的草稿一律等你看；"
                     "微信里会告诉管理员一声，挂错了人回「接群 群名」改挂。群里有登记过的达人、拿不准是不是新拉的群、名字认不出来时"
                     "照旧等你点「是她」。要「群里她那边的人说话也起草」一起开。改完要重启机器人。",
             "requires": [{"key": "PRM_BOSS_GROUPS", "is": "on", "text": "接手老板拉的群打开时才用"},
                          {"key": "PRM_GROUP_HER_SIDE", "is": "on", "text": "「群里她那边的人说话也起草」打开时才用"}]},
            # 接手任何合作群 (「接群」, src/prm/group_link.py; decision 2026-11-10)
            {"key": "PRM_LINKED_GROUPS_AUTO", "type": "onoff", "default": "off", "label": "手动接的群也自动发",
             "platform": WCDB_ONLY,
             "help": "管理员在微信里发「接群」接手的群（不管有没有老板），群里的人都看得到我们发的话。关着（默认）时这些群里的草稿"
                     "一律等你看过再发：自动发送门槛、下班时段、自动模式、开场白自动发、签收后问一句都不会自动发。打开以后和老板拉的群"
                     "一样（接群时她在等的那几句的草稿照旧等你看）。老板拉的群不受影响。改完要重启机器人。",
             "requires": [{"key": "PRM_COPILOT", "is": "on", "text": "达人副驾驶打开时才用"}]},
            # 群自己接上 / 她那边的人 (src/prm/boss_groups.py ``auto_scan``, PrmService._group_message; 2026-11-11)
            {"key": "PRM_GROUPS_AUTO_LINK", "type": "onoff", "default": "off", "label": "认得出是谁的群自动接手",
             "platform": WCDB_ONLY,
             "help": "机器人每分钟看一遍这个号所在的群（人数不超过「老板拉的群最多几个人」，老群也看）：群里恰好只有一位登记过、"
                     "在用的达人，而且她还没有别的接手的群，就像你发「接群」一样把群接到她的合作单上（不写开场白，群里最近的话当背景，"
                     "她那边在等回复就起草一份，这一份一律等你看），并在微信里告诉管理员一声，不对就回「不接群 群名」。群里有两位以上"
                     "登记过的达人：不猜，在「合作单」页顶上问你，微信里也说一声。一位都没有：不动；打开以后才出现或者才有动静的群，"
                     "微信里提醒一次「还没接」。你说过不接、不是达人的群不会再自己接。接手以后发不发还是看「手动接的群也自动发」。"
                     "改完要重启机器人。",
             "requires": [{"key": "PRM_COPILOT", "is": "on", "text": "达人副驾驶打开时才用"}]},
            {"key": "PRM_GROUP_HER_SIDE", "type": "onoff", "default": "off", "label": "群里她那边的人说话也起草",
             "platform": WCDB_ONLY,
             "help": "接手的群里（老板拉的、手动接的、自动接的都算；人数超过「老板拉的群最多几个人」的大群不算），除了她本人，她那边别的人（助理、商务）说的话也和她本人的话"
                     "一样起草、一样走门槛、下班时段和自动模式。不算她那边的：我们自己、老板、管理员、能用 cc 的人，还有别的登记过的"
                     "达人（他们的话照旧只当背景）。交给 Mac 时这些话前面标着「〔她那边的人〕」，不带这个人的名字。关着（默认）时"
                     "只有她本人的话起草。改完要重启机器人；Mac 的 worker 也要是带这个功能的版本，kb 里要有那一段说明。",
             "requires": [{"key": "PRM_COPILOT", "is": "on", "text": "达人副驾驶打开时才用"}]},
            # 我们自己的人 (src/prm/boss_groups.py ``group_ours``; 2026-11-11)
            {"key": "PRM_GROUP_OURS", "type": "text", "default": "", "empty_ok": True, "platform": WCDB_ONLY,
             "placeholder": "空着：没有", "label": "群里我们自己的人",
             "help": "我们自己的同事（不是这个号、不是老板）在达人的群里时，写他们在这个微信号通讯录里的名字（设了备注就写备注），多个用逗号"
                     "隔开，最多 10 个。机器人认人的办法和「拉三方群时一起拉进群的人」一样：名字恰好是一个人的才认得。这些人从来不当成"
                     "群里的达人（自动接群、「接群」的名单、老板拉的群都一样），也不算「她那边的人」；他们在群里说的话只当背景（我们这边"
                     "说的）。有名字认不出来（找不到、有重名）时，「合作单」页上会提醒，认出来以前机器人不自己接群、不自己接手老板拉的群"
                     "（都先问你）。只存在这台电脑的 .env 里，不进代码仓库。改完要重启机器人。",
             "requires": [{"key": "PRM_COPILOT", "is": "on", "text": "达人副驾驶打开时才用"}]},
            # 老板拉的群在微信里选 (src/prm/group_link.py ``_card_ask``; 2026-11-16)
            {"key": "PRM_GROUPS_WECHAT_PICK", "type": "onoff", "default": "off", "label": "老板拉的群在微信里选是谁",
             "platform": WCDB_ONLY,
             "help": "在「合作单」页顶上「老板拉的群」卡片里等你点「是她」的群，也能在微信里选：管理员发「接群 群名」，机器人列出"
                     "卡片上的人（一样的顺序、已登记 / 停用过的标出来、说清为什么在等），回「是 编号」就和在卡片上点她的「是她」一样，"
                     "回「不接」只是这次不选（群照旧在卡片上等，不是「这个群不是达人」）。卡片照旧能用，谁先点算谁的。有群开始在卡片上"
                     "等你时，管理员微信里也会收到一条「老板拉的群「…」在等你选谁是达人…回「接群 群名」来选」，同一个群只说一次；"
                     "打开时已经在等的群、之后没人说话的群不打扰。要先填好「管理员 wxid」。改完要重启机器人。",
             "requires": [{"key": "PRM_BOSS_GROUPS", "is": "on", "text": "接手老板拉的群打开时才用"}]},
            # 没有登记达人的群也自己接手 (src/prm/boss_groups.py ``_all_group``; 2026-11-18)
            {"key": "PRM_GROUPS_AUTO_ALL", "type": "onoff", "default": "off", "label": "没有登记达人的群也自己接手",
             "platform": WCDB_ONLY,
             "help": "群里除了我们自己、老板、管理员和能用 cc 的人，别的都当成达人那边的人（达人本人、助理、商务）。人数不超过「老板拉的群"
                     "最多几个人」、里面一位登记过的达人都没有（停用过的也算登记过）的群，只要她那边有人 14 天里在群里说过话，机器人就"
                     "自己接手（现在就在的老群也算；14 天没人说话的群不动，等她那边有人说话再接）：合作单挂在群名里有名字的那个人身上，"
                     "认不出来就挂在第一个说话、只在这个群里的人身上（机构的同事在好几个群里时不挂她，挂这个群自己的人；人人都在别的群里时挂在别的群里出现最少的人），这个人登记成达人，"
                     "合作单的名字取群名；不写开场白，群里最近的话当背景，她那边在等回复就起草一份。在你确认以前（发出去一份群里的草稿、"
                     "回「确认接群 群名」、或者合作单上点「是她的群」）这个群的草稿、挂上去的人私聊里的草稿一律等你看；"
                     "微信里会告诉管理员一声，挂错了人回「接群 群名」改挂，不是合作群就回「不接群 群名」。一分钟最多接 3 个群。"
                     "另外：群里只有一位登记过的达人、而她是新好友自动登记的，也直接接上不再问；群里有几位登记过的达人时，只有一位被当成"
                     "达人对待过（发过她的草稿、改过阶段、写过起草备注或者有寄样单）、或者群名里只有一位的名字，就接给她；「老板拉的群」"
                     "卡片上只因为拿不准是不是新拉的群在等的，照「老板拉的群里机器人自己选人」接手。你说过不接、不是达人、停掉的群不会"
                     "自己接。要「认得出是谁的群自动接手」和「群里她那边的人说话也起草」一起开。改完要重启机器人。",
             "requires": [{"key": "PRM_GROUPS_AUTO_LINK", "is": "on", "text": "「认得出是谁的群自动接手」打开时才用"},
                          {"key": "PRM_GROUP_HER_SIDE", "is": "on", "text": "「群里她那边的人说话也起草」打开时才用"}]},
            # 老板私聊转来的聊天记录也算前提 (src/prm/premise.py; 2026-11-23; before PRM_BOSS_ASKS: PRM_BOSS_ASKS,
            # PRM_BOSS_ASK_ACK and PRM_AUTO_MODE_GROUPS keep their places next to each other)
            {"key": "PRM_BOSS_PREMISE", "type": "onoff", "default": "off",
             "label": "老板私聊转来的聊天记录也算前提，里面的平台号记到合作单上", "platform": WCDB_ONLY,
             "help": "老板常常先把他和达人（或她的商务）的聊天记录转给我们这个号（在他和这个号的私聊里），再拉群。打开以后，"
                     "机器人开始在一个有老板的群里起草时（「接手老板拉的群」接手的、手动接的、自动接的群），去看一眼老板和这个号的"
                     "私聊：他前一天转来的、里面有群里她那边的人的聊天记录（最多 2 份），当作老板在群里转的一样放进这个群的背景"
                     "（标「老板私聊转给我们的」；「认出图片里的字给起草用」开着时里面的图也读）。记录里写着的（或者图上认出来的）"
                     "小红书号、抖音号、抖音 UID 记到她的合作单上，她以后的每份草稿都知道，要用的时候不再问她；以前就接手的群，"
                     "她发消息起草时往回看 14 天、每小时最多看一次。两份记录里的号不一样就都不记（要人定）；合作单上已经有核实过的号"
                     "（寄样单、关联的抖音号、达人名单）就用核实过的。图上认出来的号可能有错字，平台预览会查一遍，执行前你还会看到。"
                     "要「接手老板拉的群」或者有老板在里面的接手的群；只读老板私聊里他转来的聊天记录，不看他别的话，也不会把他的"
                     "私聊标成已读。关着（默认）时和以前一样。改完要重启机器人；Mac 上的 worker 也要更新、重启一次。",
             "requires": [{"key": "PRM_COPILOT", "is": "on", "text": "达人副驾驶打开时才用"}]},
            # 老板在群里 @ 我们交代的事 (PrmService._asks_us; 2026-11-23; before PRM_AUTO_MODE_GROUPS: its place after it is
            # PRM_GROUPS_REVIEW's)
            {"key": "PRM_BOSS_ASKS", "type": "onoff", "default": "off", "label": "老板在群里 @ 我们交代的事也起草",
             "platform": WCDB_ONLY,
             "help": "打开以后，在机器人起草的群里（老板拉的群、手动接的群、自动接的群），老板（「拉三方群时一起拉进群的人」里的人）"
                     "打字 @ 了这个号（引用回复也算；图片、语音不算），就当她那边的话一样起草一份群里的草稿，"
                     "老板交代的事（比如没寄样的达人要专属链接：先开专属佣金、再建链接）照 kb 办。老板这句话不算她说的话。"
                     "老板转发的聊天记录进群也算交代（不用 @）；我们这个号在群里还没说过话时，它不让我们先开口："
                     "群里的开场白照旧等你看，只是知道要办老板交代的事。"
                     "草稿等你看过再发；「自动模式也管群里的话和她那边的人」打开、自动模式开着时照自动模式发（平台动作照旧等你回「执行」）。"
                     "关着（默认）时老板的话和以前一样只当背景。改完要重启机器人。",
             "requires": [{"key": "PRM_COPILOT", "is": "on", "text": "达人副驾驶打开时才用"}]},
            {"key": "PRM_BOSS_ASK_ACK", "type": "text", "default": "好的稍等", "empty_ok": True,
             "label": "老板交代以后先回的一句", "platform": WCDB_ONLY,
             "help": "老板在群里 @ 我们交代事情、这份草稿又能不等你直接发（自动模式开着）的时候，机器人先在群里回的这一句。"
                     "最多 30 个字；空着就不回。同一个群 10 分钟最多回一次，我们这边已经在群里说过话的不回。改完要重启机器人。",
             "requires": [{"key": "PRM_BOSS_ASKS", "is": "on", "text": "「老板在群里 @ 我们交代的事也起草」打开时才用"}]},
            # 自动模式也管群里的话和她那边的人 (PrmService._auto_lifts; 2026-11-23)
            {"key": "PRM_AUTO_MODE_GROUPS", "type": "onoff", "default": "off", "label": "自动模式也管群里的话和她那边的人",
             "platform": WCDB_ONLY,
             "help": "打开以后，「待审批」页顶上的自动模式开着的时候：「群里的话都先审」不再挡群里的草稿，她那边的人（助理、商务）"
                     "说的话的草稿也不再一律等你，都和她本人在私聊里说的一样照自动模式发（要注意的只发一句过渡话、红线词不发、"
                     "平台动作照旧等你）。别的照旧等你：机器人自动接的、自己选人接手的群还没人确认，手动接的群「手动接的群也自动发」"
                     "关着，接群那一刻她在等的那几句。自动模式关着（下班时段也一样）时和以前一样。关着（默认）时和以前一样。"
                     "改完要重启机器人。",
             "requires": [{"key": "PRM_COPILOT", "is": "on", "text": "达人副驾驶打开时才用"}]},
            # 群里的话都先审 (PrmService._hand_hold; 2026-11-13)
            {"key": "PRM_GROUPS_REVIEW", "type": "onoff", "default": "off", "label": "群里的话都先审",
             "platform": WCDB_ONLY,
             "help": "打开以后，机器人往任何群里发的话都要你看过：老板拉的、手动接的、自动接的群都算，她本人说的、她那边的人说的都算，"
                     "机器人自己发起的（发货通知、专属佣金 / 专属链接那一步、开场白、补发货盘、做手卡、签收后问一句）发在群里时也算。"
                     "自动发送门槛、下班时段、自动模式、开场白自动发、「手动接的群也自动发」都不会把群里的草稿自己发出去，"
                     "草稿在「待审批」里等你（微信里审批照常能用；「自动模式也管群里的话和她那边的人」打开时，自动模式开着的时候不算）。"
                     "私聊照旧自动回复。关着（默认）时和以前一样。改完要重启机器人。",
             "requires": [{"key": "PRM_COPILOT", "is": "on", "text": "达人副驾驶打开时才用"}]},
            # 发在她那边最近说话的地方 (PrmService._reaching; 2026-11-11)
            {"key": "PRM_REACH_LAST_SPOKE", "type": "onoff", "default": "off", "label": "机器人主动发的消息发在她最近说话的地方",
             "platform": WCDB_ONLY,
             "help": "机器人自己发起的消息（发货通知、专属佣金 / 专属链接那一步、合作单上点的「写开场白」「补发货盘」「做手卡」、签收后问一句）"
                     "平时发她的私聊，她没有私聊才发接手的群。打开以后：她（「群里她那边的人说话也起草」开着时也算她那边的人）最近一句话"
                     "是在接手的群里说的，就发在那个群里，哪怕她有私聊；最近一句在私聊、或者她还没说过话，照旧。她退了的群、只读的三方群"
                     "不算。在哪儿发是建这条消息的时候定的，「待审批」和合作单上写着发在哪儿、为什么；发在群里的照群的规矩（手动接的群"
                     "照「手动接的群也自动发」）。改完要重启机器人。",
             "requires": [{"key": "PRM_COPILOT", "is": "on", "text": "达人副驾驶打开时才用"}]},
        ],
    },
    {
        "id": "ocr", "code": "OCR", "title": "读取备选（OCR）",
        "desc": "数据库读不了的时候（WeFlow 没启动、密钥失效、DLL 打不开、微信升级后读不出来），改成截取微信窗口、用系统自带的文字识别"
                "（macOS 用苹果的，Windows 用系统自带的 Windows OCR）读当前打开的聊天。数据库恢复后自动切回来。" + OCR_BACKENDS + "。",
        "fields": [
            {"key": "OCR_FALLBACK", "type": "onoff", "default": "off", "label": "数据库读不了时用 OCR",
             "platform": OCR_BACKENDS, "platform_label": "macOS / Windows", "platform_backends": ["mac_hybrid", "wcdb"],
             "help": "只读当前打开的那个聊天，而且只读屏幕上显示的那一段；认不出是谁说的话；"
                     "图片、语音、表情读不出来。微信窗口不能最小化。macOS：要给运行机器人的程序「屏幕录制」权限，第一次使用会用 swiftc 编译识别程序"
                     "（需要 Xcode 命令行工具）。Windows：要装中文 OCR 语言包（见 tools/ocr_check.py 的说明）。改完要重启机器人。"},
            {"key": "OCR_FALLBACK_AFTER", "type": "int", "min": 1, "max": 20, "default": "3", "label": "连续读失败几次后切换", "unit": "次",
             "help": "数据库每秒读一次，连续失败这么多次才改用 OCR，避免偶尔一次读失败就切换。",
             "requires": [{"key": "OCR_FALLBACK", "is": "on", "text": "OCR 备选打开时才用"}]},
            {"key": "OCR_POLL_SEC", "type": "float", "min": 1, "max": 60, "default": "4", "label": "多久看一次屏幕", "unit": "秒",
             "help": "每次识别约 0.8 秒。间隔越短回得越快，也越占 CPU。",
             "requires": [{"key": "OCR_FALLBACK", "is": "on", "text": "OCR 备选打开时才用"}]},
        ],
    },
    {
        "id": "trace", "code": "LOG", "title": "决策记录",
        "desc": "每条消息回了没有、为什么，都记一行（只记录，不改变机器人的行为）。用 python tools/trace_report.py 查看。",
        "fields": [
            {"key": "DECISION_TRACE_ENABLED", "type": "bool", "default": "true", "label": "记录决策",
             "help": "关掉以后就没有新的记录了。"},
            {"key": "DECISION_TRACE_CONTENT_CHARS", "type": "int", "min": 0, "max": 1000, "default": "120", "label": "每条记多少字原文", "unit": "字",
             "help": "0 = 不记消息原文。", "requires": [{"key": "DECISION_TRACE_ENABLED", "is": "true", "text": "记录决策打开时才用"}]},
        ],
    },
]

FIELDS: dict[str, dict] = {f["key"]: f for g in GROUPS for f in g["fields"]}
SECRET_KEYS = frozenset(k for k, f in FIELDS.items() if f["type"] == "secret")

_CONTROL = re.compile(r"[\x00-\x1f\x7f]")
_INT = re.compile(r"[+-]?\d+")
_FLOAT = re.compile(r"[+-]?(\d+(\.\d*)?|\.\d+)")


def normalize(key: str, raw: str | None) -> str:
    """The value as the bot reads it, written the canonical way.  An empty value is the default, except for a field
    with ``empty_ok`` that is set but empty (``PRM_FRIEND_ADD_REMARK=``: no remark); unset (``None``) is the default."""
    field = FIELDS[key]
    kind = field["type"]
    value = "" if raw is None else str(raw).strip()
    if value == "" and not (field.get("empty_ok") and raw is not None):
        value = field["default"]
    if kind == "onoff":
        return _parse_switch(value)
    if kind == "bool":
        return "true" if value.lower() == "true" else "false"
    if kind == "enum":
        return value.lower()
    return value


def check_value(key: str, value) -> str:
    """Why ``value`` is not acceptable for ``key`` ("" when it is fine)."""
    field = FIELDS.get(key)
    if field is None:
        return "不是可以在这里修改的设置"
    if not isinstance(value, (str, int, float, bool)) or isinstance(value, bool) and field["type"] not in ("bool", "onoff"):
        return "值的类型不对"
    text = str(value).strip()
    kind = field["type"]
    if _CONTROL.search(str(value)) or len(str(value).splitlines()) > 1:
        return "不能包含换行或控制字符"
    if re.search(r"(^|\s)#", text):
        return "不能包含「 #」（.env 会把后面当成注释）"
    if kind == "onoff":
        return "" if _parse_switch(text) in ONOFF else "只能是 on 或 off"
    if kind == "bool":
        return "" if text.lower() in ("true", "false") else "只能是 true 或 false"
    if kind == "enum":
        return "" if text.lower() in field["options"] else "只能是 " + " / ".join(field["options"])
    if kind in ("int", "float"):
        if not (_INT if kind == "int" else _FLOAT).fullmatch(text):
            return "要填整数" if kind == "int" else "要填数字"
        number = int(text) if kind == "int" else float(text)
        lo, hi = field.get("min"), field.get("max")
        if lo is not None and number < lo:
            return f"不能小于 {lo}"
        if hi is not None and (number >= hi if field.get("max_exclusive") else number > hi):
            return f"要小于 {hi}" if field.get("max_exclusive") else f"不能大于 {hi}"
        return ""
    return ""


def _kwargs(values: dict[str, str]) -> dict:
    """The advanced values parsed the way load_config() parses them."""
    def num(key, cast):
        try:
            return cast(values[key])
        except (TypeError, ValueError):
            return cast(FIELDS[key]["default"])

    out: dict = {}
    for key, field in FIELDS.items():
        name = key.lower()
        kind = field["type"]
        value = values.get(key, field["default"])
        if kind == "int":
            out[name] = num(key, int)
        elif kind == "float":
            out[name] = num(key, float)
        elif kind == "bool":
            out[name] = str(value).strip().lower() == "true"
        elif kind == "onoff":
            out[name] = _parse_switch(value)
        elif kind == "enum":
            out[name] = str(value).strip().lower() or field["default"]
        elif kind == "names":
            out[name] = _split_names(value)
        else:
            out[name] = str(value).strip()
    return out


def validate_updates(updates: dict, current: dict[str, str]) -> dict[str, str]:
    """Errors per key for a POST; empty when the merged values are all valid.

    ``current`` is the effective raw env (shared .env plus .env.local).
    """
    errors: dict[str, str] = {}
    for key, value in updates.items():
        message = check_value(key, value)
        if message:
            errors[key] = message
    if errors:
        return errors
    merged = {key: normalize(key, current.get(key)) for key in FIELDS}
    for key, value in updates.items():
        merged[key] = normalize(key, value)
    try:
        _validate_config(_kwargs(merged))
    except RuntimeError as exc:
        lines = [ln.strip(" -") for ln in str(exc).splitlines()[1:] if ln.strip()]
        for line in lines:
            # the longest key the line starts with: PRM_FRIEND_ADD_BRAND's message is not PRM_FRIEND_ADD's
            hit = next((k for k in sorted(FIELDS, key=len, reverse=True) if line.startswith(k)), None)
            if line.startswith("CLAUDE_RELAY=on needs "):
                # two messages start alike: each belongs to the field it names
                hit = "CLAUDE_RELAY_TOKEN" if "CLAUDE_RELAY_TOKEN" in line else "CLAUDE_RELAY_WXIDS"
            errors[hit or "_"] = line
    return errors


def describe(current: dict[str, str], mask) -> list[dict]:
    """GROUPS with each field's current value (secrets masked by ``mask``)."""
    out = []
    for group in GROUPS:
        fields = []
        for field in group["fields"]:
            raw = current.get(field["key"])
            value = mask(raw or "") if field["type"] == "secret" else normalize(field["key"], raw)
            fields.append({**field, "value": value, "set": bool(str(raw or "").strip())})
        out.append({**group, "fields": fields})
    return out
