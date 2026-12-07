'use strict';
// Regression checks for the shared item key, source-qualified state, and RSS upstream guard.
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rss-reader-test-'));
fs.writeFileSync(path.join(dataDir, 'sources.json'), JSON.stringify([
  { id: 'feed-a', name: 'Feed A', type: 'rss', url: 'https://example.com/a.xml' },
  { id: 'feed-b', name: 'Feed B', type: 'rss', url: 'https://example.com/b.xml' }
]));
fs.writeFileSync(path.join(dataDir, 'config.json'), JSON.stringify({ rsshubBase: 'http://127.0.0.1:1200' }));
process.env.DSH_RSS_READER_DATA_DIR = dataDir;
const reader = require(path.join(__dirname, 'server.cjs'));

// 1. Same raw id in two sources must produce two different state keys.
const keyA = reader.getItemStateKey('feed-a', { id: 'shared-id' });
const keyB = reader.getItemStateKey('feed-b', { id: 'shared-id' });
assert.notStrictEqual(keyA, keyB);
assert.ok(keyA.startsWith('v2:'));

// 2. URL and title are fallbacks, and empty items have no key.
assert.strictEqual(reader.getItemStateKey('feed-a', { url: 'https://x.test/1' }), 'v2:' + JSON.stringify(['feed-a', 'https://x.test/1']));
assert.strictEqual(reader.getItemStateKey('feed-a', { title: 'Untitled source item' }), 'v2:' + JSON.stringify(['feed-a', 'Untitled source item']));
assert.strictEqual(reader.getItemStateKey('feed-a', {}), '');
// Oversized raw ids must stay within the 2048 cap AND remain valid, source-scoped JSON so the
// state can still be attributed/pruned (previously a mid-JSON slice broke readKeySource).
const longKeyA = reader.getItemStateKey('feed-a', { id: 'x'.repeat(3000) });
const longKeyB = reader.getItemStateKey('feed-a', { id: 'y'.repeat(3000) });
assert.ok(longKeyA.length <= 2048, 'oversized key must be capped');
const parsedLong = JSON.parse(longKeyA.slice(3));
assert.strictEqual(parsedLong[0], 'feed-a', 'oversized key must stay source-scoped');
assert.notStrictEqual(longKeyA, longKeyB, 'distinct long ids must not collide');

// 3. Marking read for one source leaves the other source untouched.
reader.markItemState('read', keyA, true);
let state = reader.getReadingState();
assert.ok(state.read.includes(keyA));
assert.ok(!state.read.includes(keyB));
reader.markItemState('read', keyA, false);
state = reader.getReadingState();
assert.ok(!state.read.includes(keyA));

// 4. removeSource must drop only that source.
assert.strictEqual(reader.removeSource('feed-a'), true);
assert.deepStrictEqual(reader.listSources().map((s) => s.id), ['feed-b']);

// 5. Loopback / private RSS targets are rejected; RSSHub on loopback is still reachable.
const http = require('http');
const net = require('net');
const local = http.createServer((_req, res) => res.end('<rss><channel><item><title>local</title><link>https://local.test/1</link></item></channel></rss>'));
// The same local server doubles as an HTTP proxy that supports CONNECT (tunnelled back to itself).
const connectTargets = [];
local.on('connect', (req, clientSocket, head) => {
  connectTargets.push(req.url);
  const upstream = net.connect(local.address().port, '127.0.0.1', () => {
    clientSocket.write('HTTP/1.1 200 Connection Established\r\n\r\n');
    if (head && head.length) upstream.write(head);
    clientSocket.pipe(upstream).pipe(clientSocket);
  });
  upstream.on('error', () => clientSocket.destroy());
  clientSocket.on('error', () => upstream.destroy());
});
local.listen(0, '127.0.0.1', async () => {
  const port = local.address().port;
  const isolatedDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rss-reader-test-local-'));
  try {
    fs.writeFileSync(path.join(isolatedDir, 'sources.json'), JSON.stringify([
      { id: 'feed-hub', name: 'Local Hub', type: 'rsshub', path: '/local' },
      { id: 'feed-hub2', name: 'Local Hub 2', type: 'rsshub', path: '/local' },
      { id: 'feed-rss', name: 'Local RSS', type: 'rss', url: 'http://127.0.0.1:' + port + '/feed.xml' }
    ]));
    fs.writeFileSync(path.join(isolatedDir, 'config.json'), JSON.stringify({ rsshubBase: 'http://127.0.0.1:' + port }));
    process.env.DSH_RSS_READER_DATA_DIR = isolatedDir;
    delete require.cache[path.join(__dirname, 'server.cjs')];
    let localReader = require(path.join(__dirname, 'server.cjs'));

    // Private targets are rejected at add time (no fetch needed, so no RSSHub exemption applies).
    await assert.rejects(localReader.addSource({ name: 'bad', type: 'rss', url: 'http://127.0.0.1:1/x.xml' }), /本机|内网/);
    // Documentation/TEST-NET ranges must also be refused (TEST-NET-1 192.0.2.0/24).
    await assert.rejects(localReader.addSource({ name: 'doc', type: 'rss', url: 'http://192.0.2.5/x.xml' }), /本机|内网/);

    // With a *public* RSSHub base there is no exemption at all: a loopback RSS source must be refused.
    fs.writeFileSync(path.join(isolatedDir, 'config.json'), JSON.stringify({ rsshubBase: 'https://rsshub.example.com' }));
    process.env.DSH_RSS_READER_DATA_DIR = isolatedDir;
    delete require.cache[path.join(__dirname, 'server.cjs')];
    localReader = require(path.join(__dirname, 'server.cjs'));
    await assert.rejects(localReader.loadFeed('feed-rss', true), /本机|内网|标准端口|禁用|拒绝/);

    // With a local RSSHub base, only the configured RSSHub route itself may reach loopback.
    fs.writeFileSync(path.join(isolatedDir, 'config.json'), JSON.stringify({ rsshubBase: 'http://127.0.0.1:' + port }));
    process.env.DSH_RSS_READER_DATA_DIR = isolatedDir;
    delete require.cache[path.join(__dirname, 'server.cjs')];
    localReader = require(path.join(__dirname, 'server.cjs'));

    // RSSHub on a local base is allowed to reach loopback: that is the whole point of the option.
    const hub = await localReader.loadFeed('feed-hub', true);
    assert.strictEqual(hub.items.length, 1);
    assert.strictEqual(hub.items[0].itemKey, localReader.getItemStateKey('feed-hub', hub.items[0]));

    // A configured local HTTP proxy must not be bypassed, and for a user-supplied (public) feed it must
    // be handed the locally validated IP (CONNECT ip:80), never the host name for it to resolve itself.
    fs.writeFileSync(path.join(isolatedDir, 'config.json'), JSON.stringify({ rsshubBase: 'http://127.0.0.1:' + port, upstreamProxy: 'http://127.0.0.1:' + port }));
    fs.writeFileSync(path.join(isolatedDir, 'sources.json'), JSON.stringify([
      { id: 'feed-hub', name: 'Local Hub', type: 'rsshub', path: '/local' },
      { id: 'feed-rss', name: 'Local RSS', type: 'rss', url: 'http://127.0.0.1:' + port + '/feed.xml' },
      { id: 'feed-proxied', name: 'Proxied RSS', type: 'rss', url: 'http://example.com/feed.xml' }
    ]));
    process.env.DSH_RSS_READER_DATA_DIR = isolatedDir;
    delete require.cache[path.join(__dirname, 'server.cjs')];
    localReader = require(path.join(__dirname, 'server.cjs'));
    const proxied = await localReader.loadFeed('feed-proxied', true);
    assert.strictEqual(proxied.items.length, 1);
    assert.strictEqual(proxied.items[0].title, 'local');
    assert.strictEqual(connectTargets.length, 1, 'public HTTP feed must be tunnelled through the proxy');
    assert.ok(/^(\d+\.\d+\.\d+\.\d+|\[[0-9a-f:]+\]):80$/i.test(connectTargets[0]), 'proxy must receive the validated IP, got ' + connectTargets[0]);
    console.log('HTTP proxy request routing ok');

    // Background retry is no longer suppressed in plugin mode, and disposal is exposed.
    const src = fs.readFileSync(path.join(__dirname, 'lib', 'sources.cjs'), 'utf8');
    assert.ok(!/if \(PLUGIN_MODE \|\| bgPending\.has\(src\.id\)\) return;/.test(src), 'plugin mode must not suppress background refresh');
    assert.ok(/const bgTimers = new Set\(\)/.test(src));
    assert.strictEqual(typeof localReader.cancelBackgroundRefreshes, 'function');
    localReader.cancelBackgroundRefreshes();

    console.log('loopback RSS target rejected, loopback RSSHub allowed, background retry enabled');

    // Renaming a source keeps its id and only rewrites the name; unknown ids return null.
    const renamed = localReader.updateSource({ id: 'feed-hub', name: '改名后的源' });
    assert.strictEqual(renamed.id, 'feed-hub');
    assert.strictEqual(renamed.name, '改名后的源');
    assert.strictEqual(localReader.listSources().find((s) => s.id === 'feed-hub').name, '改名后的源');
    assert.strictEqual(localReader.updateSource({ id: 'missing', name: 'x' }), null);
    assert.throws(() => localReader.updateSource({ id: 'feed-hub', type: 'rss' }), /不支持修改订阅类型/);
    // Editing a source URL must apply the same public-target rule as adding one: no loopback /
    // RFC1918 target may be introduced through the update path.
    assert.throws(() => localReader.updateSource({ id: 'feed-hub', url: 'http://127.0.0.1:9/feed.xml' }), /本机|内网/);
    assert.throws(() => localReader.updateSource({ id: 'feed-hub', url: 'http://10.0.0.5/feed.xml' }), /本机|内网/);
    const publicUpdate = localReader.updateSource({ id: 'feed-hub', url: 'https://example.com/feed.xml' });
    assert.strictEqual(publicUpdate.url, 'https://example.com/feed.xml');
    console.log('rename source ok (public URL update allowed, private URL rejected)');

    // refreshSourceNow performs a real upstream fetch (not just a cache drop).
    const refresher = await localReader.refreshSourceNow('feed-hub');
    assert.ok(Array.isArray(refresher.items) && refresher.items.length === 1);
    await assert.rejects(localReader.refreshSourceNow('nope'), /订阅源不存在/);
    console.log('refreshSourceNow fetches upstream ok');

    // Batching guard: the API refuses oversized batches explicitly instead of silently truncating.
    const tooMany = Array.from({ length: 5001 }, (_, i) => 'k' + i);
    assert.throws(() => localReader.markItemsState('read', tooMany, true), /最多更新 5000/);
    console.log('batch guard ok');

    // Reading-state pruning on source removal must only drop that source's keys.
    localReader.markItemState('read', localReader.getItemStateKey('feed-rss', { id: 'r1' }), true);
    localReader.markItemState('read', localReader.getItemStateKey('feed-hub', { id: 'h1' }), true);
    assert.strictEqual(localReader.removeSource('feed-rss'), true);
    const after = localReader.getReadingState();
    const r1Key = localReader.getItemStateKey('feed-rss', { id: 'r1' });
    const h1Key = localReader.getItemStateKey('feed-hub', { id: 'h1' });
    assert.ok(!after.read.includes(r1Key), 'removed source keys must be pruned');
    assert.ok(after.read.includes(h1Key), 'other source keys must stay');
    console.log('reading-state pruning ok');

    // Cap eviction must prefer the incoming source's own old keys over other sources' history.
    const capReaderDir = (() => {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rss-reader-test-cap-'));
      const hot = Array.from({ length: 49990 }, (_, i) => 'v2:' + JSON.stringify(['hot-feed', 'old' + i]));
      const other = Array.from({ length: 10 }, (_, i) => 'v2:' + JSON.stringify(['other-feed', 'keep' + i]));
      fs.writeFileSync(path.join(dir, 'reading-state.json'), JSON.stringify({ initialized: true, read: hot.concat(other), starred: [] }));
      fs.writeFileSync(path.join(dir, 'sources.json'), JSON.stringify([]));
      return dir;
    })();
    process.env.DSH_RSS_READER_DATA_DIR = capReaderDir;
    delete require.cache[path.join(__dirname, 'server.cjs')];
    const capReader = require(path.join(__dirname, 'server.cjs'));
    const v4List = capReader.addressesForLookup([{ address: '8.8.8.8', family: 4 }], { all: true });
    assert.deepStrictEqual(v4List, [{ address: '8.8.8.8', family: 4 }]);
    const v4 = capReader.addressesForLookup([{ address: '8.8.8.8', family: 4 }], {});
    assert.deepStrictEqual(v4, { address: '8.8.8.8', family: 4 });
    const lookup = capReader.pinPublicLookup([{ address: '8.8.8.8', family: 4 }]);
    await new Promise((resolve, reject) => lookup('example.com', { all: true }, (err, value) => err ? reject(err) : (assert.deepStrictEqual(value, [{ address: '8.8.8.8', family: 4 }]), resolve())));
    await new Promise((resolve, reject) => lookup('example.com', {}, (err, address, family) => err ? reject(err) : (assert.strictEqual(address, '8.8.8.8'), assert.strictEqual(family, 4), resolve())));
    const fresh = Array.from({ length: 20 }, (_, i) => 'v2:' + JSON.stringify(['hot-feed', 'new' + i]));
    capReader.markItemsState('read', fresh, true);
    const capped = capReader.getReadingState().read;
    assert.ok(capped.length <= 50000, 'cap must hold, got ' + capped.length);
    assert.ok(fresh.every((key) => capped.includes(key)), 'incoming keys must survive');
    assert.ok(capped.filter((key) => key.includes('other-feed')).length === 10, 'other source history must survive');
    fs.rmSync(capReaderDir, { recursive: true, force: true });
    console.log('reading-state cap eviction ok');

    // Hacker News RSS contains only a Comments stub, not the article body.
    const parseFeed = require(path.join(__dirname, 'lib', 'parse-feed.cjs'));
    const hn = await parseFeed('<rss><channel><item><title>Attention Costs $100k</title><link>https://example.test/story</link><comments>https://news.ycombinator.com/item?id=12345</comments><description><![CDATA[<a href="https://news.ycombinator.com/item?id=12345">Comments</a>]]></description><pubDate>Fri, 05 Dec 2025 12:00:00 GMT</pubDate></item></channel></rss>');
    assert.strictEqual(hn.length, 1);
    assert.strictEqual(hn[0].title, 'Attention Costs $100k');
    assert.strictEqual(hn[0].desc, '', 'Comments link must not be shown as article summary');
    assert.strictEqual(hn[0].commentsUrl, 'https://news.ycombinator.com/item?id=12345');
    const normalizedHn = localReader.normalizeHackerNewsItem(hn[0], { id: 12345, url: 'https://example.test/story', by: 'writer', score: 42, descendants: 7 });
    assert.strictEqual(normalizedHn.storyId, '12345');
    assert.strictEqual(normalizedHn.url, 'https://example.test/story');
    assert.strictEqual(normalizedHn.discussionUrl, 'https://news.ycombinator.com/item?id=12345');
    assert.strictEqual(normalizedHn.score, 42);
    const articleText = localReader.extractArticleText('<html><nav>menu</nav><article><h1>Headline</h1><p>' + 'A useful article paragraph. '.repeat(20) + '</p></article><footer>footer</footer></html>');
    assert.ok(articleText.includes('Headline') && articleText.length > 80);
    assert.ok(!articleText.includes('menu') && !articleText.includes('footer'));

    // Rich extraction keeps paragraphs, headings, lists and images, and strips unsafe markup.
    const rich = localReader.extractArticleHtml(
      '<html><body><nav>menu</nav><article><h1>Headline</h1><p>Text with <a href="/link">a link</a> and <img src="./images/pic.png" alt="pic"> inline.</p><ul><li>one</li><li>two</li></ul><script>evil()</script><p onmouseover="x()">Second.</p></article><footer>foot</footer></body></html>',
      'https://example.test/page/'
    );
    assert.ok(rich.includes('<h1>Headline</h1>'), 'heading kept');
    assert.ok(rich.includes('<p>') && rich.includes('</p>'), 'paragraphs kept and closed');
    assert.ok(rich.includes('<ul><li>one</li><li>two</li></ul>'), 'list items nested');
    assert.ok(rich.includes('https://example.test/page/images/pic.png'), 'image URL resolved to absolute');
    assert.ok(rich.includes('https://example.test/link'), 'link URL resolved to absolute');
    assert.ok(!/script/i.test(rich), 'script removed');
    assert.ok(!rich.includes('onmouseover'), 'event handlers removed');
    assert.ok(!rich.includes('menu') && !rich.includes('foot'), 'nav/footer removed');
    assert.ok(localReader.extractArticleHtml('<article><p>Hello <strong>world</strong> text.</p></article>', 'https://x.test/').includes('Hello <strong>world</strong> text.'), 'inline spacing preserved');
    console.log('Hacker News comments stub, story metadata and rich article extraction ok');

    // The frontend must also suppress a stale "Comments" payload coming from an old cache.
    const appSource = fs.readFileSync(path.join(__dirname, 'public', 'app.js'), 'utf8');
    assert.ok(/function itemDesc\(it\)/.test(appSource), 'frontend itemDesc helper missing');
    assert.ok(/FEED_CACHE_V=3/.test(appSource), 'feed cache version must be bumped to drop old payloads');
    const itemDesc = new Function('return ' + (appSource.match(/function itemDesc\(it\)\{[\s\S]*?\n\}/) || [''])[0])();
    assert.strictEqual(itemDesc({ desc: 'Comments' }), '');
    assert.strictEqual(itemDesc({ desc: 'Comments', title: 'x' }), '');
    assert.strictEqual(itemDesc({ desc: 'real summary' }), 'real summary');
    assert.strictEqual(itemDesc({}), '');
    console.log('frontend comments filter ok');
  } finally {
    local.close();
    fs.rmSync(isolatedDir, { recursive: true, force: true });
    fs.rmSync(dataDir, { recursive: true, force: true });
    console.log('rss-reader regression checks passed');
  }
});
