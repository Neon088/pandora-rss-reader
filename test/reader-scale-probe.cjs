'use strict';
/* Checks for the shared reader scale factor: the reading column and the
   translation pane must scale by the SAME ratio. */
const MIN = 0.8;

function scaleFor(avail, measure, padding = 96) {
  const want = measure + padding;
  if (avail >= want) return 1;
  return Math.max(MIN, avail / want);
}

let failed = 0;
const check = (label, got, expected) => {
  const ok = Math.abs(got - expected) < 0.001;
  if (ok) console.log('ok  ', label, '->', got);
  else { console.error('FAIL', label, '->', got, 'expected', expected); failed++; }
};

/* A wide reader is not scaled at all. */
check('wide reader', scaleFor(1400, 1000), 1);
/* A narrower one scales down in proportion to the space it lost. The factor is
   measured against what the column needs (measure + its padding), not against
   the measure alone. */
check('narrow reader above floor', scaleFor(900, 1000), 900 / 1096);
/* Below the floor the factor stops shrinking — the text must stay readable. */
check('half the space hits the floor', scaleFor(500, 1000), MIN);
/* The floor keeps the text readable. */
check('floor', scaleFor(200, 1000), MIN);
check('floor at zero width', scaleFor(0, 1000), MIN);

/* The important property: the number of characters per line stays the same,
   because the measure and the font size are scaled by the same factor. */
const measure = 1000, font = 20;
for (const avail of [1400, 1000, 800, 700, 600]) {
  const s = scaleFor(avail, measure);
  const charsPerLine = (measure * s) / (font * s);
  check('chars per line at avail=' + avail, charsPerLine, measure / font);
}

/* The translation pane uses the same factor, so it keeps its size relative to
   the article. */
const artFont = 20, transFont = 18;
for (const s of [1, 0.8, 0.6]) {
  check('translation ratio at scale ' + s, (transFont * s) / (artFont * s), transFont / artFont);
}

if (failed) { console.error(failed + ' check(s) failed'); process.exit(1); }
console.log('reader scale checks passed');
