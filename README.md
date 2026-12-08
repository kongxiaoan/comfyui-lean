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
  _template.html         新章节模板
assets/
  css/main.css           全站样式（含深色模式、ComfyUI 数据类型色）
  js/main.js             章节清单 CHAPTERS、侧边栏、页内目录、进度、上一章/下一章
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
