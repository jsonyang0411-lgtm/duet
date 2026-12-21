"""Run the built desktop against invented examples only. No bot imports or persistent settings."""
import argparse
import json
import time
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

DIST = Path(__file__).resolve().parents[1] / "ui/dist"
START = time.time()
CONFIG = dict(auto_start_agent=True, agent_repo_dir="示例目录 / 微信助手", agent_python="示例目录 / 运行程序",
              card_style="clean", quiet_hours=dict(enabled=True, start="23:00", end="08:00"))
GATEWAY = dict(ok=True, compatible=True, reason="来源校验通过")
CARDS = [dict(bundle=5028-i, title=title, pending=1+i%2, total=1+i%2, at=START-80-i*317)
         for i, title in enumerate(("缪缪合作群 · 寄样与回复", "夏日衣橱 · 核对直播价格", "小岛造型 · 借样单"))]
DATA = [("缪缪合作群", "已生成待确认 #5028", 16.3, "ok",5028), ("夏日衣橱", "已生成待确认 #5027", 36.82,"slow",5027),
        ("青禾工作室", "处理会话 · 查询库存失败", 8.75,"error",0), ("小岛造型", "已生成待确认 #5026", 12.48,"ok",5026),
        ("春日穿搭群", "读取限流 · 已排队重试", 5.28,"waiting",0), ("微风合作群", "执行已批准操作", 2.15,"ok",5024)]


def traces(query):
    for i,(name,summary,sec,status,card) in enumerate(DATA):
        spans=[]
        for n,(label,kind,tool) in enumerate([("模型请求 · 第 1 轮","llm",""),("按图认款与三栏对图","tool","hat_match"),
                                              ("查询平台与库存数据","tool","stock_scan"),("模型请求 · 第 2 轮","llm","")]):
            span=dict(kind=kind,label=label,tool=tool,offset_ms=int(sec*[0,205,600,810][n]),
                      duration_ms=int(sec*[200,390,200,190][n]),status="error" if status=="error" and n==2 else "ok")
            if kind=="llm":
                span.update(ttft_ms=246, think_ms=422,first_tool_ms=744,tokens_in=1842,tokens_out=220)
            if status=="waiting" and n==2:
                span.update(status="waiting", reason="读取限流", label="读取聊天与档案", tool="chat_read")
            spans.append(span)
        record=dict(id=str(i),at=START-80-i*317,chat_name=name,summary=summary,card_id=card,elapsed_sec=sec,status=status,
                    badge={"ok":"正常","error":"步骤异常","slow":"偏慢","waiting":"等候重试"}[status],
                    model_calls=2,tool_calls=2,tokens_in=3684,tokens_out=440,spans=spans)
        if query.get("q","").lower() in json.dumps(record,ensure_ascii=False).lower() and query.get("status","all") in ("all",status):
            yield record


def live(running):
    health={k:dict(label="连接正常",status="ok",checked_at=START-100) for k in ("jst","xhs","dy","site")}
    health.update(hat_index=dict(status="ok",label="21,040 张图片 · 5,091 个规格",synced_at=START-660),
                  wx_shop=dict(label="订单权限受限",status="warn",checked_at=START-201),
                  backup=dict(label="备份完成",status="ok",last_at=START-4100))
    return dict(preview=True,manager=dict(state="running" if running else "stopped",gateway=GATEWAY),
                mode=dict(autonomy="manual"),fresh=running,health=health,gateway=dict(last_poll_at=time.time()-2),
                today=dict(waiting_cards=3,done=24,p95_sec=18.6,model_calls=86,errors=1,error_steps=1,recovered_steps=2,requeues=1),
                active_jobs=[dict(id="a",chat_name="青柠穿搭合作群",stage="thinking",step=2,detail="正在按图认款与三栏对图",
                                  started_at=START-12)] if running else [],
                queued=[dict(chat_name="小满工作室",reason="等对方说完",wait_left_sec=5)] if running else [])


PEOPLE = [
    ("青柠穿搭", "小红书", "已排期"), ("夏日衣橱", "抖音", "试戴"), ("小岛造型", "小红书", "在途"),
    ("微风日记", "视频号", "已播"), ("云朵小铺", "抖音", "退样中"), ("鹿鹿生活", "快手", "选款"),
    ("缪缪", "抖音", "结案"), ("春日穿搭", "小红书", "接洽")]


def people():
    return [dict(id=i, name=name, stage=stage, platforms=[platform], aliases=["青柠老师"] if not j else [],
                 chats=[name+"合作群"], tails=["…"+str(6210+j)], active=int(stage!="结案"), todo=int(j in (0,1)),
                 risk=j==4, vip=j in (0,3), due=j==1, updated=START-j*86400)
            for j,(name,platform,stage) in enumerate(PEOPLE) for i in (120+j,)]


def person(row):
    at, platform = row["updated"], row["platforms"][0]
    deal = dict(id=row["id"]+31, stage=row["stage"], platform=platform, updated=at,
                date=time.strftime("%Y-%m-%d",time.localtime(START+86400)) if row["stage"]=="已排期" else "",
                next=at+86400 if row["active"] else 0, orders=2, selected=["QH-01","XL-02","MJ-03"],
                shipped=["QH-01","XL-02"] if row["stage"] not in ("选款","接洽") else [], returning=row["risk"],
                note="", signed=at-86400*3 if row["vip"] else 0)
    return dict(id=row["id"], pipeline=True, deals=[deal], note="日常穿搭与试戴分享",
                links=[dict(name=row["chats"][0],kind="群聊",role="商务对接",shared=row["id"]==121)],
                accounts=[dict(kind=platform+"号",tail=row["tails"][0],proof="店主确认")], conflicts=[],
                notes=[dict(kind="偏好",text="更喜欢低饱和的颜色，优先看上身图")],
                tasks=[dict(kind="待办",text="核对下一场直播的专属券有效期")] if row["todo"] else [],
                history=[dict(kind=k,text=t,at=at-days*86400) for k,t,days in (
                    ("直播","已沟通下一场直播安排",1),("退样","收到退样反馈，等待仓库核实",2),("寄样","已寄出本季试戴款",6))])


class Demo(SimpleHTTPRequestHandler):
    def __init__(self,*args,**kwargs):
        super().__init__(*args,directory=str(DIST),**kwargs)

    def log_message(self,*args):
        pass

    def reply(self, data):
        body=json.dumps(dict(ok=True,**data),ensure_ascii=False).encode()
        self.send_response(200)
        self.send_header("Content-Type","application/json")
        self.send_header("Cache-Control","no-store")
        self.send_header("Content-Length",str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_POST(self):
        size=int(self.headers.get("Content-Length",0))
        if not 0<=size<16384:
            return self.send_error(400)
        values=json.loads(self.rfile.read(size) or "{}")
        if self.path in ("/api/agent/start","/api/agent/restart","/api/agent/stop"):
            self.server.active=not self.path.endswith("stop")
        if self.path=="/api/agent/settings":
            self.server.prefs.update({k:v for k,v in values.items() if k in CONFIG})
        if self.path=="/api/agent/upgrade/check":
            return self.reply(dict(revision="演示",behind=0,configured=True,gateway=GATEWAY["reason"],overrides=[]))
        self.reply({})

    def do_GET(self):
        path=urlsplit(self.path)
        if not path.path.startswith("/api/"):
            return super().do_GET()
        query={k:v[0] for k,v in parse_qs(path.query).items()}
        if path.path == "/api/onboarding/status":
            return self.reply(dict(onboarding_done=not self.server.setup))
        if path.path == "/api/onboarding/diagnose":
            return self.reply(dict(diagnostics={k:dict(ok=True,value="演示正常") for k in ("python","wechat","requirements","env","db")}))
        if path.path == "/api/onboarding/step1-status":
            return self.reply(dict(phase="done",result=dict(wxid="demo")))
        if path.path == "/api/advanced":
            return self.reply(dict(groups=[dict(fields=[dict(key="SEND_CONFIRM",value="on",type="onoff")])],local_overrides=[]))
        action=path.path.removeprefix("/api/agent/")
        if action=="live":
            return self.reply(live(self.server.active))
        if action=="settings":
            return self.reply(self.server.prefs)
        if action=="traces":
            return self.reply(dict(records=list(traces(query))))
        if action=="creators":
            return self.reply(dict(available=True, records=people()))
        if action.startswith("creators/"):
            for row in people():
                if action=="creators/"+str(row["id"]):
                    return self.reply(person(row))
            return self.send_error(404)
        if action=="logs":
            return self.reply(dict(events=["已接管微信监听","生成待确认方案"],console=["演示模式 · 未连接网关"]))
        if action=="cards":
            return self.reply(dict(available=True,waiting=CARDS,recent=[dict(CARDS[0],bundle=5024,pending=0,title="微风合作群 · 已回复")],
                                   operations=dict(morning="今日待播 4 场，已就绪 3 场，到期跟进 2 项",
                                                   evening="今日更新 8 项合作，签收 5 项，已播 2 场",
                                                   risks=[dict(creator_id=121,name="夏日衣橱",date="今日 19:30",issue="直播券跨期，需复核到手价")])))
        if action.startswith("cards/"):
            n=int(action.split("/")[-1])
            item=next((x for x in CARDS if x["bundle"]==n),None)
            return self.reply(dict(id=n,items=[dict(n=1,state="待确认" if item else "已完成",waiting=bool(item),
                                    title=item["title"] if item else "微风合作群 · 已回复",
                                    lines=["黑色贝雷帽 × 1","白色针织帽 × 1","⚠️ 白色现货为 0，请核对库存"])],
                                    attachments=[],images=[dict(item=1,idx=0)]))
        if action=="asset":
            body=illustration().encode()
            self.send_response(200)
            self.send_header("Content-Type","image/svg+xml")
            self.end_headers()
            self.wfile.write(body)
            return
        self.send_error(404)


def illustration():
    parts=['<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 900 400">']
    for i,label in enumerate(("对方原图","模特图","单品图")):
        parts.append(f'<g transform="translate({i*300},0)"><rect width="296" height="400" fill="#edf3ef"/>'
                     f'<text x="148" y="44" text-anchor="middle" font-size="20">{label} · 示意</text>'
                     '<path d="M45 245 Q38 110 150 108 T255 245" fill="#36534d"/>'
                     '<rect x="34" y="212" width="232" height="57" rx="14" fill="#497568"/></g>')
    return "".join(parts)+"</svg>"


def preview(port=0, setup=False):
    server=ThreadingHTTPServer(("127.0.0.1",port),Demo)
    server.prefs=dict(CONFIG)
    server.active=True
    server.setup=setup
    return server


if __name__=="__main__":
    args=argparse.ArgumentParser()
    args.add_argument("--port", type=int, default=7328)
    args.add_argument("--setup", action="store_true")
    opts=args.parse_args()
    if not (DIST/"desktop.version").exists():
        raise SystemExit("请先在 ui 目录执行 npm run build")
    with preview(opts.port, opts.setup) as server:
        print(f"仅供离线演示，请勿填写真实信息。打开 http://127.0.0.1:{server.server_port}", flush=True)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass
