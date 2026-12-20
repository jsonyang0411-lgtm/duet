# Webot 开发入口

先读本仓库的 [AGENTS.md](AGENTS.md)，按任务打开其中链接的模块指南。开发约束、目录入口与验证命令在该文件统一维护。

- 默认验证后停下，未经明确授权不提交、不推送、不发布。离线测试不得真实发微信或写入外部平台。
- 达人助手与 LiveOps 的审批分开。写操作保留各自的审批、执行和结果核对流程，不能只靠提示词限制。
- [店铺助手工作目录](tools/assistant/workfolder/) 和 [Agent 业务手册](src/agent/playbook/) 供运行时使用。清理开发文档时不要连带修改。

仓库规则由 [自动检查](tests/test_repo_invariants.py) 验证，跨模块的测试选择见[测试与验收](docs/测试与验收.md)。
