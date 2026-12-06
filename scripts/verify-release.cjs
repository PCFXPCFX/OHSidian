// Release guard: the shipped asar must not contain the device-agent probe.
// Run after `update-obsidian.mjs --repatch` (without --agent):
//   node scripts/verify-release.cjs
const fs = require('fs');
const path = require('path');
const { extractFile } = require('@electron/asar');

const asarPath = path.join(__dirname, '..',
  'web_engine/src/main/resources/resfile/resources/app/obsidian.asar');
const forbidden = [
  '__ohsidianProbeHooks',
  'probeHook',
  'InkProbe',
  'canvasWhiteSample',
  'fakeWorker',
  'probeCount',
];
try {
  const app = extractFile(asarPath, 'app.js').toString('utf8');
  const hits = forbidden.filter((k) => app.includes(k));
  // Audit F-23: a name list goes stale; any __ohsidian*Probe identifier is a
  // development probe by convention and must never ship. The BRAT bundle
  // verifier keeps two deliberate state holders (used by the plugin-install
  // diagnostics), so those are the only allowed names.
  const probeAllow = new Set(['__ohsidianProbeBratText', '__ohsidianProbeBratSize']);
  const probeNames = (app.match(/__ohsidian[A-Za-z0-9_]*Probe[A-Za-z0-9_]*/g) || [])
    .filter((n) => !probeAllow.has(n));
  if (probeNames.length) {
    hits.push(...Array.from(new Set(probeNames)));
  }
  if (hits.length) {
    console.error('RELEASE VERIFY: FAIL - agent probe remnants: ' + hits.join(', '));
    process.exit(1);
  }
  if (!app.includes('OHSIDIAN_INK_REV')) {
    console.error('RELEASE VERIFY: FAIL - ink layer missing');
    process.exit(1);
  }
  /* Issue #2 (handwriting IME duplication) mitigation guard: the ArkTS
     candidate-segment accounting is compiled into the HAP's ets/modules.abc,
     not into the asar, so nothing else in the gate chain would notice a silent
     revert - and a release note that says "IME mitigation" would then be
     advertising code that is not there. */
  const imePath = path.join(__dirname, '..', 'web_engine/src/main/ets/adapter/IMFAdapter.ets');
  let ime = '';
  try { ime = fs.readFileSync(imePath, 'utf8'); } catch (e) {
    console.error('RELEASE VERIFY: FAIL - cannot read IMFAdapter.ets: ' + e.message);
    process.exit(1);
  }
  const imeChecks = {
    'IME accounting switch present': ime.includes('IME_SEGMENT_CORRECTION_ENABLED'),
    'IME insert path records the candidate': ime.includes('imeSegment.lastInsertText = text'),
    'IME insert path tops up an under-delete': ime.includes('this.imeDeleteBack(deficit)'),
    'IME delete path forwards the original length': ime.includes('this.imeDeleteBack(length)'),
    // Device HiLog 2026-11-24: the pinned engine ignores DeleteBackward's count
    // (DeleteLeft length 2 moved the caret one char), so a multi-character
    // candidate revision left text behind and handwriting accumulated
    // (我 我我 我我爱 ...). The count must be emulated with single deletes.
    'IME multi-delete emulated (engine ignores the count)':
      ime.includes('IME_EMULATE_MULTI_DELETE') &&
      ime.includes('this.nativeContext.DeleteBackCallback(1)') &&
      ime.includes('IME multi-delete emulated:'),
    'IME emulated delete loop is capped': ime.includes('IME_MAX_DELETE_CHARS') &&
      ime.includes('n = IME_MAX_DELETE_CHARS'),
    // Device report 2026-11-24 "退格吞字": one backspace on a 6-char candidate
    // arrives as D(6) + I("") + D(1); the extra delete ate 正文 before the
    // candidate. The guard drops over-deletes inside the burst, and empty
    // inserts must no longer clear the bookkeeping that the guard depends on.
    'IME over-delete guard present': ime.includes('IME_OVERDELETE_GUARD_ENABLED') &&
      ime.includes('IME over-delete dropped') &&
      ime.includes('imeSegment.overDeleteDrops < IME_MAX_OVERDELETE_DROPS'),
    'IME empty insert keeps the segment bookkeeping':
      ime.includes('Composition-boundary marker') &&
      ime.includes('if (text.length === 0)') &&
      /if \(text\.length === 0\)[\s\S]{0,900}?InsertTextCallback\(text\);[\s\S]{0,120}?return;/.test(ime),
    'IME revision window + prefix guard': ime.includes('IME_REVISION_WINDOW_MS') && ime.includes('imePrefixRelated'),
    'IME other input events clear the segment': ime.includes('resetImeSegmentState'),
    // Audit B-4: IMFAdapter is resolved through Inject.getOrCreate() with the
    // default (transient) inversify scope, so state MUST be module-level or it
    // resets on every callback and the listener flag re-registers listeners.
    'IME state is module-scoped (DI-transient safe)':
      ime.includes('const imeSegment: ImeSegmentState') && ime.includes('class ImeSegmentState'),
    'IME listener registration is guarded once': ime.includes('if (imeSegment.listenBound)'),
    // Audit B-1: guess-correction must not run where UTF-16 code units and the
    // platform's character count can diverge (surrogate pairs).
    'IME surrogate-pair segments skip the correction': ime.includes('imeHasSurrogate(prev)'),
    // Device log 2026-12-06: "input method client detached" (12800009) on every
    // keyboard hide was logged at ERROR level twice per hide; it is a normal
    // teardown race, so it is info now (real failures stay errors).
    'IME detached cursor race is not an error': ime.includes('err.code === 12800009'),
  };
  const imeFail = Object.entries(imeChecks).filter(([, v]) => !v).map(([k]) => k);
  if (imeFail.length) {
    console.error('RELEASE VERIFY: FAIL - Issue #2 ArkTS accounting missing: ' + imeFail.join(', '));
    process.exit(1);
  }
  /* Audit 2026-12 (startup/window report) fixes. These live in ArkTS source, so
     the asar gates cannot see them; assert them here like the IME block. */
  const readSrc = (rel) => {
    try { return fs.readFileSync(path.join(__dirname, '..', rel), 'utf8'); } catch (e) { return ''; }
  };
  const abilitySrc = readSrc('web_engine/src/main/ets/ability/WebAbility.ets');
  const stageSrc = readSrc('web_engine/src/main/ets/application/WebAbilityStage.ets');
  const indexSrc = readSrc('electron/src/main/ets/pages/Index.ets');
  const surfaceSrc = readSrc('web_engine/src/main/ets/utils/SurfaceReady.ets');
  const windowSrc = readSrc('web_engine/src/main/ets/components/WebWindow.ets');
  const auditChecks = {
    // W-02: mode-file writers merge into a FRESH read (the renderer's
    // patchModeFile pattern) instead of writing a stale whole-file snapshot.
    'W-02 merge-write helper present': abilitySrc.includes('private updateModeFileAtomic(') &&
      abilitySrc.includes('mutate(cfg) === true'),
    'W-02 hot writers use merge-write': abilitySrc.includes('private writeInsetsToFile(') &&
      abilitySrc.includes('private publishFocusedWindow(') &&
      abilitySrc.includes('private removeWindowGeometryEntry(') &&
      (abilitySrc.match(/this\.updateModeFileAtomic\(/g) || []).length >= 4,
    // W-01: window/stage listeners are explicitly removed on destroy.
    'W-01 window listeners detached': abilitySrc.includes('private detachWindowListeners(') &&
      abilitySrc.includes("win.off('windowStatusChange')") &&
      abilitySrc.includes("this.windowStageRef.off('windowStageClose')") &&
      abilitySrc.includes('this.detachWindowListeners();'),
    'W-01 page listener detached': indexSrc.includes("this.nativeWin.off('keyboardHeightChange')"),
    // S-03: cross-boot fingerprint skips the 154-lookup font mapping pass.
    'S-03 font fingerprint skip present':
      abilitySrc.includes('private fontListFingerprint(') &&
      abilitySrc.includes('systemFontsFingerprint') &&
      abilitySrc.includes('fingerprint unchanged, skipping'),
    // S-05: onAcceptWant answers from the process-local last-active cache.
    'S-05 last-active widget cache': abilitySrc.includes('static lastActiveWidgetId') &&
      abilitySrc.includes('lastActiveWidgetId = this.xcomponentId') &&
      stageSrc.includes('WebAbility.lastActiveWidgetId'),
    // S-04: the surface readiness gate accepts two same-size onSurfaceChanged
    // events (or one event + one read) instead of the fixed 3x50 ms poll floor.
    'S-04 surface readiness is event-driven': surfaceSrc.includes('watchRect') &&
      surfaceSrc.includes("'event x2'") &&
      surfaceSrc.includes("'event + read'") &&
      windowSrc.includes('setRectNotify'),
    // S-01: renderer-only publishes run one macrotask after loadContent instead
    // of on the pre-first-frame critical path.
    'S-01 renderer-only publishes deferred':
      abilitySrc.includes('private deferredStartupPublishes(') &&
      abilitySrc.includes('deferred startup publishes failed') &&
      abilitySrc.includes('renderer-only publishes, one macrotask later'),
  };
  const auditFail = Object.entries(auditChecks).filter(([, v]) => !v).map(([k]) => k);
  if (auditFail.length) {
    console.error('RELEASE VERIFY: FAIL - 2026-12 audit fixes missing: ' + auditFail.join(', '));
    process.exit(1);
  }
  console.log('RELEASE VERIFY: OK - no device-agent probe in app.js');
  console.log('RELEASE VERIFY: OK - Issue #2 ArkTS candidate-segment accounting present');
  console.log('RELEASE VERIFY: OK - 2026-12 startup/window fixes present (W-01/W-02/S-03/S-05)');
} catch (e) {
  console.error('RELEASE VERIFY: ERROR ' + e.message);
  process.exit(1);
}
