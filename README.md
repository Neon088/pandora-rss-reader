# Pandora RSS Reader

A self-hosted RSS reader and local library in one: about 39,000 public feeds built in, proper decoding and Readability extraction for Chinese news sites, and a full PDF / EPUB reading workspace with marker highlights, notes, OCR and translation. Start with one command — no database, no account, no third-party service required.

[中文文档](README.zh-CN.md)

![Pandora RSS Reader reading view](docs/screenshots/reading-view.png)

## Highlights

- **RSS reading**: RSS 2.0 / Atom and RSSHub routes; summary-only feeds fetch the full article and strip navigation and footers.
- **Built-in feed directory**: about 39,000 public feeds across 62 categories (about 2,500 in Chinese), local search with typo tolerance, and 8 one-click scene presets.
- **Local library**: PDF, EPUB, arXiv papers and web articles in one place. PDFs open as original pages, with a text mode and translation.
- **PDF marker highlights**: drag across text to select — flowing across wrapped lines and columns, for both horizontal and vertical typography. Four marker colours, stroke-by-stroke eraser, undo and redo.
- **Notes & proofreading**: every highlight can carry a note; hover anywhere over the marker band to see its note. Fix OCR mistakes inline with **改字** (Edit text); corrected text is marked as manually reviewed and is never overwritten by later OCR.
- **Offline OCR on Windows**: scanned PDFs use the built-in Windows OCR engine (`Windows.Media.Ocr`) by default — offline, no API quota. Language is `auto` or your own choice/code, with a prompt to install missing language packs.
- **Page navigation**: a consistent `current / total` indicator, click the current number to type a page and press Enter, and a docked page-thumbnail picker with zoom and responsive columns.
- **Themes & focus**: light/dark themes, adjustable font size, line height and measure, plus a distraction-free focus mode.

## Screenshots

| RSS reading (light) | RSS reading (dark) |
|---|---|
| ![RSS reading light](docs/screenshots/reading-view.png) | ![RSS reading dark](docs/screenshots/dark-theme.png) |

| Feed directory search | Scene presets |
|---|---|
| ![Feed catalog](docs/screenshots/feed-catalog.png) | ![Scene presets](docs/screenshots/scene-presets.png) |

| PDF marker highlights & notes | Page thumbnail picker |
|---|---|
| ![PDF highlights and notes](docs/screenshots/library-pdf-notes.png) | ![Page thumbnails](docs/screenshots/library-page-thumbnails.png) |

| Source settings | OCR settings (Windows offline OCR) |
|---|---|
| ![Source settings](docs/screenshots/settings-sources.png) | ![OCR settings](docs/screenshots/settings-ocr.png) |

## Getting started

Requires Node.js 20 or newer.

```bash
git clone https://github.com/Neon088/pandora-rss-reader.git
cd pandora-rss-reader
npm install
node server.cjs
```

Then open <http://127.0.0.1:8790/>. On Windows you can also double-click `start.cmd`.

State is stored as JSON files in `~/.pandora-rss-reader/` by default; set `PANDORA_RSS_DATA_DIR` to use another directory. There is no database and nothing to migrate. The server binds only to `127.0.0.1`.

## RSS sources & reading

- Regular RSS 2.0 / Atom feeds, plus RSSHub routes if you run RSSHub locally
- A built-in directory of about 39,000 public feeds across 62 categories, searchable locally with typo tolerance and Chinese keywords
- 8 scene presets: China news, global affairs, business, tech & digital, AI frontier, science, humanities, and lifestyle
- OPML import/export, feed discovery from a site URL, and web card extraction
- Three resizable panes; switch between list and reader on narrow screens
- Star, read and unread state persisted on the backend and shared with the agent tool
- Local “Recommended” ranking in the browser; reading history is never uploaded

## Library & PDF reading

### Reading and navigation

- PDFs open as original pages by default; switch to text mode to read extracted / OCR text and translate it
- EPUB and PDF share one page indicator: `current / total`. Click the current page number to turn it into an input, type a page and press Enter
- The toolbar **页码 / Page** button opens a page-thumbnail picker in the same left column used by the EPUB table of contents, so the page text shifts over instead of being covered. Zoom with `−` / `+`; columns adapt to panel width; type a page or click a thumbnail to jump. The picker stays open after a jump
- Organise documents in folders, import/delete, export notes, and browse or search all notes across the library

### Marker highlights & notes

- A floating toolbar above the page number provides just the highlight tools: four marker colours, eraser, undo and redo
- **Text-flow selection**: press and drag over text. The selection follows the text layout — the first and last lines stop at the chosen character, full middle lines are covered, rows for horizontal text and columns for vertical text, snapped to character boundaries
- Highlights render as opaque-free marker bands (multiply blend), keeping the underlying text readable
- **Notes**: add multiline comments to any highlight (`Ctrl + Enter` saves, `Esc` cancels)
- **Hover tooltip**: hover anywhere on a highlight band to show its note. Multi-line and vertical highlights are hit-tested per real stroke segment; highlights without notes do not pop up
- **Manual text correction**: click **改字** on a highlight card to fix OCR mistakes. Saved text is marked as manually reviewed and later automatic OCR will not overwrite it
- **Eraser**: drag along a stroke to erase only what you pass over (the rest splits into pieces), click to erase one segment, or right-click / `Alt`-click to remove the whole highlight

### OCR for scanned PDFs

- Default engine is the **built-in Windows offline OCR** (`Windows.Media.Ocr` on Windows 10/11): local, private and free of model quota
- Offline language defaults to `auto`; pick or type `中文 / 英文 / 日文` or a Windows language tag (`zh-Hans-CN`, `en-US`, `ja-JP`, …). If the language pack is not installed, the app tells you where to add it in Windows Settings
- On other systems, or when you want higher accuracy, switch **Settings → Backend → OCR → Recognition engine** to **AI vision model** and configure its protocol, API base, model name and key separately (OpenAI / Anthropic-compatible APIs)
- The toolbar **OCR 识别文字** button processes scanned pages in batches; OCR lines are merged into natural paragraphs using indentation and sentence punctuation, with a centred reading measure and regular-weight body text
- When a document is opened, any marker highlights still lacking recognised text are queued for automatic OCR in the background

### Translation & Q&A

- Translation engines: OpenAI-compatible APIs, Anthropic, Baidu, DeepL and Google Cloud Translation
- Translations are cached locally per paragraph/article and per engine; switching engines keeps separate variants
- Library supports paragraph translation, full-document translation, and AI Q&A grounded in your documents using the configured AI model

## Browser extension & PWA

A Chrome / Firefox extension lets you subscribe to the current page in one click; the reader also installs as a PWA on desktop or mobile and keeps already-loaded articles readable offline.

## DeepSeek Harness (optional)

The reader can run as a DSH sidebar panel and exposes an `rss_reader` tool to the agent. Both share the same sources and reading state.

Add this to your DSH profile's `package.json`:

```json
"pandora-rss-reader": "link:/absolute/path/to/pandora-rss-reader"
```

Then enable `pandora-rss-reader` in the plugin list. Reload the plugin or restart DSH after changing its source.

## Settings

Settings has four tabs: **Sources**, **Feed directory**, **Backend**, and **Backup & restore**.

- **Sources**: manage the subscription list, OPML import/export, URL discovery and web card extraction
- **Feed directory**: scene presets, category filters and directory search
- **Backend**: RSSHub address, upstream proxy, cache duration, AI model, translation services, OCR engine and language
- **Backup & restore**: export/import a complete data backup

**OCR settings** live under Backend. The default engine is “Auto (prefer built-in offline OCR, fall back to AI when unavailable)”. You can lock it to Windows offline OCR or to an AI vision model. When a local engine is selected, the AI configuration fields are hidden; they only expand for the AI engine. The offline language is a single input with a built-in dropdown of common languages, and still accepts any Windows language code — unsupported languages show an immediate install hint.

The proxy supports HTTP and SOCKS5:

- HTTP: `http://127.0.0.1:7890`, or `http://user:pass@host:port`
- SOCKS5: `socks5://127.0.0.1:7890`, or `socks5://user:pass@host:port`

Localhost addresses always connect directly. "Domestic sources direct" and "fallback to direct on failure" are on by default: mainland sources bypass the proxy, and a failed proxy connection retries directly. Both can be turned off in Settings.

## Caching

Feed content is cached in the browser, on disk and in memory. It expires after 5 minutes by default, configurable in Settings. On a fetch failure, stale content is shown and marked as such while a background retry runs. If the backend is down, the page renders from the browser cache; with no cache at all, it falls back to a bundled snapshot.

## License

Personal use license: free use on personal and family devices, and redistribution of unmodified copies is allowed. Commercial use is not permitted. See [LICENSE](LICENSE).

The bundled feed directory is sourced from third parties; see [CATALOG-ATTRIBUTION.md](CATALOG-ATTRIBUTION.md) for credits and licenses.
