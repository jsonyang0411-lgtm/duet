# Windows 工作机速查

## 一、日常操作

| 要做什么 | 怎么做 |
| --- | --- |
| 启动微信网关 | 打开原目录的 `webot.exe`，在控制台点「启动机器人」。使用源码时双击 `start.bat` 打开控制台。 |
| 启动达人助手 | 网关在线后双击 [start-agent-watch.cmd](../tools/agent/start-agent-watch.cmd)。同一账号只开一个常驻窗口。 |
| 审批 | 在微信里直接处理确认卡。已启用工作台时，店主也可私聊发送「工作台」打开同一张卡。下单、改库存、改价和平台写入均需确认。 |
| 重启助手 | 获准重启后，在原窗口按一次 `Ctrl+C`，等任务结束再启动。不要强关窗口。 |

**升级助手前**，保留旧代码、网关、依赖和启动入口，在独立目录准备新代码。以下命令均在仓库根目录打开 CMD 后执行。

1. 保持网关在线，运行 `python -X utf8 -m src.agent.watch --preflight`。来源或游标不匹配就停下，按 [P19 恢复说明](P19-离线验收与恢复.md)核账，勿删除游标。
2. 核账完成且获准后，用原 Windows 账户双击新目录的 [一键升级助手.cmd](../一键升级助手.cmd)。脚本会补依赖并交接常驻进程，代码和 `webot.exe` 需单独更新。
3. 保留新窗口，观察 60 秒，确认只有一个实例且轮询持续更新。异常先看配置目录下的 `agent\upgrade.log`，按第四节回退。

## 二、配置与维护

示例使用默认配置目录 `%USERPROFILE%\.claude-relay`。如果自定义了 `CLAUDE_RELAY_HOME`，请替换命令里的路径。

<details>
<summary>首次安装、旧版 PRM 和更换 EXE</summary>

1. **环境**　建议用 Python 3.12。平台工具需要 Node.js 22 以上，并登录对应店铺。旧 PRM 另需 Git Bash 和 `claude.exe`。
2. **配置**　核对 `config.json` 的中转地址、口令文件、模型和平台路径。使用达人助手时，网关需启用 `CLAUDE_RELAY`、`AGENT_MODE` 和 `AGENT_SEND`，按需授权 `CLAUDE_RELAY_READ_CHATS`。
3. **密钥**　DeepSeek 使用 `key_file` 指向本机的 `deepseek.key`。密钥不写入 JSON、命令行或仓库。新建和轮换需授权。
4. **旧 PRM**　用 `python -X utf8 tools\claude_relay\worker.py --check --kinds prm` 核对环境。仅在旧流程下启动 [草稿 worker](../tools/claude_relay/start-prm-worker.cmd)，日志见 `worker-prm.log`。
5. **更换 EXE**　记录原路径、合作单数量和最大编号。保留旧 EXE、同目录的 `.env` 和 `data\`。换版后若编号重置或出现 `MISMATCH`，暂停审批，核对 `data\prm.db` 和案卷目录的 `.prm_db`，勿删标记。

</details>

<details>
<summary>邀约、备份恢复和周报</summary>

**6. 邀约**　按[邀约说明](../tools/creator_invite/README.md)配置 `dy_dir`、`jst_dir`，核对百应店铺和聚水潭账号。下列命令会读取真实平台。

`--no-send` 只禁止发邀约卡，仍可能给管理员发微信日报。只想看本地报告时，确保本次配置的 `relay_config` 为空，也不传 `--relay-config`。

```bat
python -X utf8 tools\creator_invite\invite.py day --config "%USERPROFILE%\.claude-relay\platform\creator-invites\config.json" --no-send
```

**7. 备份**　按[备份示例](../tools/backup/config.example.json)准备 `backup.json`。备份请放在另一块受控磁盘。

```bat
python -X utf8 tools\backup\backup.py run --config "%USERPROFILE%\.claude-relay\backup.json"
```

恢复前先用 `python -X utf8 tools\backup\backup.py verify "备份包路径.zip"` 校验。再用 `python -X utf8 tools\backup\backup.py restore "备份包路径.zip" --to "空目录路径"` 解到业务目录之外，按生成的 `RESTORE.md` 核对。

**8. 周报**　按[周报示例](../tools/report/config.example.json)准备 `weekly-report.json`。只读平台并生成本地报告时加 `--no-tell`。

```bat
python -X utf8 tools\report\weekly.py run --config "%USERPROFILE%\.claude-relay\weekly-report.json" --no-tell
```

需要每周一 09:30 自动发送时，获准后将示例路径改为实际路径，再创建计划任务。

```bat
schtasks /create /tn "webot weekly report" /sc weekly /d MON /st 09:30 /it /tr "\"C:\Users\<你>\webot\tools\report\weekly-report.cmd\""
```

</details>

<details>
<summary>助手权限、识图和跟进</summary>

- **9–12　工作台与权限**　店主私聊发「看新经验」查看候选，发「信任状态」查看自动权限。查询缺货不会修改库存。
- **13–14　寄样与识图**　按[店铺助手说明](../tools/assistant/README.md)核对商家编码、颜色和单品图。单模型索引用 `python tools\assistant\hat_refresh.py --index "图库目录" --status --check-code 商品编码` 核对目标编码。缺图或规格有歧义时交给人工。
- **15　双模型图库**　核对 `draft_context.hat_index` 和 `hat_python`。常驻助手默认每 12 小时同步，当前版本见 `.webot-v2/current`。新版本异常时，经授权停助手、保留并改名整个 `.webot-v2` 目录，关闭 `agent.hat_auto_refresh` 后重启，用原包核对。不要混用两版索引。
- **16–17　跟进与对账**　审批跟进前重看最新回复。网页读取限已授权域名。退样对账只出报告，建单和改表另行审批。
- 助手和微信网关同步更新。引用按原会话定位，快递卡先查单号，再读封面。聊天截图默认关闭，开启后只允许白名单会话，可能前置微信并提交视觉模型。
- 日常自动只在本次授权内生效，按项判断，连续异常默认两次暂停。重启回人工。核实后可自动发新好友开场白和对应平台的单张 TOP30 货盘。平台不明或冲突时等确认。建单和平台操作仍需审批。
- 用 `python -m src.agent --check` 核对模型输出上限。截断且无正文或工具调用时关思考重试一次。新好友跟进先查既有提议和已发记录，对图单确认不等于建单审批。
- **18　助手升级**　见第一节。P18 升 P19 必须先核对网关和历史游标，单独运行 `--check` 不足以判断能否切换。

</details>

### 微信助手更新

- 配套更新网关、助手和桌面。开工体检会检查抖店、百应、聚水潭、小红书和选款站，桌面可点「立即体检」。目录过期提示由 `agent.catalog_fresh_hours` 控制。
- 日常自动或全权托管下，归属唯一的无名群默认可起名，设置 `agent.auto_name_group=false` 可关闭。图库常驻 `agent.hat_daemon.enabled` 默认关闭。起名后复核。恢复群名后先核实待发记录，避免重复发送。
- 同达人按款归组，回「看 5001」核对明细，「执行 5001 的 5」只批准第 5 项。合并档案前核对两份编号，店主私聊单独发送「合并档案 #12 到 #34」将保留 #34。

## 三、常见故障

| 现象 | 先看哪里 |
| --- | --- |
| 助手收不到消息 | 确认网关在线、授权会话正确、常驻窗口仍在运行。再看第一节的预检结果。 |
| 发送或建单超时 | 先核对微信记录、平台回执和执行台账。结果不明时不要重复批准。 |
| 19. 邀约中途重启 | 核对 `logs\invite-day.log` 和 `invites.jsonl`，确认上张卡已记账、旧进程已退出，再从原清单继续。 |
| 20. 收不到邀约回复提醒 | 检查 `start-follow.cmd` 是否在运行，核对 `relay_config` 和管理员通知设置。 |
| 21. 邀约 CSV 乱码或空行 | 用 Excel 打开最新的 `plans\plan-*.csv`，确认一行一人、中文正常。CSV 用 CRLF，JSON 和台账保留 LF。 |

## 四、换机与回退

**达人助手回退**　暂停写入，保留最新执行账、未决回执和撤权记录。旧环境确认兼容后，只恢复一个人工审批实例。不要用旧快照覆盖新账，也不要重放旧审批和定时任务。

<details>
<summary>旧 PRM 在 Mac 与 Windows 之间换机</summary>

1. 等邀约、草稿和平台动作完成，确认 `outbox-prm` 已清空。停旧机 worker 并取消自启。
2. 迁移 `prm_workspace`（含 `.prm_db`）、`platform\ledger`、`platform\creator-invites`、`platform\draft-context` 和选款站资料。不要复制锁文件。
3. 业务目录放在仓库和同步盘之外。新机核对路径与数据库身份后再启动，切回时带回最新记录。

</details>
