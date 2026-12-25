/*
 * three.js loader shim — imported on demand by the 3D reading view (src/19-library.js).
 *
 * Same reason as pdf-loader.mjs: the panel CSP is `script-src 'self'`, so the library has to be a real
 * same-origin file rather than an inline module or a CDN URL.
 */
import * as THREE from './three.module.min.js';

window.__THREE__ = THREE;

export default THREE;
