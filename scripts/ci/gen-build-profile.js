#!/usr/bin/env node
/**
 * CI helper: generates build-profile.json5 from build-profile.example.json5.
 * - Strips the placeholder signing config (produces an UNSIGNED build target)
 *   unless SIGNING_JSON is set, in which case that JSON is used verbatim as
 *   app.signingConfigs and products[0].signingConfig points at it.
 * - With LOCAL_INSTALL=1, adds a second product `localinstall` for a local
 *   install APP (packOptions.installerMode=true). That product uses the
 *   signing config from LOCAL_SIGNING_JSON and maps the `default` module
 *   target to the new product. LOCAL_SIGNING_JSON is mandatory in that mode.
 * - Pins the device-validated SDK combination (compatible 6.0.2(22),
 *   target 6.1.1(24)); override via COMPATIBLE_SDK / TARGET_SDK env if ever
 *   needed. Keep compatibleSdkVersion <= 23: DevEco cloud testing rejects
 *   anything higher, and API 22 is the last version validated for the native
 *   middle layer.
 */
// ESM: scripts/package.json declares "type": "module".
import fs from 'node:fs';

const src = fs.readFileSync('build-profile.example.json5', 'utf8');
// Strip line comments (json5 superset). Only full-line // comments are used
// in the example file, so a conservative regex is enough - string values like
// "~/.ohos/config/x.cer" must not be touched. After stripping, the file is
// plain JSON; parse it with JSON.parse instead of eval so a changed example
// file cannot execute code in CI.
const stripped = src.replace(/^[ \t]*\/\/.*$/gm, '');
const cfg = JSON.parse(stripped);

cfg.app.signingConfigs = [];
delete cfg.app.products[0].signingConfig;

if (process.env.SIGNING_JSON) {
  const signing = JSON.parse(process.env.SIGNING_JSON);
  cfg.app.signingConfigs = [signing];
  cfg.app.products[0].signingConfig = signing.name;
}

cfg.app.products[0].compatibleSdkVersion =
  process.env.COMPATIBLE_SDK || '6.0.2(22)';
cfg.app.products[0].targetSdkVersion = process.env.TARGET_SDK || '6.1.1(24)';

if (process.env.LOCAL_INSTALL === '1') {
  if (!process.env.LOCAL_SIGNING_JSON) {
    throw new Error('LOCAL_SIGNING_JSON is required when LOCAL_INSTALL=1 ' +
      '(installerMode requires a signed build)');
  }
  const localSigning = JSON.parse(process.env.LOCAL_SIGNING_JSON);
  cfg.app.signingConfigs.push(localSigning);
  const localProduct = JSON.parse(JSON.stringify(cfg.app.products[0]));
  localProduct.name = 'localinstall';
  localProduct.signingConfig = localSigning.name;
  localProduct.buildOption = localProduct.buildOption || {};
  localProduct.buildOption.packOptions = Object.assign(
    {}, localProduct.buildOption.packOptions || {}, { installerMode: true });
  cfg.app.products.push(localProduct);
  // The entry module has an explicit target whose applyToProducts lists only
  // `default`; include the new product so assembleApp can resolve the entry.
  for (const moduleCfg of cfg.modules || []) {
    for (const target of moduleCfg.targets || []) {
      if (Array.isArray(target.applyToProducts) &&
        target.applyToProducts.includes('default') &&
        !target.applyToProducts.includes('localinstall')) {
        target.applyToProducts.push('localinstall');
      }
    }
  }
}

if (process.argv.includes('--check')) {
  const local = cfg.app.products.find((product) => product.name === 'localinstall');
  const electron = (cfg.modules || []).find((moduleCfg) => moduleCfg.name === 'electron');
  console.log(
    'build-profile check: products=' + cfg.app.products.map((product) => product.name).join(',') +
    (local ? ', installerMode=' +
      String(!!(local.buildOption && local.buildOption.packOptions &&
        local.buildOption.packOptions.installerMode)) : '') +
    ', applyToProducts=' +
    ((electron && electron.targets && electron.targets[0] &&
      electron.targets[0].applyToProducts) || []).join(',')
  );
  process.exit(0);
}

fs.writeFileSync('build-profile.json5', JSON.stringify(cfg, null, 2));
console.log(
  'build-profile.json5 generated:',
  'signing=' + (process.env.SIGNING_JSON ? 'ci' : 'unsigned') +
  (process.env.LOCAL_INSTALL === '1' ? ', localinstall=ci' : '') +
  ', target=' + cfg.app.products[0].targetSdkVersion
);
