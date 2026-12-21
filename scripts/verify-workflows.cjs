#!/usr/bin/env node
/**
 * Audit 2026-12-19 (CI-01/02): GitHub expression interpolation inside a shell
 * `run:` block is replaced into the script BEFORE bash parses it. Untrusted
 * workflow_dispatch inputs must therefore be passed through `env:` and
 * validated by the script instead.
 *
 * This gate fails when any workflow `run:` block (inline or block scalar)
 * contains `${{ ... }}`. Passing values through `env:` remains allowed.
 * It also requires every remote `uses:` action to pin a 40-hex commit SHA
 * (local `./` reusable workflows are allowed).
 *
 * Usage: node scripts/verify-workflows.cjs [--self-test]
 */
const fs = require('node:fs');
const path = require('node:path');

const WORKFLOW_DIR = path.join(__dirname, '..', '.github', 'workflows');
const RUN_KEY_RE = /^(\s*)(?:run|"run"|'run')\s*:\s*(.*)$/;
/* YAML block scalar header: optional anchor, | or >, optional chomping /
   indentation indicators (either order), optional comment. */
const BLOCK_HEADER_RE =
  /^(?:&[A-Za-z0-9_-]+\s+)?[|>](?:(?:[+-][1-9])|(?:[1-9][+-])|[+-]|[1-9])?(?:\s+#.*)?$/;
const ALIAS_RE = /^\*[A-Za-z0-9_-]+(?:\s+#.*)?$/;
const USES_RE = /^(\s*(?:-\s+)?)(?:uses|"uses"|'uses')\s*:\s*(.*)$/;
const PINNED_ACTION_RE = /^[^@\s]+\/[^@\s]+@[0-9a-f]{40}$/;

function scanText(file, text) {
  const lines = text.split(/\r?\n/);
  const failures = [];
  let i = 0;
  while (i < lines.length) {
    const m = lines[i].match(RUN_KEY_RE);
    if (!m) {
      i++;
      continue;
    }
    const indent = m[1].length;
    const rest = m[2].trim();
    if (ALIAS_RE.test(rest)) {
      failures.push(file + ':' + (i + 1) +
        ': run alias is not supported by this gate; inline the shell block');
      i++;
      continue;
    }
    /* An empty `run:` value can still introduce a block scalar or indented
       plain scalar on the following lines. Scan them the same way. */
    if (rest === '' || BLOCK_HEADER_RE.test(rest)) {
      let j = i + 1;
      while (j < lines.length) {
        const line = lines[j];
        if (line.trim() === '') {
          j++;
          continue;
        }
        const leading = (line.match(/^\s*/) || [''])[0].length;
        if (leading <= indent) break;
        if (line.indexOf('${{') >= 0) {
          failures.push(file + ':' + (j + 1) + ': ' + line.trim());
        }
        j++;
      }
      i = j;
    } else {
      if (rest.indexOf('${{') >= 0) {
        failures.push(file + ':' + (i + 1) + ': ' + rest);
      }
      i++;
    }
  }
  return failures;
}

function selfTest() {
  const cases = [
    ['run: echo "$VALUE"', false],
    ['run: echo ${{ inputs.foo }}', true],
    ['      run: |\n        echo "$VALUE"', false],
    ['      run: |\n        echo ${{ inputs.foo }}', true],
    ['      env:\n        X: ${{ inputs.foo }}\n      run: echo "$X"', false],
    ['      run: | # comment\n        echo ${{ inputs.foo }}', true],
    ['      run: |2-\n        echo ${{ inputs.foo }}', true],
    ['      "run": >-\n        echo ${{ inputs.foo }}', true],
    ['      run: &cmd |\n        echo ${{ inputs.foo }}', true],
    ['      run: *shared', true],
    ['      run:\n        |\n          echo ${{ inputs.foo }}', true]
  ];
  for (const [sample, shouldFail] of cases) {
    const got = scanText('sample.yml', sample).length > 0;
    if (got !== shouldFail) {
      throw new Error('self-test mismatch: ' + JSON.stringify(sample));
    }
  }
  console.log('workflow-expression self-test: OK');
  const pinCases = [
    ['      - uses: actions/checkout@v5', true],
    ['      - uses: actions/checkout@' + 'a'.repeat(40), false],
    ['      - uses: ./.github/workflows/x.yml', false],
    ['        uses: softprops/action-gh-release@v2 # v2', true]
  ];
  for (const [sample, shouldFail] of pinCases) {
    const got = scanUses('sample.yml', sample).length > 0;
    if (got !== shouldFail) {
      throw new Error('action-pin self-test mismatch: ' + JSON.stringify(sample));
    }
  }
  console.log('workflow-action-pin self-test: OK');
}

function scanUses(file, text) {
  const lines = text.split(/\r?\n/);
  const failures = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (/^\s*#/.test(line)) continue;
    const m = line.match(USES_RE);
    if (!m) continue;
    const value = m[2].replace(/\s+#.*$/, '').trim();
    if (value.length === 0) continue;
    if (value.startsWith('./')) continue;
    if (!PINNED_ACTION_RE.test(value)) {
      failures.push(file + ':' + (i + 1) + ': remote action must pin a 40-hex commit SHA: ' + value);
    }
  }
  return failures;
}

function main(argv) {
  selfTest();
  if (argv.indexOf('--self-test') >= 0) return;
  const files = fs.readdirSync(WORKFLOW_DIR)
    .filter((f) => /\.ya?ml$/i.test(f))
    .sort();
  const failures = [];
  for (const f of files) {
    const full = path.join(WORKFLOW_DIR, f);
    const text = fs.readFileSync(full, 'utf8');
    failures.push(...scanText('.github/workflows/' + f, text));
    failures.push(...scanUses('.github/workflows/' + f, text));
  }
  for (const line of failures) console.error('WORKFLOW-EXPR: FAIL ' + line);
  console.log('WORKFLOW-EXPR VERIFY: ' + (failures.length ? 'FAILURES (' + failures.length + ')' :
    'OK (' + files.length + ' workflows; no expressions inside run blocks and all remote actions are SHA-pinned)'));
  process.exit(failures.length ? 1 : 0);
}

try {
  main(process.argv.slice(2));
} catch (e) {
  console.error('WORKFLOW-EXPR VERIFY: ERROR ' + e.message);
  process.exit(1);
}
