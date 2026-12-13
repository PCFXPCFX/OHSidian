#!/usr/bin/env node
/**
 * Native engine library integrity gate (audit 2026-11-24 G-1; reworked by the
 * 2026-12-13 source audit OHS-003).
 *
 * electron/libs/arm64-v8a/*.so are git-LFS objects. A checkout or CI job that
 * skipped `git lfs pull` leaves the ~132-byte LFS pointer text in the working
 * tree; hvigor then packs that pointer as if it were the engine binary. The app
 * crashes on launch, and NONE of the asar gates can see it because they only
 * read the archive.
 *
 * The expected set is NOT hard-coded here anymore: it lives in
 * scripts/native-libs-manifest.json together with the engine baseline
 * (Electron / Chromium / Node). The previous hard-coded table still described
 * the pre-v40 engine (five libraries, old sizes), so the gate failed even on a
 * correct v40 tree - and a failing release gate is worse than no gate, because
 * it trains everyone to ignore it.
 *
 * This gate refuses LFS pointer files and non-ELF content, and pins size +
 * sha256 so a truncated or substituted library is caught too. When a file IS a
 * pointer it additionally verifies the pointer's oid/size against the manifest,
 * which distinguishes "never pulled LFS" from "wrong engine revision".
 *
 * Usage: node scripts/verify-native-libs.cjs [--allow-missing]
 *   --allow-missing  report missing libraries instead of failing (diagnostics
 *                    only; a release build must never use this)
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT = path.join(__dirname, '..');
const LIB_DIR = path.join(ROOT, 'electron', 'libs', 'arm64-v8a');
const MANIFEST = path.join(__dirname, 'native-libs-manifest.json');
const LFS_SIG = 'version https://git-lfs.github.com/spec/v1';
const ELF_MAGIC = Buffer.from([0x7f, 0x45, 0x4c, 0x46]);
const ALLOW_MISSING = process.argv.includes('--allow-missing');

let failures = 0;
let warnings = 0;
function ok(label) {
  console.log('  OK   ' + label);
}
function fail(label, detail) {
  console.log('  FAIL ' + label + (detail ? ' :: ' + detail : ''));
  failures++;
}
function warn(label) {
  console.log('  WARN ' + label);
  warnings++;
}
function check(label, cond, detail) {
  if (cond) ok(label); else fail(label, detail);
}

function readManifest() {
  let raw;
  try {
    raw = fs.readFileSync(MANIFEST, 'utf8');
  } catch (e) {
    console.error('NATIVE-LIBS VERIFY: FAIL - cannot read ' + MANIFEST + ' :: ' + e.message);
    process.exit(1);
  }
  let doc;
  try {
    doc = JSON.parse(raw);
  } catch (e) {
    console.error('NATIVE-LIBS VERIFY: FAIL - ' + MANIFEST + ' is not valid JSON :: ' + e.message);
    process.exit(1);
  }
  if (!doc || typeof doc.libraries !== 'object' || doc.libraries === null) {
    console.error('NATIVE-LIBS VERIFY: FAIL - ' + MANIFEST + ' has no "libraries" object');
    process.exit(1);
  }
  return doc;
}

function parseLfsPointer(buf) {
  const text = buf.slice(0, 512).toString('utf8');
  if (!text.startsWith(LFS_SIG)) return null;
  const out = {};
  for (const line of text.split('\n')) {
    const m = line.match(/^oid sha256:([0-9a-f]{64})\s*$/);
    if (m) out.oid = m[1];
    const s = line.match(/^size (\d+)\s*$/);
    if (s) out.size = Number(s[1]);
  }
  return out;
}

const manifest = readManifest();
const baseline = manifest.baseline || {};
const expected = manifest.libraries;

console.log('NATIVE-LIBS VERIFY: baseline ' + (baseline.name || '(unnamed)') +
  ' [electron ' + (baseline.electron || '?') + ', chromium ' + (baseline.chromium || '?') +
  ', node ' + (baseline.node || '?') + ']');

if (!fs.existsSync(LIB_DIR)) {
  console.error('NATIVE-LIBS VERIFY: FAIL - missing directory ' + LIB_DIR);
  process.exit(1);
}

const present = fs.readdirSync(LIB_DIR).filter((f) => f.endsWith('.so')).sort();
const expectedNames = Object.keys(expected).sort();

/* OHS-003: the manifest itself must describe exactly the shipped set - an extra
   or an abandoned library is a real mismatch, not a warning. */
for (const name of expectedNames) {
  if (present.indexOf(name) < 0) {
    if (ALLOW_MISSING) warn(name + ' present :: file missing (allowed in diagnostics mode)');
    else fail(name + ' present', 'file missing');
  }
}
for (const name of present) {
  if (expectedNames.indexOf(name) < 0) {
    const abandoned = Array.isArray(baseline.abandonedLibraries) &&
      baseline.abandonedLibraries.indexOf(name) >= 0;
    fail('unexpected library ' + name, abandoned
      ? 'belongs to a PREVIOUS engine baseline - remove it from electron/libs/arm64-v8a'
      : 'not pinned in ' + path.relative(ROOT, MANIFEST));
  }
}

for (const name of expectedNames) {
  const want = expected[name] || {};
  const file = path.join(LIB_DIR, name);
  if (!fs.existsSync(file)) continue;
  const buf = fs.readFileSync(file);
  const pointer = parseLfsPointer(buf);
  if (pointer) {
    /* Not pulled. Still compare the recorded oid/size: a *wrong revision* of
       the pointer is a different failure than "LFS never ran". The labels
       describe the OBSERVED failure, not the wanted state (audit A-05: the
       first label used to read "is not an LFS pointer" on a file that IS one). */
    fail(name + ' is an LFS pointer (not pulled)', 'run `git lfs pull`');
    if (want.sha256 && pointer.oid && pointer.oid !== want.sha256) {
      fail(name + ' LFS pointer oid equals the manifest oid', 'pointer=' + pointer.oid +
        ' manifest=' + want.sha256 + ' (WRONG engine revision, not just unpulled)');
    }
    if (typeof want.size === 'number' && typeof pointer.size === 'number' && pointer.size !== want.size) {
      fail(name + ' LFS pointer size equals the manifest size', 'pointer=' + pointer.size +
        ' manifest=' + want.size);
    }
    continue;
  }
  check(name + ' is an ELF shared object', buf.length >= 4 && buf.slice(0, 4).equals(ELF_MAGIC),
    'magic=' + buf.slice(0, 4).toString('hex'));
  if (typeof want.size === 'number') {
    check(name + ' size ' + want.size, buf.length === want.size, 'got ' + buf.length);
  }
  if (typeof want.sha256 === 'string') {
    const sha = crypto.createHash('sha256').update(buf).digest('hex');
    check(name + ' sha256 pinned', sha === want.sha256, 'got ' + sha);
  }
}

const pinned = expectedNames.length;
if (failures) {
  console.log('NATIVE-LIBS VERIFY: FAILURES (' + failures + ')' +
    (warnings ? ', warnings (' + warnings + ')' : ''));
  console.log('  hint: update scripts/native-libs-manifest.json + docs/ENGINE-NOTES.md ' +
    '+ docs/RELEASE.md in the SAME commit as the .so replacement.');
  process.exit(1);
}
console.log('NATIVE-LIBS VERIFY: OK (' + pinned + ' libraries, ELF + size + sha256; ' +
  'manifest ' + path.relative(ROOT, MANIFEST) + ')');
process.exit(0);
