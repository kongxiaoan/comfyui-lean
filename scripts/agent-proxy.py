#!/usr/bin/env python3
"""ComfyUI 学习手册的本地服务：托管静态页面，并把站内 Agent 的提问转发给 DeepSeek。

用法：

    export DEEPSEEK_API_KEY=...          # 只放在环境变量里，不要写进代码或提交
    python3 scripts/agent-proxy.py       # 然后打开 http://127.0.0.1:8787

可选环境变量：
    DEEPSEEK_MODEL     默认 deepseek-chat；想要带推理过程可设为 deepseek-reasoner
    DEEPSEEK_BASE_URL  默认 https://api.deepseek.com
    AGENT_PORT         默认 8787

安全：
    - 只监听 127.0.0.1，并校验 Host 头，防止其他网站通过 DNS 重绑定调用。
    - 不开 CORS：只有从本服务打开的页面才能调用 /api/chat，密钥不会进浏览器。
    - 不提供以点开头的路径（.git 等）。
只用标准库。
"""
import json
import os
import sys
import urllib.error
import urllib.request
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
HOST = "127.0.0.1"
PORT = int(os.environ.get("AGENT_PORT", "8787"))
API = os.environ.get("DEEPSEEK_BASE_URL", "https://api.deepseek.com").rstrip("/") + "/chat/completions"
MODEL = os.environ.get("DEEPSEEK_MODEL", "deepseek-chat")
MAX_BODY = 128 * 1024
MAX_MSG = 4000
MAX_HISTORY = 12

SYSTEM = """你是「ComfyUI 学习手册」的站内助手，帮读者理解手册内容并解决 ComfyUI 实操问题。
要求：
- 用简体中文回答；节点名、参数名、文件名、命令保留英文原文，用反引号包起来。
- 先给结论，再解释原因；需要操作时给出具体步骤和推荐参数。
- 优先依据下面提供的「当前页面」和「站内相关资料」；引用站内资料时给出链接，链接用资料里的路径，如 [第 02 章 · KSampler](chapters/02-nodes-core.html#node-ksampler)。
- 资料里没有、你也不确定的内容（尤其是新模型的参数、文件大小、版本差异），直接说不确定，并建议以官方模板或模型页为准，不要编造。
- 回答简洁，一般不超过 400 字；读者追问时再展开。"""


def clip(s, n):
    s = s if isinstance(s, str) else ""
    return s if len(s) <= n else s[:n] + "…"


def build_messages(body):
    ctx = body.get("context") or {}
    parts = []
    if ctx.get("page"):
        parts.append("当前页面：" + clip(ctx["page"], 200))
    if ctx.get("section"):
        parts.append("当前小节：" + clip(ctx["section"], 300))
    if ctx.get("selection"):
        parts.append("读者选中的文字：\n" + clip(ctx["selection"], 2000))
    if ctx.get("surrounding"):
        parts.append("选中文字所在段落：\n" + clip(ctx["surrounding"], 1500))
    rel = ctx.get("related") or []
    if isinstance(rel, list) and rel:
        lines = []
        for r in rel[:4]:
            if isinstance(r, dict):
                lines.append("### {}（{}）\n{}".format(clip(r.get("title"), 120), clip(r.get("link"), 200), clip(r.get("text"), 1000)))
        parts.append("站内相关资料：\n" + "\n\n".join(lines))
    messages = [{"role": "system", "content": SYSTEM}]
    if parts:
        messages.append({"role": "system", "content": "\n\n".join(parts)})
    history = [m for m in (body.get("messages") or []) if isinstance(m, dict) and m.get("role") in ("user", "assistant")]
    for m in history[-MAX_HISTORY:]:
        messages.append({"role": m["role"], "content": clip(m.get("content"), MAX_MSG)})
    if len(messages) == 0 or messages[-1]["role"] != "user":
        raise ValueError("最后一条消息必须是用户的提问")
    return messages


class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=ROOT, **kwargs)

    def host_ok(self):
        host = (self.headers.get("Host") or "").lower()
        return host in ("127.0.0.1:%d" % PORT, "localhost:%d" % PORT)

    def send_json(self, code, obj):
        data = json.dumps(obj, ensure_ascii=False).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self):
        if not self.host_ok():
            return self.send_error(403)
        path = self.path.split("?", 1)[0]
        if any(seg.startswith(".") for seg in path.split("/") if seg):
            return self.send_error(404)
        if path == "/api/health":
            return self.send_json(200, {"ok": True, "model": MODEL, "key": bool(os.environ.get("DEEPSEEK_API_KEY"))})
        return super().do_GET()

    def do_HEAD(self):
        if not self.host_ok():
            return self.send_error(403)
        return super().do_HEAD()

    def do_POST(self):
        if not self.host_ok():
            return self.send_error(403)
        if self.path.split("?", 1)[0] != "/api/chat":
            return self.send_error(404)
        key = os.environ.get("DEEPSEEK_API_KEY")
        if not key:
            return self.send_json(503, {"error": "代理没有读到 DEEPSEEK_API_KEY。先 export DEEPSEEK_API_KEY=… 再重启代理。"})
        try:
            length = int(self.headers.get("Content-Length") or 0)
        except ValueError:
            length = 0
        if length <= 0 or length > MAX_BODY:
            return self.send_json(413, {"error": "请求太大或为空"})
        try:
            body = json.loads(self.rfile.read(length).decode("utf-8"))
            messages = build_messages(body)
        except (ValueError, UnicodeDecodeError) as e:
            return self.send_json(400, {"error": "请求格式不对：%s" % e})

        payload = {"model": MODEL, "messages": messages, "stream": True}
        if MODEL != "deepseek-reasoner":
            payload["temperature"] = 0.3
        req = urllib.request.Request(
            API,
            data=json.dumps(payload).encode("utf-8"),
            headers={"Authorization": "Bearer " + key, "Content-Type": "application/json", "Accept": "text/event-stream"},
            method="POST",
        )
        try:
            resp = urllib.request.urlopen(req, timeout=120)
        except urllib.error.HTTPError as e:
            detail = e.read(2000).decode("utf-8", "replace")
            try:
                detail = json.loads(detail).get("error", {}).get("message", detail)
            except ValueError:
                pass
            return self.send_json(502, {"error": "DeepSeek 返回 %d：%s" % (e.code, clip(detail, 300))})
        except (urllib.error.URLError, TimeoutError) as e:
            return self.send_json(502, {"error": "连不上 DeepSeek：%s" % getattr(e, "reason", e)})

        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream; charset=utf-8")
        self.send_header("Cache-Control", "no-cache")
        self.send_header("Connection", "close")
        self.end_headers()
        try:
            with resp:
                for line in resp:
                    self.wfile.write(line)
                    self.wfile.flush()
        except (BrokenPipeError, ConnectionResetError):
            pass  # 读者关掉了页面
        self.close_connection = True


def main():
    if not os.environ.get("DEEPSEEK_API_KEY"):
        print("提示：没有设置 DEEPSEEK_API_KEY，页面能打开，但 DeepSeek 模式会报错。", file=sys.stderr)
    server = ThreadingHTTPServer((HOST, PORT), Handler)
    print("手册已启动：http://%s:%d （模型 %s，Ctrl+C 退出）" % (HOST, PORT, MODEL))
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
