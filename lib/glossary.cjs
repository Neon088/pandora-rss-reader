'use strict';
/* ---------------- translation glossary ----------------
   Chinese descriptions for repos come from a glossary persisted on disk so the
   translation survives restarts and covers whatever the live trending list
   contains (a hard-coded front-end dictionary can never keep up). The packaged
   glossary.default.json is merged with the user's additions in <data>/glossary.json. */
const { readJSON, writeJSON } = require('./data-files.cjs');

/* onChange() runs after user entries were saved (the reader drops cached feeds there). */
function createGlossary({ GLOSSARY_FILE, DEFAULT_GLOSSARY_FILE, onChange = () => {} }) {
  /* Packaged glossary entries are the base; entries saved by the user (POST /api/glossary) win. */
  let glossary = Object.assign({}, readJSON(DEFAULT_GLOSSARY_FILE, {}), readJSON(GLOSSARY_FILE, {}));
  function saveGlossary() {
    try { writeJSON(GLOSSARY_FILE, glossary); } catch (e) {}
  }
  /* Translate an item when we already know it: either the source supplied a
     Chinese description, or our glossary has one. Returns the item unchanged. */
  function applyGlossary(it) {
    if (!it || it.descZh) return it;
    const k = it.name || (it.title || '');
    if (glossary[k]) it.descZh = glossary[k];
    return it;
  }
  function getGlossary() { return { ...glossary }; }
  function mergeGlossary(entries) {
    if (!entries || typeof entries !== 'object' || Array.isArray(entries)) throw Object.assign(new Error('need a map of name -> 中文描述'), { status: 400 });
    let n = 0;
    for (const k of Object.keys(entries)) {
      const v = String(entries[k] || '').trim();
      if (!k || !v) continue;
      glossary[k] = v.slice(0, 600);
      n++;
    }
    saveGlossary();
    // Stale cached feeds predate the new translations: drop them so the
    // next request re-applies the glossary to freshly fetched items.
    onChange();
    return { ok: true, saved: n, total: Object.keys(glossary).length };
  }
  return { applyGlossary, getGlossary, mergeGlossary };
}

module.exports = { createGlossary };
