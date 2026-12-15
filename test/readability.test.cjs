/* eslint-disable no-irregular-whitespace -- real Chinese HTML fixtures contain full-width spaces */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { extractWithReadability, createArticleFetcher } = require('../lib/article.cjs');

const NEWS_HTML = `<!doctype html><html><head><title>测试文章 - 站点</title></head><body>
<nav>首页 新闻 视频 分享到微博</nav>
<div class="share">字体：小 中 大　分享到：微信</div>
<article><h1>测试文章标题</h1>
<p>${'这是一段有意义的正文内容，讲述一件真实发生的事情。'.repeat(6)}</p>
<p>第二段正文包含更多细节与背景信息，帮助读者理解事件的全貌。</p>
<img src="/pic/photo.jpg" alt="配图">
</article>
<footer>责任编辑：某人　新华网 > 时政 > 正文</footer>
</body></html>`;

test('Readability drops nav/footer/share chrome', async () => {
  const out = await extractWithReadability(NEWS_HTML, 'https://news.example.com/a/b.html');
  assert.ok(out, 'should extract');
  assert.ok(out.text.includes('测试文章标题'), 'title/heading present');
  assert.ok(out.text.includes('有意义的正文内容'), 'body present');
  assert.ok(!/首页|分享到|字体|责任编辑|新华网 >/.test(out.text), 'no nav/footer junk');
});

test('Readability HTML is whitelist-clean and images absolute', async () => {
  const out = await extractWithReadability(NEWS_HTML, 'https://news.example.com/a/b.html');
  assert.ok(out.html.includes('<p>'), 'keeps <p>');
  assert.ok(!/<nav|footer|script|onerror|class=/i.test(out.html), 'no chrome/attrs');
  assert.ok(/src="https:\/\/news\.example\.com\/pic\/photo\.jpg"/.test(out.html), 'image url absolute');
});

test('extractor returns null on empty html', async () => {
  assert.equal(await extractWithReadability('', 'https://x.test/'), null);
  assert.equal(await extractWithReadability(null, 'https://x.test/'), null);
});

test('fetchArticleText prefers readability and reports extractor', async () => {
  const fetch = createArticleFetcher({
    requestPublic: async () => NEWS_HTML
  });
  const out = await fetch('https://news.example.com/a/b.html');
  assert.equal(out.extractor, 'readability');
  assert.ok(out.text.includes('有意义的正文内容'));
  assert.ok(!/责任编辑|分享到/.test(out.text));
});

test('fetchArticleText still yields text when content is minimal', async () => {
  const fetch = createArticleFetcher({
    requestPublic: async () => '<html><body><article><p>' + 'short text '.repeat(5) + '</p></article></body></html>'
  });
  const out = await fetch('https://x.test/a');
  assert.ok(out.text.length > 0, 'some extraction must happen');
  assert.ok(['readability', 'regex'].includes(out.extractor));
});

test('fetchArticleText reports no-body for JS-only pages', async () => {
  const fetch = createArticleFetcher({
    requestPublic: async () => '<html><body><div id="app"></div><script>window.x=1</script></body></html>'
  });
  const out = await fetch('https://x.test/a');
  assert.ok(out.message && /未提供可提取的正文/.test(out.message));
  assert.equal(out.text, '');
});
