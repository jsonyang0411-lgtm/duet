# LiveOps 查数与投放

共用规则见[仓库指南](../../AGENTS.md)。本指南也适用于[投放工具](../../tools/live_ops/)、千川看板和 Mac 监控。

## 查数

- [watch.py](watch.py) 接收指定会话的消息，[commands.py](commands.py) 分派请求，[qc_engine.py](../../tools/live_ops/qc_engine.py) 负责查询与执行。先区分排队、平台取数、汇总和回消息的耗时。
- 普通查询只能复用同范围、有效且满足查询要求的快照。实时查询、投放预览基线和关停前复核要取新数据。缺页或缺指标须标明，不得补零、猜素材归属或覆盖完整缓存。
- `qc-dashboard/collector.mjs` 输出看板快照，`liveops-local/reader.py` 只读。用本地样本测试采集器也要将 `DASHBOARD_DATA_DIR` 指向临时目录，并清空 `REMOTE_INGEST_URL` 和 `INGEST_TOKEN`，防止误上传。

## 执行与复盘

- 查询和建议不能触发投放。先由 `prepare` 生成 Q 卡，获授权审批后才可 `commit`。保留身份、预算、时效和目标检查。可并发预览，写入串行，批量操作逐项复核。
- 写入结果不明时，保留账本和预算占用，先查平台结果，不自动重发。[哨兵](sentinel.py) 生成止损预览后，执行关停仍须审批。`recap.py` 复盘时区分当时可见数据与后续归因，来源不明的变化不能算成人工操作。

离线跑[测试与验收](../../docs/测试与验收.md)中的 LiveOps、看板和监控用例。不要把连接真实服务的自检、同步或[部署步骤](../../tools/live_ops/DEPLOY-WINDOWS-V2.md)当成离线测试。
