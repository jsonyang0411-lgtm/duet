"""达人助手与旧版 PRM 共用的当季货盘规则。"""

import re

_NAMES = {"dy": "抖音", "xhs": "小红书", "tb": "淘宝"}
_FILENAMES = {f"货盘-{name}TOP30.jpg": key for key, name in _NAMES.items()}
_CATEGORIES = (
    "马术骑士帽", "药盒赫本礼帽", "礼帽爵士帽", "针织冷帽",
    "贝雷画家帽", "渔夫盆帽", "报童棒球帽",
)
_CATEGORY_CHARTS = {f"assets/huopan/{i:02d}-{name}.png" for i, name in enumerate(_CATEGORIES, 1)}
_PLATFORMS = {
    "dy": r"抖音|抖店|百应|(?<![a-z])dy(?![a-z])",
    "xhs": r"小红书|小红薯|(?<![a-z])xhs(?![a-z])",
    "tb": r"淘宝|淘系|(?<![a-z])tb(?![a-z])",
}


def top30_path(platform: str = "dy") -> str:
    return f"assets/huopan/货盘-{_NAMES.get(platform, '抖音')}TOP30.jpg"


def _relative(path: str) -> str:
    """旧版允许工作区绝对路径。这里只判断素材类型，不代替发送前的目录检查。"""
    name = re.sub(r"/+", "/", str(path).replace("\\", "/"))
    _, sep, rel = ("/" + name).rpartition("/assets/")
    return "assets/" + rel if sep else name


def top30_platform(path: str) -> str:
    name = _relative(path)
    if name.startswith("assets/huopan/"):
        name = name[len("assets/huopan/"):]
    return _FILENAMES.get(name, "")


def is_huopan(path: str) -> bool:
    name = _relative(path)
    return name.startswith("assets/huopan/") or (
        name.startswith("assets/") and "货盘" in name.rsplit("/", 1)[-1]
    )


def is_category_chart(path: str) -> bool:
    return _relative(path) in _CATEGORY_CHARTS


def _platforms(text: str) -> list:
    return [key for key, pattern in _PLATFORMS.items() if re.search(pattern, text or "", re.IGNORECASE)]


def requested_platform(text: str) -> str:
    hits = _platforms(text)
    return hits[0] if len(hits) == 1 else ""


def conflicting_platforms(text: str) -> bool:
    return len(_platforms(text)) > 1


def is_catalogue_request(text: str) -> bool:
    """区分索取当季货盘与询问单款、单类或历史编号。"""
    if re.search(r"分类图|单款|货盘(上|里|中|的)?(第|[0-9]|编号)|[0-9]+\s*号|不要(再)?发货盘", text or ""):
        return False
    return bool(re.search(r"货盘|款式清单|有哪些款|当季热卖|TOP\s*30", text or "", re.IGNORECASE))
