/* 站内 Agent：选中正文里的文字 → 浮出「问 Agent」→ 右侧面板解释。
 *
 * 两种模式：
 *   - 本地（默认）：查术语表 GLOSSARY 和站内索引 SEARCH_INDEX，离线可用，只能给出站内已有的解释和链接。
 *   - DeepSeek：把选中文字、所在小节和站内相关资料发给本地代理 scripts/agent-proxy.py，
 *     由代理带上 DEEPSEEK_API_KEY 转发给 DeepSeek，流式返回。密钥只在代理进程里，不进浏览器。
 *     需要用代理打开页面（python3 scripts/agent-proxy.py → http://127.0.0.1:8787）。
 *
 * 对外接口：window.ComfyAgent.ask(问题, { selection, section, keywords })，计算器等页面可直接调用。
 */
(function () {
  "use strict";
  if (window.ComfyAgent) return;

  var body = document.body;
  var ROOT = body.getAttribute("data-root") || "";
  var SKEY = "cl-agent-settings";
  var isHttp = /^https?:$/.test(location.protocol);

  function loadSettings() {
    try { return JSON.parse(localStorage.getItem(SKEY)) || {}; } catch (e) { return {}; }
  }
  function saveSettings() {
    try { localStorage.setItem(SKEY, JSON.stringify(settings)); } catch (e) {}
  }
  var settings = loadSettings();
  if (!settings.mode) settings.mode = "local";
  if (!settings.endpoint) settings.endpoint = "/api/chat";

  function esc(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }

  /* ---------- 极简 Markdown 渲染（先转义，再处理有限的语法） ---------- */
  function inline(s) {
    return s
      .replace(/`([^`]+)`/g, "<code>$1</code>")
      .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
      .replace(/\[([^\]]+)\]\(((?:https?:\/\/|\.{0,2}\/|chapters\/|#)[^)\s]*)\)/g, function (m, text, url) {
        var ext = /^https?:/.test(url);
        if (/^chapters\//.test(url)) url = ROOT + url;
        return '<a href="' + url + '"' + (ext ? ' target="_blank" rel="noopener"' : "") + ">" + text + "</a>";
      });
  }
  function md(src) {
    var lines = esc(src).split("\n"), out = [], list = null, code = null;
    function closeList() { if (list) { out.push("</" + list + ">"); list = null; } }
    lines.forEach(function (ln) {
      if (/^```/.test(ln)) {
        if (code === null) { closeList(); code = []; } else { out.push("<pre><code>" + code.join("\n") + "</code></pre>"); code = null; }
        return;
      }
      if (code !== null) { code.push(ln); return; }
      var m;
      if ((m = ln.match(/^\s*#{1,6}\s+(.*)$/))) { closeList(); out.push("<h4>" + inline(m[1]) + "</h4>"); return; }
      if ((m = ln.match(/^\s*[-*]\s+(.*)$/))) { if (list !== "ul") { closeList(); out.push("<ul>"); list = "ul"; } out.push("<li>" + inline(m[1]) + "</li>"); return; }
      if ((m = ln.match(/^\s*\d+[.)]\s+(.*)$/))) { if (list !== "ol") { closeList(); out.push("<ol>"); list = "ol"; } out.push("<li>" + inline(m[1]) + "</li>"); return; }
      if (!ln.trim()) { closeList(); return; }
      closeList();
      out.push("<p>" + inline(ln) + "</p>");
    });
    if (code !== null) out.push("<pre><code>" + code.join("\n") + "</code></pre>");
    closeList();
    return out.join("");
  }

  /* ---------- 界面 ---------- */
  var askBtn = document.createElement("button");
  askBtn.type = "button";
  askBtn.className = "agent-ask";
  askBtn.textContent = "问 Agent";
  askBtn.hidden = true;
  body.appendChild(askBtn);

  var launch = document.createElement("button");
  launch.type = "button";
  launch.className = "agent-launch";
  launch.textContent = "问 Agent";
  body.appendChild(launch);

  var panel = document.createElement("aside");
  panel.className = "agent-panel";
  panel.setAttribute("aria-label", "站内助手");
  panel.innerHTML =
    '<div class="agent-head"><strong>站内助手</strong><span class="agent-mode" id="agent-mode"></span>' +
    '<button type="button" class="agent-icon" id="agent-gear" aria-label="设置">设置</button>' +
    '<button type="button" class="agent-icon" id="agent-clear">清空</button>' +
    '<button type="button" class="agent-icon" id="agent-close" aria-label="关闭">✕</button></div>' +
    '<div class="agent-settings" id="agent-settings" hidden>' +
    '<label>模式<select id="agent-mode-select"><option value="local">本地：查站内资料（离线）</option><option value="deepseek">DeepSeek：详细解释</option></select></label>' +
    '<label>接口地址<input id="agent-endpoint" type="text"></label>' +
    "<p>DeepSeek 模式需要先在本机设置 <code>DEEPSEEK_API_KEY</code> 并运行 <code>python3 scripts/agent-proxy.py</code>，再从 <code>http://127.0.0.1:8787</code> 打开手册。密钥只保存在代理进程里。</p></div>" +
    '<div class="agent-body" id="agent-body"></div>' +
    '<form class="agent-foot" id="agent-form"><textarea id="agent-input" placeholder="继续追问，Enter 发送，Shift+Enter 换行"></textarea><button type="submit" id="agent-send">发送</button></form>';
  body.appendChild(panel);

  var $ = function (id) { return document.getElementById(id); };
  var bodyEl = $("agent-body");
  var history = []; // DeepSeek 模式下的对话历史 {role, content}
  var lastCtx = null;
  var busy = false;

  function syncMode() {
    $("agent-mode").textContent = settings.mode === "deepseek" ? "DeepSeek" : "本地";
    $("agent-mode-select").value = settings.mode;
    $("agent-endpoint").value = settings.endpoint;
  }
  syncMode();

  function open() { body.classList.add("agent-open"); }
  function close() { body.classList.remove("agent-open"); }

  launch.addEventListener("click", function () {
    open();
    if (!bodyEl.children.length) {
      addBot('<p>选中正文里任何一段文字，点浮出的「问 Agent」，我会结合所在小节解释它；也可以直接在下面提问。</p>' +
        (settings.mode === "local" ? '<p class="agent-note">现在是本地模式：只能查站内资料。在「设置」里可以切换到 DeepSeek 详细解释。</p>' : ""));
    }
    $("agent-input").focus();
  });
  $("agent-close").addEventListener("click", close);
  $("agent-clear").addEventListener("click", function () { bodyEl.innerHTML = ""; history = []; lastCtx = null; });
  $("agent-gear").addEventListener("click", function () { $("agent-settings").hidden = !$("agent-settings").hidden; });
  $("agent-mode-select").addEventListener("change", function (e) { settings.mode = e.target.value; saveSettings(); syncMode(); history = []; });
  $("agent-endpoint").addEventListener("change", function (e) { settings.endpoint = e.target.value.trim() || "/api/chat"; saveSettings(); });
  document.addEventListener("keydown", function (e) { if (e.key === "Escape") { close(); askBtn.hidden = true; } });

  $("agent-form").addEventListener("submit", function (e) {
    e.preventDefault();
    var q = $("agent-input").value.trim();
    if (!q || busy) return;
    $("agent-input").value = "";
    ask(q, lastCtx ? { section: lastCtx.section, followUp: true } : {});
  });
  $("agent-input").addEventListener("keydown", function (e) {
    if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); $("agent-form").requestSubmit(); }
  });

  function addUser(q, selection) {
    var div = document.createElement("div");
    div.className = "agent-msg user";
    div.innerHTML = esc(q) + (selection ? "<blockquote>" + esc(selection.length > 300 ? selection.slice(0, 300) + "…" : selection) + "</blockquote>" : "");
    bodyEl.appendChild(div);
    bodyEl.scrollTop = bodyEl.scrollHeight;
  }
  function addBot(html) {
    var div = document.createElement("div");
    div.className = "agent-msg bot";
    div.innerHTML = html;
    bodyEl.appendChild(div);
    bodyEl.scrollTop = bodyEl.scrollHeight;
    return div;
  }

  /* ---------- 选中文字 → 浮出按钮 ---------- */
  var pending = null;
  function headingBefore(node) {
    var heads = document.querySelectorAll(".content h1, .content h2[id], .content h3[id]");
    var found = null;
    for (var i = 0; i < heads.length; i++) {
      if (heads[i].compareDocumentPosition(node) & Node.DOCUMENT_POSITION_FOLLOWING) found = heads[i];
      else break;
    }
    return found ? found.textContent.trim() : "";
  }
  function surrounding(node) {
    var el = node.nodeType === 1 ? node : node.parentElement;
    var block = el && el.closest("p, li, td, th, pre, .callout, details, .card, .rec, .table-wrap, .tree, .flow");
    var t = (block || el || {}).textContent || "";
    return t.replace(/\s+/g, " ").trim().slice(0, 1500);
  }

  function checkSelection() {
    var sel = window.getSelection();
    var text = sel ? sel.toString().trim() : "";
    if (!text || text.length > 1200 || !sel.rangeCount) { askBtn.hidden = true; pending = null; return; }
    var range = sel.getRangeAt(0);
    var node = range.commonAncestorContainer;
    var el = node.nodeType === 1 ? node : node.parentElement;
    if (!el || !el.closest(".content") || el.closest(".agent-panel") || el.closest("input, textarea, select")) { askBtn.hidden = true; pending = null; return; }
    var rect = range.getBoundingClientRect();
    if (!rect.width && !rect.height) { askBtn.hidden = true; return; }
    pending = {
      selection: text,
      section: [document.querySelector(".content h1") ? document.querySelector(".content h1").textContent.trim() : document.title, headingBefore(range.startContainer)].filter(Boolean).join(" · "),
      surrounding: surrounding(range.startContainer)
    };
    askBtn.style.left = Math.max(60, Math.min(window.scrollX + rect.left + rect.width / 2, window.scrollX + document.documentElement.clientWidth - 60)) + "px";
    askBtn.style.top = (window.scrollY + rect.bottom) + "px";
    askBtn.hidden = false;
  }
  var selTimer = null;
  function scheduleCheck() { clearTimeout(selTimer); selTimer = setTimeout(checkSelection, 30); }
  document.addEventListener("mouseup", function (e) { if (e.target !== askBtn) scheduleCheck(); });
  document.addEventListener("keyup", function (e) { if (e.shiftKey || e.key === "Shift") scheduleCheck(); });
  document.addEventListener("selectionchange", function () { if (window.matchMedia("(pointer: coarse)").matches) scheduleCheck(); });
  window.addEventListener("scroll", function () { if (!askBtn.hidden) checkSelection(); }, { passive: true });
  askBtn.addEventListener("mousedown", function (e) { e.preventDefault(); }); // 不让点击清掉选区
  askBtn.addEventListener("click", function () {
    if (!pending) return;
    var p = pending;
    askBtn.hidden = true;
    ask("解释一下这段内容", p);
  });

  /* ---------- 本地模式：术语表 + 站内索引 ---------- */
  function glossaryHits(text) {
    var g = window.GLOSSARY || [];
    var low = text.toLowerCase();
    var hits = [];
    g.forEach(function (item) {
      var names = [item.t].concat(item.a || []);
      var best = 0;
      names.forEach(function (n) {
        var nl = n.toLowerCase();
        if (nl.length < 2) return;
        if (low.indexOf(nl) >= 0) best = Math.max(best, nl.length + (low === nl ? 50 : 0));
        else if (low.length >= 2 && nl.indexOf(low) >= 0) best = Math.max(best, low.length);
      });
      if (best) hits.push({ item: item, score: best });
    });
    hits.sort(function (a, b) { return b.score - a.score; });
    return hits.slice(0, 4).map(function (h) { return h.item; });
  }

  function keywordsFor(text, extra, hits) {
    var kws = (extra || []).slice();
    hits.forEach(function (h) { kws.push(h.t); });
    var t = text.trim();
    if (t.length <= 24) kws.push(t);
    // 英文和代码词（如 KSampler、denoise、Q4_K_M）
    (t.match(/[A-Za-z][A-Za-z0-9_.+\-]{2,}/g) || []).slice(0, 8).forEach(function (w) { kws.push(w); });
    var seen = {};
    return kws.filter(function (k) { k = k.toLowerCase(); if (!k || seen[k]) return false; seen[k] = 1; return true; });
  }

  function related(kws, limit) {
    var idx = window.SEARCH_INDEX || [];
    var res = [];
    idx.forEach(function (e) {
      var hay = (e.h + " " + e.x).toLowerCase(), hl = e.h.toLowerCase(), s = 0;
      kws.forEach(function (k) {
        var kl = k.toLowerCase(), n = 0, pos = hay.indexOf(kl);
        while (pos >= 0 && n < 20) { n++; pos = hay.indexOf(kl, pos + kl.length); }
        if (n) s += Math.min(n, 6) * Math.min(kl.length, 12) + (hl.indexOf(kl) >= 0 ? 30 : 0);
      });
      if (s) res.push({ e: e, s: s });
    });
    res.sort(function (a, b) { return b.s - a.s; });
    return res.slice(0, limit || 5).map(function (r) { return r.e; });
  }

  function snippet(e, kws) {
    var x = e.x, low = x.toLowerCase(), at = -1;
    for (var i = 0; i < kws.length && at < 0; i++) at = low.indexOf(kws[i].toLowerCase());
    var start = Math.max(0, at - 40);
    return (start > 0 ? "…" : "") + x.slice(start, start + 110) + "…";
  }

  function localAnswer(text, ctx) {
    var hits = glossaryHits(text + " " + (ctx.keywords || []).join(" "));
    var kws = keywordsFor(text, ctx.keywords, hits);
    var rel = related(kws, 5);
    var html = "";
    if (hits.length) {
      html += hits.map(function (h) {
        return '<div class="agent-def"><b>' + esc(h.t) + "</b>：" + esc(h.d) + ' <a href="' + ROOT + h.l + '">详细</a></div>';
      }).join("");
    }
    if (rel.length) {
      html += '<p><strong>站内相关小节</strong></p><ul class="agent-links">' + rel.map(function (e) {
        return '<li><a href="' + ROOT + e.f + "#" + e.id + '">第 ' + e.c + " 章 · " + esc(e.h) + "</a><small>" + esc(snippet(e, kws)) + "</small></li>";
      }).join("") + "</ul>";
    }
    if (!html) html = "<p>站内资料里没找到直接相关的内容。可以换个关键词再问，或者在「设置」里切换到 DeepSeek 模式让它详细解释。</p>";
    html += '<p class="agent-note">本地模式只查站内资料。想要针对这段话的详细解释，在「设置」里切换到 DeepSeek。</p>';
    return html;
  }

  /* ---------- DeepSeek 模式 ---------- */
  function deepseekAnswer(q, ctx, div) {
    if (!isHttp && !/^https?:/.test(settings.endpoint)) {
      return Promise.reject(new Error("当前是直接双击打开的页面（file://），连不上代理。请运行 python3 scripts/agent-proxy.py，然后打开 http://127.0.0.1:8787"));
    }
    var hits = glossaryHits((ctx.selection || q) + " " + (ctx.keywords || []).join(" "));
    var kws = keywordsFor(ctx.selection || q, ctx.keywords, hits);
    var rel = related(kws, 3).map(function (e) {
      return { title: "第 " + e.c + " 章 · " + e.h, link: e.f + "#" + e.id, text: e.x.slice(0, 900) };
    });
    var userContent = ctx.selection && !ctx.followUp ? q + "\n\n选中的内容：\n" + ctx.selection : q;
    history.push({ role: "user", content: userContent });
    var payload = {
      messages: history.slice(-12),
      context: {
        page: document.title,
        section: ctx.section || "",
        selection: ctx.followUp ? "" : (ctx.selection || ""),
        surrounding: ctx.followUp ? "" : (ctx.surrounding || ""),
        related: rel
      }
    };
    return fetch(settings.endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload)
    }).then(function (res) {
      if (!res.ok) {
        return res.text().then(function (t) {
          var msg = t;
          try { msg = JSON.parse(t).error || t; } catch (e) {}
          throw new Error("代理返回 " + res.status + "：" + String(msg).slice(0, 300));
        });
      }
      if (!res.body || !res.body.getReader) throw new Error("浏览器不支持流式读取");
      var reader = res.body.getReader(), decoder = new TextDecoder(), buf = "", answer = "", thinking = "";
      function render() {
        div.innerHTML = (thinking && !answer ? '<p class="agent-note">思考中…</p>' : "") + md(answer || "");
        bodyEl.scrollTop = bodyEl.scrollHeight;
      }
      function pump() {
        return reader.read().then(function (r) {
          if (r.done) return answer;
          buf += decoder.decode(r.value, { stream: true });
          var lines = buf.split("\n");
          buf = lines.pop();
          lines.forEach(function (ln) {
            ln = ln.trim();
            if (ln.indexOf("data:") !== 0) return;
            var data = ln.slice(5).trim();
            if (!data || data === "[DONE]") return;
            try {
              var j = JSON.parse(data);
              if (j.error) throw new Error(j.error.message || j.error);
              var d = j.choices && j.choices[0] && j.choices[0].delta;
              if (d && d.reasoning_content) thinking += d.reasoning_content;
              if (d && d.content) answer += d.content;
            } catch (e) { if (e.message && !/JSON/.test(e.message)) throw e; }
          });
          render();
          return pump();
        });
      }
      return pump();
    }).then(function (answer) {
      history.push({ role: "assistant", content: answer || "" });
      if (!answer) div.innerHTML = "<p>没有收到回答。</p>";
      if (rel.length) {
        div.innerHTML += '<p class="agent-note">参考：' + rel.map(function (r) {
          return '<a href="' + ROOT + r.link + '">' + esc(r.title) + "</a>";
        }).join("、") + "</p>";
      }
    }).catch(function (err) {
      history.pop(); // 这一轮没成功，不留在历史里
      throw err;
    });
  }

  /* ---------- 提问入口 ---------- */
  function ask(q, ctx) {
    ctx = ctx || {};
    if (!ctx.followUp) lastCtx = ctx;
    open();
    addUser(q, ctx.followUp ? "" : ctx.selection);
    if (settings.mode !== "deepseek") {
      addBot(localAnswer(ctx.followUp || !ctx.selection ? q : ctx.selection, ctx));
      return;
    }
    busy = true;
    $("agent-send").disabled = true;
    var div = addBot('<p class="agent-note">正在请求 DeepSeek…</p>');
    deepseekAnswer(q, ctx, div).catch(function (err) {
      div.innerHTML = '<p class="agent-error">' + esc(err.message || String(err)) + "</p>" +
        '<p class="agent-note">先给出本地资料：</p>' + localAnswer(ctx.selection || q, ctx);
    }).then(function () {
      busy = false;
      $("agent-send").disabled = false;
    });
  }

  window.ComfyAgent = { ask: ask, open: open, close: close };
})();
