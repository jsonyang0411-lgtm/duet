# LiveOps v2 部署与验收

[运行链路](../../docs/live-ops-v2-design.md) · [离线测试](../../docs/测试与验收.md) · [历史故障](../../docs/live-ops-v2-audit-fixlist.md)

以下步骤用于已获授权的部署。自检会访问微信中继和千川，启动守护进程后可能发出通知。切换前记录现有版本和启动方式，保留工作区、账本和数据目录。Windows、云端看板、Mac 监控和动作同步分别验收。

## Windows 准备

多计划普通查询会校验本机 `live.json` 的账号、店铺、计划、场景、读数时间及列表完整性，再读取对应 `recaps` 明细。先更新采集器，确认新快照就绪后再切换 LiveOps。缺页或身份不符应回源，实时查询、审批基线和关停复核仍须直查。

切换前确认没有在投、待批或执行中任务。旧卡缺账号标识时须重新出卡。若出现状态损坏告警，保留备份，先查千川回执再处理，勿重复确认。采集间隔低于 1 秒、非数值或超出定时器上限时回退到 90 秒。

1. 在 `C:\webot` 准备待部署源码和 Python 虚拟环境。核对外部抖音工程，确认 Node 能运行 `bin/dy.mjs`。千川 CLI 需支持以下参数。

   - `uni-live-campaigns --scene all --bid all --no-availability` 必须包含全域、乘方各自的控成本和放量四个完整列表。同步更新 CLI、采集器和 `qc_engine.py` 的校验。
   - `heat-tasks --task`、`plan-live-videos --status ok,disabled,deleted --video-type all`。乘方增加 `--hourly`，素材分时按北京时间返回。
   - `heat-stop` 的 `--expect-orders`、`--expect-status`、`--expect-scene` 和 `--max-read-age-sec`。旧版缺少保护时不要放开执行。

2. 运行 [start-qianchuan-chrome.cmd](start-qianchuan-chrome.cmd)。专用浏览器默认使用 `C:\qc-chrome` 和端口 9224，登录后保留目标广告账户页。核对引擎与采集器使用同一专用 CDP 地址。
3. 首次创建 `C:\live-ops-workspace` 时，从 `tools/live_ops/` 复制 `limits.example.json` 和 `handbook.example.md`，在工作区分别命名为 `limits.json` 和 `handbook.md`。核对广告账户、店铺、写主机、审批人、预算和动作权限。已有文件不要覆盖。
4. 在运行账户的 `~/.claude-relay/config.json` 顶层设置 `live_ops`。配置、密钥、投放账本和 SSH 目标留在源码之外。[settings.py](../../src/live_ops/settings.py) 校验字段，未知键会报错。

| 字段 | 核对内容 |
| --- | --- |
| `workspace`、`dy_dir` | 投放工作区和外部抖音工程。后者可回退到 `platforms.dy`，Node 不在 PATH 时配置 `platforms.node_bin` |
| `chat_name`、`chat_ref` | 至少填一项。重名时用精确的 12 位十六进制会话引用 |
| `provider`、`advisor_budget_sec` | 默认沿用助手模型配置。参谋默认预算 120 秒，在步骤间检查 |
| `dashboard_snapshot_path`、`dashboard_max_age_sec` | 可选的本机 `live.json` 路径，默认有效期 150 秒 |
| `health_check_minutes`、`health_notify_target` | 默认每 60 分钟体检，0 关闭。通知目标为 `admin` 或 `live` |

默认双人群模式下 `require_admin_flag` 为假，不逐条核验管理员身份。群里只保留审批人和机器人。多人场景须先启用管理员校验，核实中继能提供 `is_admin` 或与 `admin_wxid` 匹配的 `sender`，并验证非管理员会被拒绝。

## 看板与采集器

遇到千川账号核验 HTTP 403，先在 `limits.json` 指定端口的浏览器检查投放页和账号权限。403 本身不能证明登录过期。若已跳到登录页，重新登录原账户后确认采集进程仍在运行，启动脚本可能停在 `pause`。以连续两轮 `meta.updatedAt` 推进、无 `meta.error` 且哨兵失败计数归零为恢复依据。文件修改时间也会在采集失败时更新。

1. 核对现有任务的工作目录和启动脚本，另存需替换的文件和原有数据，用 SQLite 在线备份保存工作区的 `live_ops.db`。首次启动会给建议表补账号、计划和场景列，旧建议仍可查，缺少归属证据时不计入单场复盘。保留浏览器登录、环境变量、账号配置、历史读数及任务编号。看板源码在 [qc-dashboard](../../qc-dashboard/)，服务端与采集端的运行目录可以不同。
2. 先更新接收端 `server.mjs`、`ops-log.mjs`、`video-utils.mjs`、`snapshot-integrity.mjs`、`public/`（含 `plan-view.mjs`）。新版采集器使用 gzip 上报。默认仅监听本机。内网访问须设置 `HOST` 和 `DASHBOARD_PASSWORD`，用登录页替代带口令的旧链接。查看口令和 `INGEST_TOKEN` 分开配置。
3. 等完整一轮采集和上传结束、机器人空闲，再同步切换外部 CLI、LiveOps 查询和复盘代码、`collector.mjs` 及其依赖 `ops-log.mjs`、`task-numbers.mjs`、`video-utils.mjs`、`snapshot-integrity.mjs`。核对 `DY_ENGINEERING_DIR`、`DY_CDP_ENDPOINT`、`DASHBOARD_DATA_DIR` 与上报地址 `REMOTE_INGEST_URL`。远程上报用 HTTPS，Windows 也可经已核验在线的 Tailscale IPv4 节点上传。自定义工作区用 `LIVE_OPS_WORKSPACE` 指向同一目录。仅在 CDP 地址匹配时从工作区复用身份校验，显式 `DY_EXPECT_AAVID`、`DY_EXPECT_SHOP_ID` 优先。
4. 核对启动脚本中最终生效的 `QC_PLAN_ID`。留空跟随在投计划，多条在投时优先乘方并按当日消耗选取。全部暂停时保留当天数据，页面仍显示真实状态。指定完整 ID 可固定查看。检查连续两轮 Windows `live.json` 与云端 `/api/live` 的 `meta.updatedAt`、`meta.complete`、`meta.sections` 和计划明细。上报失败时本机仍可更新。服务端拒绝不完整、无有效时间或倒序快照，主查询失败告警不改写历史归档。
5. 复盘按 `/api/live?day=YYYY-MM-DD` 查看。当天每个计划的累计值只取一次，`planSnapshots` 与顶层当前计划不得相加。按达人查看 `daySummaries`，直播加热单独统计。`/api/videos` 和 CSV 支持按 `planId`、`awemeId` 筛选。乘方放量无调控页，追投、起量及搜索标为不适用。同达人同模式有多个计划时不能将共享素材读数归属给任一计划。

离线回放 `--from-dir` 只写本机。使用临时 `DASHBOARD_DATA_DIR`，清空 `REMOTE_INGEST_URL`、`INGEST_TOKEN`。多计划样本共用 `uni.json`、`heating.json`，明细放在 `plans/<计划ID>/`。不要手填完整标志或修改采集时间。

## 启动与验收

1. 在管理员私聊给达人助手发 `忽略『直播投放专群』`，按实际群名替换。忽略标记有效期 30 天，到期前续期，避免两个进程抢答。
2. 在 Windows 仓库根目录运行 `.venv\Scripts\python.exe -X utf8 -m src.live_ops --check`。确认 `chat_peek:1`、`agent_send:1`、`agent_events:1`，群唯一且已忽略，限额文件有效，千川页签、账号与写主机通过体检，模型密钥可读。密钥可读不能证明模型调用成功。
3. 通过 [start-live-ops.cmd](start-live-ops.cmd) 启动单实例。配置错误退出码 2 会停下，其他异常退出通常延迟 5 秒重启。已有计划任务时核对其运行账户和入口，避免重复启动。
4. 在获准的测试专群依次核对 `体检`、`查数`、`查数 实时`，比较数据时间和计划。多计划时指明全域或乘方及计划 ID。预览演练在隔离环境用模拟引擎，按实际编号拒绝待批卡，检查没有平台写入。
5. 核对达人会话仍单独处理。若异常，暂停后续切换，按授权范围恢复原程序版本，保留 `live_ops.db`、`qc_ledger.jsonl`、卡片和工作区状态供核对。旧卡缺少账号或场景绑定时重新出卡。

## 故障判断

- 76 表示平台风控，77 表示登录失效，79 表示账号不符。采集循环会退出，哨兵遇到这类错误会写 `.locks/write_pause.json`。先核对浏览器与账户，等待复查，不手删暂停标记。
- 关停前重读被拦截时先核对订单、状态、目标和时效。强关仅适用于已被重读拦截的卡，仍需单独授权。账本只有 `claimed` 或结果为 `uncertain` 时保留占用，先查平台，禁止盲目重发。
- `python -m src.live_ops.review --day YYYY-MM-DD` 按北京时间自然日查看耗时，改用 `--id Q123` 或链路号追踪单次请求。预算与任务编号按业务日，`limits.json` 中的 `runtime.business_day_start_hour` 默认 6 点。
- `logs/live_trace.jsonl` 中首包可能只是心跳，首次正文另计。模型、工具与子命令耗时可能重叠。审批等待从发卡成功算到收到审批消息，缺记录时不推算。

## Mac 监控与动作同步

两项功能分别启用。先核对 SSH 主机指纹和免交互连接，设置本机 `LIVEOPS_SSH_TARGET`。监控与同步均假定 Windows 仓库在 `C:\webot`，监控读取 `C:\live-ops-workspace`。

**只读监控**　在仓库根目录运行 [`./liveops-local/build.sh`](../../liveops-local/build.sh)。默认输出 `~/Applications/LiveOps 监控.app`，试构建时使用虚拟别名，并传第一个参数指定临时应用路径。监控通过 SSH 读取直播和日常助手状态，审批仍在微信完成。

**动作同步**　两端 CLI 都需包含 `src/live-actions.mjs`。SSH 登录账户应与运行 LiveOps 的账户一致。Windows 先核对 `.venv\Scripts\python.exe -m tools.live_ops.sync_actions --help`。Mac 端在后台任务可访问的仓库与 Python 环境中首次加载任务，已有任务不要重复注册。

```sh
job="$HOME/Library/LaunchAgents/local.liveops.actions.plist"
python3 -m tools.live_ops.sync_actions --target "$LIVEOPS_SSH_TARGET" --plist > "$job" &&
  plutil -lint "$job" && launchctl bootstrap "gui/$(id -u)" "$job"
```

- [同步脚本](sync_actions.py)每 30 秒检查 `~/.dy/live-ops/北京时间日期/` 下尚未确认的操作记录。仅生成 plist 不会启动同步。断线后保留原记录，失败查看 `~/Library/Logs/LiveOps同步.log`。
- 核对两端同一编号的开始和回执文件，Windows 接收记录应带 `received`。只有开始记录或部分成功时逐项核对。操作凭据不上传共享看板。
- 机器人按 Q 卡对账，Codex 环境直调标为 GPT，其他直调标为 CLI。跨调用同批可指定同一 `DY_LIVE_OPS_BATCH`，用 `DY_LIVE_OPS_REASON` 记简短目的，缺失时不推测。

## 下播复核

下播持续满 15 分钟后，哨兵在后续巡检中尝试收盘并补读 ROI 修改日志。平台变化没有操作人证据时保留待确认状态。用 [replay.py](replay.py) 在 Windows 按场次离线回放。

```cmd
.venv\Scripts\python.exe -m tools.live_ops.replay C:\live-ops-workspace --session 场次编号
```

有迟到证据时追加 `--review --at 北京时间` 另存复核版，保留原报告。本人确认的未归属变化可在复核命令后追加 `--manual OBS编号`，多条重复指定。复核需要更晚的截止时间和完整的原始动作记录。
