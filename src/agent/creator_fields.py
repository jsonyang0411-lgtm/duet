"""Dossier field names and display values shared with the read-only desktop."""
from __future__ import annotations

import json
from typing import Any

ACCOUNTS = ("dy_no", "dy_uid", "xhs_no", "wx_id", "ks_no")
LABELS = {"dy_no": "抖音号", "dy_uid": "抖音 UID", "xhs_no": "小红书号", "wx_id": "视频号带货 ID", "ks_no": "快手号",
          "receiver_at": "收货信息在", "promise": "承诺", "todo": "待办", "prefers": "偏好", "note": "备注"}
RANK = {"rejected": 0, "heard": 1, "checked": 2, "confirmed": 3}
OPEN_KINDS = ("promise", "todo")
VERIFIED = {"jst_exact": "聚水潭精确命中唯一有效账号", "operator_confirmed": "店主确认"}   # (P11: her main UID, and who said so)
STAGES = dict(lead="接洽", selecting="选款", sampling="寄样", in_transit="在途", trying="试戴",
              scheduled="已排期", pre_live_ready="播前就绪", live_done="已播", returning="退样中", closed="结案")


def fact_detail(row: Any) -> dict:
    """A fact's ``detail`` JSON as a dict ({} when it is not one)."""
    try:
        value = json.loads(row["detail"] or "{}")
    except (TypeError, ValueError, KeyError, IndexError):
        return {}
    return value if isinstance(value, dict) else {}
