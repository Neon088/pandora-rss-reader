// push-gh-api.cjs — 用 gh api (Go TLS) 重建推送本地未推提交
// 用法: node push-gh-api.cjs --dry   (只打印计划)
//       node push-gh-api.cjs         (真正推送)
// 原理: schannel 坏 → git push 不可用; gh CLI 用 Go TLS 能通。
//       逐提交: 上传变更 blob → base_tree 建 tree → 建 commit → 最后 PATCH ref。
//       blob 内容直接取 git 对象字节 (cat-file), 天然规避 CRLF/LF 坑。
const { execFileSync } = require('node:child_process');
const REPO = 'Neon088/pandora-rss-reader';

function gh(args, input) {
  const opts = input !== undefined ? { input } : {};
  const out = execFileSync('gh.exe', ['api', ...args], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, ...opts });
  return out ? JSON.parse(out) : {};
}
function git(args, opts = {}) {
  return execFileSync('git.exe', args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, ...opts });
}
function gitBuf(args) {
  return execFileSync('git.exe', args, { maxBuffer: 64 * 1024 * 1024 });
}

const dry = process.argv.includes('--dry');
const remoteRef = git(['rev-parse', 'origin/main']).trim();
const commits = git(['log', `${remoteRef}..HEAD`, '--reverse', '--format=%H%x00%s%x00%an%x00%ae%x00%aI%x00%cn%x00%ce%x00%cI%x00%B%x00'])
  .split('\x00').filter(s => s.trim() !== '');
// 每条 9 段: sha, subject, an, ae, aI, cn, ce, cI, body
const parsed = [];
for (let i = 0; i + 8 < commits.length; i += 9) parsed.push({
  sha: commits[i], subject: commits[i + 1],
  author: { name: commits[i + 2], email: commits[i + 3], date: commits[i + 4] },
  committer: { name: commits[i + 5], email: commits[i + 6], date: commits[i + 7] },
  message: commits[i + 8],
});

if (!parsed.length) { console.log('没有待推送提交'); process.exit(0); }
console.log(`待推送 ${parsed.length} 个提交，基准远程 ${remoteRef.slice(0, 10)}`);
if (dry) { for (const c of parsed) console.log(`  ${c.sha.slice(0, 8)} ${c.subject}`); process.exit(0); }

let parent = remoteRef;
let remoteHead = null;
for (const c of parsed) {
  // 1. 变更文件 (含状态): ":oldMode newMode oldSha newSha A\tpath"
  const raw = git(['diff-tree', '--no-commit-id', '-r', '-z', c.sha]);
  const parts = raw.split('\0').filter(Boolean);
  const items = [];
  for (let i = 0; i < parts.length; i += 2) {
    const meta = parts[i].split(/\s+/); // [':100644','100644','oldSha','newSha','A']
    const path = parts[i + 1];
    const status = meta[4];
    const newSha = meta[3];
    if (status === 'D') { items.push({ path, sha: null }); continue; }
    // 2. 上传 blob (字节精确, 幂等: 相同内容 GitHub 返回相同 sha)
    const content = gitBuf(['cat-file', 'blob', newSha]).toString('base64');
    const blob = gh(['repos/' + REPO + '/git/blobs', '--input', '-'], JSON.stringify({ content, encoding: 'base64' }));
    if (blob.sha !== newSha) throw new Error(`blob sha 不一致 ${path}: 本地 ${newSha} 远程 ${blob.sha}`);
    items.push({ path, mode: meta[1], type: 'blob', sha: newSha });
  }
  // 3. 建 tree (base_tree = 远程父提交的 tree)
  const parentTree = git(['rev-parse', `${parent}^{tree}`]).trim();
  const tree = gh(['repos/' + REPO + '/git/trees', '--input', '-'], JSON.stringify({ base_tree: parentTree, tree: items }));
  // 4. 建 commit (保留作者/提交者/时间, 争取 sha 与本地一致)
  const commit = gh(['repos/' + REPO + '/git/commits', '--input', '-'], JSON.stringify({
    message: c.message, tree: tree.sha, parents: [parent], author: c.author, committer: c.committer,
  }));
  const same = commit.sha === c.sha ? '(sha 与本地一致)' : `(远程 ${commit.sha.slice(0, 8)})`;
  console.log(`✓ ${c.sha.slice(0, 8)} ${c.subject} ${same}`);
  parent = commit.sha;
  remoteHead = commit.sha;
}

// 5. PATCH ref (非强推: 远程必须是我们的 parent 链)
gh(['repos/' + REPO + '/git/refs/heads/main', '-X', 'PATCH', '-f', `sha=${remoteHead}`]);
console.log(`\n远程 main → ${remoteHead.slice(0, 10)}`);

// 6. 校验: 远程 HEAD tree 应与本地 HEAD tree 一致
const localTree = git(['rev-parse', 'HEAD^{tree}']).trim();
const remoteCommit = gh(['repos/' + REPO + '/git/commits/' + remoteHead]);
if (remoteCommit.tree.sha === localTree) {
  console.log(`内容校验通过: 远程 tree ${localTree.slice(0, 10)} == 本地 HEAD tree`);
  if (remoteHead === git(['rev-parse', 'HEAD']).trim()) {
    git(['update-ref', 'refs/remotes/origin/main', remoteHead]);
    console.log('本地 origin/main 跟踪引用已同步');
  }
} else {
  console.error(`!! tree 不一致: 远程 ${remoteCommit.tree.sha} vs 本地 ${localTree}`);
  process.exit(1);
}
