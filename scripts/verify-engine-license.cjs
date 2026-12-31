#!/usr/bin/env node
/*
 * Release guard for the CPF-Electron/Electron engine attribution (2026-12-31).
 *
 * The runtime is CPF-Electron/Electron tag v40.0.1, whose repository root
 * LICENSE is MIT. Its copyright and permission notice must travel with the
 * HAP. This gate pins the upstream license text, the provenance notice, the
 * manifest metadata, and the copies packaged under resources/resfile/licenses.
 */
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const ROOT = path.resolve(__dirname, '..');
const EXPECTED = {
  org: 'CPF-Electron',
  repo: 'CPF-Electron/Electron',
  tag: 'v40.0.1',
  commit: 'b59ade8e8533e6c6f1b444294256f1004f6436a9',
  licenseSha256: '5154e165bd6c2cc0cfbcd8916498c7abab0497923bafcd5cb07673fe8480087d',
  releaseZip: 'v40.0.1.20261028.2-release.zip',
  releaseZipSha256: '5268fe3c994ec2ce48a999fd6b5029d9cb0e409b07c0395e2a6072e50cb3e1ac',
};
const LICENSE_REL = 'web_engine/src/main/resources/resfile/licenses/engine/CPF-Electron-LICENSE.txt';
const NOTICE_REL = 'web_engine/src/main/resources/resfile/licenses/engine/CPF-Electron-NOTICE.txt';
const PACKAGED_NOTICES_REL = 'web_engine/src/main/resources/resfile/licenses/THIRD-PARTY-NOTICES.md';
const PACKAGED_PROJECT_LICENSE_REL = 'web_engine/src/main/resources/resfile/licenses/OHSidian-LICENSE.txt';

let failures = 0;
let checks = 0;
function check(name, ok, detail) {
  checks++;
  if (!ok) failures++;
  console.log((ok ? '  OK   ' : '  FAIL ') + name + (detail ? ' - ' + detail : ''));
}
function read(rel) {
  return fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n');
}
function sha256(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

try {
  const manifest = JSON.parse(read('scripts/native-libs-manifest.json'));
  const up = manifest.baseline || {};
  check('native manifest pins CPF-Electron organization', up.upstreamOrg === EXPECTED.org);
  check('native manifest pins CPF-Electron/Electron repository', up.upstreamRepo === EXPECTED.repo);
  check('native manifest pins upstream release tag', up.upstreamTag === EXPECTED.tag);
  check('native manifest pins upstream tag commit', up.upstreamCommit === EXPECTED.commit);
  check('native manifest declares MIT license', up.upstreamLicense === 'MIT');
  check('native manifest points at the packaged upstream license',
    up.upstreamLicenseFile === LICENSE_REL);
  check('native manifest pins upstream license sha256',
    up.upstreamLicenseSha256 === EXPECTED.licenseSha256);

  const licenseBuf = fs.readFileSync(path.join(ROOT, LICENSE_REL));
  const license = licenseBuf.toString('utf8');
  check('CPF-Electron license sha256 equals the upstream v40.0.1 file',
    sha256(licenseBuf) === EXPECTED.licenseSha256, sha256(licenseBuf));
  check('CPF-Electron license carries both copyright lines',
    license.includes('Copyright (c) Electron contributors') &&
    license.includes('Copyright (c) 2013-2020 GitHub Inc.'));
  check('CPF-Electron license is the full MIT permission text',
    license.includes('Permission is hereby granted, free of charge') &&
    license.includes('The above copyright notice and this permission notice shall be') &&
    license.includes('THE SOFTWARE IS PROVIDED "AS IS"'));

  const notice = read('THIRD-PARTY-NOTICES.md');
  check('THIRD-PARTY-NOTICES names the CPF-Electron organization',
    notice.includes('CPF-Electron') && notice.includes('CPF-Electron/Electron'));
  check('THIRD-PARTY-NOTICES names the exact tag and commit',
    notice.includes(EXPECTED.tag) && notice.includes(EXPECTED.commit));
  check('THIRD-PARTY-NOTICES records the MIT license and packaged text',
    notice.includes('**MIT**') && notice.includes('CPF-Electron-LICENSE.txt') &&
    notice.includes(EXPECTED.licenseSha256));
  check('THIRD-PARTY-NOTICES records release zip and checksum',
    notice.includes(EXPECTED.releaseZip) && notice.includes(EXPECTED.releaseZipSha256));
  check('THIRD-PARTY-NOTICES closes the old L0-5 unknown-license gap',
    !notice.includes('L0-5 未结项') && notice.includes('缺口据此关闭'));

  const packagedNotice = read(PACKAGED_NOTICES_REL);
  check('packaged third-party notices equal the tracked root notice',
    packagedNotice === notice);
  const projectLicense = read('LICENSE');
  const packagedProjectLicense = read(PACKAGED_PROJECT_LICENSE_REL);
  check('packaged OHSidian LICENSE equals the tracked root LICENSE',
    packagedProjectLicense === projectLicense);
  check('OHSidian LICENSE does not claim the engine is under BSD',
    projectLicense.includes('CPF-Electron/Electron') && projectLicense.includes('MIT') &&
    !projectLicense.includes('under the same BSD 3-Clause statement') &&
    !projectLicense.includes('同样\n以 BSD 3-Clause'));
  check('OHSidian LICENSE is plain text (no Markdown headings, links, emphasis or code spans)',
    !projectLicense.includes('**') && !projectLicense.includes('`') &&
    !/\]\([^)]*\)/.test(projectLicense) && !/^#{1,6}\s/m.test(projectLicense));

  const engineNotice = read(NOTICE_REL);
  check('packaged engine notice names organization, repo, tag and commit',
    engineNotice.includes('CPF-Electron') && engineNotice.includes('CPF-Electron/Electron') &&
    engineNotice.includes(EXPECTED.tag) && engineNotice.includes(EXPECTED.commit));
  check('packaged engine notice records MIT and upstream license sha256',
    engineNotice.includes('MIT') && engineNotice.includes(EXPECTED.licenseSha256));

  for (const rel of ['README.md', 'README_EN.md', 'docs/ENGINE-NOTES.md',
    'docs/ELECTRON-UPGRADE-GUIDE.md']) {
    const text = read(rel);
    check(rel + ' names CPF-Electron/Electron and MIT',
      text.includes('CPF-Electron/Electron') && text.includes('MIT'));
  }

  console.log('ENGINE-LICENSE VERIFY: ' + (failures ? 'FAILURES (' + failures + '/' + checks + ')'
    : 'OK (' + checks + ' checks; ' + EXPECTED.org + ' / ' + EXPECTED.repo + ' ' +
      EXPECTED.tag + ' MIT, full notice packaged)'));
  process.exit(failures ? 1 : 0);
} catch (error) {
  console.error('ENGINE-LICENSE VERIFY: ERROR ' + error.message);
  process.exit(1);
}
