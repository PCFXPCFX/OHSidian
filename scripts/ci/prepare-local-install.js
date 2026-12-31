#!/usr/bin/env node
/**
 * Local install (PC/2in1) packaging only supports deviceTypes ["2in1"].
 * The normal HAP build must keep tablet+2in1, so the local-install CI job
 * patches the module manifests inside its own disposable workspace and never
 * commits the result.
 *
 * It also drops restricted ACL requests from the disposable manifests because
 * the local-install APP's Developer ID profile does not carry them:
 *   - SYSTEM_FLOAT_WINDOW is only approved for video calls / screen sharing;
 *   - KEEP_BACKGROUND_RUNNING_SYSTEM (tablet taskKeeping ACL) was withdrawn
 *     from the HAP manifest on 2026-12-31. It stays in the strip list as
 *     defence in depth; the remover is a no-op when the entry is absent.
 * The HAP release workflow is untouched and still declares SYSTEM_FLOAT_WINDOW.
 */
import fs from 'node:fs';

const modules = [
  'electron/src/main/module.json5',
  'web_engine/src/main/module.json5',
  'account_quick_login/src/main/module.json5',
];

const RESTRICTED_PERMISSIONS = [
  'ohos.permission.SYSTEM_FLOAT_WINDOW',
  'ohos.permission.KEEP_BACKGROUND_RUNNING_SYSTEM',
];

function removePermission(text, file, name) {
  const needle = '"' + name + '"';
  const occurrences = text.split(needle).length - 1;
  if (occurrences === 0) {
    return text;
  }
  if (occurrences !== 1) {
    throw new Error(name + ' appears ' + occurrences + ' times in ' + file);
  }
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const pattern = new RegExp(
    '^[ \\t]*\\{[ \\t\\r\\n]*"name"[ \\t\\r\\n]*:[ \\t\\r\\n]*"' + escaped +
    '"[ \\t\\r\\n]*\\}[ \\t]*,?[ \\t]*\\r?\\n',
    'm'
  );
  const patched = text.replace(pattern, '');
  if (patched === text) {
    throw new Error('failed to remove ' + name + ' object from ' + file);
  }
  if (patched.includes(needle)) {
    throw new Error(name + ' still present in ' + file);
  }
  return patched;
}

for (const file of modules) {
  const text = fs.readFileSync(file, 'utf8');
  const match = text.match(/"deviceTypes"\s*:\s*\[[\s\S]*?\]/);
  if (!match) {
    throw new Error('deviceTypes array not found in ' + file);
  }
  let patched = text.replace(match[0], '"deviceTypes": ["2in1"]');
  if (patched.indexOf('"tablet"') >= 0 && /"deviceTypes"\s*:\s*\[[^\]]*"tablet"/.test(patched)) {
    throw new Error('deviceTypes still contains tablet in ' + file);
  }
  for (const permission of RESTRICTED_PERMISSIONS) {
    const withoutPermission = removePermission(patched, file, permission);
    if (withoutPermission !== patched) {
      console.log('local-install: ' + file + ' removed ' + permission);
    }
    patched = withoutPermission;
  }
  fs.writeFileSync(file, patched);
  console.log('local-install: ' + file + ' deviceTypes -> ["2in1"]');
}
