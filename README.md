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

### Notes

- Read-aloud uses the browser's Web Speech API and voices available from the operating system. Available voices and languages vary by browser and OS.
- The app extracts text with PDF.js. Image-only scanned PDFs without a text layer cannot be read aloud unless OCR has been applied first.
- PDF files are read locally in the browser and are not uploaded to an application server. If translation is enabled, the browser may download its translation language pack.
- Preferences are stored in the browser's local storage. Clearing site data removes saved settings and reading positions.
- PDF.js and its bundled files are subject to their accompanying license: [`vendor/pdfjs/LICENSE`](vendor/pdfjs/LICENSE).
