'use strict';
const { DOMParser } = require('linkedom');
const xml = '<?xml version="1.0"?><opml version="2.0"><head><title>x</title></head><body><outline text="cat"><outline xmlUrl="https://a.test/feed"/></outline></body></opml>';
for (const mime of ['text/xml', 'application/xml', 'text/html']) {
  const doc = new DOMParser().parseFromString(xml, mime);
  const body = doc.querySelector('body');
  console.log(mime, '| root:', doc.documentElement && doc.documentElement.tagName,
    '| all outlines:', doc.querySelectorAll('outline').length,
    '| body children:', body && body.children && body.children.length,
    '| parsererror:', !!doc.querySelector('parsererror'));
}
