#!/usr/bin/env node
/**
 * Behavioural gate for the pure window-decision helpers (spec v2.0 §3.3 M1 and
 * §9.2 D-5). Same pattern as verify-safety.cjs: the `OH-WINDOW` block is sliced
 * out of the REAL renderer patch (scripts/patches/touch-mode.js) and executed in
 * a Node vm, so the tested decision table and the shipped one are one copy.
 *
 * Covered:
 *   M1  ohsidianWantFrom      user intent (override) beats the system mode; the
 *                             auto path follows the per-window resolved mode
 *   D-5 ohsidianFlipShouldApply  layout flip applies only after the pending
 *                             target AND the window geometry have been stable
 *                             for the settle time; a 2000ms ceiling guarantees
 *                             a wedged transition eventually applies once
 * It also asserts that the shipped renderer actually CALLS these helpers (a
 * tested helper nobody calls is worse than no test: it gives false confidence).
 *
 * Usage: node scripts/verify-window-machine.cjs
 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const PATCH = path.join(__dirname, 'patches', 'touch-mode.js');
const BEGIN = '/* OH-WINDOW-BEGIN';
const END = '/* OH-WINDOW-END */';

let failures = 0;
const results = [];
function check(name, cond, detail) {
  if (cond) results.push('  OK   ' + name);
  else {
    results.push('  FAIL ' + name + (detail ? ' :: ' + detail : ''));
    failures++;
  }
}

function loadWindowLib() {
  const src = fs.readFileSync(PATCH, 'utf8');
  const i = src.indexOf(BEGIN);
  const j = src.indexOf(END);
  if (i < 0 || j < 0 || j <= i) throw new Error('OH-WINDOW markers not found in ' + PATCH);
  /* BEGIN is a comment opener line; slice from the marker line's start and keep
     the comment text (the block starts with the comment block itself). */
  const block = src.slice(i, j + END.length);
  const sandbox = { module: { exports: {} }, Error, String, Number, Object, Array, Math, Date, JSON };
  vm.createContext(sandbox);
  vm.runInContext(
    block + '\nmodule.exports={ohsidianFlipShouldApply,ohsidianWantFrom};',
    sandbox,
    { filename: 'OH-WINDOW(from touch-mode.js)' }
  );
  const api = sandbox.module.exports;
  if (typeof api.ohsidianFlipShouldApply !== 'function' ||
    typeof api.ohsidianWantFrom !== 'function') {
    throw new Error('OH-WINDOW block does not define both helpers');
  }
  return { api, src };
}

const { api, src } = loadWindowLib();
const flip = api.ohsidianFlipShouldApply;
const want = api.ohsidianWantFrom;
const STABLE = 300;
const CEILING = 2000;

/* ---- D-5: stability-triggered layout flip ---- */
check('D-5 just-armed, nothing stable yet -> no apply',
  flip(100, 0, 0, STABLE, CEILING) === false);
check('D-5 pending settled but geometry still moving -> no apply',
  flip(1000, 0, 900, STABLE, CEILING) === false);
check('D-5 not settled in time but geometry settled early -> no apply',
  flip(200, 0, 0, STABLE, CEILING) === false);
check('D-5 target and geometry stable >= settle time -> apply',
  flip(400, 0, 0, STABLE, CEILING) === true);
check('D-5 ceiling reached even with unstable geometry -> apply once',
  flip(2000, 0, 1999, STABLE, CEILING) === true);
check('D-5 just below ceiling with unstable geometry -> still waiting',
  flip(1999, 0, 1999, STABLE, CEILING) === false);
check('D-5 geometry re-stabilised after a movement -> apply',
  flip(500, 0, 200, STABLE, CEILING) === true);
/* Audit B-04: a flip BACK to the previously rendered value uses a longer settle
   window (500ms) so A->B->A oscillations are absorbed more often. */
check('B-04 return flip needs the longer settle window (500ms)',
  flip(400, 0, 0, 500, CEILING) === false && flip(550, 0, 0, 500, CEILING) === true);

/* ---- M1: user intent vs system mode ---- */
check('M1 auto + touch system -> touch layout', want('auto', 'touch') === true);
check('M1 auto + desktop system -> desktop layout', want('auto', 'desktop') === false);
check('M1 auto + unknown mode -> desktop (previous fallback preserved)',
  want('auto', undefined) === false);
check('M1 override touch beats a desktop system', want('touch', 'desktop') === true);
check('M1 override desktop beats a touch system', want('desktop', 'touch') === false);
check('M1 unknown override -> null (caller keeps current)',
  want('weird', 'touch') === null);

/* ---- the shipped renderer must CALL the tested helpers ---- */
check('renderer uses the tested flip decision',
  src.indexOf('ohsidianFlipShouldApply(now,') >= 0);
check('renderer uses the tested intent table',
  src.indexOf('ohsidianWantFrom(cfg.override||"auto"') >= 0);
check('renderer still resolves the per-window system mode',
  src.indexOf('function resolveSystemMode(') >= 0);
/* Audit B-02: identity guards must be IN the shipped renderer, not only tested. */
check('renderer guards same-size identity for layout resolution',
  src.indexOf('ohsidianSameSizeWindowCount(cfg)>1&&!documentHasFocusSafe()') >= 0);
check('renderer refuses to echo an identity when the size match is ambiguous',
  src.indexOf('if(ohsidianSameSizeWindowCount(cfg)>1&&!documentHasFocusSafe())return "";') >= 0);
check('renderer echoes the push id with the seq',
  src.indexOf('next.pushId=ps.id') >= 0);
check('renderer applies the B-04 return-flip settle window',
  src.indexOf('ohsidianFlipReturnStableMs') >= 0 &&
    src.indexOf('var stableMs=returnFlip?ohsidianFlipReturnStableMs:ohsidianFlipStableMs;') >= 0);

console.log('WINDOW-MACHINE VERIFY: pure decisions from OH-WINDOW (spec v2.0 M1/D-5)');
for (const line of results) console.log(line);
console.log(failures
  ? 'WINDOW-MACHINE VERIFY: FAILURES (' + failures + ')'
  : 'WINDOW-MACHINE VERIFY: OK (' + results.length + ' checks)');
process.exit(failures ? 1 : 0);
