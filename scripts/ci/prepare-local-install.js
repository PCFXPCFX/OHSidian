#!/usr/bin/env node
/**
 * Local install (PC/2in1) packaging only supports deviceTypes ["2in1"].
 * The normal HAP build must keep tablet+2in1, so the local-install CI job
 * patches the module manifests inside its own disposable workspace and never
 * commits the result.
 */
import fs from 'node:fs';

const modules = [
  'electron/src/main/module.json5',
  'web_engine/src/main/module.json5',
  'account_quick_login/src/main/module.json5',
];

for (const file of modules) {
  const text = fs.readFileSync(file, 'utf8');
  const match = text.match(/"deviceTypes"\s*:\s*\[[\s\S]*?\]/);
  if (!match) {
    throw new Error('deviceTypes array not found in ' + file);
  }
  const patched = text.replace(match[0], '"deviceTypes": ["2in1"]');
  if (patched.indexOf('"tablet"') >= 0 && /"deviceTypes"\s*:\s*\[[^\]]*"tablet"/.test(patched)) {
    throw new Error('deviceTypes still contains tablet in ' + file);
  }
  fs.writeFileSync(file, patched);
  console.log('local-install: ' + file + ' deviceTypes -> ["2in1"]');
}
