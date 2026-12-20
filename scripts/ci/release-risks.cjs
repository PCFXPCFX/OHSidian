#!/usr/bin/env node
'use strict';
/**
 * Print the concise warning block shown at the top of a pre-release.
 *
 * Keep this short: the detailed change list lives in docs/CHANGELOG.md, while
 * the warning links to the repository Issues page and the maintainer QQ for
 * feedback.
 *
 * Usage: node scripts/ci/release-risks.cjs [--repo OWNER/REPO]
 */
const DEFAULT_REPO = 'PCFXPCFX/OHSidian';
const FEEDBACK_QQ = '2593356268';
const fs = require('node:fs');
const path = require('node:path');

/* The engine name comes from the same manifest the release gates use, so a
   future engine bump cannot leave a stale "Electron major update" claim in the
   pre-release warning. */
let engine = 'Electron';
try {
  const manifest = JSON.parse(fs.readFileSync(
    path.join(__dirname, '..', 'native-libs-manifest.json'), 'utf8'));
  if (manifest.baseline && manifest.baseline.name) engine = manifest.baseline.name;
} catch (e) {
  // Fall back to the generic engine label; the release job still fails if the
  // manifest is unusable elsewhere in the gates.
}

let repo = process.env.GITHUB_REPOSITORY || DEFAULT_REPO;
const argv = process.argv.slice(2);
for (let i = 0; i < argv.length; i++) {
  if (argv[i] === '--repo') {
    repo = argv[++i] || repo;
  } else {
    console.error('release-risks: unknown argument: ' + argv[i]);
    process.exit(2);
  }
}

const issues = 'https://github.com/' + repo + '/issues';
console.log([
  '> [!WARNING]',
  '> **预发布（RC）版本**：当前使用 ' + engine + ' 引擎，可能引入未知 bug，且该版本可能不稳定。',
  '> 反馈：[GitHub Issues](' + issues + ') · QQ：' + FEEDBACK_QQ,
].join('\n'));
