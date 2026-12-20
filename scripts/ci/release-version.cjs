#!/usr/bin/env node
'use strict';
/**
 * Resolve and validate the CI release version.
 *
 * Tag builds (GITHUB_REF_TYPE=tag):
 *   vX.Y.Z-rc.N -> versionName X.Y.Z-rc.N, versionCode base + N, prerelease
 *   vX.Y.Z      -> versionName X.Y.Z,       versionCode base + 99, stable
 *   base = X * 1000000 + Y * 10000 + Z * 100
 *
 * The committed AppScope/app.json5 must already match the resolved tag value;
 * CI validates it instead of silently rewriting the file.
 *
 * REL-01: the base+99 rule applies to new tags created after this change.
 * Historical tags (v2.3.0 was released as 2030000; the branch dev build uses
 * 2030055) are never re-tagged. Re-running such a tag is intentionally
 * rejected by the app.json5 equality check instead of silently changing its
 * versionCode.
 *
 * Non-tag builds (workflow_dispatch on a branch): use app.json5 as-is.
 *
 * Usage:
 *   node scripts/ci/release-version.cjs [--github-output FILE]
 *   node scripts/ci/release-version.cjs --self-test
 */
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..', '..');
const APP_JSON5 = path.join(ROOT, 'AppScope', 'app.json5');
const VERSION_BODY = '(0|[1-9]\\d*)\\.(0|[1-9]\\d*)\\.(0|[1-9]\\d*)';
const VERSION_NAME_RE = new RegExp('^' + VERSION_BODY + '(?:-rc\\.([1-9]\\d*))?$');
const TAG_RE = new RegExp('^v' + VERSION_BODY + '(?:-rc\\.([1-9]\\d*))?$');

function fail(message) {
  throw new Error(message);
}

function rcNumber(raw) {
  if (raw === undefined) return null;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < 1 || value > 98) {
    fail('RC number must be 1..98 (got "' + raw + '")');
  }
  return value;
}

function baseCode(major, minor, patch) {
  const base = major * 1000000 + minor * 10000 + patch * 100;
  if (!Number.isSafeInteger(base) || base < 0) fail('version number is too large');
  return base;
}

function readAppJson5() {
  const source = fs.readFileSync(APP_JSON5, 'utf8');
  const versionName = (source.match(/"versionName"\s*:\s*"([^"]+)"/) || [])[1];
  const versionCode = (source.match(/"versionCode"\s*:\s*(\d+)/) || [])[1];
  if (!versionName || !versionCode) {
    fail('AppScope/app.json5 must declare versionName and versionCode');
  }
  return { versionName, versionCode: Number(versionCode) };
}

function resolveTag(tag) {
  const match = TAG_RE.exec(tag);
  if (!match) fail('tag "' + tag + '" must match vX.Y.Z or vX.Y.Z-rc.N');
  const base = baseCode(Number(match[1]), Number(match[2]), Number(match[3]));
  const rc = rcNumber(match[4]);
  return {
    versionName: tag.slice(1),
    versionCode: rc === null ? base + 99 : base + rc,
    prerelease: rc !== null,
  };
}

function resolveVersionName(versionName) {
  const match = VERSION_NAME_RE.exec(versionName);
  if (!match) fail('versionName "' + versionName + '" must be X.Y.Z or X.Y.Z-rc.N');
  const base = baseCode(Number(match[1]), Number(match[2]), Number(match[3]));
  const rc = rcNumber(match[4]);
  return { versionCode: rc === null ? null : base + rc, prerelease: rc !== null };
}

function validateTagForApp(tag, app) {
  const resolved = resolveTag(tag);
  if (app.versionName !== resolved.versionName) {
    fail('AppScope/app.json5 versionName is "' + app.versionName +
      '" but tag requires "' + resolved.versionName + '"');
  }
  if (app.versionCode !== resolved.versionCode) {
    fail('AppScope/app.json5 versionCode is ' + app.versionCode +
      ' but tag requires ' + resolved.versionCode +
      ' (base+N for RC, base+99 for stable)');
  }
  return resolved;
}

function resolve(env) {
  const refType = env.GITHUB_REF_TYPE || '';
  const refName = env.GITHUB_REF_NAME || '';
  if (refType === 'tag') {
    return validateTagForApp(refName, readAppJson5());
  }
  const app = readAppJson5();
  const info = resolveVersionName(app.versionName);
  if (info.prerelease && app.versionCode !== info.versionCode) {
    fail('AppScope/app.json5 versionCode is ' + app.versionCode +
      ' but versionName "' + app.versionName + '" requires ' + info.versionCode);
  }
  return { versionName: app.versionName, versionCode: app.versionCode,
    prerelease: info.prerelease };
}

function expectFailure(fn, label) {
  let failed = false;
  try {
    fn();
  } catch (e) {
    failed = true;
  }
  if (!failed) fail('self-test expected failure: ' + label);
}

function selfTest() {
  const stable = resolveTag('v2.4.0');
  if (stable.versionName !== '2.4.0' || stable.versionCode !== 2040099 ||
      stable.prerelease !== false) fail('stable tag mapping is wrong');
  const rc1 = resolveTag('v2.4.0-rc.1');
  if (rc1.versionName !== '2.4.0-rc.1' || rc1.versionCode !== 2040001 ||
      rc1.prerelease !== true) fail('rc.1 tag mapping is wrong');
  const rc98 = resolveTag('v2.4.0-rc.98');
  if (rc98.versionCode !== 2040098) fail('rc.98 code is wrong');
  const legacyStable = resolveTag('v2.3.0');
  if (legacyStable.versionName !== '2.3.0' || legacyStable.versionCode !== 2030099 ||
      legacyStable.prerelease !== false) fail('legacy stable mapping is wrong');
  expectFailure(
    () => validateTagForApp('v2.3.0', { versionName: '2.3.0', versionCode: 2030000 }),
    'historical v2.3.0 tag with released code 2030000');
  if (validateTagForApp('v2.3.0',
    { versionName: '2.3.0', versionCode: 2030099 }).versionCode !== 2030099) {
    fail('legacy stable validation did not accept base+99');
  }
  for (const bad of ['v2.4.0-rc.0', 'v2.4.0-rc.99', 'v2.4.0-rc.01',
    'v2.4.0-rc1', '2.4.0', 'v2.4']) {
    expectFailure(() => resolveTag(bad), bad);
  }
  if (resolveVersionName('2.4.0-rc.1').prerelease !== true) fail('rc detection failed');
  if (resolveVersionName('2.4.0').prerelease !== false) fail('stable detection failed');
  console.log('release-version self-test: OK');
}

function main(argv) {
  let githubOutput = '';
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--self-test') {
      selfTest();
      return;
    }
    if (argv[i] === '--github-output') {
      githubOutput = argv[++i] || '';
      continue;
    }
    fail('unknown argument: ' + argv[i]);
  }
  const resolved = resolve(process.env);
  const outputs = [
    'version=' + resolved.versionName,
    'version_code=' + resolved.versionCode,
    'prerelease=' + (resolved.prerelease ? 'true' : 'false'),
  ];
  if (githubOutput) fs.appendFileSync(githubOutput, outputs.join('\n') + '\n');
  console.log('release version: ' + resolved.versionName +
    ' (code ' + resolved.versionCode + ', prerelease ' + resolved.prerelease + ')');
}

try {
  main(process.argv.slice(2));
} catch (error) {
  console.error('release-version: FAIL - ' + error.message);
  process.exit(1);
}
