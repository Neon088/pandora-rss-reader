'use strict';
/* Checks for the conversation-pane resize:
   - the width must survive the drag (the value read when the drag ends has to be
     the one the move handler computed — a local inside the handler is not in
     scope there);
   - the width must stay within the window: the reader keeps at least 240px. */
const MIN = 300, MAX = 1600, READER_MIN = 240;

function clampWidth(total, startWidth, startX, clientX) {
  const max = Math.max(MIN, Math.min(MAX, total - READER_MIN));
  return Math.round(Math.max(MIN, Math.min(max, startWidth - (clientX - startX))));
}

let failed = 0;
const check = (label, got, expected) => {
  if (got === expected) console.log('ok  ', label, '->', got);
  else { console.error('FAIL', label, '->', got, 'expected', expected); failed++; }
};

check('widen by 100px', clampWidth(1200, 420, 1000, 900), 520);
check('narrow by 100px', clampWidth(1200, 420, 1000, 1100), 320);
check('narrow clamps at the minimum', clampWidth(1200, 420, 1000, 1400), 300);
check('widen clamps to the space available', clampWidth(1200, 420, 1000, -1000), 960);
check('narrow window caps the chat', clampWidth(800, 420, 600, 100), 560);
check('tiny window keeps the minimum', clampWidth(400, 420, 200, -100), 300);

/* The drag must end with the width the move handler last computed. Reproduce the
   scope of the real code: the value lives in a variable next to the handlers,
   not inside the move callback. */
function simulateDrag() {
  let next = 420
  const startWidth = 420
  const total = 1200
  const onMove = (clientX) => { next = clampWidth(total, startWidth, 1000, clientX) }
  const onUp = () => next
  onMove(800)
  return onUp()
}
check('the value read when the drag ends is the last computed one', simulateDrag(), 620);

if (failed) { console.error(failed + ' check(s) failed'); process.exit(1); }
console.log('chat resize checks passed');
