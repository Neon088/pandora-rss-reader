# Pandora RSS Reader

> **A self-hosted RSS reader that ships with a 39,000-feed directory, syncs to your phone over the Fever API, and renders Chinese news sites that other readers turn into mojibake.**

One command, no database, no account, no telemetry. Runs as a plain Node web service — or as a panel inside [DeepSeek Harness](https://github.com/Neon088) with an agent tool attached.

[![Node](https://img.shields.io/badge/node-%3E%3D20-brightgreen)](https://nodejs.org)
[![License](https://img.shields.io/badge/license-personal%20use-blue)](LICENSE)
[![Tests](https://img.shields.io/badge/tests-82%20passing-brightgreen)](test/)

---

## Screenshots

| Reading view | Feed directory (39k feeds, searchable) |
|---|---|
| ![Reading view](docs/screenshots/reading-view.png) | ![Feed catalog](docs/screenshots/feed-catalog.png) |

| Scene presets (one-click themed bundles) | Dark theme |
|---|---|
| ![Scene presets](docs/screenshots/scene-presets.png) | ![Dark theme](docs/screenshots/dark-theme.png) |

*All screenshots are real captures of this app, not mockups.*

---

## Why this one

Most self-hosted readers ask you to hunt for feed URLs. This one ships with the hunt already done, and fixes the things that usually break.

- **A 39,000-feed directory built in.** 38,885 public feeds across 62 categories (2,497 of them Chinese), searchable offline with typo tolerance — no RSSHub or catalogue service required to get started.
- **8 scene presets.** China news, world news, finance, tech, AI, science, humanities, lifestyle — each expands to a curated set you can subscribe to in one click.
- **Your phone can talk to it.** Fever API compatible, so Reeder, NetNewsWire, FeedMe and friends connect to your own server instead of a hosted account.
- **Chinese news sites actually render.** Responses are decoded by their real charset (GBK/GB2312 included) and extracted with Mozilla Readability, so no more rows of `□` and no leftover navigation bars in the article body.
- **Sites behind a broken proxy still load.** Mainland sources bypass the proxy, and a failed proxy connection automatically retries directly.
- **Nothing leaves your machine.** Recommendations run entirely in the browser; reading history is never uploaded.

---

## Quick start

```bash
git clone https://github.com/Neon088/pandora-rss-reader.git
cd pandora-rss-reader
npm install
node server.cjs
```

Open **http://127.0.0.1:8790/**.

On Windows you can also just double-click `start.cmd`.

Requires **Node.js 20+**. Runtime state lives in `~/.pandora-rss-reader/` (or `data/` when run from the folder) — plain JSON files, no database to install, nothing to migrate.

---

## What it does

### Built-in source types (the author's own scrapers)

- **GitHub Trending** — parses GitHub's trending page directly (daily / weekly / per-language), no token needed; falls back to a bundled snapshot if the page layout changes.
- **HelloGitHub monthly issues / open-source picks** — talks to hellogithub.com and its official API directly, with project screenshots, bilingual descriptions and author avatars; falls back to a bundled issue snapshot when the site is unreachable.
- **GitHub entries render the README** — markdown, images, tables and code blocks included, with language variants readable in place.

### Reading

- **Full-text extraction** — summary-only feeds are fetched from the source and cleaned with Readability (navigation, footers and share bars removed).
- **Three-level cache with offline fallback** — browser → disk → memory; stale data is served while a background refresh runs.
- **Translating** — OpenAI-compatible, Anthropic-compatible, Baidu, DeepL and Google Cloud Translation; translations are cached locally per article and language.
- **Reading view** — three resizable panes, focus mode, outline panel, per-item browsing, adjustable font size / line height / measure, light and dark themes, keyboard navigation.
- **Folders and drag-to-reorder** — group subscriptions into named folders, drag items between them, rename inline.

### Sources you bring

- **Any RSS 2.0 / Atom feed** — plus **RSSHub routes**, if you run RSSHub locally.
- **A 39,000-feed directory** — 38,885 public feeds across 62 categories (2,497 of them Chinese), searchable offline with typo tolerance, plus 8 one-click scene presets.
- **OPML import/export** — standard OPML 2.0, categories preserved.

### Finding things

![Source settings, OPML buttons and site discovery](docs/screenshots/settings-sources.png)

- **Feed discovery** — point it at any site; it reads `<link rel="alternate">` and probes the usual paths.
- **JSON-LD cards** — sites with no RSS at all are still readable through their structured data.
- **Browser extension** — right-click any page (or use the toolbar button) to subscribe the site you're on.

### Connecting your phone

Set a Fever password in **⚙ → 后端**, then in Reeder / NetNewsWire / FeedMe add a **Fever** account:

| Field | Value |
|---|---|
| Server | `http://<your-host>:8790/fever` |
| Email | anything (e.g. `local`) |
| Password | the Fever password you set |

---

## As a DeepSeek Harness plugin (optional)

The reader also runs inside DSH as a side panel, with an `rss_reader` agent tool that shares the same subscriptions, bookmarks and read state with the panel.

Add it to your DSH profile's `package.json`:

```json
"pandora-rss-reader": "link:/absolute/path/to/pandora-rss-reader"
```

and enable `pandora-rss-reader` in the plugin list.

---

## Design notes

- **No database.** State is JSON on disk; the feed directory and the search index are built in memory at startup (~120 ms).
- **SSRF-guarded.** Every user-supplied URL is resolved locally, checked against private ranges, pinned to the validated address, and re-checked on each redirect.
- **Secrets stay out of Git.** Config, sources and reading state live in the data directory and are gitignored.
- **Single template, two run modes.** The standalone server and the DSH plugin share one frontend and one backend; the plugin just mounts them on the host's web server.
- **Honest failures.** A feed that cannot be fetched says so instead of showing an empty page.

---

## Development

```bash
npm test          # 82 unit tests
npm run test:http # integration tests (needs a running server)
npm run lint
npm run build     # rebuild public/index.html from frontend-template.html
npm run audit     # self-check: id wiring, vendor integrity, lockfile coverage
```

The frontend is a template plus a stylesheet: edit `frontend-template.html` and `frontend.css`, then run `npm run build`.

The panel script is split by responsibility into `src/*.js` (numbered sections of one shared scope).
`public/app.js` is generated from them — never edit it by hand; edit the matching file under `src/` and run `npm run build`.

---

## License

Personal use, including installation on your own devices and non-commercial deployment. Commercial use is not permitted. See [LICENSE](LICENSE).

The bundled feed directory is assembled from third-party catalogues under CC0 / MIT / CC-BY terms — see [CATALOG-ATTRIBUTION.md](CATALOG-ATTRIBUTION.md) for per-source credits.

**[中文文档](README.zh-CN.md)**
