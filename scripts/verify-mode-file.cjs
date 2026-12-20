#!/usr/bin/env node
/**
 * Audit 2026-12-19 (WIN-02) gate: slice the renderer mode-file helpers out of
 * scripts/patches/touch-mode.js and exercise the renderer-state split against
 * a real temporary userData directory.
 *
 * Invariants:
 *   - renderer-owned fields go to ohsidian-renderer.json;
 *   - the ArkTS mode file is not rewritten by the renderer;
 *   - old mode-file renderer fields migrate on the first write;
 *   - renderer state wins after migration;
 *   - a full renderer patch preserves unrelated renderer fields;
 *   - no temp files are left behind.
 *
 * Usage: node scripts/verify-mode-file.cjs
 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');

const PATCH = path.join(__dirname, 'patches', 'touch-mode.js');
const SRC = fs.readFileSync(PATCH, 'utf8');
const READ_BEGIN = '/* OH-MODE-READ-BEGIN';
const READ_END = '/* OH-MODE-READ-END */';
const WRITE_BEGIN = '/* OH-MODE-WRITE-BEGIN';
const WRITE_END = '/* OH-MODE-WRITE-END */';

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

const readBlock = cut(SRC, READ_BEGIN, READ_END);
const writeBlock = cut(SRC, WRITE_BEGIN, WRITE_END);
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ohsidian-mode-test-'));
const modePath = path.join(tmp, 'ohsidian-mode.json');
const rendererPath = path.join(tmp, 'ohsidian-renderer.json');

try {
  const sandbox = {
    module: { exports: {} },
    console,
    Date,
    Math,
    JSON,
    Object,
    Array,
    String,
    Number,
    Error,
    process: { pid: 4242 },
    require: function (name) {
      if (name === 'fs') return fs;
      if (name === '@electron/remote') {
        return { app: { getPath: function () { return tmp; } } };
      }
      if (name === 'electron') {
        return { remote: { app: { getPath: function () { return tmp; } } } };
      }
      throw new Error('unexpected require: ' + name);
    }
  };
  vm.createContext(sandbox);
  vm.runInContext(
    readBlock + '\n' + writeBlock + '\n' +
    'module.exports={readMode,invalidateModeCache,patchModeFile,readRendererState,' +
    'parseModeAndRenderer,writeRendererStateSync};',
    sandbox,
    { filename: 'OH-MODE(from touch-mode.js)' }
  );
  const api = sandbox.module.exports;

  const mode0 = JSON.stringify({
    systemMode: 'touch',
    windows: { browser1: { w: 1244, h: 818, xcomponentId: 'browser1' } },
    keyboard: 0,
    override: 'touch'
  });
  fs.writeFileSync(modePath, mode0, 'utf8');
  check('migration: old mode-file override is visible before the split',
    api.readMode() && api.readMode().override === 'touch');
  check('migration: first renderer write creates the state file',
    api.patchModeFile({ fontScaleOverride: 1.25 }) === true);
  const state1 = api.readRendererState();
  check('state file carries the migrated override and the new patch',
    state1 && state1.override === 'touch' && state1.fontScaleOverride === 1.25,
    JSON.stringify(state1));
  check('ArkTS mode file is byte-identical after the renderer write',
    fs.readFileSync(modePath, 'utf8') === mode0);
  const modeWithStaleOverride = JSON.stringify({
    systemMode: 'desktop',
    windows: { browser1: { w: 1244, h: 818, xcomponentId: 'browser1' } },
    keyboard: 0,
    override: 'desktop'
  });
  fs.writeFileSync(modePath, modeWithStaleOverride, 'utf8');
  api.invalidateModeCache();
  const merged = api.readMode();
  check('renderer state wins over a stale renderer field in the mode file',
    merged && merged.override === 'touch' && merged.systemMode === 'desktop',
    JSON.stringify(merged));
  check('a full patch preserves unrelated renderer fields',
    api.patchModeFile({ backAck: { seq: 7, handled: true } }) === true);
  const state2 = api.readRendererState();
  check('backAck patch kept override and fontScaleOverride',
    state2 && state2.override === 'touch' && state2.fontScaleOverride === 1.25 &&
      state2.backAck && state2.backAck.seq === 7,
    JSON.stringify(state2));
  check('removing a renderer key works',
    api.patchModeFile(null, ['fontScaleOverride']) === true &&
      api.readRendererState().fontScaleOverride === undefined);
  check('no temp files remain after renderer writes',
    fs.readdirSync(tmp).sort().join(',') === 'ohsidian-mode.json,ohsidian-renderer.json',
    fs.readdirSync(tmp).sort().join(','));
  const bad = api.parseModeAndRenderer('not json', '{"override":"desktop"}');
  check('unreadable mode file is rejected instead of seeded empty', bad === null);
  check('array mode file is rejected instead of seeded empty',
    api.parseModeAndRenderer('[]', '{}') === null);

  /* A corrupt/replaced sidecar must be preserved before a new state is built. */
  fs.writeFileSync(modePath, JSON.stringify({
    systemMode: 'touch', windows: {}, insets: { top: 0, bottom: 0 }
  }), 'utf8');
  fs.writeFileSync(rendererPath, '{bad json', 'utf8');
  api.invalidateModeCache();
  check('corrupt sidecar is not parsed as renderer state',
    api.readRendererState() === null);
  check('corrupt sidecar is backed up and rebuilt',
    api.patchModeFile({ override: 'touch', fontScaleOverride: 2 }) === true);
  check('corrupt sidecar backup was preserved',
    fs.readdirSync(tmp).some((f) => f.startsWith('ohsidian-renderer.json.corrupt-')),
    fs.readdirSync(tmp).sort().join(','));
  check('rebuilt sidecar contains the new state',
    (() => {
      const state = api.readRendererState();
      return state && state.override === 'touch' && state.fontScaleOverride === 2;
    })());

  fs.writeFileSync(rendererPath, '[]', 'utf8');
  api.invalidateModeCache();
  check('array sidecar is rejected as renderer state',
    api.readRendererState() === null);
  check('array sidecar is backed up and rebuilt',
    api.patchModeFile({ override: 'desktop' }) === true);
  check('array sidecar recovery writes a plain object',
    (() => {
      const state = api.readRendererState();
      return state && state.override === 'desktop';
    })());
  check('writeRendererStateSync refuses an array state',
    api.writeRendererStateSync([]) === false);
} finally {
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (e) {}
}

console.log('MODE-FILE VERIFY: renderer state split from OH-MODE blocks');
for (const line of results) console.log(line);
console.log(failures
  ? 'MODE-FILE VERIFY: FAILURES (' + failures + ')'
  : 'MODE-FILE VERIFY: OK (' + results.length + ' checks)');
process.exit(failures ? 1 : 0);
