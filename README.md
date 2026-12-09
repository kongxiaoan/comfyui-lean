# ComfyUI 学习手册

一份系统学习 ComfyUI 的静态 HTML 教程：从「模型是什么」讲起，到每一类节点的作用和参数，最后能独立搭出可用的工作流。

## 打开方式

纯静态页面，不用安装任何依赖。直接双击 `index.html` 就能打开；也可以起一个本地服务：

```bash
python3 -m http.server 8000   # 然后访问 http://localhost:8000
```

## 目录结构

```
index.html               首页：学习目标、章节路线
chapters/
  01-models.html         第 01 章 认识模型
  02-nodes-core.html     第 02 章 核心生图链路
  03-nodes-img2img.html  第 03 章 图生图、重绘与放大
  04-nodes-control.html  第 04 章 LoRA / ControlNet / IP-Adapter
  05-nodes-sampling.html 第 05 章 高级采样与新模型节点
  06-nodes-video.html    第 06 章 视频、音频与 3D
  07-nodes-utils.html    第 07 章 工具节点与社区节点包
  08-practice.html       第 08 章 综合实战
  09-picker.html         第 09 章 模型选择计算器
  10-huggingface.html    第 10 章 在 Hugging Face 找模型
  11-modelscope.html     第 11 章 在魔搭社区找模型
  _template.html         新章节模板
assets/
  img/platforms/         第 10、11 章的标注截图
  css/main.css           全站样式（含深色模式、ComfyUI 数据类型色）
  js/main.js             章节清单 CHAPTERS、侧边栏、页内目录、进度、上一章/下一章；加载站内 Agent
  js/picker.js           模型选择计算器：模型数据 FAMILIES、估算规则、页面渲染
  js/agent.js            站内 Agent：选中文字 → 问 Agent，本地模式 / DeepSeek 模式
  js/glossary.js         Agent 本地模式用的术语表
  js/search-index.js     站内搜索索引（由脚本生成，不要手改）
scripts/
  build-index.py         生成 search-index.js
  agent-proxy.py         本地服务：托管页面 + 把 Agent 提问转发给 DeepSeek
```

## 章节规划

| 编号 | 文件 | 主题 | 状态 |
|---|---|---|---|
| 01 | `chapters/01-models.html` | 认识模型 | 已完成 |
| 02 | `chapters/02-nodes-core.html` | 核心生图链路 | 已完成 |
| 03 | `chapters/03-nodes-img2img.html` | 图生图、重绘与放大 | 已完成 |
| 04 | `chapters/04-nodes-control.html` | LoRA / ControlNet / IP-Adapter | 已完成 |
| 05 | `chapters/05-nodes-sampling.html` | 高级采样与新模型节点 | 已完成 |
| 06 | `chapters/06-nodes-video.html` | 视频、音频与 3D | 已完成 |
| 07 | `chapters/07-nodes-utils.html` | 工具节点与社区节点包 | 已完成 |
| 08 | `chapters/08-practice.html` | 综合实战 | 已完成 |
| 09 | `chapters/09-picker.html` | 模型选择计算器 | 已完成 |
| 10 | `chapters/10-huggingface.html` | 在 Hugging Face 找模型 | 已完成 |
| 11 | `chapters/11-modelscope.html` | 在魔搭社区找模型 | 已完成 |

## 新增或完成一章

1. 复制 `chapters/_template.html`，按上表命名。
2. 把 `<body data-chapter="NN">` 改成章节编号。
3. 在 `assets/js/main.js` 的 `CHAPTERS` 里把这一章的 `status` 改成 `"ready"`；侧边栏、首页路线图、翻页会自动更新。
4. 更新上表的状态。

## 写作约定

- **每章三段式**：开头「本章目标」（可检验），中间讲解，结尾「自测」和「实操任务」。
- **节点统一用模板里的节点卡片**：作用、场景、输入输出类型（用 `.type` 色块，颜色和 ComfyUI 连线一致）、参数表（参数 / 含义 / 常用值）。
- 节点名写英文原名，必要时括号注中文；参数名用 `code`。
- 每个 `h2` 都要带 `id`，页内目录靠它生成。
- 不确定、随版本变化的数字写「约」，并提示以本地版本为准。
- 只用系统字体和本地文件，不引用外部 CDN，保证离线可用。

## 模型选择计算器

数据和规则都在 `assets/js/picker.js`：

- **加模型或新版本**：改 `FAMILIES`。每个家族写清用途 `tasks`、运行开销 `act`、许可证、各平台的文本编码器 `te` 和 `vae`；`variants` 按画质从高到低排，`dit` 是扩散模型大小（GB）。仓库路径确定的写 `repo` + `path` 并标 `exact: true`，才会生成下载命令；不确定的只写仓库，让读者去仓库里挑文件。
- **改估算规则**：看 `budget()` 和 `estimate()`，注释里写了 N 卡、Mac 各自的判断方法。页面第 4 节「估算规则和局限」要同步改。
- 文件大小、新模型参数是约数，数据整理于 2026-12，过一段时间要对照 Comfy-Org 的仓库核对一次。

## 站内 Agent

每个页面都有「问 Agent」：选中正文里的文字会浮出按钮，右下角也有入口。`main.js` 会自动加载 `glossary.js`、`search-index.js`、`agent.js`，新章节不用改任何东西。

- **本地模式**（默认）：查术语表和站内索引，给出解释和相关小节链接。离线可用，双击 HTML 打开也能用。
- **DeepSeek 模式**：在面板「设置」里切换。需要用本地代理打开手册，密钥只放在代理进程的环境变量里，不进浏览器、不进仓库：

  ```bash
  export DEEPSEEK_API_KEY=...        # 自己的密钥，不要提交
  python3 scripts/agent-proxy.py     # 打开 http://127.0.0.1:8787
  ```

  可选：`DEEPSEEK_MODEL=deepseek-reasoner`（带推理）、`AGENT_PORT`。代理只监听 127.0.0.1、校验 Host、不开 CORS、不提供 `.git` 等隐藏路径。系统提示词在 `agent-proxy.py` 的 `SYSTEM` 里。
- **改完章节内容后**运行 `python3 scripts/build-index.py` 重新生成索引，Agent 才能搜到新内容。
- 术语表在 `assets/js/glossary.js`，新增重要概念时顺手加一条。
- 以后要部署到线上：把 `agent-proxy.py` 的 `/api/chat` 换成正式后端（加鉴权和限流），页面「设置」里的接口地址改成后端地址即可。
