'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const { extractAlternateLinks, looksLikeFeed, discoverFeeds } = require('../lib/feed-discovery.cjs');

test('extractAlternateLinks finds rss/atom link tags', () => {
  const html = `<html><head>
  <link rel="alternate" type="application/rss+xml" title="RSS" href="/feed.xml">
  <link rel="alternate" type="application/atom+xml" href="https://cdn.example.com/atom">
  <link rel="stylesheet" href="/style.css">
  </head></html>`;
  const out = extractAlternateLinks(html, 'https://example.com/blog/');
  assert.equal(out.length, 2);
  assert.equal(out[0].url, 'https://example.com/feed.xml');
  assert.equal(out[0].title, 'RSS');
  assert.equal(out[1].url, 'https://cdn.example.com/atom');
});

test('looksLikeFeed distinguishes feeds from html', () => {
  assert.equal(looksLikeFeed('<?xml version="1.0"?><rss version="2.0"><channel></channel></rss>'), true);
  assert.equal(looksLikeFeed('<feed xmlns="http://www.w3.org/2005/Atom">'), true);
  assert.equal(looksLikeFeed('<!doctype html><html><body>hello'), false);
  assert.equal(looksLikeFeed(''), false);
});

test('discoverFeeds end-to-end with a local site', async () => {
  const server = http.createServer((req, res) => {
    if (req.url === '/') {
      res.writeHead(200, { 'Content-Type': 'text/html' });
      res.end('<html><head><link rel="alternate" type="application/rss+xml" title="本地源" href="/feed.xml"></head></html>');
    } else if (req.url === '/feed.xml') {
      res.writeHead(200, { 'Content-Type': 'application/rss+xml' });
      res.end('<?xml version="1.0"?><rss version="2.0"><channel><title>本地源</title></channel></rss>');
    } else {
      res.writeHead(404); res.end();
    }
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;
  try {
    const req = async (url) => {
      const res = await fetch(url);
      if (!res.ok) throw new Error('HTTP ' + res.status);
      return res.text();
    };
    const result = await discoverFeeds('http://127.0.0.1:' + port + '/', req, { timeout: 3000 });
    assert.ok(result.feeds.some((f) => /feed\.xml/.test(f.url)), 'discovers the alternate link');
  } finally {
    server.close();
  }
});

test('discoverFeeds rejects bad urls', async () => {
  await assert.rejects(() => discoverFeeds('not-a-url', async () => ''), /有效的网址/);
  await assert.rejects(() => discoverFeeds('ftp://example.com', async () => ''), /HTTP\/HTTPS/);
});
