/*
 * pdf.js loader shim — imported on demand by the library view (src/19-*-library-*.js).
 *
 * Why a separate file instead of an inline/blob module: the panel's CSP is `script-src 'self'`,
 * which blocks inline module scripts AND blob: URLs. A real file served from the same origin is
 * allowed, and dynamic import() of it from the classic app.js bundle works in every current browser.
 *
 * The worker URL is derived from this file's own location, so the same shim works both in
 * standalone mode (/static/vendor/) and in DSH plugin mode (/api/pandora-rss-reader/static/vendor/).
 */
import * as pdfjsLib from './pdf.min.mjs';

const vendorBase = new URL('.', import.meta.url).href.replace(/\/$/, '');
pdfjsLib.GlobalWorkerOptions.workerSrc = vendorBase + '/pdf.worker.min.mjs';

window.__PDFJS__ = pdfjsLib;
window.__PDFJS_READY__ = true;

export default pdfjsLib;
