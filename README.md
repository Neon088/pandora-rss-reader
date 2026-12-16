# Pandora RSS Reader

A self-hosted RSS reader with a built-in directory of about 39,000 feeds, Fever API support for phone syncing, and proper rendering of Chinese news sites (real charset decoding plus Readability extraction). One command to start; no database, no account, no third-party service.

[中文文档](README.zh-CN.md)

## Screenshots

| Reading view | Feed directory |
|---|---|
| ![Reading view](docs/screenshots/reading-view.png) | ![Feed catalog](docs/screenshots/feed-catalog.png) |

| Scene presets | Dark theme |
|---|---|
| ![Scene presets](docs/screenshots/scene-presets.png) | ![Dark theme](docs/screenshots/dark-theme.png) |

Settings page: ![Source settings](docs/screenshots/settings-sources.png)

## Getting started

Requires Node.js 20 or newer.

```bash
git clone https://github.com/Neon088/pandora-rss-reader.git
cd pandora-rss-reader
npm install
node server.cjs
```

Then open http://127.0.0.1:8790/ . On Windows you can also double-click `start.cmd`.

State is stored as JSON files under `~/.pandora-rss-reader/`, or under `data/` when run from the project folder. There is no database and nothing to migrate. The server binds only to `127.0.0.1`.

## Sources

- Regular RSS 2.0 / Atom feeds; RSSHub routes too if you run RSSHub locally
- Built-in sources: GitHub Trending (parsed directly, no token needed), HelloGitHub monthly issues, and HelloGitHub open-source picks. These are scraped by the project itself and do not depend on RSSHub
- A built-in directory of about 39,000 public feeds across 62 categories (about 2,500 in Chinese), searchable locally with typo tolerance
- 8 scene presets for one-click themed subscriptions
- OPML import/export and feed discovery from a site URL

Add sources in the settings page, or edit `sources.json` in the data directory directly.

## Reading

- Summary-only feeds are fetched from the source for full text, with navigation and footers removed
- Three resizable panes; on narrow screens, switch between the list and the reader
- Light and dark themes, adjustable font size / line height / measure, and a fullscreen focus mode
- Starred, read and unread state is written to the backend, survives restarts, and is shared with the agent
- "For you" reorders articles locally in the browser based on your reading history; nothing is uploaded
- GitHub entries show the project README directly, with images, tables and code blocks

## Translation

Supports OpenAI-compatible endpoints, Anthropic, Baidu, DeepL and Google Cloud Translation. Translations are cached locally per article and engine, so switching engines keeps separate versions. Chinese descriptions prefer the built-in glossary; items without a translation show the original text.

## Phone

Set a Fever password in the settings page, then add a Fever account in Reeder, NetNewsWire, FeedMe or a similar app:

| Field | Value |
|---|---|
| Server | `http://<your-host>:8790/fever` |
| Email | anything, e.g. `local` |
| Password | the Fever password you set |

## Browser extension and PWA

A Chrome / Firefox extension subscribes to the site you are on in one click. The reader can also be installed as a PWA on your desktop or phone home screen, and keeps already-loaded articles readable offline.

## DeepSeek Harness plugin (optional)

The reader also runs as a DSH sidebar panel and exposes an `rss_reader` tool to the agent; the panel and the tool share the same sources and reading state.

Add this to your DSH profile's `package.json`:

```json
"pandora-rss-reader": "link:/absolute/path/to/pandora-rss-reader"
```

Then enable `pandora-rss-reader` in the plugin list. Restart DSH after changing the source.

## Settings

The settings page has two tabs, "Sources" and "Backend". The backend tab covers the RSSHub address, upstream proxy, cache duration, GitHub token and translation service.

The GitHub token is optional: trending still works without it because that source parses the web page. To use one, paste a fine-grained token in the settings page with read-only access to public repositories. The token stays on your machine; do not share it publicly.

The proxy supports HTTP and SOCKS5:

- HTTP: `http://127.0.0.1:7890`, or `http://user:pass@host:port`
- SOCKS5: `socks5://127.0.0.1:7890`, or `socks5://user:pass@host:port`

Localhost addresses always connect directly. "Domestic sources direct" and "fallback to direct on failure" are on by default: mainland sources bypass the proxy, and a failed proxy connection retries directly. Both can be turned off in the settings page.

## Caching

Feed content is cached in the browser, on disk and in memory. It expires after 5 minutes by default, configurable in the settings. On a fetch failure, stale content is shown and marked as such while a background retry runs. If the backend is down, the page renders from the browser cache; with no cache at all, it falls back to a bundled GitHub Trending snapshot.

## License

Personal use license: free use on personal and family devices, and redistribution of unmodified copies is allowed. Commercial use is not permitted. See [LICENSE](LICENSE).

The bundled feed directory comes from third parties; see [CATALOG-ATTRIBUTION.md](CATALOG-ATTRIBUTION.md) for credits and licenses.
