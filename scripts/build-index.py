#!/usr/bin/env python3
"""生成站内搜索索引 assets/js/search-index.js，供站内 Agent 查找相关小节。

改完章节内容后运行一次：

    python3 scripts/build-index.py

按每个带 id 的 h2 / h3 切分小节，只保留纯文本。不依赖第三方库。
"""
import html.parser
import json
import os
import re

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CHAPTER_DIR = os.path.join(ROOT, "chapters")
OUT = os.path.join(ROOT, "assets", "js", "search-index.js")
MAX_TEXT = 1800  # 每个小节最多保留的字数


class Sectioner(html.parser.HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.in_content = 0
        self.skip = 0
        self.title = ""
        self.in_h1 = False
        self.heading_tag = None
        self.sections = []
        self.cur = None

    def handle_starttag(self, tag, attrs):
        a = dict(attrs)
        if tag == "article" and "content" in (a.get("class") or ""):
            self.in_content = 1
            return
        if not self.in_content:
            return
        if tag in ("script", "style", "nav") or "pager" in (a.get("class") or ""):
            self.skip += 1
        if tag == "h1":
            self.in_h1 = True
        if tag in ("h2", "h3") and a.get("id"):
            self.cur = {"id": a["id"], "h": "", "x": ""}
            self.sections.append(self.cur)
            self.heading_tag = tag
        if tag in ("p", "li", "tr", "td", "th", "br", "div", "pre", "summary") and self.cur is not None:
            self.cur["x"] += " "

    def handle_endtag(self, tag):
        if tag == "article":
            self.in_content = 0
        if tag in ("script", "style", "nav") and self.skip:
            self.skip -= 1
        if tag == "h1":
            self.in_h1 = False
        if tag == self.heading_tag:
            self.heading_tag = None

    def handle_data(self, data):
        if not self.in_content or self.skip:
            return
        if self.in_h1:
            self.title += data
            return
        if self.cur is None:
            return
        if self.heading_tag:
            self.cur["h"] += data
        else:
            self.cur["x"] += data


def clean(s):
    return re.sub(r"\s+", " ", s).strip()


def main():
    entries = []
    for name in sorted(os.listdir(CHAPTER_DIR)):
        m = re.match(r"(\d\d)-.+\.html$", name)
        if not m:
            continue
        p = Sectioner()
        with open(os.path.join(CHAPTER_DIR, name), encoding="utf-8") as fp:
            p.feed(fp.read())
        for s in p.sections:
            if s["id"] in ("quiz", "tasks"):
                continue
            entries.append({
                "c": m.group(1),
                "t": clean(p.title),
                "f": "chapters/" + name,
                "id": s["id"],
                "h": clean(s["h"]),
                "x": clean(s["x"])[:MAX_TEXT],
            })
    with open(OUT, "w", encoding="utf-8") as fp:
        fp.write("/* 由 scripts/build-index.py 生成，不要手改。改完章节后重新运行它。 */\n")
        fp.write("window.SEARCH_INDEX = ")
        json.dump(entries, fp, ensure_ascii=False, separators=(",", ":"))
        fp.write(";\n")
    print(f"已写入 {os.path.relpath(OUT, ROOT)}：{len(entries)} 个小节")


if __name__ == "__main__":
    main()
