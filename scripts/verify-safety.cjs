#!/usr/bin/env node
/**
 * Behavioural gate for the file-safety fixes of the 2026-12-13 source audit
 * (OHS-001, OHS-002, OHS-004, OHS-005).
 *
 * The audit's main process criticism was that this repository's gates prove a
 * patch is PRESENT (string markers inside the asar) but never that it BEHAVES.
 * So instead of re-implementing the logic here, this script slices the marked
 * block (see the BEGIN/END constants below) out of the real renderer patch
 * (scripts/patches/touch-mode.js) and runs THOSE EXACT BYTES in a Node vm with
 * real `fs`. If the shipped helper and the tested helper ever drift apart, the
 * extraction fails - there is only one copy.
 *
 * Scenarios (each maps to an audit finding):
 *   OHS-002  a vault-internal directory symlink pointing outside must be refused
 *            (this is the audit's own reproduction, re-run here);
 *   OHS-001  a rejected editor save, and a save that never settles, must ABORT
 *            the barrier instead of letting the copy start;
 *   OHS-004  a synchronous throw from the stock trashLocal must become a
 *            rejected delete, never a resolved one;
 *   OHS-005  a migration that fails halfway must leave an existing EMPTY target
 *            empty and must not keep a staging or partial copy.
 *
 * Usage: node scripts/verify-safety.cjs
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');

// On Windows, Node's JS realpathSync does not follow junction points; the
// native implementation does. The production helper receives `fs` from the
// Electron renderer, where the HarmonyOS filesystem is POSIX-like, so this is
// only a test-harness shim that keeps the Windows gate equivalent.
const testFs = Object.create(fs);
testFs.realpathSync = function realpathSyncForTest(p) {
  const native = fs.realpathSync.native || fs.realpathSync;
  return native(p);
};

const PATCH = path.join(__dirname, 'patches', 'touch-mode.js');
const BEGIN = '/* OH-SAFETY-BEGIN */';
const END = '/* OH-SAFETY-END */';

let failures = 0;
let skips = 0;
const results = [];

function ok(name, detail) {
  results.push('  OK   ' + name + (detail ? ' :: ' + detail : ''));
}
function fail(name, detail) {
  results.push('  FAIL ' + name + (detail ? ' :: ' + detail : ''));
  failures++;
}
function skip(name, why) {
  results.push('  SKIP ' + name + ' :: ' + why);
  skips++;
}
function check(name, cond, detail) {
  if (cond) ok(name); else fail(name, detail);
}

function loadSafetyLib() {
  const src = fs.readFileSync(PATCH, 'utf8');
  const i = src.indexOf(BEGIN);
  const j = src.indexOf(END);
  if (i < 0 || j < 0 || j <= i) {
    throw new Error('OH-SAFETY markers not found in ' + PATCH);
  }
  const block = src.slice(i + BEGIN.length, j);
  const exportsList = [
    '__ohsidianRealPathInside',
    '__ohsidianConfinePath',
    '__ohsidianSaveBarrier',
    '__ohsidianCallOrReject',
    '__ohsidianMigrationPlan',
    '__ohsidianTargetInsideSource',
    '__ohsidianMigrateTree',
  ];
  const sandbox = {
    module: { exports: {} },
    setTimeout,
    clearTimeout,
    Promise,
    Error,
    String,
    Number,
    Array,
    Object,
    Math,
    Date,
    JSON,
  };
  vm.createContext(sandbox);
  vm.runInContext(
    block + '\nmodule.exports={' + exportsList.join(',') + '};',
    sandbox,
    { filename: 'OH-SAFETY-LIB(from touch-mode.js)' }
  );
  const lib = sandbox.module.exports;
  for (const key of exportsList) {
    if (typeof lib[key] !== 'function') {
      throw new Error('OH-SAFETY-LIB does not define ' + key);
    }
  }
  return lib;
}

function tmpRoot(tag) {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'ohsidian-safety-' + tag + '-'));
}

function write(p, data) {
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, data);
}

function listTree(root) {
  const out = [];
  const walk = (dir, rel) => {
    for (const name of fs.readdirSync(dir).sort()) {
      const p = path.join(dir, name);
      const r = rel ? rel + '/' + name : name;
      const st = fs.lstatSync(p);
      if (st.isSymbolicLink()) out.push(r + '@link');
      else if (st.isDirectory()) { out.push(r + '/'); walk(p, r); }
      else out.push(r);
    }
  };
  walk(root, '');
  return out;
}

function trySymlink(target, linkPath, type) {
  try {
    fs.symlinkSync(target, linkPath, type);
    return true;
  } catch (e) {
    return false;
  }
}

async function testPathConfinement(lib) {
  const pathMod = path;
  const root = tmpRoot('confine');
  const vault = path.join(root, 'vault');
  const outside = path.join(root, 'outside');
  write(path.join(vault, 'note.md'), 'note');
  write(path.join(vault, 'sub', 'nested.md'), 'nested');
  write(path.join(outside, 'victim.md'), 'victim');

  const plain = lib.__ohsidianConfinePath(vault, 'note.md', testFs, pathMod);
  check('OHS-002 plain in-vault file allowed', plain.ok === true, JSON.stringify(plain));

  const nested = lib.__ohsidianConfinePath(vault, 'sub/nested.md', testFs, pathMod);
  check('OHS-002 nested in-vault file allowed', nested.ok === true, JSON.stringify(nested));

  const escape = lib.__ohsidianConfinePath(vault, '../outside/victim.md', testFs, pathMod);
  check('OHS-002 ../ text escape refused', escape.ok === false && escape.reason === 'text-escape',
    JSON.stringify(escape));

  const rootItself = lib.__ohsidianConfinePath(vault, '.', testFs, pathMod);
  check('OHS-002 vault root itself refused', rootItself.ok === false, JSON.stringify(rootItself));

  const missing = lib.__ohsidianConfinePath(vault, 'no-such-dir/file.md', testFs, pathMod);
  check('OHS-002 unresolvable parent refused (fail closed)',
    missing.ok === false && missing.reason === 'parent-unresolvable', JSON.stringify(missing));

  /* The audit's exact reproduction: vault/linked-dir -> ../outside, then
     "linked-dir/victim.md" passes a string-prefix check but resolves outside. */
  const linkPath = path.join(vault, 'linked-dir');
  const linked = trySymlink(outside, linkPath, process.platform === 'win32' ? 'junction' : 'dir');
  if (!linked) {
    skip('OHS-002 intermediate directory symlink refused', 'symlink creation not permitted here');
  } else {
    const viaLink = lib.__ohsidianConfinePath(vault, 'linked-dir/victim.md', testFs, pathMod);
    check('OHS-002 intermediate directory symlink refused',
      viaLink.ok === false && viaLink.reason === 'real-escape', JSON.stringify(viaLink));
    /* Same link, but still INSIDE the vault: realpath resolves to a vault
       subdirectory, so it is allowed. */
    write(path.join(vault, 'real-sub', 'x.md'), 'x');
    const innerLink = path.join(vault, 'inner-link');
    if (trySymlink(path.join(vault, 'real-sub'), innerLink,
      process.platform === 'win32' ? 'junction' : 'dir')) {
      const inner = lib.__ohsidianConfinePath(vault, 'inner-link/x.md', testFs, pathMod);
      check('OHS-002 symlink that stays inside the vault allowed', inner.ok === true,
        JSON.stringify(inner));
    } else {
      skip('OHS-002 symlink that stays inside the vault allowed', 'symlink not permitted');
    }
  }
  fs.rmSync(root, { recursive: true, force: true });
}

async function testSaveBarrier(lib) {
  const t0 = Date.now();
  const okAll = await lib.__ohsidianSaveBarrier([
    Promise.resolve(),
    new Promise((r) => setTimeout(r, 5)),
  ], 500).then(() => true, (e) => e);
  check('OHS-001 all saves settle -> barrier resolves', okAll === true, String(okAll));

  const rejected = await lib.__ohsidianSaveBarrier([
    Promise.reject(new Error('boom')),
  ], 500).then(() => null, (e) => e);
  check('OHS-001 rejected save -> barrier rejects (migration must abort)',
    rejected instanceof Error && rejected.message === 'boom', String(rejected));

  const never = await lib.__ohsidianSaveBarrier([new Promise(() => {})], 30)
    .then(() => null, (e) => e);
  check('OHS-001 save that never settles -> barrier times out',
    never instanceof Error && never.message === 'save-timeout', String(never));
  const elapsed = Date.now() - t0;
  check('OHS-001 timeout is bounded', elapsed < 2000, elapsed + 'ms');

  const slowOk = await lib.__ohsidianSaveBarrier([
    new Promise((r) => setTimeout(r, 20)),
  ], 500).then(() => true, (e) => e);
  check('OHS-001 slow-but-successful save allowed to finish', slowOk === true, String(slowOk));

  const empty = await lib.__ohsidianSaveBarrier([], 500).then(() => true, (e) => e);
  check('OHS-001 no editors open -> immediate resolve', empty === true, String(empty));
}

async function testCallOrReject(lib) {
  const thrown = await lib.__ohsidianCallOrReject(() => { throw new Error('sync-boom'); },
    '[OHSidian] 系统回收站操作失败').then(() => null, (e) => e);
  check('OHS-004 synchronous throw becomes a rejection',
    thrown instanceof Error && thrown.message.indexOf('sync-boom') >= 0 &&
      thrown.message.indexOf('回收站') >= 0, String(thrown));
  const passed = await lib.__ohsidianCallOrReject(() => Promise.resolve(7), 'x')
    .then((v) => v, (e) => e);
  check('OHS-004 successful call passes through', passed === 7, String(passed));
}

async function testPlanAndGuard(lib) {
  const pathMod = path;
  const root = tmpRoot('plan');
  const target = path.join(root, 'new-target');
  const plan = lib.__ohsidianMigrationPlan(target, false, false, pathMod, 1234567890);
  check('OHS-005 new target plans a "rename" from a sibling staging dir',
    plan.ok === true && plan.mode === 'rename' &&
      path.dirname(plan.staging) === path.dirname(target) &&
      path.basename(plan.staging).indexOf('.ohsidian-migration-') === 0,
    JSON.stringify(plan));
  const planMerge = lib.__ohsidianMigrationPlan(target, true, false, pathMod, 1234567890);
  check('OHS-005 existing empty target plans a "merge"', planMerge.mode === 'merge',
    JSON.stringify(planMerge));
  const planNo = lib.__ohsidianMigrationPlan(target, true, true, pathMod, 1234567890);
  check('OHS-005 non-empty target refused', planNo.ok === false && planNo.reason === 'target-non-empty',
    JSON.stringify(planNo));

  const src = path.join(root, 'vault');
  check('OHS-005 into itself refused',
    lib.__ohsidianTargetInsideSource(src, path.join(src, 'x'), pathMod) === true);
  check('OHS-005 into a sibling allowed',
    lib.__ohsidianTargetInsideSource(src, path.join(root, 'sibling'), pathMod) === false);
  check('OHS-005 escaping through .. refused',
    lib.__ohsidianTargetInsideSource(src, path.join(src, '..', 'vault'), pathMod) === true);
  fs.rmSync(root, { recursive: true, force: true });
}

function makeSourceTree(root) {
  write(path.join(root, 'a.md'), 'alpha');
  write(path.join(root, 'sub', 'b.md'), 'beta');
  write(path.join(root, 'sub', 'deep', 'c.bin'), Buffer.from([1, 2, 3, 4, 5, 6, 7, 8]));
  trySymlink(path.join(root, 'sub'), path.join(root, 'link-dir'),
    process.platform === 'win32' ? 'junction' : 'dir');
}

async function testMigrateTree(lib) {
  const pathMod = path;

  /* 1. Fresh target: staging is published atomically. */
  {
    const root = tmpRoot('migrate-new');
    const src = path.join(root, 'vault');
    const target = path.join(root, 'migrated');
    makeSourceTree(src);
    const stats = await lib.__ohsidianMigrateTree(src, target, fs, pathMod)
      .then((s) => s, (e) => e);
    check('OHS-005 fresh target migration resolves', stats && stats.mode === 'rename',
      String(stats && stats.message || JSON.stringify(stats)));
    check('OHS-005 fresh target content matches',
      fs.readFileSync(path.join(target, 'a.md'), 'utf8') === 'alpha' &&
        fs.readFileSync(path.join(target, 'sub', 'deep', 'c.bin')).length === 8,
      listTree(target).join(','));
    check('OHS-005 staging directory removed on success',
      fs.readdirSync(root).filter((n) => n.indexOf('.ohsidian-migration-') === 0).length === 0,
      fs.readdirSync(root).join(','));
    fs.rmSync(root, { recursive: true, force: true });
  }

  /* 2. Existing EMPTY target: merged from staging, target kept. */
  {
    const root = tmpRoot('migrate-merge');
    const src = path.join(root, 'vault');
    const target = path.join(root, 'user-picked-empty');
    makeSourceTree(src);
    fs.mkdirSync(target, { recursive: true });
    const stats = await lib.__ohsidianMigrateTree(src, target, fs, pathMod)
      .then((s) => s, (e) => e);
    check('OHS-005 existing empty target migration resolves',
      stats && stats.mode === 'merge', String(stats && stats.message || JSON.stringify(stats)));
    check('OHS-005 existing empty target was filled',
      fs.readFileSync(path.join(target, 'a.md'), 'utf8') === 'alpha', listTree(target).join(','));
    fs.rmSync(root, { recursive: true, force: true });
  }

  /* 3. Mid-copy failure into an existing EMPTY target: the audit's OHS-005
     case - the target must stay empty and no staging may remain. */
  {
    const root = tmpRoot('migrate-fail');
    const src = path.join(root, 'vault');
    const target = path.join(root, 'user-picked-empty');
    makeSourceTree(src);
    fs.mkdirSync(target, { recursive: true });
    const badFs = Object.create(fs);
    badFs.copyFile = function (s, d, cb) {
      if (s.endsWith('b.md')) return cb(new Error('injected copy failure'));
      fs.copyFile(s, d, cb);
    };
    const err = await lib.__ohsidianMigrateTree(src, target, badFs, pathMod)
      .then(() => null, (e) => e);
    check('OHS-005 injected copy failure rejects',
      err instanceof Error && err.message.indexOf('injected') >= 0, String(err));
    check('OHS-005 existing empty target stays EMPTY after failure',
      fs.readdirSync(target).length === 0, fs.readdirSync(target).join(','));
    check('OHS-005 no staging left after failure',
      fs.readdirSync(root).filter((n) => n.indexOf('.ohsidian-migration-') === 0).length === 0,
      fs.readdirSync(root).join(','));
    check('OHS-005 source untouched by failed migration',
      fs.readFileSync(path.join(src, 'a.md'), 'utf8') === 'alpha');
    fs.rmSync(root, { recursive: true, force: true });
  }

  /* 4. Silent truncation: count/byte verification must catch it and clean up. */
  {
    const root = tmpRoot('migrate-verify');
    const src = path.join(root, 'vault');
    const target = path.join(root, 'new-target');
    makeSourceTree(src);
    const badFs = Object.create(fs);
    badFs.copyFile = function (s, d, cb) {
      if (s.endsWith('c.bin')) return fs.writeFile(d, Buffer.from([1]), cb);
      fs.copyFile(s, d, cb);
    };
    const err = await lib.__ohsidianMigrateTree(src, target, badFs, pathMod)
      .then(() => null, (e) => e);
    check('OHS-005 truncated copy detected by count/byte verification',
      err instanceof Error && err.message.indexOf('复制校验失败') >= 0, String(err));
    check('OHS-005 failed verification leaves no target',
      !fs.existsSync(target), fs.existsSync(target) ? listTree(target).join(',') : 'absent');
    fs.rmSync(root, { recursive: true, force: true });
  }

  /* 5. Merge-mode publish failure: one child is published, the next rename
     fails. Cleanup must remove the already-moved child and keep the user's
     (previously empty) target empty - audit §6.2 noted this path was untested. */
  {
    const root = tmpRoot('migrate-merge-fail');
    const src = path.join(root, 'vault');
    const target = path.join(root, 'user-picked-empty');
    write(path.join(src, 'aaa.md'), 'a');
    write(path.join(src, 'zzz.md'), 'z');
    fs.mkdirSync(target, { recursive: true });
    const badFs = Object.create(fs);
    badFs.renameSync = function (s) {
      if (String(s).indexOf('zzz.md') >= 0) throw new Error('injected rename failure');
      return fs.renameSync.apply(fs, arguments);
    };
    const err = await lib.__ohsidianMigrateTree(src, target, badFs, pathMod)
      .then(() => null, (e) => e);
    check('OHS-005 merge publish failure rejects',
      err instanceof Error && err.message.indexOf('injected') >= 0, String(err));
    check('OHS-005 merge publish failure leaves target EMPTY',
      fs.readdirSync(target).length === 0, fs.readdirSync(target).join(','));
    check('OHS-005 merge publish failure removes staging',
      fs.readdirSync(root).filter((n) => n.indexOf('.ohsidian-migration-') === 0).length === 0,
      fs.readdirSync(root).join(','));
    fs.rmSync(root, { recursive: true, force: true });
  }
}

(async () => {
  let lib;
  try {
    lib = loadSafetyLib();
  } catch (e) {
    console.error('SAFETY VERIFY: FAIL - ' + e.message);
    process.exit(1);
  }
  await testPathConfinement(lib);
  await testSaveBarrier(lib);
  await testCallOrReject(lib);
  await testPlanAndGuard(lib);
  await testMigrateTree(lib);

  console.log('SAFETY VERIFY: file-safety behaviour (source audit OHS-001/002/004/005)');
  for (const line of results) console.log(line);
  console.log(failures
    ? 'SAFETY VERIFY: FAILURES (' + failures + (skips ? ', skipped ' + skips : '') + ')'
    : 'SAFETY VERIFY: OK (' + (results.length - skips) + ' checks' +
      (skips ? ', ' + skips + ' skipped' : '') + ')');
  process.exit(failures ? 1 : 0);
})().catch((e) => {
  console.error('SAFETY VERIFY: ERROR - ' + (e && e.stack || e));
  process.exit(1);
});
