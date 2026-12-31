#!/usr/bin/env node
/**
 * Behavioural gate for the pure window-decision helpers (spec v2.0 M1/D-5/D-6).
 * Same pattern as verify-safety.cjs: the `OH-WINDOW` + `OH-WINDOW-ID` blocks are
 * sliced out of the REAL renderer patch (scripts/patches/touch-mode.js) and
 * executed in a Node vm, so the decision table tested and the shipped one are
 * one copy.
 *
 * Covered:
 *   M1  ohsidianWantFrom      user intent (override) beats the system mode; the
 *                             auto path follows the per-window resolved mode
 *   D-5 ohsidianFlipShouldApply  layout flip applies only after the pending
 *                             target AND the window geometry have been stable
 *                             for the settle time; a 2000ms ceiling guarantees
 *                             a wedged transition eventually applies once
 *   B-02 / Round-21 identity  same-size and size-gate-miss resolution: a
 *                             background renderer must not adopt a sibling's
 *                             mode/identity; ambiguous -> keep current layout;
 *                             the 3-way resolution must not recurse
 *                             (resolveGeometry -> focusedEntry -> resolveWant
 *                             -> resolveSystemMode -> resolveGeometry)
 * It also asserts that the shipped renderer actually CALLS these helpers (a
 * tested helper nobody calls is worse than no test: it gives false confidence)
 * and reads the production constants instead of hard-coding them.
 *
 * Usage: node scripts/verify-window-machine.cjs
 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const PATCH = path.join(__dirname, 'patches', 'touch-mode.js');
const WIN_BEGIN = '/* OH-WINDOW-BEGIN';
const WIN_END = '/* OH-WINDOW-END */';
const ID_BEGIN = '/* OH-WINDOW-ID-BEGIN';
const ID_END = '/* OH-WINDOW-ID-END */';

let failures = 0;
const results = [];
function check(name, cond, detail) {
  if (cond) results.push('  OK   ' + name);
  else {
    results.push('  FAIL ' + name + (detail ? ' :: ' + detail : ''));
    failures++;
  }
}

function cut(src, begin, end) {
  const i = src.indexOf(begin);
  const j = src.indexOf(end);
  if (i < 0 || j < 0 || j <= i) throw new Error('markers not found: ' + begin + ' / ' + end);
  return src.slice(i, j + end.length);
}

const SRC = fs.readFileSync(PATCH, 'utf8');
const winBlock = cut(SRC, WIN_BEGIN, WIN_END);
const idBlock = cut(SRC, ID_BEGIN, ID_END);

/* Production constants come from the shipped source, not local literals, so a
   change to 300/2000/100 cannot silently leave the tests proving the old value. */
function prodConst(name) {
  const m = SRC.match(new RegExp('var\\s+' + name + '\\s*=\\s*(\\d+)\\s*;'));
  if (!m) throw new Error('production constant missing: ' + name);
  return Number(m[1]);
}
const STABLE = prodConst('ohsidianFlipStableMs');
const CEILING = prodConst('ohsidianFlipCeilingMs');
const POLL = prodConst('ohsidianFlipPollMs');

/* Shared mutable environment for the sliced identity functions. `window` and
   `document` are stubbed; the outerWidth/Height getters count reads, which is
   how the gate detects the Round-20 recursion (it accessed them ~1.6k-2.9k
   times per call and occasionally produced the wrong answer). */
const state = { reads: 0, ow: 0, oh: 0, focus: false, cfg: null };
const windowStub = { screenX: 0, screenY: 0 };
Object.defineProperty(windowStub, 'outerWidth', {
  get() { state.reads++; return state.ow; }, set(v) { state.ow = v; }
});
Object.defineProperty(windowStub, 'outerHeight', {
  get() { state.reads++; return state.oh; }, set(v) { state.oh = v; }
});
const documentStub = { hasFocus: function () { return state.focus; } };
const sandbox = {
  module: { exports: {} }, console, Date, Math, JSON, Object, Array, String, Number, Error,
  window: windowStub, document: documentStub,
  readMode: function () { return state.cfg; }
};
vm.createContext(sandbox);
vm.runInContext(
  winBlock + '\n' + idBlock + '\n' +
  'module.exports={ohsidianFlipShouldApply,ohsidianWantFrom,ohsidianSameSizeWindowCount,' +
  'ohsidianWindowCount,' +
  'ohsidianOwnEntryTrusted,ohsidianTouchHint,resolveGeometry,resolveSystemMode,resolveWant,' +
  'ohsidianOwnWindowId,ohsidianOwnGeometry,resolveKeyboardEntry,readInsets};',
  sandbox,
  { filename: 'OH-WINDOW+OH-WINDOW-ID(from touch-mode.js)' }
);
const api = sandbox.module.exports;
for (const n of ['ohsidianFlipShouldApply', 'ohsidianWantFrom', 'ohsidianSameSizeWindowCount',
  'ohsidianWindowCount',
  'ohsidianOwnEntryTrusted', 'ohsidianTouchHint', 'resolveGeometry', 'resolveSystemMode',
  'resolveWant', 'ohsidianOwnWindowId', 'ohsidianOwnGeometry', 'resolveKeyboardEntry',
  'readInsets']) {
  if (typeof api[n] !== 'function') throw new Error('sliced block does not define ' + n);
}

const flip = api.ohsidianFlipShouldApply;
const want = api.ohsidianWantFrom;

/* ---- D-5: stability-triggered layout flip ---- */
check('D-5 production constants are 300ms stable / 2000ms ceiling / 100ms poll',
  STABLE === 300 && CEILING === 2000 && POLL === 100,
  'got ' + STABLE + '/' + CEILING + '/' + POLL);
check('D-5 just-armed, nothing stable yet -> no apply',
  flip(100, 0, 0, STABLE, CEILING) === false);
check('D-5 pending settled but geometry still moving -> no apply',
  flip(1000, 0, 900, STABLE, CEILING) === false);
check('D-5 not settled in time but geometry settled early -> no apply',
  flip(200, 0, 0, STABLE, CEILING) === false);
check('D-5 target and geometry stable >= settle time -> apply',
  flip(STABLE + 100, 0, 0, STABLE, CEILING) === true);
check('D-5 ceiling reached even with unstable geometry -> apply once',
  flip(CEILING, 0, CEILING - 1, STABLE, CEILING) === true);
check('D-5 just below ceiling with unstable geometry -> still waiting',
  flip(CEILING - 1, 0, CEILING - 1, STABLE, CEILING) === false);
check('D-5 geometry re-stabilised after a movement -> apply',
  flip(500, 0, 200, STABLE, CEILING) === true);

/* ---- M1: user intent vs system mode ---- */
check('M1 auto + touch system -> touch layout', want('auto', 'touch') === true);
check('M1 auto + desktop system -> desktop layout', want('auto', 'desktop') === false);
check('M1 auto + unknown mode -> desktop (previous fallback preserved)',
  want('auto', undefined) === false);
check('M1 override touch beats a desktop system', want('touch', 'desktop') === true);
check('M1 override desktop beats a touch system', want('desktop', 'touch') === false);
check('M1 unknown override -> null (caller keeps current)',
  want('weird', 'touch') === null);

/* ---- B-02 / Round-21: identity trust tables ---- */
function makeCfg(entries, focused, override, windowCount) {
  const wins = {};
  for (const e of entries) {
    wins[e.id] = {
      w: e.w, h: e.h, l: e.l || 0, t: e.t || 0,
      insetsTop: e.insetsTop || 0, insetsBottom: e.insetsBottom || 0,
      systemMode: e.mode, keyboard: e.keyboard || 0, xcomponentId: e.id
    };
  }
  return {
    systemMode: entries.length ? entries[0].mode : 'touch',
    windows: wins,
    focusedWindow: focused || '',
    override: override || 'auto',
    windowCount: windowCount !== undefined ? windowCount : entries.length
  };
}
function env(cfg, ow, oh, focus) {
  state.cfg = cfg; state.ow = ow; state.oh = oh; state.focus = !!focus;
}
function calls(fn) {
  state.reads = 0;
  const value = fn();
  return { value: value, reads: state.reads };
}

const sameSize = api.ohsidianSameSizeWindowCount;
const trusted = api.ohsidianOwnEntryTrusted;
const mainTouch = { id: 'browser1', w: 1244, h: 818, mode: 'touch' };
const popoutSame = { id: 'browser2', w: 1244, h: 818, mode: 'desktop' };
const popoutBig = { id: 'browser2', w: 1400, h: 1000, mode: 'desktop' };

let cfg = makeCfg([mainTouch, popoutSame], 'browser2');
check('B-02 same-size count sees 2 candidates', sameSize(cfg, 1244, 818) === 2);
check('B-02 unique-size count sees 1 candidate', sameSize(makeCfg([mainTouch, popoutBig], 'browser2'), 1400, 1000) === 1);
check('B-02 size-miss count sees 0 candidates', sameSize(cfg, 1140, 724) === 0);

check('B-02 same-size background entry is NOT trusted',
  trusted(cfg, cfg.windows.browser2, 1244, 818) === false);
env(cfg, 1244, 818, true);
check('B-02 same-size entry is NOT trusted even with document focus',
  api.ohsidianOwnGeometry(cfg) === null);
cfg = makeCfg([mainTouch, popoutBig], 'browser2');
check('B-02 unique-size background entry is trusted',
  trusted(cfg, cfg.windows.browser2, 1400, 1000) === true);
check('B-02 size-miss focus fallback entry is NOT trusted',
  trusted(cfg, cfg.windows.browser2, 1140, 724) === false);
check('B-02 single-entry session entry is trusted even on a size miss',
  trusted(makeCfg([mainTouch], ''), mainTouch, 1140, 724) === true);
check('WIN-01 live-window count uses the published field',
  api.ohsidianWindowCount(makeCfg([mainTouch, popoutBig], 'browser2')) === 2);
{
  const legacy = makeCfg([mainTouch, popoutBig], 'browser2');
  delete legacy.windowCount;
  check('WIN-01 live-window count falls back to valid entries for legacy files',
    api.ohsidianWindowCount(legacy) === 2);
}
{
  /* A session can still have a stale lone entry while another window is
     alive. windowCount says "not a single-window layout", so no consumer may
     trust that entry. */
  const c = makeCfg([mainTouch], '', 'auto', 2);
  check('WIN-01 lone stale entry in a multi-window session is not trusted',
    trusted(c, mainTouch, 1244, 818) === false);
  env(c, 1244, 818, false);
  check('WIN-01 multi-window lone entry -> no own geometry',
    calls(() => api.ohsidianOwnGeometry(c)).value === null);
  check('WIN-01 multi-window lone entry -> mode is ambiguous',
    calls(() => api.resolveSystemMode(c)).value === 'ambiguous');
  check('WIN-01 multi-window lone entry -> no top-level insets fallback',
    api.readInsets().top === 0 && api.readInsets().bottom === 0);
}

/* ---- B-02 / Round-21: background must keep its layout on ambiguity ---- */
env(makeCfg([mainTouch, popoutSame], 'browser2'), 1244, 818, false);
check('B-02 same-size background -> mode is ambiguous (not the focused sibling desktop)',
  calls(() => api.resolveSystemMode(state.cfg)).value === 'ambiguous');
env(makeCfg([mainTouch, popoutSame], 'browser2'), 1244, 818, false);
check('B-02 same-size background -> want is null (keep current layout, no reload)',
  calls(() => api.resolveWant(state.cfg)).value === null);
env(makeCfg([mainTouch, popoutSame], 'browser2'), 1244, 818, true);
check('WIN-01 hasFocus=true with same-size sibling -> mode is ambiguous',
  calls(() => api.resolveSystemMode(state.cfg)).value === 'ambiguous');
env(makeCfg([mainTouch, popoutBig], 'browser2'), 1400, 1000, false);
check('B-02 unique-size background -> resolves its own desktop mode',
  calls(() => api.resolveSystemMode(state.cfg)).value === 'desktop');
env(makeCfg([mainTouch, popoutBig], 'browser2'), 1140, 724, false);
check('B-02 size-miss background -> ambiguous (would otherwise adopt the focused sibling)',
  calls(() => api.resolveSystemMode(state.cfg)).value === 'ambiguous');
env(makeCfg([mainTouch, popoutBig], 'browser2'), 1140, 724, true);
check('WIN-01 hasFocus=true with size-miss focus fallback -> mode is ambiguous',
  calls(() => api.resolveSystemMode(state.cfg)).value === 'ambiguous');
env(makeCfg([mainTouch], ''), 1140, 724, false);
check('B-02 single-window background keeps the shared fallback',
  calls(() => api.resolveSystemMode(state.cfg)).value === 'touch');
env({ systemMode: 'touch', windows: {}, focusedWindow: '' }, 1244, 818, false);
check('B-02 no windows entries -> shared systemMode fallback',
  calls(() => api.resolveSystemMode(state.cfg)).value === 'touch');

env(makeCfg([mainTouch, popoutSame], 'browser2'), 1244, 818, false);
check('B-02 ambiguous background -> no identity is echoed (ownWindowId = "")',
  calls(() => api.ohsidianOwnWindowId()).value === '');
env(makeCfg([mainTouch, popoutBig], 'browser2'), 1400, 1000, false);
check('B-02 unique-size background -> echoes its own window id',
  calls(() => api.ohsidianOwnWindowId()).value === 'browser2');
env(makeCfg([mainTouch, popoutBig], 'browser2'), 1140, 724, false);
check('B-02 size-miss background -> no identity is echoed (not the focused sibling)',
  calls(() => api.ohsidianOwnWindowId()).value === '');
env(makeCfg([mainTouch, popoutBig], 'browser1'), 1244, 818, true);
check('B-02 focused window -> echoes its own id',
  calls(() => api.ohsidianOwnWindowId()).value === 'browser1');
env(makeCfg([mainTouch], ''), 1140, 724, false);
check('B-02 single-window session -> echoes its id even on a size miss',
  calls(() => api.ohsidianOwnWindowId()).value === 'browser1');

/* ---- WIN-01: focus is never an identity proof; every consumer is gated ---- */
env(makeCfg([mainTouch, popoutSame], 'browser2'), 1244, 818, true);
check('WIN-01 hasFocus=true same-size focused marker does not echo a sibling id',
  calls(() => api.ohsidianOwnWindowId()).value === '');
env(makeCfg([mainTouch, popoutBig], 'browser2'), 1140, 724, true);
check('WIN-01 hasFocus=true size-miss focus fallback -> no own geometry',
  calls(() => api.ohsidianOwnGeometry(state.cfg)).value === null);
env(makeCfg([mainTouch, popoutBig], 'browser2'), 1400, 1000, false);
check('WIN-01 unique-size geometry is trusted without focus',
  calls(() => api.ohsidianOwnGeometry(state.cfg)).value === state.cfg.windows.browser2);

const insetsMain = { id: 'browser1', w: 1244, h: 818, mode: 'touch',
  insetsTop: 38, insetsBottom: 20 };
const insetsPopout = { id: 'browser2', w: 1244, h: 818, mode: 'desktop',
  insetsTop: 0, insetsBottom: 0 };
const insetsBig = { id: 'browser2', w: 1400, h: 1000, mode: 'desktop',
  insetsTop: 7, insetsBottom: 9 };
{
  const c = makeCfg([insetsMain, insetsPopout], 'browser2');
  c.insets = { top: 99, bottom: 99 };
  env(c, 1244, 818, true);
  const ins = api.readInsets();
  check('WIN-01 same-size focus conflict -> insets are not borrowed (0,0)',
    ins.top === 0 && ins.bottom === 0, JSON.stringify(ins));
}
env(makeCfg([insetsMain, insetsBig], 'browser2'), 1400, 1000, false);
{
  const ins = api.readInsets();
  check('WIN-01 unique-size window -> its own insets',
    ins.top === 7 && ins.bottom === 9, JSON.stringify(ins));
}
env(makeCfg([insetsMain], ''), 1140, 724, false);
{
  const ins = api.readInsets();
  check('WIN-01 single-window size miss -> its own insets',
    ins.top === 38 && ins.bottom === 20, JSON.stringify(ins));
}
{
  const c = makeCfg([insetsMain, insetsPopout], 'browser2', 'touch');
  c.insets = { top: 99, bottom: 99 };
  env(c, 1140, 724, false);
  const ins = api.readInsets();
  check('WIN-01 override=touch background size miss -> insets are 0',
    ins.top === 0 && ins.bottom === 0, JSON.stringify(ins));
}
env({ systemMode: 'touch', windows: {}, insets: { top: 12, bottom: 34 } }, 1140, 724, false);
{
  const ins = api.readInsets();
  check('WIN-01 no window entries keeps the legacy top-level insets fallback',
    ins.top === 12 && ins.bottom === 34, JSON.stringify(ins));
}

const kbMain = { id: 'browser1', w: 1244, h: 818, mode: 'touch', keyboard: 0 };
const kbPopout = { id: 'browser2', w: 1244, h: 818, mode: 'desktop', keyboard: 344 };
const kbBig = { id: 'browser2', w: 1400, h: 1000, mode: 'desktop', keyboard: 344 };
env(makeCfg([kbMain, kbPopout], 'browser2'), 1244, 818, true);
check('WIN-01 focused renderer keeps the sole IME keyboard (focus-gated fallback)',
  api.resolveKeyboardEntry(state.cfg) === state.cfg.windows.browser2);
env(makeCfg([kbMain, kbPopout], 'browser2'), 1244, 818, false);
check('WIN-01 background same-size siblings -> keyboard entry is null',
  api.resolveKeyboardEntry(state.cfg) === null);
env(makeCfg([kbMain, kbBig], 'browser2', 'touch'), 1140, 724, false);
check('WIN-01 override=touch background size miss -> keyboard entry is null',
  api.resolveKeyboardEntry(state.cfg) === null);
env(makeCfg([kbMain, kbBig], 'browser2'), 1400, 1000, false);
check('WIN-01 unique-size window -> its own keyboard entry',
  api.resolveKeyboardEntry(state.cfg) === state.cfg.windows.browser2);

/* Explicit override must not touch the geometry at all. */
env(makeCfg([mainTouch, popoutBig], 'browser2'), 1140, 724, false);
{
  const r = calls(() => api.resolveWant(state.cfg));
  state.cfg.override = 'touch';
  const rt = calls(() => api.resolveWant(state.cfg));
  state.cfg.override = 'desktop';
  const rd = calls(() => api.resolveWant(state.cfg));
  check('B-02 override touch/desktop override without resolving geometry',
    rt.value === true && rd.value === false && rt.reads === 0 && rd.reads === 0,
    'touch reads=' + rt.reads + ' desktop reads=' + rd.reads);
  check('B-02 auto on a size miss is still bounded (no recursion)',
    r.value === null && r.reads <= 50, 'want=' + r.value + ' reads=' + r.reads);
}

/* Recursion regression: Round-20 did ~1.6k-2.9k nested resolveGeometry calls on
   a size miss (10-64ms, nondeterministic through stack overflow). After the
   fix every call must stay tiny and deterministic. */
env(makeCfg([mainTouch, popoutBig], 'browser2'), 1140, 724, false);
{
  const runs = [];
  for (let i = 0; i < 4; i++) {
    state.reads = 0;
    runs.push({ want: api.resolveWant(state.cfg), reads: state.reads });
  }
  const deterministic = runs.every(r => r.want === runs[0].want && r.reads <= 50);
  check('Round-21 size-miss resolution is bounded and deterministic (no recursion)',
    deterministic && runs[0].want === null,
    JSON.stringify(runs));
  const geom = calls(() => api.resolveGeometry(state.cfg));
  check('Round-21 resolveGeometry no longer recurses through focusedEntry',
    geom.reads <= 50, 'reads=' + geom.reads);
}

/* ---- the shipped renderer must CALL the tested helpers ---- */
check('renderer uses the tested flip decision',
  SRC.indexOf('ohsidianFlipShouldApply(now,ohsidianFlipPendingSince,ohsidianFlipGeomStableSince,') >= 0 &&
  SRC.indexOf('ohsidianFlipStableMs,ohsidianFlipCeilingMs)') >= 0);
check('renderer uses the tested intent table',
  SRC.indexOf('ohsidianWantFrom("auto",m)') >= 0);
check('renderer still resolves the per-window system mode',
  SRC.indexOf('function resolveSystemMode(') >= 0 &&
  SRC.indexOf("return \"ambiguous\"") >= 0);
check('renderer focusedEntry uses the geometry-free touch hint',
  SRC.indexOf('var touch=ohsidianTouchHint(cfg);') >= 0);
check('renderer trust table has no document-focus bypass',
  SRC.indexOf('function ohsidianOwnEntryTrusted(cfg,g,ow,oh)') >= 0 &&
  SRC.indexOf('if(hasFocus)return true;') < 0 &&
  SRC.indexOf('documentHasFocusSafe') < 0);
check('renderer identity consumers go through ohsidianOwnGeometry',
  (SRC.match(/ohsidianOwnGeometry\(/g) || []).length >= 7);
check('renderer only resolves raw geometry inside the trusted wrapper',
  (SRC.match(/=\s*resolveGeometry\(cfg\)/g) || []).length === 1);
check('renderer echoes the push id and nonce with the seq',
  SRC.indexOf('next.pushId=ps.id') >= 0 && SRC.indexOf('next.pushNonce=ps.nonce') >= 0);
check('renderer dedupe compares identity/nonce too',
  SRC.indexOf('prev.pushId===next.pushId') >= 0 &&
  SRC.indexOf('prev.pushNonce===next.pushNonce') >= 0);
check('B-04 500ms return window is removed (Round-21)',
  SRC.indexOf('ohsidianFlipReturnStableMs') < 0 &&
  SRC.indexOf('ohsidianFlipPrevRendered') < 0 &&
  SRC.indexOf('var stableMs=returnFlip?') < 0);
check('renderer mode/fonts reads tolerate a UTF-8 BOM (Round-21)',
  SRC.includes('JSON.parse(fsMod.readFileSync(p,"utf8").replace(/^\\uFEFF/,""))') &&
  SRC.includes('JSON.parse(modeText.replace(/^\\uFEFF/,""))') &&
  SRC.includes('JSON.parse(rendererText.replace(/^\\uFEFF/,""))') &&
  SRC.includes('JSON.parse(txt.replace(/^\\uFEFF/,""))'));
/* Round-21 self-audit: an ambiguous resolveWant() (null) must also disarm a
   pending flip, otherwise a target resolved before the ambiguity still fires
   after the settle timer and contradicts "ambiguous => keep current layout". */
check('renderer cancels an armed flip when resolveWant is null (Round-21)',
  /if\(want===null\)\{\s*(?:\/\*[\s\S]*?\*\/\s*)?ohsidianFlipSettleCancel\(\);\s*return curWant;\s*\}/.test(SRC));

/* ---- rev254: resize is an immediate safe-area trigger (P3) ---- */
{
  const resizeAt = SRC.indexOf('window.addEventListener("resize",function(){');
  const resizeEnd = SRC.indexOf('setTimeout(ohsidianPublishViewport,1500);', resizeAt);
  const resizeBlock = resizeAt >= 0 && resizeEnd > resizeAt ? SRC.slice(resizeAt, resizeEnd) : '';
  check('rev254 resize drops both mode caches before applySafeArea',
    resizeBlock.includes('try{lastModeRaw=null;invalidateModeCache()}catch(eC){}') &&
    resizeBlock.includes('try{applySafeArea()}catch(eA){}') &&
    resizeBlock.indexOf('invalidateModeCache()') < resizeBlock.indexOf('applySafeArea()'),
    'resize must invalidate the parsed cache too; lastModeRaw alone reuses the old cfg');
  check('rev254 resize keeps the 250ms viewport publish debounce',
    resizeBlock.includes('if(vpTimer!==-1)clearTimeout(vpTimer);') &&
    resizeBlock.includes('vpTimer=setTimeout(function(){vpTimer=-1;ohsidianPublishViewport();},250);'));
}
/* ---- rev255: the viewport report exposes both bottom facts for P2 ---- */
check('rev255 viewport probe reports bottom inset and view-content padding',
  SRC.includes('next.insetBottom=parseFloat(cs.getPropertyValue("--safe-area-inset-bottom"))||0;') &&
  SRC.includes('next.vcBottom=parseFloat(window.getComputedStyle(vc).paddingBottom)||0;') &&
  SRC.includes('prev.insetBottom===next.insetBottom&&prev.vcBottom===next.vcBottom'));

console.log('WINDOW-MACHINE VERIFY: pure decisions from OH-WINDOW + OH-WINDOW-ID (spec v2.0 M1/D-5/D-6)');
for (const line of results) console.log(line);
console.log(failures
  ? 'WINDOW-MACHINE VERIFY: FAILURES (' + failures + ')'
  : 'WINDOW-MACHINE VERIFY: OK (' + results.length + ' checks)');
process.exit(failures ? 1 : 0);
