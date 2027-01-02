// Release guard: the shipped asar must not contain the device-agent probe.
// Run after `update-obsidian.mjs --repatch` (without --agent):
//   node scripts/verify-release.cjs
const fs = require('fs');
const path = require('path');
const { extractFile } = require('@electron/asar');
const { requestPermissionEntriesFromText } = require('./manifest-request-permissions.cjs');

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
  /* Branch scope (2026-12-13 source audit, "a gate must not fail on a correct
     tree, and must not skip silently either"): a gate whose CHECKED CODE lives
     on another branch is declared in scripts/branch-scope.json TOGETHER with a
     documented gap anchor. The declaration + anchor turn the check into a WARN;
     removing either one makes the gate red again. */
  const readSrc = (rel) => {
    try { return fs.readFileSync(path.join(__dirname, '..', rel), 'utf8'); } catch (e) { return ''; }
  };
  let branchScope = null;
  try {
    branchScope = JSON.parse(fs.readFileSync(path.join(__dirname, 'branch-scope.json'), 'utf8'));
  } catch (e) {
    branchScope = null;
  }
  const declaredGap = (gateId) => {
    const entry = ((branchScope && branchScope.knownUnported) || [])
      .find((e) => e.gate === gateId);
    if (!entry) return null;
    const docText = readSrc(entry.doc);
    if (!entry.docAnchor || docText.indexOf(entry.docAnchor) < 0) {
      console.error('RELEASE VERIFY: FAIL - branch-scope declares "' + gateId +
        '" but ' + entry.doc + ' no longer contains its anchor "' + entry.docAnchor +
        '"; restore the documented note or port the code.');
      process.exit(1);
    }
    return entry;
  };
  /* Audit A-02: a branch-scope gap must never be advertised as implemented.
     Entries can carry mustNotClaim (release notes used to claim the feature)
     and mustState (the changelog must point at the documented gap). */
  const changelogSrc = readSrc('docs/CHANGELOG.md');
  for (const entry of ((branchScope && branchScope.knownUnported) || [])) {
    for (const claimText of (entry.mustNotClaim || [])) {
      if (changelogSrc.indexOf(claimText) >= 0) {
        console.error('RELEASE VERIFY: FAIL - CHANGELOG claims "' + claimText +
          '" but scripts/branch-scope.json declares gate "' + entry.gate +
          '" unported (' + entry.doc + '). Fix the changelog or port the code.');
        process.exit(1);
      }
    }
    for (const stateText of (entry.mustState || [])) {
      if (changelogSrc.indexOf(stateText) < 0) {
        console.error('RELEASE VERIFY: FAIL - CHANGELOG must state "' + stateText +
          '" for the declared unported gate "' + entry.gate + '" (' + entry.doc + ').');
        process.exit(1);
      }
    }
  }

  /* Issue #2 (handwriting IME duplication) mitigation guard: the ArkTS
     candidate-segment accounting is compiled into the HAP's ets/modules.abc,
     not into the asar, so nothing else in the gate chain would notice a silent
     revert - and a release note that says "IME mitigation" would then be
     advertising code that is not there. */
  const imePath = path.join(__dirname, '..', 'web_engine/src/main/ets/adapter/IMFAdapter.ets');
  let ime = '';
  let imeGap = null;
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
    const scoped = declaredGap('issue-2-ime-accounting');
    if (scoped) {
      imeGap = scoped;
      console.log('  WARN Issue #2 IME accounting: not ported on this branch (' +
        scoped.reason + '). Declared in scripts/branch-scope.json, documented in ' +
        scoped.doc + '. Release notes must NOT claim IME mitigation until ported.');
      console.log('  WARN missing markers: ' + imeFail.length + ' (main-only implementation)');
    } else {
      console.error('RELEASE VERIFY: FAIL - Issue #2 ArkTS accounting missing: ' + imeFail.join(', '));
      process.exit(1);
    }
  }
  /* Audit 2026-12 (startup/window report) fixes. These live in ArkTS source, so
     the asar gates cannot see them; assert them here like the IME block.
     The rebase branch implements the same fixes under the ohsidian* names
     (W-01/W-02/S-01/S-03) and via GlobalThisHelper (S-05) - the assertions were
     written against main and used to fail on a correct rebase tree. S-04 is a
     declared branch gap (surface-readiness gate does not exist in the v40
     shell); see docs/ARCHITECTURE.md and scripts/branch-scope.json. */
  const abilitySrc = readSrc('web_engine/src/main/ets/ability/WebAbility.ets');
  const stageSrc = readSrc('web_engine/src/main/ets/application/WebAbilityStage.ets');
  const indexSrc = readSrc('electron/src/main/ets/pages/Index.ets');
  const runningLockSrc = readSrc('web_engine/src/main/ets/adapter/RunningLockAdapter.ets');
  const engineManifest = readSrc('web_engine/src/main/module.json5');
  let enginePermissionEntries = [];
  try {
    enginePermissionEntries = requestPermissionEntriesFromText(engineManifest,
      'web_engine/src/main/module.json5');
  } catch (e) {
    console.error('RELEASE VERIFY: FAIL - cannot read engine requestPermissions: ' + e.message);
    process.exit(1);
  }
  const enginePermissionNames = new Set(enginePermissionEntries.map((entry) => entry.name));
  const auditChecks = {
    // W-02: mode-file writers merge into a FRESH read (the renderer's
    // patchModeFile pattern) instead of writing a stale whole-file snapshot.
    'W-02 merge-write helper present':
      abilitySrc.includes('private ohsidianPatchModeField(') &&
      abilitySrc.includes('this.ohsidianWriteModeFile(filePath, cfg)') &&
      abilitySrc.includes('const keys: string[] = Object.keys(patch)'),
    'W-02 hot writers use merge-write':
      (abilitySrc.match(/this\.ohsidianPatchModeField\(/g) || []).length >= 4,
    // W-01: window listeners are explicitly removed on destroy. This branch
    // registers no windowStageClose listener (main-only), so detaching wins.
    'W-01 window listeners detached':
      abilitySrc.includes('private ohsidianDetachWindowListeners(') &&
      abilitySrc.includes("winObj.off('windowStatusChange')") &&
      abilitySrc.includes('this.ohsidianDetachWindowListeners();'),
    'W-01 page listener detached': indexSrc.includes("this.nativeWin.off('keyboardHeightChange')"),
    // S-03: cross-boot fingerprint skips the 154-lookup font mapping pass.
    'S-03 font fingerprint skip present':
      abilitySrc.includes('private ohsidianFontFingerprint(') &&
      abilitySrc.includes('systemFontsFingerprint') &&
      abilitySrc.includes('fonts unchanged, skipping lookups'),
    // S-05: onAcceptWant answers from the process-local last-active cache
    // (this branch keeps it in GlobalThisHelper + the native context).
    'S-05 last-active widget cache':
      stageSrc.includes('getLastActiveBrowserId') &&
      stageSrc.includes('GetLastActiveWidgetId'),
    // S-01: renderer-only publishes run after the window is up instead of on the
    // pre-first-frame critical path.
    'S-01 renderer-only publishes deferred':
      abilitySrc.includes('private ohsidianDeferredStartupPublishes(') &&
      abilitySrc.includes('deferred documents publish failed') &&
      abilitySrc.includes('this.ohsidianDeferredStartupPublishes();'),
    // 2026-12-13 new-commit audit (A-series). ArkTS-only fixes: the asar gates
    // cannot see them, so assert the shipped source here (static only - the
    // behaviour is covered by the device matrix in the audit report).
    'A-01 only the primary window writes shared mode fields':
      abilitySrc.includes('const isPrimaryWindow: boolean = this.xcomponentId === ConfigData.DEFAULT_WINDOW_ID') &&
      abilitySrc.includes("'systemMode': windowSystemMode") &&
      abilitySrc.includes('(per-window entry only)'),
    'A-04 window-form settle timer cleared on destroy':
      abilitySrc.includes('clearTimeout(this.ohsidianFormSettleTimer);'),
    // 2026-12-21 audit: a window larger than the display is clamped for EVERY
    // window (browser2+ included); only the off-screen translation keeps size.
    'clamp shrinks any oversized window and uses the primary display (2026-12-21)':
      abilitySrc.includes('const width: number = Math.min(rect.width, Math.round(disp.width));') &&
      abilitySrc.includes('const height: number = Math.min(rect.height, Math.round(disp.height));') &&
      abilitySrc.includes('const disp = display.getPrimaryDisplaySync();') &&
      abilitySrc.includes('if (!(disp.width > 0) || !(disp.height > 0)) {'),
    // 2026-12-21 window memory: a cold launch from the desktop reuses the
    // system-created ability window; the engine's BrowserWindow constructor
    // bounds do not move it. ArkTS captures the vault/mode geometry before
    // loadContent and applies it to the primary window once it is up. The
    // graceful-close path preserves the exact DIP rect in lastPrimaryWindow
    // before windows[id] is removed (the engine's own save rounds it).
    'window geometry restore for external cold launch (2026-12-21)':
      abilitySrc.includes('private ohsidianCaptureWindowState(') &&
      abilitySrc.includes('private ohsidianApplySavedWindowState(') &&
      abilitySrc.includes('[OHSidian] window state restored: ') &&
      abilitySrc.includes("cfg['lastPrimaryWindow'] = memory") &&
      abilitySrc.includes('this.ohsidianCapturePreviousModeBounds();'),
    'A-06/D-6 causal calibration gate (id+nonce+seq, no ts fallback; Round-21)':
      abilitySrc.includes("'nonce': this.ohsidianPushNonce") &&
      abilitySrc.includes('reportId !== this.xcomponentId') &&
      abilitySrc.includes('reportNonce !== this.ohsidianPushNonce') &&
      abilitySrc.includes('reportSeq !== this.ohsidianPushSeq') &&
      !abilitySrc.includes('reportAt <= this.ohsidianLastPushedAt'),
    'A-08 viewport report read is BOM-tolerant and logs failures':
      abilitySrc.includes('viewport calibration skipped (viewport report unreadable)'),
    'A-10 bar properties written by the primary window only':
      (abilitySrc.match(/this\.xcomponentId !== ConfigData\.DEFAULT_WINDOW_ID/g) || []).length >= 2,
    // Window state-machine spec v2.0 (D-2/D-6). Static assertions only: the
    // behaviour needs the device matrix in the spec (§10).
    'D-2 engine bridge records a request, adapter performs no decor write':
      readSrc('web_engine/src/main/ets/adapter/AppWindowAdapter.ets')
        .includes('requestUseNativeFrame') &&
      readSrc('web_engine/src/main/ets/adapter/AppWindowAdapter.ets')
        .indexOf('setWindowDecorVisible') < 0 &&
      abilitySrc.includes('getFrameRequestEpoch()') &&
      abilitySrc.includes('describeFrameRequest'),
    'D-6 push signal committed only after a successful write (Round-21)':
      abilitySrc.includes('ohsidianPushSignalPath') &&
      abilitySrc.includes('const nextSeq: number = this.ohsidianPushSeq + 1;') &&
      abilitySrc.indexOf('this.ohsidianWriteModeFile(this.ohsidianPushSignalPath(), pushSignal);') >= 0 &&
      abilitySrc.indexOf('this.ohsidianWriteModeFile(this.ohsidianPushSignalPath(), pushSignal);') <
        abilitySrc.indexOf('this.ohsidianPushSeq = nextSeq;'),
    'D-8 frameStyle pick-up within 1s even while the status poll idles (Round-21)':
      abilitySrc.includes('private ohsidianStartPrefsWatch()') &&
      abilitySrc.includes('this.ohsidianStartPrefsWatch();') &&
      abilitySrc.includes('clearInterval(this.ohsidianPrefsTimer);'),
    // New-commit audit rev244 (B series). Static assertions only.
    'B-01 false-premise fresh-read workaround removed (Round-21)':
      abilitySrc.indexOf('freshCfg') < 0 &&
      abilitySrc.includes('B-01 "non-primary re-read"'),
    'B-02 push signal carries id+nonce; calibration checks id/nonce/seq':
      abilitySrc.includes("'id': this.xcomponentId") &&
      abilitySrc.includes("'nonce': this.ohsidianPushNonce") &&
      abilitySrc.includes('reportId !== this.xcomponentId') &&
      abilitySrc.includes('reportNonce !== this.ohsidianPushNonce'),
    'B-05/Round-21 BOM-tolerant reads; malformed JSON does not get overwritten':
      abilitySrc.includes('private ohsidianReadJsonFile(filePath: string)') &&
      abilitySrc.includes('JSON root is null: ') &&
      readSrc('web_engine/src/main/ets/utils/BackPressBridge.ets')
        .includes(".replace(/^\\uFEFF/, '')") &&
      readSrc('scripts/patches/main-process.js')
        .includes('ohsidian-mode.json"),"utf8").replace(/^\\uFEFF/,"")'),
    'F10/Round-21 corrupt mode/prefs are preserved, not rewritten from {}':
      abilitySrc.includes('mode file unreadable; preserved as .corrupt and rebuilding') &&
      abilitySrc.includes('ui-prefs unreadable; caption capability not persisted') &&
      readSrc('scripts/patches/touch-mode.js').includes('__ohsidianUiPrefsCorrupt') &&
      readSrc('scripts/patches/pandoc-wasm.js')
        .includes('readFileSync(f, "utf8").replace(/^\\uFEFF/,"")'),
    'B-06/Round-21 signals and stale window entries are removed/swept/pruned':
      abilitySrc.includes('ohsidianSweepStalePushSignals') &&
      abilitySrc.includes('ohsidianRemovePushSignal') &&
      abilitySrc.includes('ohsidianRemoveWindowEntry') &&
      abilitySrc.includes('ohsidianPruneStaleWindowEntries') &&
      abilitySrc.includes('ohsidianPushSwept') &&
      abilitySrc.includes('ohsidianWindowEntriesPruned') &&
      abilitySrc.includes(' stale window entr'),
    'Round-21 sweep respects live proxies; dead title-button helper removed':
      abilitySrc.includes('live.indexOf(idPart)') &&
      !abilitySrc.includes('ohsidianKeepSystemTitleButtons'),
    // Audit 2026-12-19 (WIN-02 + WIN-03). Static assertions only; the
    // multi-process/device behaviour still needs the real-device matrix.
    'WIN-02 renderer state split (renderer never rewrites the ArkTS mode file)':
      readSrc('scripts/patches/touch-mode.js').includes('var RENDERER_FILE="/ohsidian-renderer.json";') &&
      readSrc('scripts/patches/touch-mode.js').includes('function writeRendererStateSync(state)') &&
      readSrc('scripts/patches/touch-mode.js').includes('fsMod.renameSync(tmp,p);') &&
      !readSrc('scripts/patches/touch-mode.js').includes('writeModeFileSync') &&
      readSrc('scripts/patches/touch-mode.js').includes('function readRendererStateInfo()') &&
      readSrc('scripts/patches/touch-mode.js').includes('function backupCorruptRendererState()') &&
      readSrc('scripts/patches/touch-mode.js').includes('Array.isArray(st)') &&
      readSrc('web_engine/src/main/ets/utils/BackPressBridge.ets')
        .includes("private static readonly RENDERER_FILE: string = '/ohsidian-renderer.json';") &&
      readSrc('web_engine/src/main/ets/utils/BackPressBridge.ets')
        .includes('private static readRendererState(') &&
      readSrc('web_engine/src/main/ets/utils/BackPressBridge.ets')
        .includes('Array.isArray(parsed)'),
    'WIN-02 ArkTS mode writer uses a unique temp and no direct-overwrite fallback':
      abilitySrc.includes("const tmpPath: string = filePath + '.tmp-' + this.xcomponentId + '-' +") &&
      abilitySrc.includes('JSON.parse(fileIo.readTextSync(tmpPath));') &&
      abilitySrc.includes('fileIo.renameSync(tmpPath, filePath);') &&
      !abilitySrc.includes('const direct = fileIo.openSync(filePath,'),
    'WIN-01 live-window count and focused keyboard fallback are explicit':
      abilitySrc.includes("cfg['windowCount'] = liveWindowCount;") &&
      abilitySrc.includes('this.abilityManager.getBrowserProxyCount()') &&
      abilitySrc.includes('private ohsidianSyncWindowCountToMode(): void') &&
      abilitySrc.includes('this.ohsidianSyncWindowCountToMode();') &&
      readSrc('scripts/patches/touch-mode.js').includes('function ohsidianWindowCount(cfg)') &&
      readSrc('scripts/patches/touch-mode.js').includes('Keyboard is presentational, not identity') &&
      readSrc('scripts/patches/touch-mode.js')
        .includes('if(!(document.hasFocus&&document.hasFocus()))return null;'),
    'WIN-03 async WMS completions are epoch-guarded':
      abilitySrc.includes('private ohsidianLayoutEpoch: number = 0;') &&
      abilitySrc.includes('private ohsidianBarsEpoch: number = 0;') &&
      abilitySrc.includes('if (layoutEpoch !== this.ohsidianLayoutEpoch) return;') &&
      abilitySrc.includes('if (barsEpoch !== this.ohsidianBarsEpoch) return;') &&
      abilitySrc.includes('const layoutEpoch: number = ++this.ohsidianLayoutEpoch;') &&
      abilitySrc.includes('const barsEpoch: number = ++this.ohsidianBarsEpoch;') &&
      abilitySrc.includes('Epochs are bumped only when a request is dispatched'),
    'HAP native libraries are compressed (avoid 250 MB STORED bloat)':
      readSrc('hvigor/hvigor-config.json5')
        .includes('"ohos.pack.compressLevel": "standard"'),
    'PC window seed/transitions use window shapes and guards use touch regime':
      readSrc('web_engine/src/main/ets/common/WindowShapeMachine.ets')
        .includes('private isWindowMode(): boolean') &&
      readSrc('web_engine/src/main/ets/common/WindowShapeMachine.ets')
        .includes('if (this.isWindowMode())') &&
      readSrc('web_engine/src/main/ets/common/WindowShapeMachine.ets')
        .includes('!WindowShapeMachine.freeWindowModeFlag') &&
      readSrc('web_engine/src/main/ets/common/WindowShapeMachine.ets')
        .includes('if (this.isTouchRegime())') &&
      abilitySrc.includes("if (this.ohsidianPcMode() || deviceInfo.deviceType === '2in1')"),
    'touch FULL_SCREEN return covers PC-mode eviction and split-screen exit':
      abilitySrc.includes('OH-PCMODE-EVICT') &&
      abilitySrc.includes('ohsidianPcModeOffWithinMs(3000)') &&
      abilitySrc.includes('this.ohsidianPcModeOffAt = pcModeNow ? 0 : Date.now();') &&
      abilitySrc.includes('const OHSIDIAN_WINDOW_STATUS_FULL_SCREEN: number = window.WindowStatusType.FULL_SCREEN;') &&
      abilitySrc.includes('lastShapeStatus === OHSIDIAN_WINDOW_STATUS_FULL_SCREEN') &&
      abilitySrc.includes('this.ohsidianShapeFedStatus = -1;') &&
      abilitySrc.includes('this.ohsidianFeedShapeStatus(lastShapeStatus);') &&
      abilitySrc.includes('this.ohsidianForceFullscreenWindow(data, status as number);') &&
      readSrc('web_engine/src/main/ets/common/WindowShapeMachine.ets')
        .includes('private fullScreenReturnsToTouch(previous: WindowShape): boolean') &&
      readSrc('web_engine/src/main/ets/common/WindowShapeMachine.ets')
        .includes('if (this.fullScreenReturnsToTouch(previous))') &&
      readSrc('web_engine/src/main/ets/common/WindowShapeMachine.ets')
        .includes('previous === WindowShape.SPLIT') &&
      !readSrc('web_engine/src/main/ets/common/WindowShapeMachine.ets')
        .includes('pcModeLeftPending'),
    'Issue #3 user-visible abilities declare fullscreen/split/floating support': (() => {
      const manifestSrc = readSrc('electron/src/main/module.json5');
      const declaration = '"supportWindowMode": ["fullscreen", "split", "floating"]';
      return ['EntryAbility', 'BrowserAbility', 'StatelessAbility', 'TaskManagerAbility']
        .every((name) => {
          const at = manifestSrc.indexOf('"name": "' + name + '"');
          if (at < 0) return false;
          const nextAbility = manifestSrc.indexOf('\n      },\n      {\n        "name": "', at);
          const block = manifestSrc.slice(at, nextAbility < 0 ? manifestSrc.length : nextAbility);
          return block.includes(declaration);
        });
    })(),
    'Issue #3 phone unlocks system multiwindow while ordinary tablet stays touch presentation':
      readSrc('electron/src/main/module.json5').includes('"deviceTypes": [') &&
      readSrc('electron/src/main/module.json5').includes('"phone",') &&
      readSrc('web_engine/src/main/ets/common/WindowShapeMachine.ets')
        .includes('if (this.profile === LayoutProfile.TABLET && !this.pcMode &&') &&
      readSrc('web_engine/src/main/ets/common/WindowShapeMachine.ets')
        .includes('return PublishMode.TOUCH;') &&
      readSrc('web_engine/src/main/ets/common/WindowShapeMachine.ets')
        .includes('this.shape !== WindowShape.UNKNOWN;') &&
      abilitySrc.includes('private ohsidianHasLiveWindowPlacement(status: number): boolean') &&
      abilitySrc.includes('inWindowForm ? this.ohsidianWindowFullscreenShape(status) : !liveWindowPlacement') &&
      abilitySrc.includes('if (inWindowForm || liveWindowPlacement)') &&
      abilitySrc.includes('if (status === window.WindowStatusType.MAXIMIZE && inWindowForm)') &&
      abilitySrc.includes('if (this.ohsidianHasLiveWindowPlacement(placementStatus))') &&
      abilitySrc.includes('this.ohsidianInFreeWindowMode(winObj))'),
    'Issue #3 touch floating/split publishes real avoid-area insets':
      abilitySrc.includes('const touchWindowed: boolean = touchLayout && publishedWindowPlacement;') &&
      abilitySrc.includes('if (fullscreenLike || touchWindowed) {') &&
      abilitySrc.includes('if (fullscreenLike && this.ohsidianBarsHidden) {') &&
      abilitySrc.includes('private ohsidianTopBarPx(win: window.Window, prop: window.WindowProperties): number'),
    'screen-intersection top inset: status bar minus window screen top and drawable offset':
      abilitySrc.includes('private ohsidianStatusBarPx: number = 0;') &&
      abilitySrc.includes('if (publishedStatus !== window.WindowStatusType.SPLIT_SCREEN && avoidTopPx > 0) {') &&
      abilitySrc.includes('this.ohsidianStatusBarPx = avoidTopPx;') &&
      abilitySrc.includes('? Math.min(avoidTopPx, this.ohsidianStatusBarPx) : avoidTopPx;') &&
      abilitySrc.includes('barRefPx - prop.windowRect.top - prop.drawableRect.top') &&
      abilitySrc.includes('topInset = topPx / density;'),
    'non-immersive touch SPLIT feeds its measured safe viewport (official pattern)':
      abilitySrc.includes('const splitViewportOwnsAvoidance: boolean =') &&
      abilitySrc.includes('touchWindowed && publishedStatus === window.WindowStatusType.SPLIT_SCREEN;') &&
      abilitySrc.includes('topInset = 0;') &&
      abilitySrc.includes('bottomInset = 0;') &&
      abilitySrc.includes('liveStatus === window.WindowStatusType.SPLIT_SCREEN) {') &&
      abilitySrc.includes('base.height = Math.max(0, base.height - topPx - bottomPx);') &&
      abilitySrc.includes('this.ohsidianComputeViewportBound(data.getWindowProperties(), -1, data);') &&
      !abilitySrc.includes('skipSplitTop') &&
      !abilitySrc.includes('splitTopReservePx'),
    'rev254 P1 avoidAreaChange accepts SYSTEM/NAV/CUTOUT; status-bar side effects stay SYSTEM-only':
      abilitySrc.includes('const avoidType: window.AvoidAreaType = data.type;') &&
      abilitySrc.includes('avoidType !== window.AvoidAreaType.TYPE_NAVIGATION_INDICATOR') &&
      abilitySrc.includes('avoidType !== window.AvoidAreaType.TYPE_CUTOUT') &&
      abilitySrc.includes('avoidType === window.AvoidAreaType.TYPE_SYSTEM && !this.ohsidianInWindowForm()') &&
      abilitySrc.includes('this.ohsidianSchedulePublishMode(windowClass);'),
    'rev254 P2 bounded 300/800/1500ms touch-windowed settle ladder':
      abilitySrc.includes('private ohsidianWindowedSettleTimer: number = -1;') &&
      abilitySrc.includes('OHSIDIAN_WINDOWED_SETTLE_FIRST_MS: number = 300;') &&
      abilitySrc.includes('OHSIDIAN_WINDOWED_SETTLE_SECOND_MS: number = 800;') &&
      abilitySrc.includes('OHSIDIAN_WINDOWED_SETTLE_LAST_MS: number = 1500;') &&
      abilitySrc.includes('OHSIDIAN_WINDOWED_SETTLE_MAX_TRIES: number = 3;') &&
      abilitySrc.includes('private ohsidianTrackWindowedPlacement(') &&
      abilitySrc.includes('this.ohsidianCancelWindowedSettle();') &&
      abilitySrc.includes('epoch !== this.ohsidianWindowedSettleEpoch ||') &&
      abilitySrc.includes('placement !== this.ohsidianWindowedPlacementLast') &&
      abilitySrc.includes('tries >= WebAbility.OHSIDIAN_WINDOWED_SETTLE_MAX_TRIES'),
    'rev254 P2 equal stale zeros are not a stable sample':
      abilitySrc.includes('Equal stale zeros are NOT stability') &&
      abilitySrc.includes('snapshot !== \'\' &&') &&
      abilitySrc.includes('snapshot === this.ohsidianWindowedSettlePrev &&') &&
      abilitySrc.includes('(this.ohsidianPublishedInsetsTop > 0 || this.ohsidianPublishedInsetsBottom > 0)'),
    'rev254 P4 stale-zero guard stays armed on transient fullscreen-like windowed frames':
      abilitySrc.includes('if (touchWindowed) {') &&
      !abilitySrc.includes('if (touchWindowed && !fullscreenLike) {') &&
      abilitySrc.includes('topInset = this.ohsidianWindowedGoodInsetTop;') &&
      abilitySrc.includes('bottomInset = this.ohsidianWindowedGoodInsetBottom;') &&
      abilitySrc.includes('if (!(fullscreenLike && this.ohsidianBarsHidden)) {') &&
      abilitySrc.includes('topInset === 0 && this.ohsidianWindowedGoodInsetTop > 0') &&
      abilitySrc.includes('bottomInset === 0 && this.ohsidianWindowedGoodInsetBottom > 0') &&
      abilitySrc.includes('stale-zero guard kept insets top=') &&
      abilitySrc.includes('this.ohsidianWindowedGoodInsetTop = 0;') &&
      abilitySrc.includes('this.ohsidianWindowedGoodInsetBottom = 0;') &&
      (abilitySrc.match(/this\.ohsidianCancelWindowedSettle\(\);/g) || []).length >= 2 &&
      (abilitySrc.match(/this\.ohsidianResetWindowedSettleState\(\);/g) || []).length >= 2,
    'rev254 P5 bottom bars keep TYPE_SYSTEM/NAV/CUTOUT as separate components':
      abilitySrc.includes('class OhsidianBottomBars {') &&
      abilitySrc.includes('const cutoutRect: window.Rect =') &&
      abilitySrc.includes('win.getWindowAvoidArea(window.AvoidAreaType.TYPE_CUTOUT).bottomRect') &&
      abilitySrc.includes('out.cutoutPx = this.ohsidianBottomRectPx(cutoutRect, viewportTop, viewportBottom);') &&
      abilitySrc.includes('Math.min(viewportBottom - rect.top, viewportBottom - viewportTop)'),
    'bottom inset max combines bars, drawable carve and off-screen overhang':
      abilitySrc.includes('const bottomCarvePx: number = Math.max(0,') &&
      abilitySrc.includes('prop.windowRect.height - prop.drawableRect.top - prop.drawableRect.height);') &&
      abilitySrc.includes('const vpBottomPx: number = prop.windowRect.top + prop.windowRect.height - bottomCarvePx;') &&
      abilitySrc.includes('? Math.max(0, vpBottomPx - primaryDisp.height) : 0;') &&
      abilitySrc.includes('const bottomPx: number = Math.max(bars.systemPx, bars.indicatorPx, bars.cutoutPx,') &&
      abilitySrc.includes('bottomCarvePx, overhangPx);') &&
      abilitySrc.includes('bottomInset = bottomPx / density;'),
    'rev255 bottom good-value cache survives FLOATING <-> SPLIT but top is re-learned':
      abilitySrc.includes('const enteredOrLeftFamily: boolean = previous === -1 || placement === -1;') &&
      abilitySrc.includes('if (enteredOrLeftFamily) {') &&
      abilitySrc.includes('this.ohsidianWindowedGoodInsetBottom = 0;') &&
      abilitySrc.includes('this.ohsidianWindowedGoodInsetTop = 0;'),
    'rev255 viewport clamp is withdrawn; no floating viewport clamping remains':
      !abilitySrc.includes('ohsidianClampFloatingViewport') &&
      !abilitySrc.includes('clampStatus') &&
      !abilitySrc.includes('floating viewport clamped') &&
      abilitySrc.includes('private ohsidianComputeViewportBound(prop: window.WindowProperties, status: number = -1,') &&
      abilitySrc.includes('frameWindow?: window.Window): WindowBound'),
    'viewport calibration refuses to learn in touch-windowed placement (FIX-G)':
      abilitySrc.includes('if (this.ohsidianTouchWindowedPlacement(this.ohsidianWindowStatusType(win)) !== -1) {') &&
      !abilitySrc.includes('this.ohsidianClampFloatingViewport(bound, liveStatus);'),
    'same-placement geometry change re-arms the ladder and invalidates good caches (FIX-C/D)':
      abilitySrc.includes('private ohsidianWindowedSettleRectSig: string = \'\';') &&
      abilitySrc.includes('private ohsidianWindowedRectSignature(frameWindow: window.Window): string') &&
      abilitySrc.includes('const sig: string = this.ohsidianWindowedRectSignature(frameWindow);') &&
      abilitySrc.includes('if (sig !== \'\' && sig !== this.ohsidianWindowedSettleRectSig) {') &&
      abilitySrc.includes('this.ohsidianWindowedSettleRectSig = sig;') &&
      abilitySrc.includes('windowed geometry changed, settle re-armed') &&
      abilitySrc.includes('this.ohsidianWindowedSettlePrev = this.ohsidianPublishedInsetsSnapshot();') &&
      abilitySrc.includes('this.ohsidianArmWindowedSettle(frameWindow,') &&
      abilitySrc.includes('OHSIDIAN_WINDOWED_SETTLE_FIRST_MS);'),
    'restored touch FLOATING window is moved on-screen only at placement entry (FIX-F)':
      abilitySrc.includes('private ohsidianMoveFloatingOnScreen(winObj: window.Window): void') &&
      abilitySrc.includes('const overL: number = Math.max(0, -rect.left);') &&
      abilitySrc.includes('const overR: number = Math.max(0, rect.left + rect.width - disp.width);') &&
      abilitySrc.includes('const overB: number = Math.max(0, rect.top + rect.height - disp.height);') &&
      abilitySrc.includes('if (worst <= 24 || this.ohsidianOverhangMoves >= 2) {') &&
      abilitySrc.includes('winObj.moveWindowTo(clampedLeft, clampedTop)') &&
      abilitySrc.includes('touchPlacement === window.WindowStatusType.FLOATING ||') &&
      abilitySrc.includes('windowedPlacement === window.WindowStatusType.FLOATING') &&
      abilitySrc.includes('this.ohsidianMoveFloatingOnScreen(frameWindow);'),
    'off-screen overhang and floating on-screen restore stay on the primary display (audit F-2)':
      abilitySrc.includes('const prop = winObj.getWindowProperties();') &&
      abilitySrc.includes('const disp = display.getPrimaryDisplaySync();') &&
      abilitySrc.includes('if (prop.displayId !== disp.id) {') &&
      abilitySrc.includes('const primaryDisp = display.getPrimaryDisplaySync();') &&
      abilitySrc.includes('const onPrimaryDisplay: boolean = prop.displayId === primaryDisp.id;') &&
      abilitySrc.includes('const overhangPx: number = onPrimaryDisplay && primaryDisp.height > 0') &&
      abilitySrc.includes('? Math.max(0, vpBottomPx - primaryDisp.height) : 0;') &&
      !abilitySrc.includes('const overhangPx: number = Math.max(0, vpBottomPx - disp.height);'),
    'windowed avoid inputs diagnostic line is present (FIX-H)':
      abilitySrc.includes('[OHSidian] avoid inputs: win=') &&
      abilitySrc.includes('avoidTop=') &&
      abilitySrc.includes('barsB=') &&
      abilitySrc.includes('overhang=') &&
      abilitySrc.includes('avoidLogNow - this.ohsidianAvoidInputsLogAt >= 500'),
    'clamp never moves ordinary-tablet FLOATING/SPLIT during WMS transitions':
      abilitySrc.includes('const touchPlacement: number = this.ohsidianTouchWindowedPlacement(status);') &&
      abilitySrc.includes('touchPlacement === window.WindowStatusType.FLOATING ||') &&
      abilitySrc.includes('touchPlacement === window.WindowStatusType.SPLIT_SCREEN) {') &&
      abilitySrc.includes('if (inWindowForm || liveWindowPlacement) {') &&
      abilitySrc.includes('if (!this.ohsidianInWindowForm(status) && !this.ohsidianHasLiveWindowPlacement(status)) {'),
    'first-run Documents permission request is wired':
      readSrc('web_engine/src/main/ets/adapter/PermissionManagerAdapter.ets')
        .includes('requestDirectoryDocumentOnce') &&
      readSrc('web_engine/src/main/ets/adapter/PermissionManagerAdapter.ets')
        .includes('directoryDocumentPrompted') &&
      abilitySrc.includes('requestDirectoryDocumentOnce(this.context') &&
      abilitySrc.includes('this.ohsidianApplyDocumentsDir(granted)') &&
      readSrc('web_engine/src/main/module.json5').includes('reason_documents'),
    'default font stack includes HMOS Color Emoji':
      readSrc('scripts/patches/touch-mode.js').includes('"HMOS Color Emoji"'),
    // 2026-12-30 background guard parity (v40 rebase dropped both halves):
    // the upstream adapter calls runningLock.create(), so the normal
    // RUNNING_LOCK permission is required again, and the standard UIAbility
    // lifecycle hooks must reach the adapter or the battery guard is dead.
    'BG parity RUNNING_LOCK permission restored':
      /"name"\s*:\s*"ohos\.permission\.RUNNING_LOCK"/.test(
        readSrc('web_engine/src/main/module.json5')),
    'BG parity lifecycle hooks forward the ability instance':
      abilitySrc.includes('onForeground(): void {') &&
      abilitySrc.includes('notifyAppForeground(this)') &&
      abilitySrc.includes('onBackground(): void {') &&
      abilitySrc.includes('notifyAppBackground(this)') &&
      abilitySrc.includes('onDestroy(): void {') &&
      abilitySrc.includes('notifyAppWindowDestroyed(this)'),
    'BG parity adapter keeps per-window identity and releases only when none are foreground':
      runningLockSrc.includes('private ohsidianForegroundWindows: Set<Object> = new Set<Object>();') &&
      runningLockSrc.includes('notifyAppForeground(window: Object): void') &&
      runningLockSrc.includes('notifyAppBackground(window: Object): void') &&
      runningLockSrc.includes('const wasEmpty: boolean = this.ohsidianForegroundWindows.size === 0;') &&
      runningLockSrc.includes('this.ohsidianForegroundWindows.delete(window);') &&
      runningLockSrc.includes('if (this.ohsidianForegroundWindows.size > 0) {') &&
      runningLockSrc.includes('private ohsidianReleaseAppLocks(): void') &&
      !runningLockSrc.includes('ohsidianAppForeground'),
    // 2026-12-31: the tablet taskKeeping ACL install trial was withdrawn by
    // the user. Neither the HAP manifest nor the permission baseline may
    // request it; the local-install prep keeps a defensive strip entry in
    // case it is ever reintroduced.
    'BG taskKeeping ACL request withdrawn from manifest and baseline':
      !/"name"\s*:\s*"ohos\.permission\.KEEP_BACKGROUND_RUNNING_SYSTEM"/.test(
        readSrc('web_engine/src/main/module.json5')) &&
      !readSrc('scripts/permissions-baseline.json')
        .includes('"ohos.permission.KEEP_BACKGROUND_RUNNING_SYSTEM"') &&
      readSrc('scripts/ci/prepare-local-install.js')
        .includes("'ohos.permission.KEEP_BACKGROUND_RUNNING_SYSTEM'") &&
      readSrc('scripts/ci/prepare-local-install.js')
        .includes('for (const permission of RESTRICTED_PERMISSIONS)'),
    // 2026-12-31 v40-rebase permission parity: keep only the two requests with
    // a current core use path. Both are availableLevel normal, not ACL.
    'v40 parity permission PREPARE_APP_TERMINATE restored (system close -> engine close event)':
      enginePermissionNames.has('ohos.permission.PREPARE_APP_TERMINATE'),
    'v40 parity permission WINDOW_TOPMOST restored (normal, PC/2in1 only)':
      enginePermissionNames.has('ohos.permission.WINDOW_TOPMOST'),
    // G-2/G-3/G-4 have no Obsidian core caller: setContentProtection and
    // window.print/webContents.print are plugin-only, and the certificate
    // adapter is only an mTLS edge path. Keep their source but not the OS
    // permission registrations. PDF export uses printToPDF and needs no PRINT.
    'permissions without a core caller stay out (PRIVACY/PRINT/CERT)':
      !enginePermissionNames.has('ohos.permission.PRIVACY_WINDOW') &&
      !enginePermissionNames.has('ohos.permission.PRINT') &&
      !enginePermissionNames.has('ohos.permission.ACCESS_CERT_MANAGER'),
    // G-6: only the adapter/binding exists. No active caller was found in the
    // Obsidian bundle, OHSidian main process, patches or native bindings, and
    // Obsidian's own "Take a screenshot" uses webContents.capturePage. Least
    // privilege: do not declare an OS screen-capture permission without a user.
    'unused CUSTOM_SCREEN_CAPTURE stays out of the manifest and reasons':
      !enginePermissionNames.has('ohos.permission.CUSTOM_SCREEN_CAPTURE') &&
      !readSrc('web_engine/src/main/resources/base/element/string.json')
        .includes('"name": "screen_capture"') &&
      !readSrc('web_engine/src/main/resources/zh_CN/element/string.json')
        .includes('"name": "screen_capture"'),
    // 2027-01-02 vault-switch regression (audit report H2, device logs
    // 11:14:11.872 and 11:45:51.098): the primary browser1 is the OLD vault
    // window, in the BACKGROUND while the chooser is focused; startAbility
    // answered 16000067 then 201 from it. The vault-open patch only schedules
    // flush+destroy, so browser1 is not yet marked closing at createWindow
    // time. The launch context must therefore prefer the ACTIVE (focused)
    // window, still skip windows already closing (marked BEFORE terminateSelf,
    // since their proxy survives until onWindowStageDestroy), and LaunchHelper
    // must keep windowMode in the 16000067 retry and report an exhausted
    // ladder instead of swallowing the rejection.
    'vault switch: launch context skips closing windows; launch failure is reported':
      readSrc('web_engine/src/main/ets/adapter/AppWindowAdapter.ets')
        .includes('private closingWindows: Set<string> = new Set<string>();') &&
      readSrc('web_engine/src/main/ets/adapter/AppWindowAdapter.ets')
        .includes('const activeWindowId: string = this.ctxAdapter.getActiveWindow();') &&
      readSrc('web_engine/src/main/ets/adapter/AppWindowAdapter.ets')
        .includes("launch from active window context: '") &&
      readSrc('web_engine/src/main/ets/adapter/AppWindowAdapter.ets')
        .includes('this.isClosing(list[i].getWindowId())') &&
      readSrc('web_engine/src/main/ets/adapter/AppWindowAdapter.ets')
        .includes('this.closingWindows.add(closingId);') &&
      readSrc('web_engine/src/main/ets/adapter/AppWindowAdapter.ets')
        .indexOf('this.closingWindows.add(closingId);') <
        readSrc('web_engine/src/main/ets/adapter/AppWindowAdapter.ets')
          .indexOf('context.terminateSelf()') &&
      readSrc('web_engine/src/main/ets/adapter/AppWindowAdapter.ets')
        .includes('createWindow: every launch attempt failed for window ') &&
      readSrc('web_engine/src/main/ets/utils/LaunchHelper.ets')
        .includes('onAllFailed?: () => void): boolean {') &&
      readSrc('web_engine/src/main/ets/utils/LaunchHelper.ets')
        .includes('reduced.windowMode = options.windowMode;'),
  };
  const auditFail = Object.entries(auditChecks).filter(([, v]) => !v).map(([k]) => k);
  if (auditFail.length) {
    console.error('RELEASE VERIFY: FAIL - 2026-12 audit fixes missing: ' + auditFail.join(', '));
    process.exit(1);
  }
  /* Gates that only exist on another branch are declared in
     scripts/branch-scope.json with a documented gap anchor. They must never be
     silently dropped: a declaration without the doc note, or an undeclared
     mismatch, still fails the release. */
  const scopedChecks = {
    'S-04 surface readiness is event-driven': {
      gate: 's-04-surface-readiness',
      pass: readSrc('web_engine/src/main/ets/utils/SurfaceReady.ets').includes('watchRect') &&
        readSrc('web_engine/src/main/ets/utils/SurfaceReady.ets').includes("'event x2'"),
    },
  };
  const scopedGaps = [];
  for (const [label, item] of Object.entries(scopedChecks)) {
    if (item.pass) continue;
    const entry = declaredGap(item.gate);
    if (!entry) {
      console.error('RELEASE VERIFY: FAIL - ' + label + ' : code missing and no branch-scope ' +
        'declaration for "' + item.gate + '"');
      process.exit(1);
    }
    scopedGaps.push({ label: label, entry: entry });
    console.log('  WARN ' + label + ': not ported on this branch (' + entry.reason +
      '). Documented in ' + entry.doc + '.');
  }
  console.log('RELEASE VERIFY: OK - no device-agent probe in app.js');
  console.log(imeGap
    ? 'RELEASE VERIFY: WARN - Issue #2 IME accounting NOT on this branch (declared gap: ' +
      imeGap.doc + '; see scripts/branch-scope.json)'
    : 'RELEASE VERIFY: OK - Issue #2 ArkTS candidate-segment accounting present');
  console.log(scopedGaps.length
    ? 'RELEASE VERIFY: WARN - declared branch gaps: ' +
      scopedGaps.map((g) => g.entry.gate).join(', ')
    : 'RELEASE VERIFY: OK - 2026-12 startup/window fixes present (W-01/W-02/S-01/S-03/S-05/S-04)');
} catch (e) {
  console.error('RELEASE VERIFY: ERROR ' + e.message);
  process.exit(1);
}
