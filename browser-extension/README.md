# Pandora RSS Subscribe - Browser Extension

One-click subscribe to RSS feeds and JSON-LD cards from any website into Pandora RSS Reader.

## Features

- **Context menu**: Right-click any page → "订阅此站 (Pandora RSS)"
- **Toolbar button**: Click the extension icon to subscribe the current tab
- **Floating button**: Pages with detectable RSS/JSON-LD show a 📡 订阅 button in the bottom-right corner
- **Smart detection**: Tries feed discovery first (`/api/discover`), falls back to JSON-LD card extraction (`/api/cms/cards`)

## Installation

### Chrome / Edge

1. Open `chrome://extensions/` (or `edge://extensions/`)
2. Enable "Developer mode" (toggle in top-right)
3. Click "Load unpacked"
4. Select this `browser-extension` folder
5. The extension icon appears in your toolbar

### Firefox

1. Open `about:debugging#/runtime/this-firefox`
2. Click "Load Temporary Add-on"
3. Select `manifest.json` from this folder
4. Note: Firefox requires re-loading after each restart for temporary add-ons

## Usage

1. Make sure Pandora RSS Reader is running at `http://127.0.0.1:8790`
2. Browse to any website
3. Use one of three methods:
   - Right-click → "订阅此站 (Pandora RSS)"
   - Click the toolbar icon
   - Click the floating 📡 订阅 button (if present)
4. A notification shows what was found; open Pandora RSS settings to complete subscription

## Configuration

The extension connects to `http://127.0.0.1:8790` by default. To change this, edit `background.js`:

```javascript
const PANDORA_BASE = 'http://your-server:port';
```

## Files

- `manifest.json` — Extension manifest (V3)
- `background.js` — Service worker handling context menus and API calls
- `content.js` — Content script injecting the floating subscribe button
- `icon*.png` — Toolbar icons (16/48/128 px)
- `generate-icons.cjs` — Script to regenerate icons (development only)

## License

Same as Pandora RSS Reader (see parent directory LICENSE).
