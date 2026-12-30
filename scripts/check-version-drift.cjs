#!/usr/bin/env node
/**
 * Version / revision / native-manifest consistency gate.
 *
 * The 2026-12-13 source audit OHS-003 and §3.3 found the real failure mode of
 * this repository: the engine floor was upgraded (v40, three libraries) but the
 * release gate (verify-native-libs) and parts of the docs still described the
 * old five-library base. A gate that fails on a correct tree, or a doc that
 * promises something the code no longer does, trains everyone to ignore both.
 *
 * This script binds the four places that MUST move together:
 *   1. AppScope/app.json5                     versionName / versionCode
 *   2. scripts/patches/touch-mode.js          OHSIDIAN_PATCH_REV
 *   3. scripts/verify-asar.cjs                the rev assertion + injected marker
 *   4. scripts/native-libs-manifest.json      the engine baseline + .so pins
 * and cross-checks the user-facing documents that restate them
 * (docs/ENGINE-NOTES.md, docs/CHANGELOG.md, docs/RELEASE.md).
 *
 * Usage: node scripts/check-version-drift.cjs
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const P = (rel) => path.join(ROOT, rel);

let failures = 0;
let checks = 0;
function check(label, cond, detail) {
  checks++;
  if (cond) {
    console.log('  OK   ' + label);
  } else {
    console.log('  FAIL ' + label + (detail ? ' :: ' + detail : ''));
    failures++;
  }
}

function read(rel) {
  return fs.readFileSync(P(rel), 'utf8');
}

function readJson(rel) {
  return JSON.parse(read(rel));
}

function fail(message) {
  console.error('VERSION-DRIFT: FAIL - ' + message);
  process.exit(1);
}

function formatSize(n) {
  return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

/* ---------- inputs ---------- */
const appJson = read('AppScope/app.json5');
const touchMode = read('scripts/patches/touch-mode.js');
const verifyAsar = read('scripts/verify-asar.cjs');
const engineNotes = read('docs/ENGINE-NOTES.md');
const changelog = read('docs/CHANGELOG.md');
const releaseDoc = read('docs/RELEASE.md');

let manifest;
try {
  manifest = readJson('scripts/native-libs-manifest.json');
} catch (e) {
  fail('scripts/native-libs-manifest.json is missing or invalid JSON: ' + e.message);
}
if (!manifest.libraries || typeof manifest.libraries !== 'object') {
  fail('manifest has no "libraries" object');
}
const libNames = Object.keys(manifest.libraries).sort();

/* ---------- 1. app version ---------- */
const versionName = (appJson.match(/"versionName"\s*:\s*"([^"]+)"/) || [])[1];
const versionCode = (appJson.match(/"versionCode"\s*:\s*(\d+)/) || [])[1];
check('app.json5 declares versionName', !!versionName, 'missing');
check('app.json5 declares versionCode', !!versionCode, 'missing');
if (versionName && versionCode) {
  check('CHANGELOG has a section for version ' + versionName,
    changelog.indexOf('## ' + versionName) >= 0, 'no "## ' + versionName + '" heading');
  check('CHANGELOG states versionCode ' + versionCode,
    changelog.indexOf('versionCode ' + versionCode) >= 0, 'versionCode mismatch');
}

/* ---------- 2. renderer patch revision ---------- */
const revMatch = touchMode.match(/var OHSIDIAN_PATCH_REV="(\d+)";/);
const rev = revMatch ? revMatch[1] : '';
check('touch-mode.js declares OHSIDIAN_PATCH_REV', !!rev, 'constant missing');

const markerMatch = verifyAsar.match(/'app touch patch rev (\d+)':\s*app\.includes\('var OHSIDIAN_PATCH_REV="(\d+)";'\)/);
check('verify-asar.cjs pins the same patch revision',
  !!markerMatch && markerMatch[1] === rev && markerMatch[2] === rev,
  markerMatch ? 'verify-asar=' + markerMatch[1] + '/' + markerMatch[2] + ' source=' + rev
    : 'no "app touch patch rev N" assertion found in verify-asar.cjs');

const notesRev = (engineNotes.match(/\|\s*渲染补丁\s*\|\s*rev\s*(\d+)\s*\|/) || [])[1];
check('ENGINE-NOTES renders the same patch revision',
  !!notesRev && notesRev === rev, 'ENGINE-NOTES rev=' + (notesRev || '?') + ' source=' + (rev || '?'));

const changelogRev = (changelog.match(/渲染补丁\s*`rev\s*(\d+)`/) || [])[1];
check('CHANGELOG renders the same patch revision',
  !!changelogRev && changelogRev === rev,
  'CHANGELOG rev=' + (changelogRev || '?') + ' source=' + (rev || '?'));

/* ---------- 3. native library manifest <-> tree <-> docs ---------- */
const libDir = P('electron/libs/arm64-v8a');
if (!fs.existsSync(libDir)) {
  fail('electron/libs/arm64-v8a is missing');
}
const present = fs.readdirSync(libDir).filter((f) => f.endsWith('.so')).sort();
check('manifest libraries match electron/libs/arm64-v8a (' + libNames.join(', ') + ')',
  present.length === libNames.length && present.every((n, i) => n === libNames[i]),
  'dir=' + present.join(',') + ' manifest=' + libNames.join(','));

const baseline = manifest.baseline || {};
check('manifest names the engine baseline', typeof baseline.name === 'string' && baseline.name.length > 0);
for (const key of ['electron', 'chromium', 'node']) {
  const value = baseline[key];
  check('ENGINE-NOTES states the manifest ' + key + ' (' + value + ')',
    typeof value === 'string' && engineNotes.indexOf(value) >= 0,
    'value not found in docs/ENGINE-NOTES.md');
}
for (const name of libNames) {
  const want = manifest.libraries[name] || {};
  const sizeText = formatSize(want.size);
  check('ENGINE-NOTES states ' + name + ' size ' + sizeText,
    engineNotes.indexOf(sizeText) >= 0, 'size not found');
  const sha = String(want.sha256 || '');
  const shortSha = sha.slice(0, 8) + '…' + sha.slice(-4);
  check('ENGINE-NOTES states ' + name + ' sha256 prefix ' + shortSha,
    engineNotes.indexOf(shortSha) >= 0, 'sha prefix not found');
}
/* Libraries that belonged to a PREVIOUS engine baseline must not be pinned in
   the current table / release checklist. (They may still appear in archived
   history - that is why this looks at the curated docs only.) */
for (const abandoned of baseline.abandonedLibraries || []) {
  const pattern = new RegExp('\\|\\s*`' + abandoned.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '`\\s*\\|');
  check('ENGINE-NOTES does not pin abandoned library ' + abandoned,
    !pattern.test(engineNotes), 'still listed in the current baseline table');
  check('RELEASE.md does not require abandoned library ' + abandoned,
    releaseDoc.indexOf('`' + abandoned + '`') < 0, 'still mentioned as required');
}

/* ---------- 4. release gate documentation ---------- */
check('RELEASE.md wires verify-native-libs', releaseDoc.indexOf('verify-native-libs') >= 0);
check('RELEASE.md wires verify-safety', releaseDoc.indexOf('verify-safety') >= 0);
check('RELEASE.md wires check-version-drift', releaseDoc.indexOf('check-version-drift') >= 0);
check('RELEASE.md wires check-docs', releaseDoc.indexOf('check-docs') >= 0);
check('RELEASE.md wires verify-engine-license', releaseDoc.indexOf('verify-engine-license') >= 0);
check('RELEASE.md states the native library count (' + libNames.length + ' 只 .so)',
  releaseDoc.indexOf(libNames.length + ' 只 `.so`') >= 0 ||
    releaseDoc.indexOf(libNames.length + ' 只 .so') >= 0,
  'expected "' + libNames.length + ' 只 .so"');

/* ---------- 4b. branch-scope declarations ---------- */
const scopePath = P('scripts/branch-scope.json');
if (fs.existsSync(scopePath)) {
  let scope;
  try {
    scope = readJson('scripts/branch-scope.json');
  } catch (e) {
    fail('scripts/branch-scope.json is invalid JSON: ' + e.message);
  }
  check('branch-scope declares the same engine baseline as the native manifest',
    scope.engine === baseline.name,
    'branch-scope=' + scope.engine + ' manifest=' + baseline.name);
  for (const entry of scope.knownUnported || []) {
    let docText = '';
    try { docText = read(entry.doc); } catch (e) { docText = ''; }
    check('branch-scope entry "' + entry.gate + '" points at ' + entry.doc,
      docText.length > 0, 'doc missing');
    check('branch-scope entry "' + entry.gate + '" anchor exists in its doc',
      !!entry.docAnchor && docText.indexOf(entry.docAnchor) >= 0,
      'anchor "' + entry.docAnchor + '" not found');
    // Audit A-02: a declared unported gate must not be advertised as shipped.
    for (const claimText of (entry.mustNotClaim || [])) {
      check('CHANGELOG does not claim unported gate "' + entry.gate + '"',
        changelog.indexOf(claimText) < 0,
        'CHANGELOG still contains "' + claimText + '"');
    }
    for (const stateText of (entry.mustState || [])) {
      check('CHANGELOG states the gap for unported gate "' + entry.gate + '"',
        changelog.indexOf(stateText) >= 0,
        'CHANGELOG is missing "' + stateText + '"');
    }
  }
} else {
  check('scripts/branch-scope.json present', false, 'missing declaration file');
}

/* ---------- 5. CI actually runs the gates ---------- */
const workflow = P('.github/workflows/build-release.yml');
if (fs.existsSync(workflow)) {
  const wf = fs.readFileSync(workflow, 'utf8');
  for (const gate of ['verify-native-libs.cjs', 'verify-safety.cjs',
    'verify-window-machine.cjs', 'verify-mode-file.cjs', 'verify-workflows.cjs',
    'check-version-drift.cjs', 'check-docs.cjs', 'verify-engine-license.cjs']) {
    check('CI runs ' + gate, wf.indexOf(gate) >= 0, 'step missing in build-release.yml');
  }
} else {
  check('CI workflow present', false, '.github/workflows/build-release.yml missing');
}

console.log(failures
  ? 'VERSION-DRIFT: FAILURES (' + failures + '/' + checks + ')'
  : 'VERSION-DRIFT: OK (' + checks + ' checks: version ' + versionName + ' / patch rev ' +
    rev + ' / ' + libNames.length + ' native libraries)');
process.exit(failures ? 1 : 0);
