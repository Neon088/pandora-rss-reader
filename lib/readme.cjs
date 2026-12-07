'use strict';
/* GitHub README lookup (raw.githubusercontent.com) with a 30 minute in-memory cache. */
function isGithubSegment(value) {
  const text = String(value ?? '').trim();
  return text.length > 0 && text.length <= 100 && Array.from(text).every((char) => /[A-Za-z0-9._-]/.test(char));
}
/* A README link may point at a file in a subdirectory (docs/USAGE.md), which
   isGithubSegment rejects because it forbids '/'. Validate the path segment-wise
   instead: every segment must be a safe name, and traversal / absolute paths /
   control characters / query / fragment are rejected. The value is only ever
   interpolated into a raw.githubusercontent.com URL, never into a local path,
   but the segment rule keeps the URL unambiguous and blocks traversal. */
function isGithubRepoPath(value) {
  const text = String(value ?? '').trim();
  if (!text || text.length > 200) return false;
  if (text.startsWith('/') || text.includes('\\')) return false;
  if (/[\u0000-\u001f\u007f]/.test(text)) return false;
  if (text.includes('?') || text.includes('#')) return false;
  const segments = text.split('/');
  if (segments.some((s) => s === '' || s === '.' || s === '..')) return false;
  return segments.every((s) => /^[A-Za-z0-9._-]+$/.test(s));
}

function createReadmeService({ config, requestOnce }) {
  /* ---------------- README ---------------- */
  const readmeCache = new Map();
  async function fetchReadme(owner, repo, requestedFile) {
    const file = String(requestedFile || '').trim();
    const key = (owner + '/' + repo + '/' + file).toLowerCase();
    const hit = readmeCache.get(key);
    if (hit && Date.now() - hit.ts < 30 * 60 * 1000) return hit.data;
    const heads = [];
    const apiHeaders = { 'Accept': 'application/vnd.github+json' };
    if (config.githubToken) apiHeaders.Authorization = 'Bearer ' + config.githubToken;
    // 1) ask the API which default branch it is; anonymous calls are rate limited,
    //    so a failure here is normal and we just fall through to the guesses.
    try {
      const txt = await requestOnce('https://api.github.com/repos/' + owner + '/' + repo,
        { headers: apiHeaders, timeout: 6000 });
      const j = JSON.parse(txt);
      if (j && j.default_branch) heads.push(j.default_branch);
    } catch (e) {}
    // `master` first: it is still the default for many older repositories.
    heads.push('master', 'main');
    const names = file ? [file] : ['README.md', 'readme.md', 'README.markdown', 'README.rst', 'README.txt', 'README'];
    for (const br of [...new Set(heads)]) {
      for (const n of names) {
        try {
          // 16 s: large READMEs (100 KB+) are slow over some links.
          const md = await requestOnce('https://raw.githubusercontent.com/' + owner + '/' + repo + '/' + br + '/' + n,
            { timeout: 16000 });
          if (md && md.trim()) {
            // A .rst / plain text README is shown as preformatted text, not markdown.
            const isMd = /\.(md|markdown)$/i.test(n);
            const data = { owner, repo, branch: br, file: n, markdown: isMd, text: md.slice(0, 400000) };
            readmeCache.set(key, { ts: Date.now(), data });
            return data;
          }
        } catch (e) {}
      }
    }
    throw Object.assign(new Error('未找到该项目的 README'), { status: 404 });
  }
  async function loadReaderReadme(owner, repo, file) {
    if (!isGithubSegment(owner) || !isGithubSegment(repo)) throw Object.assign(new Error('bad owner/repo'), { status: 400 });
    if (file && !isGithubRepoPath(file)) throw Object.assign(new Error('bad file'), { status: 400 });
    return fetchReadme(owner, repo, file);
  }
  return { fetchReadme, loadReaderReadme, clear: () => readmeCache.clear() };
}

module.exports = { createReadmeService, isGithubSegment, isGithubRepoPath };
