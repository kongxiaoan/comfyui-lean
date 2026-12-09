/* ComfyUI 学习手册 · 全站脚本
 *
 * 新增章节只要改 CHAPTERS 这一处：侧边栏、首页路线图、上一章/下一章都从这里生成。
 * status: "ready" 已写完；"todo" 待编写（侧边栏置灰、首页显示「待编写」）。
 * 页面直接双击 HTML 就能打开（file://），不依赖服务器，所以这里不用 fetch / ES module。
 */
var CHAPTERS = [
  { id: "01", file: "chapters/01-models.html", title: "认识模型", group: "基础", status: "ready",
    desc: "什么是模型、文件格式与量化（safetensors / GGUF / fp8）、模型家族、去哪下载（Hugging Face / 魔搭 / Civitai）、放到哪个目录。" },
  { id: "02", file: "chapters/02-nodes-core.html", title: "核心生图链路", group: "节点", status: "ready",
    desc: "数据类型与连线颜色；加载器、CLIP Text Encode、Empty Latent、KSampler、VAE Decode、Save Image。" },
  { id: "03", file: "chapters/03-nodes-img2img.html", title: "图生图、重绘与放大", group: "节点", status: "ready",
    desc: "Load Image、VAE Encode、局部重绘、扩图、遮罩、潜空间放大与模型放大。" },
  { id: "04", file: "chapters/04-nodes-control.html", title: "控制：LoRA / ControlNet / IP-Adapter", group: "节点", status: "ready",
    desc: "让模型按你的风格、姿态、参考图来画；条件合并与分区。" },
  { id: "05", file: "chapters/05-nodes-sampling.html", title: "高级采样与新模型节点", group: "节点", status: "ready",
    desc: "自定义采样、调度器、Guider，Flux / SD3 / Qwen-Image 等专用节点。" },
  { id: "06", file: "chapters/06-nodes-video.html", title: "视频、音频与 3D", group: "节点", status: "ready",
    desc: "Wan、HunyuanVideo、LTX 等视频工作流，音频与 3D 生成节点。" },
  { id: "07", file: "chapters/07-nodes-utils.html", title: "工具节点与社区节点包", group: "节点", status: "ready",
    desc: "Manager、Impact Pack、KJNodes、rgthree 等必装节点包，以及批处理与流程整理。" },
  { id: "08", file: "chapters/08-practice.html", title: "综合实战", group: "实战", status: "ready",
    desc: "从需求出发搭完整工作流，并通过 API 接入外部系统。" },
  { id: "09", file: "chapters/09-picker.html", title: "模型选择计算器", group: "实战", status: "ready",
    desc: "输入电脑类型和配置，按用途推荐该下载的模型版本、文件清单和下载命令。" },
  { id: "10", file: "chapters/10-huggingface.html", title: "在 Hugging Face 找模型", group: "找模型", status: "ready",
    desc: "看懂列表页和模型页，按任务、格式、设备筛选，从原版找到量化版，判断能不能在自己电脑上跑，下载。" },
  { id: "11", file: "chapters/11-modelscope.html", title: "在魔搭社区找模型", group: "找模型", status: "ready",
    desc: "魔搭的模型库、模型页、系谱和下载命令，国内下载、创空间和 AIGC 专区，以及一个真实页面的判读案例。" }
];

(function () {
  var body = document.body;
  var root = body.getAttribute("data-root") || "";
  var current = body.getAttribute("data-chapter") || "";

  /* ---------- 本地存储（读写失败时静默降级） ---------- */
  function load(key, fallback) {
    try { var v = localStorage.getItem(key); return v === null ? fallback : JSON.parse(v); }
    catch (e) { return fallback; }
  }
  function save(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); } catch (e) {}
  }

  /* ---------- 主题 ---------- */
  var themeKey = "cl-theme";
  var theme = load(themeKey, null);
  if (theme) document.documentElement.setAttribute("data-theme", theme);
  var themeBtn = document.getElementById("theme-btn");
  function themeLabel() {
    var t = document.documentElement.getAttribute("data-theme");
    var dark = t ? t === "dark" : window.matchMedia("(prefers-color-scheme: dark)").matches;
    themeBtn.textContent = dark ? "☀︎ 浅色" : "☾ 深色";
  }
  if (themeBtn) {
    themeLabel();
    themeBtn.addEventListener("click", function () {
      var t = document.documentElement.getAttribute("data-theme");
      var dark = t ? t === "dark" : window.matchMedia("(prefers-color-scheme: dark)").matches;
      var next = dark ? "light" : "dark";
      document.documentElement.setAttribute("data-theme", next);
      save(themeKey, next);
      themeLabel();
    });
  }

  /* ---------- 移动端菜单 ---------- */
  var menuBtn = document.getElementById("menu-btn");
  if (menuBtn) menuBtn.addEventListener("click", function () { body.classList.toggle("nav-open"); });

  /* ---------- 章节完成度 ---------- */
  var doneMap = load("cl-done", {});

  /* ---------- 侧边栏 ---------- */
  var nav = document.getElementById("nav");
  if (nav) {
    var html = '<a class="nav-item' + (current === "" ? " active" : "") + '" href="' + root + 'index.html">' +
      '<span class="nav-num">00</span>学习路线</a>';
    var lastGroup = null;
    CHAPTERS.forEach(function (c) {
      if (c.group !== lastGroup) { html += "<h4>" + c.group + "</h4>"; lastGroup = c.group; }
      var cls = "nav-item";
      if (c.id === current) cls += " active";
      if (c.status !== "ready") cls += " todo";
      else if (doneMap[c.id]) cls += " nav-done";
      html += '<a class="' + cls + '" href="' + root + c.file + '"><span class="nav-num">' + c.id + "</span>" +
        c.title + (c.status !== "ready" ? '<span class="nav-tag">待编写</span>' : "") + "</a>";
      if (c.id === current) html += '<nav class="toc" id="toc"></nav>';
    });
    nav.innerHTML = html;
  }

  /* ---------- 页内目录（取所有带 id 的 h2） ---------- */
  var toc = document.getElementById("toc");
  var heads = Array.prototype.slice.call(document.querySelectorAll(".content h2[id]"));
  if (toc && heads.length) {
    toc.innerHTML = heads.map(function (h) {
      return '<a href="#' + h.id + '">' + h.textContent + "</a>";
    }).join("");
    var links = toc.querySelectorAll("a");
    var onScroll = function () {
      var idx = 0;
      heads.forEach(function (h, i) { if (h.getBoundingClientRect().top < 120) idx = i; });
      links.forEach(function (a, i) { a.classList.toggle("active", i === idx); });
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    onScroll();
  }

  /* ---------- 首页路线图 ---------- */
  var roadmap = document.getElementById("roadmap");
  if (roadmap) {
    roadmap.innerHTML = CHAPTERS.map(function (c) {
      var ready = c.status === "ready";
      var done = ready && doneMap[c.id];
      var state = done ? '<span class="pill ok">已完成</span>' : ready ? '<span class="pill">可学习</span>' : '<span class="pill">待编写</span>';
      var title = ready ? '<a href="' + c.file + '">' + c.title + "</a>" : c.title;
      return '<li class="' + (done ? "done" : ready ? "ready" : "") + '"><span class="num">' + c.id + "</span>" +
        "<div><h3>" + title + "</h3><p>" + c.desc + "</p></div>" + state + "</li>";
    }).join("");
  }

  /* ---------- 实操任务勾选 ---------- */
  var tasks = Array.prototype.slice.call(document.querySelectorAll(".tasks input[type=checkbox]"));
  var fill = document.getElementById("progress-fill");
  var label = document.getElementById("progress-label");
  if (tasks.length && current) {
    var key = "cl-tasks-" + current;
    var state = load(key, {});
    var update = function () {
      var n = 0;
      tasks.forEach(function (t) {
        t.closest("li").classList.toggle("done", t.checked);
        if (t.checked) n++;
      });
      if (fill) fill.style.width = Math.round((n / tasks.length) * 100) + "%";
      if (label) label.textContent = "实操 " + n + " / " + tasks.length;
      doneMap[current] = n === tasks.length;
      save("cl-done", doneMap);
    };
    tasks.forEach(function (t, i) {
      var id = t.getAttribute("data-task") || String(i);
      t.checked = !!state[id];
      t.addEventListener("change", function () { state[id] = t.checked; save(key, state); update(); });
    });
    update();
  }

  /* ---------- 截图放大：点击 .shot 里的图片全屏查看，再点或按 Esc 关闭 ---------- */
  document.addEventListener("click", function (e) {
    var img = e.target.closest && e.target.closest(".shot img");
    if (!img) return;
    e.preventDefault();
    var box = document.createElement("div");
    box.className = "lightbox";
    box.innerHTML = '<img alt="">';
    box.firstChild.src = img.currentSrc || img.src;
    box.firstChild.alt = img.alt;
    function close() { box.remove(); document.removeEventListener("keydown", onKey); }
    function onKey(ev) { if (ev.key === "Escape") close(); }
    box.addEventListener("click", close);
    document.addEventListener("keydown", onKey);
    document.body.appendChild(box);
  });

  /* ---------- 站内 Agent：按顺序加载术语表、搜索索引和 Agent 脚本 ---------- */
  ["assets/js/glossary.js", "assets/js/search-index.js", "assets/js/agent.js"].forEach(function (src) {
    var s = document.createElement("script");
    s.src = root + src;
    s.async = false;
    document.body.appendChild(s);
  });

  /* ---------- 上一章 / 下一章 ---------- */
  var pager = document.getElementById("pager");
  if (pager && current) {
    var i = CHAPTERS.findIndex(function (c) { return c.id === current; });
    var prev = i > 0 ? CHAPTERS[i - 1] : null;
    var next = CHAPTERS[i + 1];
    var out = prev
      ? '<a href="' + root + prev.file + '"><small>上一章</small>' + prev.id + " · " + prev.title + "</a>"
      : '<a href="' + root + 'index.html"><small>返回</small>学习路线</a>';
    if (next) {
      out += next.status === "ready"
        ? '<a class="next" href="' + root + next.file + '"><small>下一章</small>' + next.id + " · " + next.title + "</a>"
        : '<a class="next" href="' + root + 'index.html"><small>下一章（待编写）</small>' + next.id + " · " + next.title + "</a>";
    }
    pager.innerHTML = out;
  }
})();
