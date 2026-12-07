# PDF 朗读阅读器 | PDF Read-Aloud Reader

[English](#english) | [简体中文](#简体中文)

---

## 简体中文

一个基于浏览器的本地 PDF 阅读与朗读工具。无需安装依赖或连接后端服务，直接在浏览器中打开 PDF，并使用浏览器提供的语音进行朗读。

### 功能

- 打开本地 PDF，也可以将文件拖放到阅读窗口。
- 单页翻页或连续滚动；支持页码跳转、缩放、适应宽度和适应页面。
- 使用浏览器语音朗读，可控制语音、语速、音调和音量。
- 逐句播放、暂停、停止、上一句/下一句；可设置自动翻页、句间停顿和全文循环。
- 高亮当前朗读内容，显示字幕并逐词高亮；支持自动滚动和阅读区域调整。
- 可选为英文字幕显示中文翻译（需要浏览器支持内置 Translator API；首次使用可能下载语言包）。
- 浅色/深色主题及丰富的阅读设置；设置和可选的阅读位置保存在浏览器本地。

### 使用

#### Windows

1. 安装 Python 3（需能在命令行运行 `python`）。
2. 双击 `启动.bat`。
3. 浏览器会打开 `http://127.0.0.1:8765/index.html`，然后点击「打开 PDF」或拖入 PDF 文件。

#### 其他系统

在项目目录运行：

```bash
python -m http.server 8765 --bind 127.0.0.1
```

然后在浏览器访问 <http://127.0.0.1:8765/index.html>。使用本地 HTTP 服务而非直接打开 HTML 文件，可避免浏览器对本地脚本和 PDF.js Worker 的限制。

### 快捷键

| 快捷键 | 操作 |
| --- | --- |
| 空格 | 播放 / 暂停 |
| ← / → | 上一页 / 下一页 |
| [ / ] | 上一句 / 下一句 |
| Ctrl + 滚轮 | 缩放页面 |
| Ctrl + + / Ctrl + - | 放大 / 缩小 |
| Ctrl + 0 | 恢复 100% |
| Esc | 停止朗读 |

### 项目结构

```
PDF阅读器/
├── index.html          页面骨架：工具栏、双 TAB 设置面板、阅读区、字幕条、播放条
├── css/style.css       主题变量、布局、三层高亮、字幕与响应式样式
├── js/
│   ├── settings.js     设置中心：默认值、localStorage 持久化、变更广播
│   ├── text-model.js   文本模型：textContent → 栏检测 → 段落 → 句子，并保留字符偏移到页面矩形的映射
│   ├── speech.js       语音引擎：逐句合成、语音时钟、暂停/继续
│   ├── pdf-view.js     单页视图：canvas 渲染、高亮覆盖层、可选文字层
│   └── app.js          主控制器：渲染调度、朗读与翻页、字幕、设置绑定、尺寸自适应重排
├── vendor/pdfjs/       本地化的 PDF.js 3.11.174（含 cmaps、standard_fonts、Worker blob）
└── 启动.bat            Windows 一键启动本地 HTTP 服务
```

项目为纯静态应用：**无构建步骤、无后端、无外部 CDN 依赖**，所有文件均可离线使用。PDF 只在浏览器本地读取，不会上传。

### 工作原理

1. **渲染**：PDF.js 把当前页画到 canvas，上面叠加透明文字层用于鼠标选中复制。
2. **文本提取**：从 `textContent` 还原物理行，按横向间隙切成片段并检测栏间距；区内先左栏后右栏，跨栏标题与表格独立成区，再合并段落、切成句子，同时记录每个字符对应的页面矩形。
3. **朗读**：一句一个 `SpeechSynthesisUtterance`（规避 Chrome 长句断流）；`boundary` 事件配合耗时插值实现词级进度。
4. **高亮**：三层覆盖层——本页全部句子（浅）、当前句（深）、当前词（实心）；字幕条同步显示当前句与逐词进度。
5. **翻页与自适应**：读完本页末句后按设定停顿翻页；面板显隐或窗口缩放改变阅读区尺寸时，自动按「适应宽度 / 适应页面」重排。

### 浏览器兼容

推荐新版 Chrome / Edge。朗读依赖 Web Speech API，可用语音由浏览器和操作系统决定；英文翻译字幕还需浏览器支持内置 `Translator` API（首次使用可能下载语言包），不支持时自动降级为仅显示原文字幕。

### 已知限制

- 页眉页脚通过「边带位置 + 字号」启发式判定，并非跨页重复检测；页眉字号与正文相同时可能漏判，可在「阅读区域 → 跳过范围」调大比例。
- 真正的双列表格会被当作两栏，按列朗读；暂不支持表格结构识别。
- 极端排版（如只有两行正文的双栏页）可能无法检出栏间距。

### 注意事项

- 朗读依赖浏览器的 Web Speech API 和系统可用语音。可用语音及其语言取决于浏览器和操作系统。
- 本工具通过 PDF.js 提取 PDF 中的文本；仅包含扫描图片、没有文本层的 PDF 无法直接朗读，需先进行 OCR。
- PDF 文件在浏览器本地读取，不会上传到应用服务器。若启用翻译，浏览器可能需要下载其翻译语言包。
- 设置存储在当前浏览器的本地存储中；清除浏览器站点数据会删除这些设置和阅读位置。
- 项目内的 PDF.js 组件及相关文件请遵循其随附的许可证，见 [`vendor/pdfjs/LICENSE`](vendor/pdfjs/LICENSE)。

---

## English

A browser-based reader for opening and listening to local PDF files. No dependencies or backend service need to be installed: open a PDF in your browser and use the voices provided by the browser.

### Features

- Open a local PDF or drag and drop it into the reader.
- Single-page or continuous-scroll layouts, page navigation, zoom, fit-to-width, and fit-to-page.
- Read aloud with browser voices; adjust voice, rate, pitch, and volume.
- Play, pause, stop, and navigate between sentences; optionally turn pages automatically, add pauses, or loop the document.
- Highlight the text being read, show captions with word-by-word highlighting, auto-scroll, and customize the reading area.
- Optionally show a Chinese translation for English captions (requires a browser with the built-in Translator API; a language pack may be downloaded on first use).
- Light/dark themes and configurable reading preferences. Settings and optional reading positions are stored locally in the browser.

### Getting started

#### Windows

1. Install Python 3 and make sure `python` is available from the command line.
2. Double-click `启动.bat`.
3. Your browser will open `http://127.0.0.1:8765/index.html`. Click **Open PDF** or drag a PDF into the window.

#### Other platforms

Run this command from the project directory:

```bash
python -m http.server 8765 --bind 127.0.0.1
```

Then visit <http://127.0.0.1:8765/index.html>. Serving the app over local HTTP instead of opening the HTML file directly avoids browser restrictions on local scripts and the PDF.js worker.

### Keyboard shortcuts

| Shortcut | Action |
| --- | --- |
| Space | Play / pause |
| ← / → | Previous / next page |
| [ / ] | Previous / next sentence |
| Ctrl + mouse wheel | Zoom |
| Ctrl + + / Ctrl + - | Zoom in / out |
| Ctrl + 0 | Reset zoom to 100% |
| Esc | Stop reading |

### Project structure

```
PDF阅读器/
├── index.html          Page shell: toolbar, two-tab settings panel, reading area, subtitle bar, player
├── css/style.css       Theme variables, layout, three highlight layers, subtitles, responsive styles
├── js/
│   ├── settings.js     Settings center: defaults, localStorage persistence, change notifications
│   ├── text-model.js   Text model: textContent → column detection → paragraphs → sentences, with character-to-rectangle mapping
│   ├── speech.js       Speech engine: sentence-by-sentence synthesis, speech clock, pause/resume
│   ├── pdf-view.js     Page view: canvas rendering, highlight overlay, optional text layer
│   └── app.js          Main controller: render scheduling, reading and page turning, subtitles, settings, reflow
├── vendor/pdfjs/       Bundled PDF.js 3.11.174 (cmaps, standard fonts, worker blob)
└── 启动.bat            One-click launch of a local HTTP server on Windows
```

This is a purely static application: **no build step, no backend, no external CDN**. Everything works offline, and PDF files are read locally in the browser without being uploaded.

### How it works

1. **Rendering**: PDF.js draws the current page to a canvas, with a transparent text layer on top for text selection.
2. **Text extraction**: `textContent` is reconstructed into physical lines, split into runs by horizontal gaps, and scanned for column gutters. Within a zone, the left column is read before the right; full-width headings and tables form their own zones. Lines are then merged into paragraphs and split into sentences, with page rectangles recorded for every character.
3. **Speech**: one `SpeechSynthesisUtterance` per sentence (avoiding Chrome's long-utterance cutoff); `boundary` events plus time interpolation drive word-level progress.
4. **Highlighting**: three overlay layers — all sentences on the page (faint), current sentence (strong), current word (solid). The subtitle bar shows the current sentence and the same word-level progress.
5. **Page turning and reflow**: after the last sentence of a page, reading advances after the configured pause. When the panel is shown/hidden or the window is resized, the layout automatically reflows in fit-to-width / fit-to-page mode.

### Browser support

Recent Chrome or Edge is recommended. Read-aloud relies on the Web Speech API, so available voices depend on the browser and OS. English caption translation additionally requires the built-in `Translator` API (a language pack may be downloaded on first use); without it, the app falls back to original-language captions.

### Known limitations

- Headers and footers are detected heuristically by position and font size, not by cross-page repetition. A header with the same size as body text may be missed; increase **Reading area → Skip range** in that case.
- A genuine two-column table is treated as two text columns and read column by column; table structure recognition is not implemented.
- Extreme layouts (e.g. a two-column page with only two lines of body text) may not be detected as columns.

### Notes

- Read-aloud uses the browser's Web Speech API and voices available from the operating system. Available voices and languages vary by browser and OS.
- The app extracts text with PDF.js. Image-only scanned PDFs without a text layer cannot be read aloud unless OCR has been applied first.
- PDF files are read locally in the browser and are not uploaded to an application server. If translation is enabled, the browser may download its translation language pack.
- Preferences are stored in the browser's local storage. Clearing site data removes saved settings and reading positions.
- PDF.js and its bundled files are subject to their accompanying license: [`vendor/pdfjs/LICENSE`](vendor/pdfjs/LICENSE).
