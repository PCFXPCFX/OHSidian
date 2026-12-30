#!/usr/bin/env node
/**
 * Permission gate: each module's requestPermissions set must match its
 * baseline. An intentional add/remove updates scripts/permissions-baseline.json
 * in the same commit with a one-line reason.
 *
 * Baselines are per module (not merged): a permission dropped from one
 * manifest must not disappear behind an identical declaration in another.
 * Only requestPermissions is read; definePermissions is a different contract.
 */
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { readRequestPermissionNames } = require('./manifest-request-permissions.cjs');

const ROOT = path.join(__dirname, '..');
const MODULES = [
  ['electron', 'electron/src/main/module.json5'],
  ['web_engine', 'web_engine/src/main/module.json5'],
];
const baselinePath = path.join(__dirname, 'permissions-baseline.json');

let baseline;
try {
  baseline = JSON.parse(fs.readFileSync(baselinePath, 'utf8'));
} catch (error) {
  console.error('PERMISSION-DRIFT: cannot read baseline: ' + error.message);
  process.exit(1);
}
const declared = baseline.modules;
if (!declared || typeof declared !== 'object' || Array.isArray(declared)) {
  console.error('PERMISSION-DRIFT: baseline.modules must be an object');
  process.exit(1);
}
const baselineNames = Object.keys(declared).sort();
const sourceNames = MODULES.map(([name]) => name).sort();
if (baselineNames.join(',') !== sourceNames.join(',')) {
  console.error('PERMISSION-DRIFT: baseline modules [' + baselineNames.join(', ') +
    '] do not match source modules [' + sourceNames.join(', ') + ']');
  process.exit(1);
}

let failed = false;
let total = 0;
for (const [moduleName, rel] of MODULES) {
  const expected = declared[moduleName];
  if (!expected || typeof expected !== 'object' || Array.isArray(expected)) {
    console.error('PERMISSION-DRIFT: ' + moduleName + ': baseline must be a name -> reason object');
    failed = true;
    continue;
  }
  for (const [name, reason] of Object.entries(expected)) {
    if (!/^ohos\.permission\.[A-Za-z0-9_.]+$/.test(name) ||
      typeof reason !== 'string' || reason.trim() === '') {
      console.error('PERMISSION-DRIFT: ' + moduleName + ': invalid baseline entry ' + name);
      failed = true;
    }
  }

  let actual;
  try {
    actual = readRequestPermissionNames(path.join(ROOT, rel));
  } catch (error) {
    console.error('PERMISSION-DRIFT: ' + rel + ': ' + error.message);
    failed = true;
    continue;
  }
  total += actual.length;
  const counts = new Map();
  for (const name of actual) counts.set(name, (counts.get(name) || 0) + 1);
  const duplicates = [...counts].filter(([, count]) => count > 1).map(([name]) => name);
  const missing = Object.keys(expected).filter((name) => !counts.has(name));
  const added = actual.filter((name, index) => actual.indexOf(name) === index && !(name in expected));
  if (missing.length || added.length || duplicates.length) {
    failed = true;
    console.error('PERMISSION-DRIFT: ' + rel + ' missing=[' + missing.join(', ') +
      '] added=[' + added.join(', ') + '] duplicate=[' + duplicates.join(', ') + ']');
  }
}

if (failed) {
  console.error('PERMISSION-DRIFT: FAIL. If intentional, update scripts/permissions-baseline.json ' +
    'in the same commit with a one-line reason for every change.');
  process.exit(1);
}
console.log('PERMISSION-DRIFT: OK (' + total + ' requests in ' + MODULES.length +
  ' modules match scripts/permissions-baseline.json)');
