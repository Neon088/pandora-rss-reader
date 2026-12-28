# Pandora RSS Reader

A self-hosted RSS reader and local library in one: about 39,000 public feeds built in, proper decoding and Readability extraction for Chinese news sites, and a full PDF / EPUB reading workspace with marker highlights, notes, OCR and translation. Start with one command — no database, no account, no third-party service required.

[中文文档](README.zh-CN.md)

![Pandora RSS Reader reading view](docs/screenshots/reading-view.png)

## Getting started

Requires Node.js 20.19 or newer.

```bash
git clone https://github.com/Neon088/pandora-rss-reader.git
cd pandora-rss-reader
npm install
node server.cjs
```

Then open <http://127.0.0.1:8790/>. On Windows you can also double-click `start.cmd`.

State is stored as JSON files in `~/.pandora-rss-reader/` by default; set `PANDORA_RSS_DATA_DIR` to use another directory. There is no database and nothing to migrate. The server binds only to `127.0.0.1`.

## Highlights

- **RSS reading**: RSS 2.0 / Atom and RSSHub routes, full-text fetching for summary-only feeds, and a built-in directory of about 39,000 public feeds.
- **Local library**: PDF, EPUB, arXiv papers and web articles in one place.
- **Annotations**: highlight, take notes and ask AI on both feed articles and library documents.
- **Nothing quietly disappears**: starred articles keep their content, and past items can be searched by date under History.
- **Local first**: plain JSON files on your machine; no database, no account.

## Screenshots

| Light | Dark |
|---|---|
| ![RSS reading light](docs/screenshots/reading-view.png) | ![RSS reading dark](docs/screenshots/dark-theme.png) |

| Feed directory search | PDF marker highlights & notes |
|---|---|
| ![Feed catalog](docs/screenshots/feed-catalog.png) | ![PDF highlights and notes](docs/screenshots/library-pdf-notes.png) |

## RSS sources & reading

- About 39,000 public feeds in 62 categories (about 2,500 in Chinese), with scene presets, categories and keyword search
- OPML import/export, feed discovery from a site URL, and web card extraction
- Drag to reorder sources and folders
- Background refresh every 30 minutes by default (`refreshMinutes` in `config.json`; 0 turns it off)
- Views for All, Recommended, Starred, Unread and History; recommendations are computed in the browser
- Starring saves the content, so it stays after the item drops off the feed
- History keeps title, summary and link of past items, searchable by date, source and keyword, with cleanup
- A side panel on articles for highlights, notes, AI summary and questions
- “Read later” saves an article into the library

## Library & PDF reading

- PDFs open as original pages, with a text mode for reading and translation; EPUB has a table of contents that follows your position
- Remembers where you stopped; page jump and page thumbnails
- Four marker colours (horizontal and vertical text), notes, eraser, undo/redo
- Scanned PDFs use the offline Windows OCR engine on Windows, or an AI vision model
- Folders, note export, and a cross-document view of all notes
- Ask AI about one document or the whole library, with citations

See [docs/library.md](docs/library.md) for details on the marker and OCR.

## Translation, AI & privacy

Translation works with OpenAI-compatible APIs, Anthropic, Baidu, DeepL and Google Cloud Translation, and results are cached locally. AI features use the model configured in Settings. Auto-translating short documents on open is off by default (Settings → Backend).

**Privacy**: translation, AI summaries, questions and AI vision OCR send the relevant text or page images to the provider you configured.

## Browser extension & PWA

The extension subscribes to the current page in one click (Chrome, Edge): open `chrome://extensions`, enable Developer mode, choose “Load unpacked” and select the `browser-extension` folder. It can only call the subscription endpoints.

The reader also installs as a PWA and keeps already-loaded articles readable offline.

## DeepSeek Harness (optional)

The reader can run as a DSH sidebar panel and exposes an `rss_reader` tool to the agent. Both share the same sources and reading state.

Add this to your DSH profile's `package.json`:

```json
"pandora-rss-reader": "link:/absolute/path/to/pandora-rss-reader"
```

Then enable `pandora-rss-reader` in the plugin list. Reload the plugin or restart DSH after changing its source.

## Data, backup & proxy

Data lives in `~/.pandora-rss-reader/` by default; set `PANDORA_RSS_DATA_DIR` to change it. The server listens only on `127.0.0.1`.

Export a `.pandora-backup` file under Settings → Backup & restore (up to 4 GB). It **does not include** API keys, passwords or the feed cache; restoring on the same machine keeps your current keys, and a new machine needs them entered again.

The proxy supports HTTP and SOCKS5:

- HTTP: `http://127.0.0.1:7890`, or `http://user:pass@host:port`
- SOCKS5: `socks5://127.0.0.1:7890`, or `socks5://user:pass@host:port`

Localhost addresses always connect directly. "Domestic sources direct" and "fallback to direct on failure" are on by default: mainland sources bypass the proxy, and a failed proxy connection retries directly. Both can be turned off in Settings.

## Windows desktop app

`npm run desktop` opens the reader in its own window; `npm run dist` writes an installer and a portable exe to `dist/`. You can also run the “Windows desktop” workflow from the GitHub Actions page and download the artifact.

The desktop app shares the data directory and port with the web version, so do not run both at once. The build is not code-signed, so Windows warns about an unknown publisher. Closing the window quits the app.

## License

Personal use license: free use on personal and family devices, and redistribution of unmodified copies is allowed. Commercial use is not permitted. See [LICENSE](LICENSE).

The bundled feed directory is sourced from third parties; see [CATALOG-ATTRIBUTION.md](CATALOG-ATTRIBUTION.md) for credits and licenses.
