'use strict';
/* 浏览器扩展只能用订阅所需的接口；读写配置、文献库等一律拒绝。 */
const EXTENSION_ROUTES = [
  ['GET', 'api/discover'],
  ['GET', 'api/cms/cards'],
  ['GET', 'api/sources'],
  ['POST', 'api/sources']
];

function isExtensionRequest(req) {
  const origin = String(req.headers?.origin || '').trim();
  if (/^(chrome|moz|safari-web)-extension:\/\//.test(origin)) return true;
  /* 扩展发 GET 时常不带 Origin，靠 Fetch Metadata 识别：非页面导航且与任何站点无关。 */
  const mode = req.headers?.['sec-fetch-mode'];
  return !origin && req.headers?.['sec-fetch-site'] === 'none' && !!mode && mode !== 'navigate';
}

function extensionAllowed(req) {
  const pathname = String(req.url || '').split('?')[0];
  const at = pathname.indexOf('/api/');
  if (at < 0) return false;
  const route = pathname.slice(at + 1).replace(/\/+$/, '');
  const method = req.method === 'OPTIONS' ? String(req.headers['access-control-request-method'] || 'GET') : req.method;
  return EXTENSION_ROUTES.some(([m, p]) => m === method && p === route);
}

module.exports = { isExtensionRequest, extensionAllowed };
