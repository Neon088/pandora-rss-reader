'use strict';
/*
 * 全库检索（Library search）— a small in-memory inverted index over the imported documents.
 *
 * This is the retrieval half of "跨整个文献库提问": the AI Q&A handler asks this module for the
 * passages that best match a question, then feeds them to the chat model with their document id and
 * block id so the answer can cite a source and the reader can jump straight to that paragraph.
 *
 * Tokenisation follows the approach EasyRead uses (and Hypothesis-style lexical search generally):
 *   - Latin words are lower-cased tokens, filtered against a small stop-word list;
 *   - CJK runs are split into overlapping 2-character shingles, which gives decent Chinese recall
 *     without needing a segmenter or a dictionary;
 * Scoring is a simplified BM25 (length-normalised term frequency with an IDF weight), which is
 * plenty for a personal library of a few hundred documents and costs no dependencies.
 */
const CJK = /[\u3400-\u9fff\u3040-\u30ff]/;
const WORDS = /[A-Za-z0-9]+(?:[-'][A-Za-z0-9]+)*/g;

const STOP_WORDS = new Set((
  'a an the and or but if then than that this these those is are was were be been being do does did ' +
  'of in on at by for with about into over after before between within without to from up down out off ' +
  'as so yet nor not no nor too very can could should would will shall may might must each all any both ' +
  'some such only own same than too just also how what when where which who whom why i me my we our you ' +
  'your he him his she her it its they them their what this that there here'
).split(' '));

/* Terms from one text: Latin words plus CJK bigrams. */
function terms(text) {
  const value = String(text ?? '').toLowerCase();
  const out = [];
  for (const match of value.matchAll(WORDS)) {
    const word = match[0];
    if (!STOP_WORDS.has(word)) out.push(word);
  }
  /* CJK shingles: slide a 2-character window over contiguous CJK runs. */
  const cjkRuns = value.match(new RegExp(CJK.source + '+', 'g')) || [];
  for (const run of cjkRuns) {
    if (run.length === 1) { out.push(run); continue; }
    for (let i = 0; i + 2 <= run.length; i += 1) out.push(run.slice(i, i + 2));
  }
  return out;
}

/* Split a document into ~900-character passages so a long block can still be cited precisely. */
function passagesOf(doc) {
  const rows = [];
  const blocks = Array.isArray(doc.blocks) ? doc.blocks : [];
  for (const block of blocks) {
    const text = String(block.text ?? '').trim();
    if (!text) continue;
    for (let start = 0; start < text.length; start += 900) {
      const excerpt = text.slice(start, start + 900).trim();
      if (!excerpt) continue;
      rows.push({
        docId: doc.id,
        title: doc.title || '',
        blockId: block.id,
        page: block.page ?? null,
        text: excerpt,
        words: terms(excerpt)
      });
    }
  }
  return rows;
}

function createLibrarySearch({ library }) {
  /* Cache keyed by document id + block count: rebuilding on every keystroke would be wasteful, and
     documents only change on import / re-import. */
  const cache = new Map();

  function snapshot() {
    const docs = library.listDocs();
    const rows = [];
    for (const meta of docs) {
      const doc = library.getDoc(meta.id);
      if (!doc) continue;
      const signature = (doc.blocks?.length ?? 0) + ':' + (doc.importedAt ?? 0) + ':' + (doc.contentRevision ?? 0);
      const hit = cache.get(meta.id);
      if (hit && hit.signature === signature) { rows.push(...hit.rows); continue; }
      const built = passagesOf(doc);
      cache.set(meta.id, { signature, rows: built });
      rows.push(...built);
    }
    /* Drop cache entries for removed documents. */
    const live = new Set(docs.map((d) => d.id));
    for (const key of Array.from(cache.keys())) if (!live.has(key)) cache.delete(key);
    return rows;
  }

  function invalidate() { cache.clear(); }

  /* Simplified BM25: score every passage, then spread the results across documents so the model sees
     several sources rather than eight paragraphs from one paper. */
  function rank(query, options = {}) {
    const limit = Math.min(Math.max(Number(options.limit) || 8, 1), 24);
    const keys = [...new Set(terms(query))];
    if (!keys.length) return [];
    let rows = snapshot();
    /* 只在某一篇文献里检索（单篇问答的长文场景）。 */
    const onlyDoc = String(options.docId ?? '');
    if (onlyDoc) rows = rows.filter((row) => row.docId === onlyDoc);
    if (!rows.length) return [];
    const total = rows.length;
    const keySet = new Set(keys);
    const documentFrequency = new Map();
    for (const key of keySet) {
      let count = 0;
      for (const row of rows) if (row.words.some((w) => key === w)) count += 1;
      if (count) documentFrequency.set(key, count);
    }
    const scored = [];
    for (const row of rows) {
      const counts = new Map();
      for (const word of row.words) if (keySet.has(word)) counts.set(word, (counts.get(word) ?? 0) + 1);
      let score = 0;
      for (const [key, count] of counts) {
        const df = documentFrequency.get(key) ?? 0;
        if (!df) continue;
        const idf = Math.log(1 + (total - df + 0.5) / (df + 0.5));
        score += idf * (count / (1 + count));
      }
      if (score > 0) scored.push({ score, row });
    }
    scored.sort((a, b) => b.score - a.score);
    const chosen = [];
    const seenDocs = new Set();
    for (const pass of [true, false]) {
      for (const { row } of scored) {
        if (pass && seenDocs.has(row.docId)) continue;
        if (chosen.some((c) => c.docId === row.docId && c.blockId === row.blockId)) continue;
        chosen.push(row);
        seenDocs.add(row.docId);
        if (chosen.length >= limit) return chosen;
      }
    }
    return chosen;
  }

  return { rank, snapshot, invalidate, terms };
}

module.exports = { createLibrarySearch, terms };
