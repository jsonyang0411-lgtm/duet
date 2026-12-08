"""直播千川投放（LiveOps）在机器人这一侧：口令文法、显式审批状态机、任务投递与回执（docs/live-ops-design.md 第四节）。"""

from .service import LiveOpsService

__all__ = ["LiveOpsService"]
