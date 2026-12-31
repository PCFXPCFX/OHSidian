// Copyright (c) 2024 Huawei Device Co., Ltd. All rights reserved.
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

import LogUtil from '../utils/LogUtil';
import window from '@ohos.window';
import { display } from '@kit.ArkUI';
import fileIo from '@ohos.file.fs';
import environment from '@ohos.file.environment';
import font from '@ohos.font';
import text from '@ohos.graphics.text';
import Want from '@ohos.app.ability.Want';
import AbilityConstant from '@ohos.app.ability.AbilityConstant';
import { ContextAdapter } from '../adapter/ContextAdapter';
import { AppWindowAdapter } from '../adapter/AppWindowAdapter';
import { deviceInfo, settings } from '@kit.BasicServicesKit';
import { DisplayAdapter } from  '../adapter/DisplayAdapter';
import { NativeThemeAdapter } from '../adapter/NativeThemeAdapter';
import { AbilityManager } from '../common/AbilityManager';
import { Configuration } from '@ohos.app.ability.Configuration';
import Inject from '../common/InjectModule';
import { AdapterType, CaptionButtonRect, WindowBound, WinLimits, WindowStatus } from '../interface/CommonInterface';
import CheckEmptyUtils from '../utils/CheckEmptyUtils';
import { WebBaseAbility } from './WebBaseAbility';
import { WindowStyle, IStyleData, IUpdateStyle } from '../common/WindowStyle';
import { CommandType, ConfigData } from '../common/Constants';
import { PermissionManagerAdapter } from '../adapter/PermissionManagerAdapter';
import { ConfigurationConstant } from '@kit.AbilityKit';
import { BusinessError } from '@kit.BasicServicesKit';
import lazy { GlobalThisHelper } from '../utils/GlobalThisHelper';
import { CmdArgsHelper } from '../utils/CmdArgsHelper';
import { systemShare } from '@kit.ShareKit';
import wantConstant from '@ohos.ability.wantConstant';
import lazy { DragDropAdapter } from '../adapter/DragDropAdapter';
import { RunningLockAdapter } from '../adapter/RunningLockAdapter';
import { DeviceInfoAdapter } from '../adapter/DeviceInfoAdapter';
import { WindowShapeMachine } from '../common/WindowShapeMachine';

const TAG: string = 'WebAbility';
// The loadContent callback below declares a local `window` value, which shadows
// the @ohos.window import. Keep the enum value where that import is reachable.
const OHSIDIAN_WINDOW_STATUS_FULL_SCREEN: number = window.WindowStatusType.FULL_SCREEN;

interface SecondInstancePayload {
  argv: string[];
  workingDirectory: string;
  additionalData?: Object;
}

// Electron persists per-vault window state next to obsidian.json; the touch
// form factor repairs it before the engine starts (main 2.3.0 BUG-003).
interface OhsidianUiPrefs {
  drawsFrame: boolean;
  keepButtons: boolean;
  // Round-8: renderer switch "隐藏系统状态栏" (default OFF = bar visible).
  hideSystemBar: boolean;
}

interface OhsidianVaultRecord {
  path?: string;
  open?: boolean;
  ts?: number;
}

interface OhsidianWindowStateRecord {
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  isMaximized?: boolean;
  devTools?: boolean;
  zoom?: number;
}

// Bottom system-bar components in physical px. They are kept separate from the
// drawable carve and the off-screen overhang: the three are different physical
// bands that the publish path combines with max().
class OhsidianBottomBars {
  systemPx: number = 0;
  indicatorPx: number = 0;
  cutoutPx: number = 0;
}

export class WebAbility extends WebBaseAbility {
  private static WINDOW_CLOSE: number = 1000;
  private abilityManager: AbilityManager | undefined = undefined;
  private displayAdapter : DisplayAdapter | undefined = undefined;
  private nativeThemeAdapter: NativeThemeAdapter | undefined = undefined;
  private contextAdapter: ContextAdapter | undefined = undefined;
  private createElectronWindowForExternalInstance: boolean = false;
  private restoreHiddenWindowForExternalRelaunch: boolean = false;
  private ohsidianPollLastStatus: number = -1;
  private ohsidianSandboxCopyCount: number = 0;
  private static ohsidianFontsPublished: boolean = false;
  private static ohsidianBootPublishesDone: boolean = false;
  private static ohsidianConfigListenerRegistered: boolean = false;
  // Round-21: one-shot process-level cleanups (stale push-signal files and
  // stale windows[] entries left by a previous run). A primary STAGE REBUILD
  // must not repeat them - live popout windows would lose their signal/entry.
  private static ohsidianPushSwept: boolean = false;
  private static ohsidianWindowEntriesPruned: boolean = false;
  private ohsidianFontRetries: number = 0;
  private ohsidianKnownFontCount: number = -1;
  private ohsidianManifestFontIsStub: boolean = false;
  private ohsidianPollLastW: number = -1;
  private ohsidianPollLastH: number = -1;
  private ohsidianPollTimer: number = -1;
  // Round-21 (D-8): lightweight 1s ui-prefs watcher, independent of the status
  // poll's 5s idle backoff (see ohsidianStartPrefsWatch).
  private ohsidianPrefsTimer: number = -1;
  // Window-shape state (main 2.3.0 parity): the v40 shell lost the state
  // machine, so these fields back the equivalent predicates/reconcile here.
  private ohsidianWindow: window.Window | undefined = undefined;
  private ohsidianLayoutFullscreenApplied: boolean | undefined = undefined;
  // Audit 2026-12-19 (WIN-03): async WMS completions are accepted only if the
  // epoch of the state they were issued for is still current. The layout and
  // system-bar chains are invalidated independently; stage rebuild increments
  // both so a callback from the dead window can never write a cache.
  private ohsidianLayoutEpoch: number = 0;
  private ohsidianBarsEpoch: number = 0;
  // Round-4 audit §4.2: the five per-apply window setters are value-latched
  // like layoutFullscreen (keyed by the inputs that change them: shape + keep).
  private ohsidianDecorApplied: string | undefined = undefined;
  // Round-4 audit §4.1: getSystemFontList() is a synchronous full-table IPC;
  // gate the "did the font list change" probe to once per minute.
  private ohsidianFontCheckAt: number = 0;
  // Round-6 (fifth root-cause report R1/R2/R4): main's WindowShapeMachine,
  // ported verbatim. The rebase derived the form factor from the pcmode
  // SETTING alone, but HarmonyOS tablets expose 自由多窗 with that switch OFF
  // - so the live window status is the second signal (main
  // freeWindowForm()/inWindowForm()), and transitions keep the "where did the
  // window come from" memory the setting cannot provide.
  private ohsidianShape: WindowShapeMachine = new WindowShapeMachine(deviceInfo.deviceType);
  // main Round 153: ONE delayed retry after WMS rejects the touch rect
  // correction (the old retry had no cap and no form guard - a permanent
  // 350ms IPC loop while the window sat in FULL_SCREEN).
  private ohsidianFullscreenRetryCount: number = 0;
  // main Round 154/BUG-003: the system caption is applied once per caption
  // state; a tablet that answers 801 keeps decor='none' and the renderer's own
  // title bar stays the drag surface.
  private ohsidianCaptionApplied: boolean = false;
  private ohsidianDecorVisibleLast: boolean | undefined = undefined;
  private ohsidianDecorPublished: string = 'none';
  // Spec v2.0 F10 / D-2: AppWindowAdapter.setUseNativeFrame no longer writes WMS
  // decor - it records a REQUEST in the shape machine and bumps its epoch. When
  // this value moves, the caption latches above are invalid and the next apply
  // must re-run the caption policy (single executor).
  private ohsidianFrameRequestEpochSeen: number = 0;
  // Round-7: the system changes the DISPLAY density when 自由多窗 opens/closes
  // (2.25 <-> 1.9125). Chromium latched the window scale from the display info
  // it had at that moment and does not follow the restore, so the web contents
  // keep being laid out for the old density (window fills the display but the
  // content is ~18% too large). Track the density and re-feed the engine.
  private ohsidianLastDensity: number = 0;
  // Last NON-free density observed (R-07 replaced the old max-ever latch with
  // this per-regime value): the free-window form lowers the density and closing
  // restores it, so a drop below 90% of this value means "entered free window".
  // Used only as a one-way fallback when isInFreeWindowMode() is unavailable
  // (audit §2.3) - it must never force the state back to false, or an app that
  // booted inside 自由多窗 would flap every tick.
  private ohsidianNormalDensity: number = 0;
  // Audit R-07 (was N-07): last density observed INSIDE 自由多窗. The system's
  // drop is "minimum tier", not a fixed 0.85 ratio, and a DPI the user changed
  // inside the free window is kept on exit - so the 90%-of-normal rule can go
  // blind. Remembering the free tier itself makes an exact-tier match a signal.
  private ohsidianFreeDensity: number = 0;
  private ohsidianDensityTimer: number = -1;
  // Value key of the ui-prefs fields this class acts on (see checkUiPrefs).
  private ohsidianAppliedPrefsKey: string = '';
  // Audit M3: hold the poll at 250ms for 2s after a form flip so the
  // free-window/status transition converges fast instead of taking ~1.85s.
  private ohsidianFastPollUntil: number = 0;
  // Last status value fed into the shape machine, so the poll can advance the
  // machine when the WMS swallows an event - without re-running a transition on
  // every tick.
  private ohsidianShapeFedStatus: number = -2;
  // 2026-12-26: time of the latest PC-mode ON->OFF switch. Used by the
  // FULL_SCREEN eviction correction (3s recency); see ohsidianPcModeOffWithinMs.
  private ohsidianPcModeOffAt: number = 0;
  // ROUND-9: HarmonyOS exposes the authoritative "am I in 自由多窗" signal as
  // window.isInFreeWindowMode() (@since 22) plus a change event. The status
  // alone cannot tell a maximized window inside 自由多窗 (MAXIMIZE/FULL_SCREEN)
  // from the tablet's own touch fullscreen - that ambiguity is what flipped the
  // app back into the touch layout when the user went fullscreen in window mode.
  private ohsidianFreeWindowModeCache: boolean = false;
  // Settled window form. Window -> touch is debounced (see settleWindowForm):
  // leaving 自由多窗 flips isInFreeWindowMode, the pcmode setting and the window
  // status in separate steps, and acting on each flip made the app publish
  // touch/desktop alternately (device log 23:10:59: 6 publications in 300ms).
  private ohsidianWindowFormStable: boolean = false;
  private ohsidianFormSettleTimer: number = -1;
  // 2026-12-21 window-memory restore. A cold launch from the desktop creates
  // the ability window before the engine's BrowserWindow exists, so the
  // engine's saved `<vaultId>.json` bounds are never applied to that window.
  // Capture the vault state before loadContent (the engine's own save can
  // overwrite it during startup) and apply it once the window is up.
  private ohsidianRestoreRecord: Record<string, Object> | undefined = undefined;
  private ohsidianRestoreStatePath: string = '';
  private ohsidianRestoreTimer: number = -1;
  // Exact previous windowRect (DIP) from the pre-load mode file. The engine's
  // <vaultId>.json rounds left/top down and width/height up; restoring only
  // those integers grows/shifts the window by 1-2 DIP per launch. The mode
  // entry keeps the actual value, so use it when it agrees with the vault
  // state and fall back to the vault state otherwise.
  private ohsidianPreviousModeBounds: WindowBound | undefined = undefined;
  // Whether the system bars are currently hidden by us (main barsHidden).
  private ohsidianBarsHidden: boolean = false;
  // Next moment the bar state may be re-asserted (the WMS re-enables its
  // bars on its own; main uses a 1s watcher for the same reason).
  private ohsidianBarsReassertAt: number = 0;
  private ohsidianLeaveImmersiveAt: number = 0;
  // Audit R-10: the former ohsidianPromotedFullscreen latch is GONE. The
  // rev-240 "promote a maximized window to immersive FULL_SCREEN to hide the
  // bars" path was a one-way status transition, and the latch had become
  // write-only dead state. The maximize bar-hide issues layout-flag + bar-enable
  // and re-issues on the OBSERVED bar state, so no extra flag is needed.
  // Audit R-11: the layout-fullscreen value the CURRENT form asks for, recorded
  // by ohsidianApplyWindowMode and reused by the bar-restore chain. The chain
  // used to hard-code `true`, which gave a window-form window the touch layout.
  private ohsidianWantedLayoutFullscreen: boolean = false;
  private ohsidianSystemBarColorApplied: string = '';
  // Closed-loop viewport calibration. The engine keeps the density it latched
  // at window creation; after 自由多窗 lowers the system density the web viewport
  // is smaller than the window (device: 1644 px window -> 732 CSS px instead of
  // 860, i.e. a band at the bottom). The renderer reports its real viewport in
  // the mode file; the factor below maps window pixels onto what the engine
  // accepts.
  private ohsidianViewportScaleW: number = 1;
  private ohsidianViewportScaleH: number = 1;
  // Window size the current calibration was derived from; the coefficient is
  // LATCHED until the window size changes materially or the density changes.
  // Clearing it whenever the renderer already matched produced a 1s oscillation
  // (1465 -> 1244 -> 1465, audit §5.2).
  private ohsidianCalibratedRectW: number = 0;
  // Signature (w x h x dpr) of the renderer report our last calibration push was
  // based on. The engine can IGNORE a compensated push (free-window geometry is
  // owned by the WMS), in which case the report never changes; multiplying again
  // from the same stale reading diverged the factor to the clamp and pushed a
  // 3288px viewport into a 1644px window (device log 21:15:18-20).
  private ohsidianCalibReportSig: string = '';
  // Audit R-01/R-03: a form flip or a material window change invalidates the
  // calibration group. This is the re-arm gate: calibration stays quiet for a
  // short settle window after such a change, because the renderer report read
  // during that window still describes the PREVIOUS geometry - learning from a
  // stale reading is what produced the 18% overshoot after leaving 自由多窗.
  private ohsidianCalibDeferUntil: number = 0;
  // Last settled form seen by ohsidianApplyWindowMode (touch = false, window =
  // true). The edge re-arms the calibration group; undefined until the first
  // apply so the boot pass only records it.
  private ohsidianLastFormWindow: boolean | undefined = undefined;
  // Audit A-08: the calibration poll runs at 250ms; a read/parse failure must be
  // logged (it used to be a silent catch that disabled calibration), but not
  // flood the log. One warning per 10s.
  private ohsidianCalibErrorAt: number = 0;
  // Last recorded "can the system caption be shown" answer (see the main-process
  // frame IPC downgrade).
  private ohsidianCaptionCapability: boolean | undefined = undefined;
  private ohsidianCalibratedRectH: number = 0;
  // Timestamp of an in-flight MAXIMIZE -> immersive FULL_SCREEN promotion.
  private ohsidianImmersiveRequestAt: number = 0;
  private ohsidianReconcileTimer: number = -1;
  // rev254: one bounded settle ladder per touch FLOATING/SPLIT placement
  // transition (enter, leave, or switch between the two). The fields belong to
  // this ability/window only; they are never written to the mode file.
  private ohsidianWindowedPlacementLast: number = -1;
  private ohsidianWindowedSettleTimer: number = -1;
  private ohsidianWindowedSettleEpoch: number = 0;
  private ohsidianWindowedSettleTries: number = 0;
  private ohsidianWindowedSettlePrev: string = '';
  // Good insets (CSS px) for the stale-zero guard. The bottom cache survives
  // FLOATING <-> SPLIT because both forms share the same gesture strip; the
  // top cache is always cleared on a placement change because the two forms
  // have different top bars. Stage teardown clears both.
  private ohsidianWindowedGoodInsetTop: number = 0;
  private ohsidianWindowedGoodInsetBottom: number = 0;
  // 2026-12-31 geometry model (WINDOW-BEHAVIOR §12.5). Sampled real status-bar
  // height in physical px. Refreshed only outside SPLIT, where TYPE_SYSTEM's top
  // rectangle is a pure status bar and cannot include a split handle.
  private ohsidianStatusBarPx: number = 0;
  // 8px-granularity windowRect signature the current settle ladder knows. A
  // material rect change with the SAME placement re-arms the ladder because a
  // divider drag does not change the placement and otherwise never re-arms.
  private ohsidianWindowedSettleRectSig: string = '';
  // Per-ability budget for pulling a restored FLOATING window back on-screen.
  // Only placement entry may spend it; dragging the window is never fought.
  private ohsidianOverhangMoves: number = 0;
  // 500ms throttle for the "avoid inputs" diagnostic line.
  private ohsidianAvoidInputsLogAt: number = 0;
  // Last published insets (CSS px), valid only for the regime the ladder is
  // currently settling. The ladder stops early only after two equal, non-zero
  // readings from that regime.
  private ohsidianPublishedInsetsTop: number = 0;
  private ohsidianPublishedInsetsBottom: number = 0;
  private ohsidianPublishedInsetsSeen: boolean = false;
  private ohsidianKeyboardCss: number = 0;
  private ohsidianLastPushedKey: string = '';
  private ohsidianLastPushedAt: number = 0;
  // Spec v2.0 D-6 / I2-14: causal calibration signal. Every viewport push writes
  // {id,nonce,seq,key} to its OWN small file (single ArkTS writer, no mode-file
  // churn); the renderer echoes id+nonce+seq in ohsidian-viewport.json, and the
  // calibration only learns from a report that has seen this stage's LATEST
  // push (Round-21: no timestamp fallback - an unproven report is not learned).
  private ohsidianPushSeq: number = 0;
  // Round-21: per-stage nonce for the D-6 causal gate. Resets with the stage, so
  // a report from a previous stage (or a sibling window, on the shared viewport
  // file) cannot match even when its seq number coincides.
  private ohsidianPushNonce: string = '';
  // Focus starts FALSE: a STARTUP_HIDE (background) window must not claim the
  // keyboard/geometry slot before the WMS reports it active.
  private ohsidianFocused: boolean = false;
  private ohsidianVisible: boolean = true;
  private ohsidianIdleTicks: number = 0;
  // PC-mode form factor cached from the existing key observer: the geometry
  // events read it per frame, and each read is a settings-service IPC.
  private ohsidianTouchTabletCache: boolean | undefined = undefined;
  private ohsidianPublishTimer: number = -1;
  private ohsidianKeyboardTimer: number = -1;
  private ohsidianKeyboardPending: number = -1;
  private ohsidianFullscreenRetryTimer: number = -1;
  private static readonly OHSIDIAN_REPUSH_DEDUPE_MS: number = 150;
  // rev254 windowed settle ladder: 300ms (the existing reconcile slot), 800ms
  // and 1500ms after the placement transition. Three publishes at most.
  private static readonly OHSIDIAN_WINDOWED_SETTLE_FIRST_MS: number = 300;
  private static readonly OHSIDIAN_WINDOWED_SETTLE_SECOND_MS: number = 800;
  private static readonly OHSIDIAN_WINDOWED_SETTLE_LAST_MS: number = 1500;
  private static readonly OHSIDIAN_WINDOWED_SETTLE_MAX_TRIES: number = 3;

  // Round-4 audit §4.3: setFullscreen reaches this legacy path directly and
  // bypasses ohsidianApplyWindowMode. Drop the latches so the single-owner
  // apply re-asserts the real shape on its next run instead of trusting a
  // value this bridge call never recorded.
  public override updateAvoidAreaStatus(isFullScreen: boolean) {
    // Audit 2026-12-19 (WIN-03): this path bypasses applyWindowMode, so bump
    // the layout epoch to invalidate any in-flight setWindowLayoutFullScreen
    // completion from the previous state.
    this.ohsidianLayoutEpoch++;
    this.ohsidianBarsEpoch++;
    this.ohsidianLayoutFullscreenApplied = undefined;
    this.ohsidianDecorApplied = undefined;
    this.ohsidianBarsReassertAt = 0;
    // Audit 3.1.5: the base implementation also calls
    // setSpecificSystemBarEnabled('status', ...), which fights the single owner
    // (ohsidianApplySystemBars). Only the layout flag belongs here.
    try {
      const win: window.Window | undefined = this.ohsidianWindow;
      if (win !== undefined) {
        win.setWindowLayoutFullScreen(isFullScreen).catch((layoutError: BusinessError) => {
          LogUtil.warn(TAG, 'layout fullscreen (avoid area) rejected: ' +
            JSON.stringify(layoutError));
        });
        this.ohsidianApplySystemBars(win);
      }
    } catch (avoidException) {
      LogUtil.warn(TAG, 'updateAvoidAreaStatus failed: ' + JSON.stringify(avoidException));
    }
  }

  onConfigurationUpdate(config: Configuration) {    if (config.fontSizeScale !== undefined && config.fontSizeScale > 0) {
      const fsPatch: Record<string, Object> = { 'fontScale': config.fontSizeScale };
      this.ohsidianPatchModeField(fsPatch);
    }
    if (config.colorMode !== undefined) {
      this.nativeThemeAdapter?.setSystemNativeTheme(config.colorMode);
    }
    if (config.fontSizeScale !== undefined) {
      this.displayAdapter?.onSystemFontSizeChange(config.fontSizeScale);
    } else {
      this.displayAdapter?.onSystemFontSizeChange(1.0);
    }
    // Audit S6/B-06: the status-bar icons do not invert themselves; a theme
    // switch must re-issue the contrast colour instead of waiting for the next
    // window event.
    if (config.colorMode !== undefined) {
      this.ohsidianSystemBarColorApplied = '';
      const themeWin: window.Window | undefined = this.ohsidianWindow;
      if (themeWin !== undefined) {
        this.ohsidianApplySystemBarProperties(themeWin);
        this.ohsidianSchedulePublishMode(themeWin, 120);
      }
    }
  }

  onCreate(want: Want, launchParam: AbilityConstant.LaunchParam) {
    LogUtil.info(TAG, '[ohoswindow] in WebAbility onCreate.');
    super.onCreate(want, launchParam);
    this.contextAdapter = Inject.get(ContextAdapter);
    const hiddenWindowId = this.contextAdapter.getHiddenWindowId();
    if (this.electronManagedWindow) {
      this.contextAdapter.clearHiddenWindowId(this.xcomponentId);
    }
    this.restoreHiddenWindowForExternalRelaunch =
      GlobalThisHelper.isLaunched() && !this.electronManagedWindow &&
      this.context.abilityInfo.name === 'EntryAbility' &&
      hiddenWindowId !== '';
    if (this.restoreHiddenWindowForExternalRelaunch) {
      // The visible UIAbility was terminated by BrowserWindow.hide(), but the
      // BrowserWindow and its ArkUI node are still alive. Reuse the system's
      // desktop relaunch ability as that window's new host instead of creating
      // a second placeholder ability and racing it against BrowserWindow.show().
      this.abilityId = hiddenWindowId;
      this.xcomponentId = this.abilityId;
      this.electronManagedWindow = true;
    }
    this.createElectronWindowForExternalInstance =
      GlobalThisHelper.isLaunched() && !this.electronManagedWindow &&
      !this.restoreHiddenWindowForExternalRelaunch;
    this.nativeContext.OnAbilityCreated(this.abilityId);

    this.abilityManager = Inject.get(AbilityManager);
    this.nativeThemeAdapter = Inject.get(NativeThemeAdapter);

    Inject.get(PermissionManagerAdapter).initPermissions();
  }

  // Cross-device continuation restores the window stage via onWindowStageRestore
  // (NOT onWindowStageCreate). Without this, a continuation launch never loads
  // the window content, so the electron browser never starts and the window
  // hangs. Delegate to the normal create path so content loads and electron
  // comes up.
  onWindowStageRestore(windowStage: window.WindowStage): void {
    LogUtil.info(TAG, '[ohoswindow] in WebAbility onWindowStageRestore -> create path');
    this.onWindowStageCreate(windowStage);
  }

  onWindowStageCreate(windowStage: window.WindowStage) {
    LogUtil.info(TAG, '[ohoswindow] in WebAbility onWindowStageCreate.');
    super.onWindowStageCreate(windowStage);

    if (this.checkSingleInstance()) {
      LogUtil.warn(TAG, 'repeat launch from desktop, need terminate');
      return;
    }

    this.abilityManager?.addProxy(this);

    let mainWindow = windowStage.getMainWindowSync();
    this.ohsidianWindow = mainWindow;
    // Read the previous session's exact primary-window rect BEFORE the
    // pre-load publish below overwrites windows[] with the system-restored
    // geometry. Used only to refine the vault state (captureWindowState).
    this.ohsidianCapturePreviousModeBounds();
    // A rebuilt stage starts with no applied layout state (main Round 154).
    this.ohsidianLayoutFullscreenApplied = undefined;
    this.ohsidianLayoutEpoch++;
    this.ohsidianBarsEpoch++;
    this.ohsidianDecorApplied = undefined;
    this.ohsidianBarsReassertAt = 0;
    if (this.ohsidianReconcileTimer !== -1) {
      clearTimeout(this.ohsidianReconcileTimer);
      this.ohsidianReconcileTimer = -1;
    }
    this.ohsidianResetWindowedSettleState();
    if (this.ohsidianFullscreenRetryTimer !== -1) {
      clearTimeout(this.ohsidianFullscreenRetryTimer);
      this.ohsidianFullscreenRetryTimer = -1;
    }
    this.nativeContext.OnWindowCreated(this.abilityId, this.originWindowId, this.getWindowName(mainWindow),
      this.xcomponentId, AdapterType.kAppWindow);

    try {
      windowStage.on('windowStageEvent', (event) => {
        if (event === window.WindowStageEventType.ACTIVE) {
          // Focus follows the stage activation too: the windowEvent WINDOW_ACTIVE
          // is not delivered on every build, and a stale focusedWindow makes the
          // renderer hand the keyboard/geometry to a background window.
          this.ohsidianFocused = true;
          const activeWindow: window.Window | undefined = this.ohsidianWindow;
          if (activeWindow !== undefined) {
            this.ohsidianPublishSystemMode(activeWindow);
          }
          if (!GlobalThisHelper.isWebappWindow(this.xcomponentId)) {
            GlobalThisHelper.pushActiveBrowserId(this.xcomponentId);
          }
          const widgetId = Number(this.xcomponentId.substring(ConfigData.WINDOW_PREFIX.length));
          if (Inject.getOrCreate(AppWindowAdapter).isHiddenWindow(widgetId)) {
            // SceneBoard can foreground a hidden/minimized window without onNewWant.
            LogUtil.info(TAG, '[ohoswindow] restore hidden window on stage activation');
            this.nativeContext.ExecuteCommand(CommandType.kSecondInstance, {
              user_data: JSON.stringify({ restoreWindowOnly: true })
            });
          }
        }
      });
    } catch (exception) {
      LogUtil.error(
        TAG,
        'Failed to register windowStageEvent callback: ' +
          JSON.stringify(exception));
    }

    windowStage.getMainWindow((err, data) => {
      if (err.code) {
        LogUtil.error(TAG, 'Failed to obtain the main window: ' + JSON.stringify(err));
        return;
      }

      try {
        data.on('windowStatusChange', (status) => {
          this.nativeContext.OnWindowStatusChange(this.xcomponentId, status);
          // Round-6 (main layer 2, invariant I2): the event value plus the
          // tracked shape decide the transition; nothing re-reads
          // getWindowStatus() here - that live read is what made "maximize"
          // look like "the device became a phone".
          this.ohsidianShapeFedStatus = status as number;
          const shapeResult = this.ohsidianShape.onStatus(WindowShapeMachine.fromWindowStatus(status));
          if (shapeResult.shapeChanged || shapeResult.correctTouchFullscreen) {
            LogUtil.info(TAG, '[OHSidian] window shape ' + shapeResult.previous + ' -> ' +
              shapeResult.current + ' (' + shapeResult.note + '), ' + this.ohsidianShape.snapshot());
          }
          if (status !== window.WindowStatusType.MINIMIZE) {
            // The shape may have changed (fullscreen <-> free window). Re-apply
            // the form factor now and reconcile the viewport once the WMS
            // animation settles (main Round 88/Round 154). The EVENT value is
            // the authority for this pass.
            this.ohsidianApplyWindowMode(data, status as number);
            this.ohsidianScheduleViewportReconcile(data);
          }
          // main Round 153 self-heal edge: a touch-regime window that reports
          // FLOATING/MAXIMIZE lost its display rect (or the WMS auto-filled
          // it) - re-assert it while the window still honours resize().
          if (shapeResult.correctTouchFullscreen) {
            this.ohsidianForceFullscreenWindow(data);
          }
          // OH-PCMODE-EVICT: pcmode-off WMS eviction correction. The FULL_SCREEN
          // event can arrive inside the 200ms form hysteresis, where
          // applyWindowMode takes the clamp branch (a no-op for FULL_SCREEN).
          // Correct now, while the live status may still be FLOATING/MAXIMIZE
          // and WMS accepts resize(); the later hysteresis replay cannot
          // (the window is already FULL_SCREEN then).
          if (status === window.WindowStatusType.FULL_SCREEN &&
              !this.ohsidianPcMode() &&
              !this.ohsidianInFreeWindowMode(data) &&
              this.ohsidianPcModeOffWithinMs(3000)) {
            this.ohsidianForceFullscreenWindow(data, status as number);
          }
          if (status === window.WindowStatusType.MINIMIZE || this.deviceModeChangeEvent === undefined) {
            return;
          }
          LogUtil.info(TAG, 'Send device mode change event, xcomponentId: ' +
                            this.xcomponentId + ', deviceModeChangeEvent: ' +
                            this.deviceModeChangeEvent + ', status: ' + status);
          this.nativeContext.OnDeviceModeChange(this.xcomponentId, this.deviceModeChangeEvent, status);
          this.setDeviceModeChangeEvent(undefined);
        })
      } catch (exception) {
        LogUtil.error(TAG,'Failed to listener for window status changes: ' + JSON.stringify(exception));
      }

      try {
        data.on('windowSizeChange', (size) => {
          // Per-side border arithmetic lives in ONE place now (main
          // computeViewportBound): the old inline formula subtracted
          // drawableRect.left twice and used left for the height.
          const windowBound: WindowBound =
            this.ohsidianComputeViewportBound(data.getWindowProperties(), -1, data);
          this.nativeContext.OnWindowSizeChange(this.xcomponentId, windowBound);
          // Debounced: one shared-file rewrite per settle, not per frame.
          this.ohsidianSchedulePublishMode(data);
        });
      } catch (exception) {
        LogUtil.error(TAG,'Failed to listener for window size changes: ' + JSON.stringify(exception));
      }

      try {
        data.on("windowRectChange", (option) => {
          const windowBound: WindowBound =
            this.ohsidianComputeViewportBound(data.getWindowProperties(), -1, data);
          this.nativeContext.OnWindowRectChange(this.xcomponentId,
            windowBound,
            option.reason.valueOf());
          this.ohsidianSchedulePublishMode(data);
        });
      } catch (exception) {
        LogUtil.error(TAG,'Failed to listener for window rect changes: ' + JSON.stringify(exception));
      }

      try {
        data.on('windowEvent', (type) => {
          if (type == window.WindowEventType.WINDOW_SHOWN) {
            const windowBound: WindowBound =
              this.ohsidianComputeViewportBound(data.getWindowProperties(), -1, data);
            this.nativeContext.OnWindowRectChange(this.xcomponentId, windowBound, 0);
            this.ohsidianSchedulePublishMode(data);
          }
          // Focus follows the WMS, not the publish order: the renderer must not
          // hand keyboard/geometry to a background window.
          if (type == window.WindowEventType.WINDOW_ACTIVE) {
            this.ohsidianFocused = true;
            this.ohsidianPublishSystemMode(data);
          } else if (type == window.WindowEventType.WINDOW_INACTIVE) {
            this.ohsidianFocused = false;
            this.ohsidianSchedulePublishMode(data);
          }
          this.nativeContext.OnWindowEvent(this.xcomponentId, type.valueOf());
        });
      } catch (exception) {
        LogUtil.error(TAG, 'Failed to register callback: ' + JSON.stringify(exception));
      }

      try {
        data.on("windowVisibilityChange", (visible) => {
          this.nativeContext.OnWindowVisibilityChange(this.xcomponentId, visible);
          this.ohsidianVisible = visible;
          if (visible) {
            this.ohsidianIdleTicks = 0;
          }
        });
      } catch (exception) {
       LogUtil.error(TAG, 'Failed to register callback: ' + JSON.stringify(exception));
      }

      try {
        data.on('keyboardHeightChange', (height) => {
          this.nativeContext.OnKeyboardHeightChange(this.xcomponentId, height);
          try {
            const density: number = display.getDefaultDisplaySync().densityPixels;
            const cssHeight: number = density > 0 ? Math.round(height / density) : 0;
            this.ohsidianScheduleKeyboard(cssHeight);
          } catch (kbPublishException) {
            LogUtil.warn(TAG, 'keyboard publish failed: ' + JSON.stringify(kbPublishException));
          }
        });
      } catch (exception) {
        LogUtil.error(TAG, 'Failed to listener for keyboard height changes: ' + JSON.stringify(exception));
      }

      try {
        data.on('displayIdChange', (displayId) => {
          this.nativeContext.OnWindowDisplayIdChange(this.xcomponentId, displayId);
        });
      } catch (exception) {
        LogUtil.error(TAG, `register displayIdChange listener fail, xcomponentId:${this.xcomponentId},
                      exception: ${JSON.stringify(exception)}`);
      }

      if (this.initStatus === WindowStatus.MAXIMIZE &&
        data.getWindowStatus() !== window.WindowStatusType.MAXIMIZE) {
        data.maximize(window.MaximizePresentation.EXIT_IMMERSIVE).then(() => {
          LogUtil.warn(TAG,
            `[ohoswindow] Window starts maximized.`);
        }).catch((err: BusinessError) => {
          LogUtil.error(TAG,
            `[ohoswindow] Window fails to start from {${data.getWindowStatus()}} to maximized. Cause:` +
            JSON.stringify(err));
        });
      } else if (this.initStatus === WindowStatus.FULL_SCREEN &&
        data.getWindowStatus() !== window.WindowStatusType.FULL_SCREEN) {
        data.maximize(window.MaximizePresentation.ENTER_IMMERSIVE_DISABLE_TITLE_AND_DOCK_HOVER).then(() => {
          LogUtil.warn(TAG,
            `[ohoswindow] Window starts fullscreen.`);
        }).catch((err: BusinessError) => {
          LogUtil.error(TAG,
            `[ohoswindow] Window fails to start from {${data.getWindowStatus()}} to fullscreen. Cause:` +
              JSON.stringify(err));
        });
      }

      // OHSidian: the v40 shell unconditionally forced layout-fullscreen and
      // hid the status bar for EVERY tablet window here - i.e. before we know
      // whether this window is touch fullscreen or a free/PC window. The form
      // factor is applied in ohsidianApplyWindowMode() right after loadContent
      // (and re-applied on every shape change), so this block stays empty to
      // avoid one wrong layout + status-bar flash per window.

      // Round-6 fix (boot flash): the renderer reads ohsidian-mode.json the
      // moment its DOM boots, which is ~1s BEFORE this loadContent callback
      // runs. If the last session ended in a free window, the file still says
      // 'desktop' and a touch launch visibly boots in the window layout before
      // flipping to touch. Seed the shape machine and publish the CURRENT form
      // here, before the renderer can read anything.
      try {
        this.ohsidianFullscreenRetryCount = 0;
        // Resolve PC mode before the seed: the seed maps MAXIMIZE/FULL_SCREEN
        // to window shapes in PC mode, so a detached pcMode would seed the
        // tablet's touch shape and leave the form predicates inconsistent.
        this.ohsidianShape.setPcMode(this.ohsidianPcMode());
        this.ohsidianShape.seedStatus(this.ohsidianWindowStatusType(data));
        // Seed the settled form from the boot state so the pre-load publication
        // cannot announce the touch layout to a window that boots in 自由多窗.
        this.ohsidianWindowFormStable =
          this.ohsidianWindowFormWanted(data, this.ohsidianWindowStatusType(data));
        // Round-21: this stage starts with a fresh push sequence. Drop this
        // window's signal file from a previous stage/run before the renderer
        // can echo its stale seq (this also covers the primary's own leftover,
        // which the old sweep skipped as "own").
        this.ohsidianRemovePushSignal();
        if (this.xcomponentId === ConfigData.DEFAULT_WINDOW_ID) {
          WindowShapeMachine.bind(this.ohsidianShape);
          // Audit B-06: a previous run may have crashed before destroying a
          // popout window; the primary window sweeps its stale push-signal files.
          // Round-21: both cleanups are ONCE PER PROCESS - a primary stage
          // rebuild must not delete a live popout's signal/entry.
          if (!WebAbility.ohsidianPushSwept) {
            WebAbility.ohsidianPushSwept = true;
            this.ohsidianSweepStalePushSignals();
          }
          if (!WebAbility.ohsidianWindowEntriesPruned) {
            WebAbility.ohsidianWindowEntriesPruned = true;
            this.ohsidianPruneStaleWindowEntries();
          }
        }
        LogUtil.info(TAG, '[OHSidian] window shape machine (pre-load): ' + this.ohsidianShape.snapshot());
        this.ohsidianPublishSystemMode(data);
      } catch (prePublishException) {
        LogUtil.warn(TAG, 'pre-load publish failed: ' + JSON.stringify(prePublishException));
      }
    });

    // Window memory: capture the saved vault geometry before the engine starts.
    // PC/free-window cold launches reuse the system-created ability window;
    // the engine's BrowserWindow constructor bounds do not move it (device
    // evidence 2026-12-21: saved 145,119 was ignored and the previous 302,181
    // was restored). The touch repair below may rewrite the same file, so read
    // the remembered rect first. Window-form restoration is scheduled after
    // loadContent, when the live window status can be checked.
    try {
      this.ohsidianCaptureWindowState();
    } catch (captureException) {
      LogUtil.warn(TAG, 'window state capture failed: ' + JSON.stringify(captureException));
    }

    // Touch form factor: the engine sizes its BrowserWindow from
    // <filesDir>/<vaultId>.json. A remembered free-window rect makes the
    // post-switch / cold-start content fill only that box, which is the
    // classic "fullscreen content does not fill the screen".
    try {
      this.ohsidianRepairTouchWindowState(mainWindow);
    } catch (repairException) {
      LogUtil.warn(TAG, 'touch window state repair failed: ' + JSON.stringify(repairException));
    }

    const para: Record<string, Object | string[] | IUpdateStyle | boolean> = {
      'abilityId': this.abilityId,
      'originWindowId': this.originWindowId,
      'xcomponentId': this.xcomponentId,
      'startUri': this.startUri,
      'appId': this.appId,
      'cmdArgs': this.cmdArgs,
      'restoreHiddenWindowForExternalRelaunch': this.restoreHiddenWindowForExternalRelaunch,
      'window': windowStage.getMainWindowSync(),
      'updateStyle': {
        'registerUpdateStyleFunction': WindowStyle.registerUpdateStyleFunction,
        'removeUpdateStyleFunction': WindowStyle.removeUpdateStyleFunction
      }
    };
    let storage: LocalStorage = new LocalStorage(para);
    const beginLoadContent = (): void => {
      windowStage.loadContent(this.getContentPath(), storage, (err, data) => {
      if (err.code) {
        LogUtil.error(TAG, 'Failed to load the content: ' + JSON.stringify(err));
        return;
      }

      let window: window.Window = windowStage.getMainWindowSync();
      // OHSidian: the window can run fullscreen (touch) or as a free/PC window.
      // Layout mode, system decor and published geometry follow the CURRENT
      // status; status/size changes re-apply and re-publish.
      // Round-5 F2: ONE form-factor source. This boot block used to read a
      // different system key ('isSystemModePc', the only occurrence in the
      // repo) than the runtime cache ('window_pcmode_switch_status'); when the
      // two disagreed, the pad path / avoidArea registration / every apply
      // used a different shape in the same launch.
      const ohsidianTouchTablet: boolean = this.ohsidianIsTouchTablet();
      LogUtil.info(TAG, '[OHSidian] touch-tablet=' + ohsidianTouchTablet + ' (window_pcmode_switch_status)');
      // Round-6 (main layer 2): adopt the live status WITHOUT treating it as a
      // transition, feed the resolved pc mode, and let the main window own the
      // process-wide handle the adapters consult.
      this.ohsidianFullscreenRetryCount = 0;
      this.ohsidianShape.setPcMode(this.ohsidianPcMode());
      this.ohsidianShape.seedStatus(this.ohsidianWindowStatusType(window));
      if (this.xcomponentId === ConfigData.DEFAULT_WINDOW_ID) {
        WindowShapeMachine.bind(this.ohsidianShape);
      }
      LogUtil.info(TAG, '[OHSidian] window shape machine: ' + this.ohsidianShape.snapshot());
      this.ohsidianApplyWindowMode(window);
      // Deferred startup publishes (documents dir, pandoc dir, sandbox, fonts,
      // style/theme fonts) run once the window is up and the services answer.
      setTimeout(() => {
        try {
          this.ohsidianDeferredStartupPublishes();
        } catch (deferredException) {
          LogUtil.warn(TAG, 'deferred publishes failed: ' + JSON.stringify(deferredException));
        }
      }, 800);
      // Window/ability creation delivers no resize event; a fresh free window
      // keeps its creation-time viewport until the user drags it. One
      // reconciliation after the WMS transition settles (main Round 88) - a
      // ladder of re-applies only re-asserted the same dead path.
      this.ohsidianScheduleViewportReconcile(window);
      this.ohsidianScheduleWindowStateRestore(window);
      // Status/size listeners are registered ONCE in the getMainWindow callback
      // above (they forward to native AND re-apply the shape). Registering a
      // second pair here doubled every re-apply and mode-file write.
      this.ohsidianPollStart(window);
      if (this.useDarkMode) {
        this.setDarkModeButton(window);
      }
      this.maximizable = this.maximizable && !this.hideTitleBar;
      this.minimizable = this.minimizable && !this.hideTitleBar;
      this.closable = this.closable && !this.hideTitleBar;
      window.setResizeByDragEnabled(this.resizable);
      window.setWindowFocusable(this.focusable).then(() => {
        LogUtil.info(TAG, `Succeeded in setting initial window focusable: ${this.focusable}.`);
      }).catch((err: BusinessError) => {
        LogUtil.error(TAG, `Failed to set initial window focusable. Cause: ${JSON.stringify(err)}`);
      });

      // Round-5 F5: register unconditionally. The avoidAreaChange listener
      // used to live only inside the touch boot path, so a PC-mode session
      // never got safe-area insets / viewport recompute on rotation (main
      // registers it for every window).
      this.onPadWindowStageCreate(window, storage);

      if (this.contextAdapter?.isPadNormalModel() === false) {
        window.setWindowTitleButtonVisible(this.maximizable, this.minimizable, this.closable);
        try {
          window.setWindowTitleMoveEnabled(!this.hideTitleBar);
          windowStage.setWindowModal(this.isModal);
          if (this.isPanel)
            window.setTitleAndDockHoverShown(false, false);
        } catch (exception) {
          LogUtil.error(TAG, 'Failed to set window title move/modal capability: ' + JSON.stringify(exception));
        }
      } else {
        LogUtil.info(TAG, 'tablet free multi-window model is disabled');
      }

      // window title button rect change callback must registered after loadContent/setUIContent
      try {
        window.on("windowTitleButtonRectChange", (titleButtonRect) => {
          let rect: CaptionButtonRect = {
            right: vp2px(titleButtonRect.right),
            top: vp2px(titleButtonRect.top),
            width: vp2px(titleButtonRect.width),
            height: vp2px(titleButtonRect.height)
          };
          if ((!this.maximizable && !this.minimizable && !this.closable) || !this.hideTitleBar) {
            rect = { right: 0, top: 0, width: 0, height: 0 };
          }
          this.nativeContext.OnCaptionButtonRectChange(this.xcomponentId, rect);
        });
      } catch (exception) {
        LogUtil.error(TAG, 'Failed to register window title button change callback: ' + JSON.stringify(exception));
      }

      if (deviceInfo.sdkApiVersion >= 22) {
        // ROUND-9: 自由多窗 entering/leaving is the authoritative window-mode
        // signal and arrives as its own event - no status/size event is
        // guaranteed, and polling it was the "不灵敏" lag.
        try {
          window.on('freeWindowModeChange', (inFreeWindowMode: boolean) => {
            this.ohsidianFreeWindowModeCache = inFreeWindowMode;
            WindowShapeMachine.setFreeWindowMode(inFreeWindowMode);
            this.ohsidianFastPollUntil = Date.now() + 2000;
            LogUtil.info(TAG, '[OHSidian] free window mode: ' + inFreeWindowMode);
            this.ohsidianLayoutFullscreenApplied = undefined;
            this.ohsidianDecorApplied = undefined;
            this.ohsidianBarsReassertAt = 0;
            this.ohsidianSystemBarColorApplied = '';
            this.ohsidianCaptionApplied = false;
            this.ohsidianDecorVisibleLast = undefined;
            this.ohsidianApplyWindowMode(window);
            this.ohsidianScheduleViewportReconcile(window);
            this.ohsidianSchedulePublishMode(window);
          });
          const bootFreeMode: boolean | undefined = this.ohsidianQueryFreeWindowMode(window);
          this.ohsidianFreeWindowModeCache = bootFreeMode === true;
          WindowShapeMachine.setFreeWindowMode(this.ohsidianFreeWindowModeCache);
          LogUtil.info(TAG, '[OHSidian] free window mode at boot: ' + this.ohsidianFreeWindowModeCache);
        } catch (freeModeRegisterException) {
          LogUtil.warn(TAG, 'freeWindowModeChange registration failed: ' +
            JSON.stringify(freeModeRegisterException));
        }
      }

      if (deviceInfo.sdkApiVersion >= 15) {
        this.nativeContext.RegisterWindowEventFilter(window.getWindowProperties().id);
      }

      if(deviceInfo.deviceType == 'tablet') {
        const context: Context = getContext(this);
        // Round-5 F3 correction: the v40 engine DOES ship a PC-mode channel
        // (libadapter: UpdateWindowDeviceModeSwitchCB, consumed alongside
        // OnDeviceModeChange). The ArkTS wiring around it,
        // DeviceInfoAdapter.registerDeviceModeChange, was never called - dead
        // in upstream too - so the engine was never told the boot-time mode
        // nor a later switch. It is idempotent (guarded by its own flag).
        try {
          Inject.get(DeviceInfoAdapter).registerDeviceModeChange(context);
        } catch (deviceModeException) {
          LogUtil.warn(TAG, 'device mode channel registration failed: ' + JSON.stringify(deviceModeException));
        }
        let res: boolean = settings.registerKeyObserver(context,
          'window_pcmode_switch_status', settings.domainName.USER_PROPERTY, () => {
          this.contextAdapter?.updateWindowPcmodeSwitchStatus(context);
          // A pure PC-mode switch keeps the window FLOATING at the same size, so
          // no status/size event follows: re-apply the form factor explicitly.
          // The cached form factor must go first (round-4 audit §3.2): the
          // re-apply chain reads ohsidianIsTouchTablet(), and without this it
          // would re-apply the OLD form factor.
          this.ohsidianTouchTabletCache = undefined;
          this.ohsidianFullscreenRetryCount = 0;
          const pcModeNow: boolean = this.ohsidianPcMode();
          const lastShapeStatus: number = this.ohsidianShapeFedStatus;
          // Layer 2 gets the new profile parameter first (main setPcMode).
          this.ohsidianShape.setPcMode(pcModeNow);
          this.ohsidianPcModeOffAt = pcModeNow ? 0 : Date.now();
          if (!pcModeNow && lastShapeStatus === OHSIDIAN_WINDOW_STATUS_FULL_SCREEN) {
            // The eviction event arrived while pcMode still read true, so the
            // shape machine took the window-mode path. Re-feed it now that
            // pcMode is off so the FULL_SCREEN touch-return arm can reclassify
            // the window as TOUCH_FULL.
            this.ohsidianShapeFedStatus = -1;
            this.ohsidianFeedShapeStatus(lastShapeStatus);
          }
          const pcWindow: window.Window | undefined = this.ohsidianWindow;
          if (pcWindow !== undefined) {
            if (!pcModeNow) {
              // Observer-late ordering: the eviction may already have moved the
              // window to FULL_SCREEN before this callback runs.
              const forceStatus: number =
                lastShapeStatus === OHSIDIAN_WINDOW_STATUS_FULL_SCREEN
                  ? lastShapeStatus
                  : this.ohsidianWindowStatusType(pcWindow);
              this.ohsidianForceFullscreenWindow(pcWindow, forceStatus);
            }
            // Layout-fullscreen must be allowed to change even if the latched
            // value looks equal (the form factor itself just changed).
            this.ohsidianLayoutFullscreenApplied = undefined;
            this.ohsidianDecorApplied = undefined;
            this.ohsidianBarsReassertAt = 0;
            this.ohsidianSystemBarColorApplied = '';
            this.ohsidianApplyWindowMode(pcWindow);
            this.ohsidianScheduleViewportReconcile(pcWindow);
            LogUtil.info(TAG, '[OHSidian] window shape machine: ' + this.ohsidianShape.snapshot());
          }
        });
        LogUtil.info(TAG, 'register window_pcmode_switch_status,res:' + res + ',xcomponentId:' + this.xcomponentId);
        if (res) {
          this.contextAdapter?.updateWindowPcmodeSwitchStatus(context);
        }
      }

      try {
        if (this.xcomponentId === ConfigData.DEFAULT_WINDOW_ID) {
          let windowLimits: window.WindowLimits | undefined = this.getWindow()?.getWindowLimits();
          let uiContext = window.getUIContext();
          let limits: WinLimits = {
            max_height: Math.ceil(uiContext.px2vp(windowLimits?.maxHeight ?? 0)),
            max_width: Math.ceil(uiContext.px2vp(windowLimits?.maxWidth ?? 0)),
            min_height: Math.ceil(uiContext.px2vp(windowLimits?.minHeight ?? 0)),
            min_width: Math.ceil(uiContext.px2vp(windowLimits?.minWidth ?? 0))
          }
          this.nativeContext.SetSystemWindowLimits(limits);
        }
      } catch (exception) {
        LogUtil.error(TAG, 'Failed to get window limits or get ui context:' + JSON.stringify(exception));
      }

      if (this.createElectronWindowForExternalInstance) {
        this.createElectronWindowForExternalInstance = false;
        LogUtil.info(TAG, `Create Electron BrowserWindow for external instance: ${this.xcomponentId}`);
        this.nativeContext.ExecuteCommand(CommandType.kSecondInstance, {
          widget_id: this.xcomponentId,
          user_data: JSON.stringify([])
        });
      }
      });
    };

    let contentStarted: boolean = false;
    const startContent = (): void => {
      if (contentStarted) {
        return;
      }
      contentStarted = true;
      beginLoadContent();
    };
    if (this.xcomponentId === ConfigData.DEFAULT_WINDOW_ID) {
      try {
        const permissionManager: PermissionManagerAdapter = Inject.get(PermissionManagerAdapter);
        permissionManager.requestDirectoryDocumentOnce(this.context, (granted: boolean) => {
          this.ohsidianApplyDocumentsDir(granted);
          startContent();
        });
      } catch (permissionException) {
        LogUtil.warn(TAG, 'directory permission request failed: ' +
          JSON.stringify(permissionException));
        startContent();
      }
    } else {
      startContent();
    }

  }

  onWindowStageDestroy() {
    LogUtil.info(TAG, '[ohoswindow] in WebAbility onWindowStageDestroy.');
    // A stage rebuild reuses this ability: the old window's listeners and
    // timers must go, otherwise they keep pushing geometry of a dead window
    // (duplicate mode publishes, viewport pushes for a destroyed surface).
    this.ohsidianDetachWindowListeners();
    if (this.ohsidianPollTimer >= 0) {
      clearInterval(this.ohsidianPollTimer);
      this.ohsidianPollTimer = -1;
    }
    if (this.ohsidianPrefsTimer >= 0) {
      clearInterval(this.ohsidianPrefsTimer);
      this.ohsidianPrefsTimer = -1;
    }
    if (this.ohsidianReconcileTimer !== -1) {
      clearTimeout(this.ohsidianReconcileTimer);
      this.ohsidianReconcileTimer = -1;
    }
    this.ohsidianResetWindowedSettleState();
    if (this.ohsidianFullscreenRetryTimer !== -1) {
      clearTimeout(this.ohsidianFullscreenRetryTimer);
      this.ohsidianFullscreenRetryTimer = -1;
    }
    if (this.ohsidianPublishTimer !== -1) {
      clearTimeout(this.ohsidianPublishTimer);
      this.ohsidianPublishTimer = -1;
    }
    if (this.ohsidianKeyboardTimer !== -1) {
      clearTimeout(this.ohsidianKeyboardTimer);
      this.ohsidianKeyboardTimer = -1;
    }
    if (this.ohsidianDensityTimer !== -1) {
      clearTimeout(this.ohsidianDensityTimer);
      this.ohsidianDensityTimer = -1;
    }
    // Audit A-04: the 200ms window-form settle timer was the one timer NOT
    // cleared here. If the stage is destroyed inside that window, the callback
    // fires later against a rebuilt stage's window with the OLD settled-form
    // state (a spurious apply right after re-creation).
    if (this.ohsidianFormSettleTimer !== -1) {
      clearTimeout(this.ohsidianFormSettleTimer);
      this.ohsidianFormSettleTimer = -1;
    }
    if (this.ohsidianRestoreTimer !== -1) {
      clearTimeout(this.ohsidianRestoreTimer);
      this.ohsidianRestoreTimer = -1;
    }
    this.ohsidianRestoreRecord = undefined;
    this.ohsidianRestoreStatePath = '';
    this.ohsidianPreviousModeBounds = undefined;
    this.ohsidianLayoutFullscreenApplied = undefined;
    this.ohsidianDecorApplied = undefined;
    this.ohsidianBarsReassertAt = 0;
    this.ohsidianCaptionApplied = false;
    this.ohsidianDecorVisibleLast = undefined;
    this.ohsidianDecorPublished = 'none';
    WindowShapeMachine.unbind(this.ohsidianShape);
    // Audit §3.3.2: the flag is process-wide; a stage rebuilt outside 自由多窗
    // must not inherit the previous session's answer.
    WindowShapeMachine.setFreeWindowMode(false);
    this.ohsidianViewportScaleW = 1;
    this.ohsidianViewportScaleH = 1;
    this.ohsidianCalibratedRectW = 0;
    this.ohsidianCalibratedRectH = 0;
    // Audit R-02: the handled-report signature belongs to the same group; a
    // rebuilt stage must not inherit "this report was already handled".
    this.ohsidianCalibReportSig = '';
    this.ohsidianCalibDeferUntil = 0;
    this.ohsidianLastFormWindow = undefined;
    this.ohsidianLastPushedKey = '';
    this.ohsidianLastPushedAt = 0;
    // Spec v2.0 D-6 / Round-21: a rebuilt stage starts a fresh push sequence and
    // a fresh nonce. Remove this window's signal AND its windows[] / focus entry
    // so destroyed popouts leave no phantom sibling for the size/identity match
    // (crash leftovers are swept/pruned once by the primary at pre-load).
    this.ohsidianPushSeq = 0;
    this.ohsidianPushNonce = '';
    this.ohsidianRemovePushSignal();
    this.ohsidianRemoveWindowEntry();
    if (CheckEmptyUtils.isEmpty(this.xcomponentId)) {
      LogUtil.warn(TAG, 'onWindowStageDestroy component is not instantiated');
      return;
    }
    if (deviceInfo.sdkApiVersion >= 15) {
      let originWindowId = this.abilityManager?.getOriginWindowId(this.xcomponentId);
      this.nativeContext.ClearWindowEventFilter(originWindowId);
    }
    // Main window is destroyed, release UI related resources
    this.abilityManager?.removeProxy(this.xcomponentId);
    // The entry was removed before removeProxy() ran; re-derive the live
    // window count from the surviving real windows so a closed popout cannot
    // leave a stale windowCount that makes the renderer distrust the primary.
    this.ohsidianSyncWindowCountToMode();
    this.nativeContext.OnWindowClosed(this.abilityId, this.originWindowId);
    this.nativeContext.OnAbilityDestroyed(this.abilityId);
    GlobalThisHelper.delActiveBrowserId(this.xcomponentId);
  }

  // OHSidian (main 2.3.0 parity): these standard UIAbility lifecycle names are
  // not prefixed with `ohsidian`, so the upgrade playbook's grep cannot see
  // them. Every window ability (Entry/Browser/Stateless/TaskManager) extends
  // WebAbility and forwards here. The ability instance itself is the identity
  // of one foreground window; RunningLockAdapter keeps the engine's
  // keep-screen-on / app-awake requests across the background and releases
  // them only when the last foreground window leaves.
  onForeground(): void {
    try {
      Inject.getOrCreate(RunningLockAdapter).notifyAppForeground(this);
    } catch (e) {
      LogUtil.warn(TAG, 'onForeground runningLock notify failed: ' + e);
    }
  }

  onBackground(): void {
    try {
      Inject.getOrCreate(RunningLockAdapter).notifyAppBackground(this);
    } catch (e) {
      LogUtil.warn(TAG, 'onBackground runningLock notify failed: ' + e);
    }
  }

  onDestroy(): void {
    try {
      // A foreground ability can be destroyed without receiving onBackground
      // (for example when its window is closed). Drop its entry so a stale one
      // cannot block the battery guard for the surviving windows.
      Inject.getOrCreate(RunningLockAdapter).notifyAppWindowDestroyed(this);
    } catch (e) {
      LogUtil.warn(TAG, 'onDestroy runningLock notify failed: ' + e);
    }
    super.onDestroy();
  }

  onNewWant(want: Want, launchParam: AbilityConstant.LaunchParam): void {
    let incomingKeys: string = '';
    try {
      incomingKeys = want?.parameters ? Object.keys(want.parameters).join(',') : '';
    } catch (incomingException) {
      incomingKeys = '<unreadable>';
    }
    LogUtil.info(TAG, `[ohoswindow] in WebAbility onNewWant, action=${want?.action}, ability=${want?.abilityName}, ` +
      `uriPresent=${want?.uri !== undefined}, parameterKeys=${incomingKeys}.`);
    try {
      this.ohsidianIngestSharedWant(want);
    } catch (warmShareException) {
      LogUtil.warn(TAG, 'warm share ingest failed: ' + JSON.stringify(warmShareException));
    }
    super.onNewWant(want, launchParam);
    this.handleContinueRestore(want, launchParam);
    let uriNotNull = want["uri"] !== undefined && want["uri"] !== '';
    if(want!== undefined && want !== null) {
      let parameterKeys: string = '';
      try {
        parameterKeys = want.parameters ? Object.keys(want.parameters).join(',') : '';
      } catch (parameterException) {
        parameterKeys = '<unreadable>';
      }
      LogUtil.info(TAG, 'onNewWant begin, want: ' +
        'bundleName: ' + JSON.stringify(want.bundleName) +
        ', abilityName: ' + JSON.stringify(want.abilityName) +
        ', deviceId: ' + JSON.stringify(want.deviceId) +
        ', uri not null: ' + JSON.stringify(uriNotNull) +
        ', type: ' + JSON.stringify(want.type) +
        ', flags: ' + JSON.stringify(want.flags) +
        ', action: ' + JSON.stringify(want.action) +
        ', parameterKeys: ' + parameterKeys +
        ', entities: ' + JSON.stringify(want.entities) +
        ', moduleName: ' + JSON.stringify(want.moduleName) +
        ', LaunchParam: ' + JSON.stringify(launchParam));
    }
    const params = want?.parameters;
    const openInNewWindow = params?.['openInNewWindow'];
    const isNewWindowRequest = openInNewWindow === true || openInNewWindow === 'true' ||
      params?.['ohos.extra.param.key.createAppInstance'] === true ||
      params?.['ohos.extra.param.key.createNewAppInstance'] === true;
    // launchParam can retain the previous launch reason for an in-process Want.
    // Use this Want's reason, or a SceneBoard caller when only launchParam has it.
    const wantLaunchReason = params?.['ohos.params.launchReasonMessage'];
    const isDesktopIconLaunch = wantLaunchReason === 'ReasonMessage_DesktopIcon' ||
      (wantLaunchReason === undefined && launchParam?.launchReasonMessage === 'ReasonMessage_DesktopIcon' &&
        params?.['ohos.aafwk.param.callerBundleName'] === 'com.ohos.sceneboard');
    const isPlainDesktopIcon = isDesktopIconLaunch && params?.['isShellCall'] !== true &&
      !isNewWindowRequest && !uriNotNull && params?.['cmdArgs'] === undefined &&
      params?.['additionalData'] === undefined;
    if (isPlainDesktopIcon) {
      LogUtil.info(TAG, '[ohoswindow] restore window for desktop icon relaunch');
      this.nativeContext.ExecuteCommand(CommandType.kSecondInstance, {
        user_data: JSON.stringify({ restoreWindowOnly: true })
      });
    } else {
      try {
        this.emitSecondInstance(want);
      } catch (emitException) {
        // A malformed external Want (e.g. non-string cmdArgs elements) must
        // not abort the rest of onNewWant (uri / openNewWindow handling).
        LogUtil.warn(TAG, 'second-instance emit failed: ' + JSON.stringify(emitException));
      }
    }
    if (uriNotNull) {
      let uri = want['uri'] as string;
      if (uri.startsWith("file://docs/")) {
        this.openNewWindow(uri.replace("file://docs/", "file:///"));
      } else if (uri.startsWith("file:///")) {
        this.openNewWindow(uri);
      } else {
        LogUtil.debug(TAG, `Trigger open-url event. uri = ${uri}`);
        this.openURL(uri);
      }
    }
  }

  private emitSecondInstance(want: Want): void {
    const params = want?.parameters;
    const isInternalWindow = params?.['instanceKey'] !== undefined ||
      params?.['xcomponentId'] !== undefined;
    if (isInternalWindow) {
      LogUtil.info(TAG, '[ohoswindow] skip second-instance for internal window launch');
      return;
    }

    const argv = CmdArgsHelper.sanitizeExternalArgs(CmdArgsHelper.getCmdArgs(params?.['cmdArgs']));
    const uri = want?.['uri'];
    if (typeof uri === 'string' && uri !== '' && CmdArgsHelper.parseOne(uri) === null) {
      argv.push(uri.startsWith('file://docs/') ? uri.replace('file://docs/', 'file:///') : uri);
    }
    if (argv.length === 0) {
      argv.push('electron');
    }

    const workingDirectory = params?.['workingDirectory'];
    const payload: SecondInstancePayload = {
      argv: argv,
      workingDirectory: typeof workingDirectory === 'string' ? workingDirectory : ''
    };
    const additionalData = params?.['additionalData'];
    if (additionalData !== undefined) {
      payload.additionalData = additionalData;
    }

    LogUtil.info(TAG, '[ohoswindow] emitSecondInstance argvCount=' + payload.argv.length +
      ' hasAdditionalData=' + (payload.additionalData !== undefined));
    this.nativeContext.ExecuteCommand(CommandType.kSecondInstance, {
      user_data: JSON.stringify(payload)
    });
  }

  onPrepareToTerminate(): boolean {
    if (this.hidingByApi) {
      LogUtil.info(TAG, 'Skip close event while hiding window: ' + this.xcomponentId);
      return true;
    }
    this.nativeContext.OnWindowEvent(this.xcomponentId, WebAbility.WINDOW_CLOSE);
    return true;
  }

  // Audit R-09: every reader of the renderer-written prefs file goes through
  // this ONE BOM-tolerant parse. The rev-240 fix only covered
  // ohsidianReadUiPrefs, so a BOM (PowerShell/user tooling writes one) still
  // silently disabled the ui-prefs CHANGE detection in ohsidianCheckUiPrefs.
  private ohsidianReadPrefsJson(): Record<string, Object> | undefined {
    try {
      const p: string = this.context.getApplicationContext().filesDir + "/ohsidian-ui-prefs.json";
      if (!fileIo.accessSync(p)) {
        return undefined;
      }
      // Some editors/tools write a UTF-8 BOM; JSON.parse rejects it and the
      // caller would fall back to defaults (silently losing the user's setting).
      const cfg = JSON.parse(fileIo.readTextSync(p).replace(/^\uFEFF/, '')) as Record<string, Object>;
      return cfg === null || cfg === undefined ? undefined : cfg;
    } catch (prefsException) {
      return undefined;
    }
  }

  // Audit B-05 (new-commit audit rev244) + Round-21: ONE BOM-tolerant JSON read
  // for the read-modify-write paths (keyboard/protocol/fonts/patch/remove).
  // Missing file -> undefined (the caller may seed a new file). Present but
  // unreadable/malformed -> THROW: the old helper returned undefined for both,
  // so a malformed non-BOM file still made every caller overwrite the whole
  // file with {}, dropping fields it did not own (B-05 auditor F11). Every
  // caller is inside try/catch, so a throw aborts the write safely.
  private ohsidianReadJsonFile(filePath: string): Record<string, Object> | undefined {
    if (!fileIo.accessSync(filePath)) {
      return undefined;
    }
    const cfg = JSON.parse(fileIo.readTextSync(filePath).replace(/^\uFEFF/, '')) as Record<string, Object>;
    if (cfg === null || cfg === undefined) {
      throw new Error('JSON root is null: ' + filePath);
    }
    return cfg;
  }

  // One JSON read per publish/apply instead of one per consumer: the frame
  // style + button preference live in the same small prefs file.
  private ohsidianReadUiPrefs(): OhsidianUiPrefs {
    const prefs: OhsidianUiPrefs = { drawsFrame: false, keepButtons: false, hideSystemBar: false };
    const cfg = this.ohsidianReadPrefsJson();
    if (cfg === undefined) {
      return prefs;
    }
    const style: string = cfg["frameStyle"] as string;
    prefs.drawsFrame = style === 'hidden' || style === 'custom';
    prefs.keepButtons = cfg["keepSystemTitleButtons"] === true;
    prefs.hideSystemBar = cfg["hideSystemBar"] === true;
    return prefs;
  }

  private ohsidianModePath(): string {
    return this.context.getApplicationContext().filesDir + "/ohsidian-mode.json";
  }

  // Spec v2.0 D-6 / Round-21: the last viewport push (id/nonce/seq/key/ts) for
  // THIS window. Written by ArkTS only and read by the renderer, so its viewport
  // report can prove it has seen this stage's latest push. Per-window file:
  // several abilities push their own viewport, and a shared file would make one
  // window's seq look stale to the others.
  private ohsidianPushSignalPath(): string {
    return this.context.getApplicationContext().filesDir + "/ohsidian-push-" + this.xcomponentId + ".json";
  }

  // Round-21: remove THIS window's signal file (every window at pre-load, and on
  // onWindowStageDestroy). The old sweep skipped the primary's own file, so a
  // crashed primary's stale signal survived into the next run and was echoed by
  // a fresh renderer before the first push.
  private ohsidianRemovePushSignal(): void {
    try {
      const signalPath: string = this.ohsidianPushSignalPath();
      if (fileIo.accessSync(signalPath)) {
        fileIo.unlinkSync(signalPath);
      }
    } catch (signalRemoveException) {
      LogUtil.warn(TAG, 'push-signal remove failed: ' + JSON.stringify(signalRemoveException));
    }
  }

  // Audit B-06 + Round-21: a crash can leave popout signal files behind; the
  // PRIMARY window sweeps them ONCE PER PROCESS at pre-load (a stage rebuild
  // must not delete a live popout's signal). Only files shaped like our signal
  // (prefix + .json or .json.tmp) are touched; unknown files are left alone.
  private ohsidianSweepStalePushSignals(): void {
    try {
      if (this.xcomponentId !== ConfigData.DEFAULT_WINDOW_ID) {
        return;
      }
      const filesDir: string = this.context.getApplicationContext().filesDir;
      const own: string = this.ohsidianPushSignalPath();
      const names: Array<string> = fileIo.listFileSync(filesDir);
      // Round-21: never sweep a signal that belongs to a LIVE ability proxy
      // (restore ordering can create a popout before the primary's first
      // pre-load). The id namespace is xcomponentId (BaseWindowAdapter).
      const live: Array<string> = [];
      const proxies = this.abilityManager?.getProxyList();
      if (proxies !== undefined && proxies !== null) {
        for (let i = 0; i < proxies.length; i++) {
          live.push(proxies[i].getWindowId());
        }
      }
      if (live.indexOf(this.xcomponentId) < 0) {
        live.push(this.xcomponentId);
      }
      let removed: number = 0;
      for (let i = 0; i < names.length; i++) {
        const name: string = names[i];
        const isSignal: boolean = name.endsWith('.json');
        const isTemp: boolean = name.endsWith('.json.tmp');
        if (!name.startsWith('ohsidian-push-') || (!isSignal && !isTemp)) {
          continue;
        }
        const full: string = filesDir + '/' + name;
        if (full === own || full === own + '.tmp') {
          continue;
        }
        let idPart: string = name.substring('ohsidian-push-'.length);
        idPart = isTemp ? idPart.substring(0, idPart.length - '.json.tmp'.length) :
          idPart.substring(0, idPart.length - '.json'.length);
        if (live.indexOf(idPart) >= 0) {
          continue;
        }
        try {
          fileIo.unlinkSync(full);
          removed++;
        } catch (unlinkException) {
        }
      }
      if (removed > 0) {
        LogUtil.info(TAG, '[OHSidian] removed ' + removed + ' stale push-signal file(s)');
      }
    } catch (sweepException) {
      LogUtil.warn(TAG, 'push-signal sweep failed: ' + JSON.stringify(sweepException));
    }
  }

  // Round-21: a graceful close removes THIS window's mode-file entry and its
  // focusedWindow marker. Before this, entries of long-dead windows stayed
  // forever (device 2026-12-14: ONE live window, THREE windows[] entries), so
  // the size match and the same-size count saw phantom siblings.
  private ohsidianRemoveWindowEntry(): void {
    try {
      if (CheckEmptyUtils.isEmpty(this.xcomponentId)) {
        return;
      }
      const filePath: string = this.ohsidianModePath();
      const cfg = this.ohsidianReadJsonFile(filePath);
      if (cfg === undefined) {
        return;
      }
      let changed: boolean = false;
      const winsRaw = cfg['windows'];
      if (winsRaw !== undefined && winsRaw !== null) {
        const wins = winsRaw as Record<string, Object>;
        // A graceful close removes this window's entry below. Preserve the
        // primary window's exact DIP rect in a top-level field first: the
        // engine's <vaultId>.json rounds left/top down and width/height up,
        // and restoring those integers moves/grows the window by 1-2 DIP per
        // launch. The next launch's pre-load capture reads this before the
        // mode-file entry is regenerated from the system-restored window.
        if (this.xcomponentId === ConfigData.DEFAULT_WINDOW_ID) {
          const ownRaw = wins[this.xcomponentId];
          if (ownRaw !== undefined && ownRaw !== null) {
            const own = ownRaw as Record<string, Object>;
            const ownL = own['l'];
            const ownT = own['t'];
            const ownW = own['w'];
            const ownH = own['h'];
            if (typeof ownL === 'number' && typeof ownT === 'number' &&
              typeof ownW === 'number' && typeof ownH === 'number') {
              const l: number = ownL as number;
              const t: number = ownT as number;
              const w: number = ownW as number;
              const h: number = ownH as number;
              if (Number.isFinite(l) && Number.isFinite(t) &&
                Number.isFinite(w) && Number.isFinite(h) && w > 0 && h > 0) {
                const memory: Record<string, Object> = {
                  'l': l, 't': t, 'w': w, 'h': h
                };
                cfg['lastPrimaryWindow'] = memory;
                changed = true;
              }
            }
          }
        }
        const keys: string[] = Object.keys(wins);
        if (keys.indexOf(this.xcomponentId) >= 0) {
          const kept: Record<string, Object> = {};
          for (let i = 0; i < keys.length; i++) {
            if (keys[i] !== this.xcomponentId) {
              kept[keys[i]] = wins[keys[i]];
            }
          }
          cfg['windows'] = kept;
          changed = true;
        }
      }
      if (cfg['focusedWindow'] === this.xcomponentId) {
        cfg['focusedWindow'] = '';
        changed = true;
      }
      if (changed) {
        this.ohsidianWriteModeFile(filePath, cfg);
      }
    } catch (entryException) {
      LogUtil.warn(TAG, 'remove window entry failed: ' + JSON.stringify(entryException));
    }
  }

  // Re-derive windowCount from the surviving real windows (embedded/popup
  // proxies excluded) and write it back when it differs. Used after a window
  // is removed from the proxy list; publishing stays the primary writer.
  private ohsidianSyncWindowCountToMode(): void {
    try {
      const filePath: string = this.ohsidianModePath();
      const cfg = this.ohsidianReadJsonFile(filePath);
      if (cfg === undefined) {
        return;
      }
      let liveWindowCount: number = 1;
      try {
        const browserCount: number = this.abilityManager === undefined ? 0 :
          this.abilityManager.getBrowserProxyCount();
        if (browserCount > 0) {
          liveWindowCount = browserCount;
        }
      } catch (countException) {
      }
      if (cfg['windowCount'] !== liveWindowCount) {
        cfg['windowCount'] = liveWindowCount;
        this.ohsidianWriteModeFile(filePath, cfg);
      }
    } catch (syncException) {
      LogUtil.warn(TAG, 'window count sync failed: ' + JSON.stringify(syncException));
    }
  }

  // Round-21: at the PRIMARY's first pre-load of a process, drop windows[]
  // entries that no live ability proxy owns, clear a focusedWindow pointing at
  // a dead window, and remove legacy debug fields no current build reads.
  // ONCE PER PROCESS: a primary stage rebuild must not delete a live popout.
  private ohsidianPruneStaleWindowEntries(): void {
    try {
      if (this.xcomponentId !== ConfigData.DEFAULT_WINDOW_ID) {
        return;
      }
      const filePath: string = this.ohsidianModePath();
      const cfg = this.ohsidianReadJsonFile(filePath);
      if (cfg === undefined) {
        return;
      }
      const live: Array<string> = [];
      const proxies = this.abilityManager?.getProxyList();
      if (proxies !== undefined && proxies !== null) {
        for (let i = 0; i < proxies.length; i++) {
          live.push(proxies[i].getWindowId());
        }
      }
      if (live.indexOf(this.xcomponentId) < 0) {
        live.push(this.xcomponentId);
      }
      let changed: boolean = false;
      // 1) legacy debug fields left by old builds (device mode file still had
      //    probe/dbg* from 2026-10-18; no current reader exists).
      const legacy: Array<string> = ['probe', 'dbgBoot', 'dbgSync', 'dbgApply', 'dbgDom',
        'dbgGeo', 'viewport'];
      const cleaned: Record<string, Object> = {};
      const allKeys: Array<string> = Object.keys(cfg);
      for (let i = 0; i < allKeys.length; i++) {
        const k: string = allKeys[i];
        if (legacy.indexOf(k) >= 0) {
          changed = true;
          continue;
        }
        cleaned[k] = cfg[k];
      }
      // 2) windows[] entries whose ability is gone.
      let removed: number = 0;
      const winsRaw = cleaned['windows'];
      if (winsRaw !== undefined && winsRaw !== null) {
        const wins = winsRaw as Record<string, Object>;
        const keys: string[] = Object.keys(wins);
        const kept: Record<string, Object> = {};
        for (let i = 0; i < keys.length; i++) {
          const id: string = keys[i];
          if (live.indexOf(id) >= 0) {
            kept[id] = wins[id];
          } else {
            removed++;
          }
        }
        if (removed > 0) {
          cleaned['windows'] = kept;
          changed = true;
        }
      }
      // 3) focus marker pointing at a dead window.
      const focusedNow: string = cleaned['focusedWindow'] === undefined ? '' :
        (cleaned['focusedWindow'] as string);
      if (focusedNow !== '' && live.indexOf(focusedNow) < 0) {
        cleaned['focusedWindow'] = '';
        changed = true;
      }
      // 4) live-window count must exclude embedded/popup proxies (audit
      //    2026-12-21); recompute after pruning so a stale high count cannot
      //    make the renderer distrust the surviving window.
      let browserCount: number = 1;
      try {
        const liveBrowsers: number = this.abilityManager === undefined ? 0 :
          this.abilityManager.getBrowserProxyCount();
        if (liveBrowsers > 0) {
          browserCount = liveBrowsers;
        }
      } catch (countException) {
      }
      if (cleaned['windowCount'] !== browserCount) {
        cleaned['windowCount'] = browserCount;
        changed = true;
      }
      if (changed) {
        LogUtil.info(TAG, '[OHSidian] pruned stale mode state: ' + removed +
          ' stale window entr' + (removed === 1 ? 'y' : 'ies'));
        this.ohsidianWriteModeFile(filePath, cleaned);
      }
    } catch (pruneException) {
      LogUtil.warn(TAG, 'prune stale mode state failed: ' + JSON.stringify(pruneException));
    }
  }

  // Font payload lives in its own file: the mode file is rewritten on every
  // geometry change, and carrying ~30KB of font data there meant a full
  // read/parse/serialize/write per frame while a window is dragged.
  private ohsidianFontsPath(): string {
    return this.context.getApplicationContext().filesDir + "/ohsidian-fonts.json";
  }

  // OHSidian: hand the renderer its layout mode. Without this file the touch
  // patch can not resolve 跟随系统, so the app stays in Obsidian desktop layout
  // and reserves the desktop titlebar / window-button strip on a tablet even
  // though the system frame is hidden. ArkTS owns systemMode + insets; the
  // renderer owns override (read-modify-write keeps both sides intact).
  // Some OHOS builds do not deliver windowStatusChange/windowSizeChange events
  // to ArkTS abilities reliably; poll once per second and re-apply only on a
  // real shape/size change (fullscreen <-> free window transitions).
  // Some OHOS builds do not deliver windowStatusChange/windowSizeChange to ArkTS
  // abilities reliably, so a poll backs the event path up. It must not cost two
  // synchronous IPCs per second forever: an idle window (or a hidden one) backs
  // off to a 5s tick.
  private ohsidianPollStart(frameWindow: window.Window): void {
    if (this.ohsidianPollTimer >= 0) {
      clearTimeout(this.ohsidianPollTimer);
      this.ohsidianPollTimer = -1;
    }
    this.ohsidianIdleTicks = 0;
    this.ohsidianPollTick(frameWindow);
    this.ohsidianStartPrefsWatch();
    LogUtil.info(TAG, '[OHSidian] window mode poll started');
  }

  // Spec v2.0 D-8 / Round-21: the renderer's 1s frameStyle re-publish was only
  // half of the chain - the status poll backs off to 5s when idle, so a
  // frameStyle change could still take ~6s. This 1s watcher reuses the
  // value-compare in ohsidianCheckUiPrefs (no window IPC until a value really
  // changes) and runs only while this window is visible; the status/size poll's
  // 5s idle backoff is untouched.
  private ohsidianStartPrefsWatch(): void {
    if (this.ohsidianPrefsTimer >= 0) {
      clearInterval(this.ohsidianPrefsTimer);
      this.ohsidianPrefsTimer = -1;
    }
    this.ohsidianPrefsTimer = setInterval(() => {
      try {
        const win: window.Window | undefined = this.ohsidianWindow;
        if (this.ohsidianVisible && win !== undefined) {
          this.ohsidianCheckUiPrefs(win);
        }
      } catch (prefsWatchException) {
      }
    }, 1000);
  }

  private ohsidianPollTick(frameWindow: window.Window): void {
    let delay: number = 1000;
    try {
      if (!this.ohsidianVisible) {
        // Hidden window: keep a slow liveness check, no geometry IPC storm.
        delay = 5000;
      } else {
        // Density can change WITHOUT a status/size change on the WMS side
        // (自由多窗 closes after the window already reached display size), so
        // it gets its own check outside the change detection below.
        this.ohsidianCheckDensity(frameWindow);
        this.ohsidianCheckUiPrefs(frameWindow);
        // Spec v2.0 F10 / D-2: the engine bridge only submits a native-frame
        // REQUEST. Re-run the single executor so the caption policy is decided
        // (and written) in exactly one place, instead of the adapter writing
        // decor itself and this poll repairing it afterwards.
        if (this.ohsidianFrameRequestEpochSeen !== WindowShapeMachine.getFrameRequestEpoch()) {
          this.ohsidianFrameRequestEpochSeen = WindowShapeMachine.getFrameRequestEpoch();
          LogUtil.info(TAG, '[OHSidian] native-frame request handled by the single executor (' +
            WindowShapeMachine.describeFrameRequest() + ')');
          this.ohsidianCaptionApplied = false;
          this.ohsidianDecorVisibleLast = undefined;
          this.ohsidianDecorApplied = undefined;
          this.ohsidianApplyWindowMode(frameWindow);
        }
        // Leaving/entering 自由多窗 can happen with NO status or size change
        // (the window is already display-sized): detect the mode flip here and
        // run the form transition, otherwise the app "does not react".
        if (deviceInfo.sdkApiVersion >= 22) {
          try {
            const freeLive: boolean | undefined = this.ohsidianQueryFreeWindowMode(frameWindow);
            // Audit §2.3: an undefined answer used to keep the cache forever, so
            // one API failure blinded the poll permanently. Fall back to the
            // density signal instead of freezing.
            // Audit R-07: an exact match of the remembered free tier counts too
            // (the "90% of normal" test misses when the user changed the DPI
            // inside 自由多窗 and the system kept it on exit).
            const densityNow: number = this.ohsidianDensityPixels();
            const nearFreeTier: boolean = this.ohsidianFreeDensity > 0 && densityNow > 0 &&
              Math.abs(densityNow - this.ohsidianFreeDensity) < 0.02;
            const freeByDensity: boolean = this.ohsidianNormalDensity > 0 &&
              densityNow > 0 &&
              (densityNow < this.ohsidianNormalDensity * 0.9 || nearFreeTier);
            const freeNow: boolean = freeLive === undefined ? freeByDensity : freeLive;
            if (freeNow !== this.ohsidianFreeWindowModeCache) {
              this.ohsidianFreeWindowModeCache = freeNow;
              WindowShapeMachine.setFreeWindowMode(freeNow);
              LogUtil.info(TAG, '[OHSidian] free window mode (poll): ' + freeNow);
              this.ohsidianLayoutFullscreenApplied = undefined;
              this.ohsidianDecorApplied = undefined;
              this.ohsidianBarsReassertAt = 0;
              this.ohsidianSystemBarColorApplied = '';
              this.ohsidianCaptionApplied = false;
              this.ohsidianDecorVisibleLast = undefined;
              this.ohsidianIdleTicks = 0;
              this.ohsidianApplyWindowMode(frameWindow);
              this.ohsidianScheduleViewportReconcile(frameWindow);
            }
          } catch (freeModePollException) {
          }
        }
        // Audit §2.2: the fast-poll window shortens the INTERVAL, it must never
        // skip the checks themselves - the previous else-if branch turned the
        // 2s after a transition into 2s of doing nothing.
        if (Date.now() < this.ohsidianFastPollUntil) {
          delay = 250;
        }
        // main's 1s bar watcher: the WMS re-shows its bars on its own.
        this.ohsidianApplySystemBars(frameWindow);
        this.ohsidianCalibrateViewport(frameWindow);
        const st = frameWindow.getWindowStatus();
        const p = frameWindow.getWindowProperties();
        const w = p.windowRect.width;
        const h = p.windowRect.height;
        if (st !== this.ohsidianPollLastStatus || w !== this.ohsidianPollLastW ||
          h !== this.ohsidianPollLastH) {
          this.ohsidianPollLastStatus = st;
          this.ohsidianPollLastW = w;
          this.ohsidianPollLastH = h;
          this.ohsidianIdleTicks = 0;
          this.ohsidianApplyWindowMode(frameWindow);
          // The poll is the only signal on this device when the WMS swallows
          // both status and size events: reconcile the viewport explicitly.
          this.ohsidianPushWindowSize(frameWindow, true);
          this.ohsidianMaybeRepublishFonts();
        } else {
          this.ohsidianIdleTicks++;
          if (this.ohsidianIdleTicks >= 30) {
            delay = 5000;
          }
        }
      }
    } catch (pollException) {
    }
    this.ohsidianPollTimer = setTimeout(() => {
      this.ohsidianPollTick(frameWindow);
    }, delay);
  }


  // Single entry point for the window shape: layout-fullscreen, system bars,
  // decor, rect corrections and the published mode file all follow the CURRENT
  // status + form factor (main 2.3.0 parity).
  //
  // Round-6 (fifth root-cause report R1/R4): `eventStatus` is the value the
  // windowStatusChange callback received. The event path passes it so the
  // shape is never computed from a live re-read that can disagree with the
  // event mid-transition (main invariant I2); poll/boot/observer paths pass -1
  // and read the live status. Every decision gates on inWindowForm() = PC mode
  // OR a live FLOATING/SPLIT window - the pcmode switch alone used to decide,
  // and 自由多窗 keeps that switch OFF on HarmonyOS tablets.
  private ohsidianApplyWindowMode(frameWindow: window.Window, eventStatus: number = -1): void {
    try {
      this.ohsidianWindow = frameWindow;
      // Audit 2026-12-19 (WIN-03): a new apply invalidates every pending
      // layout completion from the previous form/status.
      const layoutEpoch: number = ++this.ohsidianLayoutEpoch;
      this.ohsidianBarsEpoch++;
      this.ohsidianCheckDensity(frameWindow);
      this.ohsidianRefreshAvailArea();
      // Paths without an event (boot / poll / ui-prefs re-apply) advance the
      // machine from the live value; the event path already fed it.
      if (eventStatus < 0) {
        this.ohsidianFeedShapeStatus(this.ohsidianWindowStatusType(frameWindow));
      }
      const liveStatus: number = eventStatus >= 0 ? eventStatus : this.ohsidianWindowStatusType(frameWindow);
      const status: number = liveStatus >= 0 ? liveStatus : frameWindow.getWindowStatus() as number;
      const inWindowForm: boolean = this.ohsidianSettleWindowForm(frameWindow, status);
      const pcMode: boolean = this.ohsidianPcMode();
      const freeForm: boolean = false;
      const touchDevice: boolean = deviceInfo.deviceType === 'tablet' || deviceInfo.deviceType === 'phone';
      // main applyLayoutFullscreenForMode: layout fullscreen is a property of
      // the TOUCH form factor, not of the FULL_SCREEN status - a touch-regime
      // window the WMS "helpfully" maximized is immersive too, and a live free
      // window never is. Latched by value (main Round 154).
      // Layout fullscreen = content may extend under the system bars. main sets
      // it for the touch regime AND for every fullscreen-like window
      // (FULL_SCREEN/MAXIMIZE), because hiding the bars only works while the
      // window owns that strip. Published insets keep the content clear of
      // whatever bars stay visible.
      const liveWindowPlacement: boolean = this.ohsidianHasLiveWindowPlacement(status);
      const wantLayoutFullscreen: boolean = touchDevice &&
        (inWindowForm ? this.ohsidianWindowFullscreenShape(status) : !liveWindowPlacement);
      // Audit R-11: remember what THIS form asks for; the bar-restore chain
      // re-uses it instead of hard-coding the touch value.
      this.ohsidianWantedLayoutFullscreen = wantLayoutFullscreen;
      // Audit R-01/R-02/R-03: a form flip is the recovery edge the rev-240
      // stop-loss was missing. Everything the calibration learned belongs to the
      // previous form (the engine scale only changes with the density, which
      // flips with the form); re-arm it BEFORE the push below, otherwise the
      // stale factor goes out with the first geometry event and pushes an ~18%
      // oversized viewport into the new (smaller) window.
      if (this.ohsidianLastFormWindow !== inWindowForm) {
        const firstForm: boolean = this.ohsidianLastFormWindow === undefined;
        this.ohsidianLastFormWindow = inWindowForm;
        if (!firstForm) {
          this.ohsidianResetCalibration(inWindowForm ? 'form -> window' : 'form -> touch');
        }
      }
      if (touchDevice && this.ohsidianLayoutFullscreenApplied !== wantLayoutFullscreen) {
        try {
          frameWindow.setWindowLayoutFullScreen(wantLayoutFullscreen)
            .then(() => {
              if (layoutEpoch !== this.ohsidianLayoutEpoch) return;
              if (wantLayoutFullscreen !== this.ohsidianWantedLayoutFullscreen) return;
              this.ohsidianLayoutFullscreenApplied = wantLayoutFullscreen;
              LogUtil.info(TAG, '[OHSidian] layout fullscreen ' + wantLayoutFullscreen + ' applied');
            })
            .catch((layoutError: BusinessError) => {
              LogUtil.warn(TAG, 'layout fullscreen rejected: ' + JSON.stringify(layoutError));
            });
        } catch (layoutException) {
          LogUtil.warn(TAG, 'layout fullscreen threw: ' + JSON.stringify(layoutException));
        }
      }
      this.ohsidianApplyCaption(frameWindow, status, inWindowForm, wantLayoutFullscreen);
      this.ohsidianApplySystemBarProperties(frameWindow);
      this.ohsidianApplySystemBars(frameWindow);
      // Rect corrections (main): a window-form window must not hang off the
      // display; a touch-regime window must cover it. forceFullscreenWindow
      // is idempotent (already display-sized returns at once) and is attempted
      // while the window is still FLOATING/MAXIMIZE - the only states in which
      // the WMS honours resize() - instead of only after FULL_SCREEN.
      if (inWindowForm || liveWindowPlacement) {
        this.ohsidianClampWindowToWorkArea(frameWindow, status);
      } else if (touchDevice) {
        this.ohsidianForceFullscreenWindow(frameWindow, status);
      }
      // rev254 P2: entering FLOATING/SPLIT, leaving it, or switching between
      // the two starts a fresh bounded settle ladder. Keeping this state per
      // ability/window avoids cross-window timers and mode-file churn.
      const windowedPlacement: number = this.ohsidianTouchWindowedPlacement(status);
      const windowedPlacementChanged: boolean =
        this.ohsidianTrackWindowedPlacement(frameWindow, windowedPlacement);
      if (windowedPlacementChanged &&
        windowedPlacement === window.WindowStatusType.FLOATING) {
        // 2026-12-31 FIX-F: only placement entry may pull a restored floating
        // window back on-screen. Never run this from geometry listeners: the
        // user is allowed to park the window partly off-screen while dragging.
        this.ohsidianMoveFloatingOnScreen(frameWindow);
      }
      this.ohsidianPublishSystemMode(frameWindow, status);
      this.ohsidianPushWindowSize(frameWindow, false, status);
      if (windowedPlacementChanged) {
        this.ohsidianWindowedSettlePrev = this.ohsidianPublishedInsetsSnapshot();
      }
    } catch (windowModeException) {
      LogUtil.warn(TAG, 'apply window mode failed: ' + JSON.stringify(windowModeException));
    }
  }

  // Caption policy = Obsidian's own 窗口边框样式 (ui-prefs.frameStyle), the same
  // contract main implements through appDrawsFrame()/enforceFrameStyle():
  //   frameStyle = 隐藏 / Obsidian 风格 (app draws the title bar)
  //       -> system caption OFF; the frame's own buttons follow the
  //          keepSystemTitleButtons switch (default off);
  //   frameStyle = 系统 (system draws it)
  //       -> window form: system caption on (drag/maximize UI lives there);
  //          touch regime: no caption, only the keep-buttons preference.
  // A device that rejects the caption (this tablet answers 801) keeps
  // decor='none', so the renderer's own title bar stays the drag surface.
  private ohsidianApplyCaption(win: window.Window, status: number, inWindowForm: boolean,
    layoutFullscreen: boolean): void {
    let decor: string = 'none';
    try {
      // Spec v2.0 F10 / D-2: on the main-window path this function is the ONLY
      // writer of the caption policy (the engine bridge setUseNativeFrame records
      // a request; the poll re-runs this pass). Round-21 scoping: other adapters
      // (SubWindowAdapter / SystemFloatingWindowAdapter) and the 2in1/PC title
      // button bridge setters still write their own windows' decor/buttons; the
      // "single writer" claim is about this path, not the whole repo.
      const prefs: OhsidianUiPrefs = this.ohsidianReadUiPrefs();
      // Audit F2/B-08 (main BUG-003): a tablet free window needs the SYSTEM
      // caption as its drag + maximize surface, even when the user picked an
      // app-drawn frame style - otherwise the floating window has no title bar,
      // no drag area and no maximize button. PC-mode windows keep honoring the
      // frame style (main does the same).
      // Audit §3.2: MAXIMIZE (and FULL_SCREEN) are NOT free-window states. The
      // decor/button APIs answer 801 there, and the old fallback then hid the
      // whole caption - leaving a maximized window with no restore button, which
      // is the "最大化后边框消失、无法缩回" report. In MAXIMIZE the WMS owns the
      // caption and the buttons, so the only thing we do is tell the renderer to
      // hide its own titlebar.
      if (status === window.WindowStatusType.MAXIMIZE && inWindowForm) {
        // Audit R-06: this used to SET captionApplied=true without doing any
        // work - a lie that made the next ensure() short-circuit. Restoring the
        // window (MAXIMIZE -> FLOATING inside 自由多窗, no form flip and no
        // freeWindowModeChange) then never re-asserted the caption.
        this.ohsidianCaptionApplied = false;
        this.ohsidianDecorVisibleLast = undefined;
        // R1: when the device cannot show the system caption at all, hiding the
        // renderer's own titlebar would leave the window with no bar - publish
        // 'none' so Obsidian keeps drawing its own (the frame IPC already
        // downgrades to "hidden" in that case).
        this.ohsidianDecorPublished = this.ohsidianCaptionCapability === false ? 'none' : 'system';
        return;
      }
      const freeWindowNow: boolean = this.ohsidianInFreeWindowMode(win) ||
        this.ohsidianStatusIsFreeWindow(this.ohsidianWindowStatusType(win));
      const forceCaption: boolean = freeWindowNow && !this.ohsidianPcMode() &&
        deviceInfo.deviceType !== '2in1';
      if (prefs.drawsFrame && !forceCaption) {
        this.ohsidianCaptionApplied = false;
        this.ohsidianHideCaption(win, prefs.keepButtons, layoutFullscreen);
      } else if (inWindowForm && status !== window.WindowStatusType.FULL_SCREEN) {
        if (this.ohsidianEnsureSystemCaption(win)) {
          decor = 'system';
        } else {
          this.ohsidianCaptionApplied = false;
          // Audit §3.2: never leave a window without ANY restore path - a failed
          // caption keeps the system buttons visible.
          this.ohsidianHideCaption(win, true, layoutFullscreen);
        }
      } else {
        this.ohsidianCaptionApplied = false;
        this.ohsidianHideCaption(win,
          status === window.WindowStatusType.FULL_SCREEN && prefs.keepButtons, layoutFullscreen);
      }
    } catch (decorException) {
      decor = 'none';
      this.ohsidianCaptionApplied = false;
      LogUtil.warn(TAG, 'decor apply failed: ' + JSON.stringify(decorException));
    }
    this.ohsidianDecorPublished = decor;
  }

  // Audit I: the main process answers Obsidian's "frame" IPC. Answering
  // "native" on a device that rejects the system caption leaves the window with
  // NO titlebar (Obsidian only draws its own when the answer is not native), so
  // the capability is recorded here and the main process downgrades to "hidden".
  // Only a THROWN rejection counts as unavailable: getWindowDecorVisible() can
  // report false on this tablet while the caption IS up, so it is not probed.
  private ohsidianRecordCaptionCapability(available: boolean): void {
    try {
      if (this.ohsidianCaptionCapability === available) {
        return;
      }
      this.ohsidianCaptionCapability = available;
      const p: string = this.context.getApplicationContext().filesDir + "/ohsidian-ui-prefs.json";
      // R-09: read-modify-write through the BOM-tolerant reader. Parsing the raw
      // file here used to fail on a BOM, fall back to {}, and then REWRITE the
      // file without the user's frameStyle/buttons/status-bar preferences.
      let cfg: Record<string, Object> = {};
      let prefsPresent: boolean = false;
      try {
        prefsPresent = fileIo.accessSync(p);
      } catch (accessException) {
        prefsPresent = true;
      }
      const existingPrefs = this.ohsidianReadPrefsJson();
      // R2: the capability is part of what the caption decision depends on, so a
      // change must force the next poll to re-apply (no re-entrant apply here -
      // this runs inside one).
      this.ohsidianAppliedPrefsKey = '';
      this.ohsidianDecorApplied = undefined;
      this.ohsidianCaptionApplied = false;
      // Round-21 (F10 self-audit): "present but unparseable" must not be
      // rewritten from {} (it would wipe frameStyle/title-button/status-bar
      // prefs). Keep the in-memory capability + latch invalidation, skip only
      // the file write; a missing file still seeds a fresh prefs file.
      if (existingPrefs === undefined && prefsPresent) {
        LogUtil.warn(TAG, 'ui-prefs unreadable; caption capability not persisted (would wipe prefs)');
        return;
      }
      if (existingPrefs !== undefined) {
        cfg = existingPrefs;
      }
      cfg['systemCaptionAvailable'] = available;
      const tmp: string = p + '.tmp-' + Date.now();
      try {
        const file = fileIo.openSync(tmp,
          fileIo.OpenMode.READ_WRITE | fileIo.OpenMode.CREATE | fileIo.OpenMode.TRUNC);
        try {
          fileIo.writeSync(file.fd, JSON.stringify(cfg, null, 2));
        } finally {
          fileIo.closeSync(file);
        }
        fileIo.renameSync(tmp, p);
      } catch (writeException) {
        try { fileIo.unlinkSync(tmp); } catch (cleanupException) {}
      }
      LogUtil.info(TAG, '[OHSidian] system caption available: ' + available);
    } catch (capabilityException) {
      LogUtil.warn(TAG, 'caption capability record failed: ' + JSON.stringify(capabilityException));
    }
  }

  private ohsidianWindowRect(win: window.Window): window.Rect {
    return win.getWindowProperties().windowRect;
  }

  // main coversDisplayArea: does this rect own the whole display (touch
  // fullscreen), including the "available-area maximize" this tablet produces?
  // Audit S4/B-16: main's coversDisplayArea compares against the real available
  // area (this device 2800x1753) and only falls back to the 85% heuristic while
  // that cache is still empty; the bare heuristic misclassifies a large floating
  // window (e.g. 2800x1600) as display-covering and then hides the bars.
  private ohsidianAvailAreaW: number = 0;
  private ohsidianAvailAreaH: number = 0;

  private ohsidianRefreshAvailArea(): void {
    try {
      const disp: display.Display = display.getDefaultDisplaySync();
      disp.getAvailableArea().then((area: display.Rect) => {
        this.ohsidianAvailAreaW = area.width;
        this.ohsidianAvailAreaH = area.height;
      }).catch((areaError: BusinessError) => {
      });
    } catch (areaException) {
    }
  }

  private ohsidianCoversDisplay(rect: window.Rect): boolean {
    try {
      const disp: display.Display = display.getDefaultDisplaySync();
      if (rect.width >= disp.width && rect.height >= disp.height) {
        return true;
      }
      if (this.ohsidianAvailAreaH > 0) {
        return rect.width >= this.ohsidianAvailAreaW && rect.height >= this.ohsidianAvailAreaH;
      }
      return rect.width >= disp.width && rect.height >= Math.round(disp.height * 0.85);
    } catch (coverException) {
      return false;
    }
  }

  // System bars (main applySystemBarVisibility, made configurable):
  // 隐藏系统状态栏 ON  -> hide BOTH bars while the window owns the display
  //                        (setWindowSystemBarEnable([])); only the gesture
  //                        pill keeps floating over the bottom, and the
  //                        published bottom inset reserves that strip.
  // OFF (default)      -> show them and publish the real bar heights so the
  //                        content avoids the status bar and the pill.
  // Re-asserted on every apply AND by the poll: the WMS re-enables its bars on
  // its own mode transitions, so a latch alone leaves them visible.
  // Raw top status-bar height in physical px. On this platform TYPE_SYSTEM's
  // top rectangle is reported screen-anchored: the 2026-12-31 device log shows
  // a 954x1696 floating window at screen y=242 still reading 87px (the whole
  // status bar), although it does not overlap it. The value is therefore NOT
  // the avoidance amount by itself. The publish path intersects it with the
  // viewport's SCREEN top edge (windowRect.top + drawableRect.top). SPLIT may
  // merge its handle into this rectangle, so the publish path caps it with the
  // sampled pure status-bar height (ohsidianStatusBarPx).
  private ohsidianTopBarPx(win: window.Window, prop: window.WindowProperties): number {
    try {
      const rect: window.Rect = win.getWindowAvoidArea(window.AvoidAreaType.TYPE_SYSTEM).topRect;
      if (!(rect.width > 0) || !(rect.height > 0)) {
        return 0;
      }
      return rect.height;
    } catch (topException) {
      return 0;
    }
  }

  // Bottom system-bar components in physical px: the gesture indicator has its
  // own avoid area type (the three-button bar reports through TYPE_SYSTEM), and
  // cutout is the third source (rev254 P5). Each rect is intersected with the
  // drawable viewport, so a strip already carved out by drawableRect is not
  // counted twice. The caller takes max() with the drawable carve and the
  // off-screen overhang: those are different physical bands, not a fallback.
  private ohsidianBottomBarPx(win: window.Window, prop: window.WindowProperties): OhsidianBottomBars {
    const out: OhsidianBottomBars = new OhsidianBottomBars();
    const viewportTop: number = prop.drawableRect.top;
    const viewportHeight: number = prop.drawableRect.height;
    if (!(viewportHeight > 0)) {
      return out;
    }
    const viewportBottom: number = viewportTop + viewportHeight;
    try {
      const systemRect: window.Rect =
        win.getWindowAvoidArea(window.AvoidAreaType.TYPE_SYSTEM).bottomRect;
      if (systemRect.width > 0 && systemRect.height > 0) {
        out.systemPx = this.ohsidianBottomRectPx(systemRect, viewportTop, viewportBottom);
      }
    } catch (systemException) {
    }
    try {
      const indicatorRect: window.Rect =
        win.getWindowAvoidArea(window.AvoidAreaType.TYPE_NAVIGATION_INDICATOR).bottomRect;
      if (indicatorRect.width > 0 && indicatorRect.height > 0) {
        out.indicatorPx = this.ohsidianBottomRectPx(indicatorRect, viewportTop, viewportBottom);
      }
    } catch (indicatorException) {
    }
    try {
      const cutoutRect: window.Rect =
        win.getWindowAvoidArea(window.AvoidAreaType.TYPE_CUTOUT).bottomRect;
      if (cutoutRect.width > 0 && cutoutRect.height > 0) {
        out.cutoutPx = this.ohsidianBottomRectPx(cutoutRect, viewportTop, viewportBottom);
      }
    } catch (cutoutException) {
    }
    return out;
  }

  private ohsidianBottomRectPx(rect: window.Rect, viewportTop: number,
    viewportBottom: number): number {
    const rectBottom: number = rect.top + rect.height;
    if (!(rect.width > 0) || !(rect.height > 0) ||
      rect.top >= viewportBottom || rectBottom <= viewportTop) {
      return 0;
    }
    return Math.max(0, Math.min(viewportBottom - rect.top, viewportBottom - viewportTop));
  }

  private ohsidianStatusBarContentColor(): string {
    // The status bar does NOT invert its icons by itself (Huawei FAQ): the app
    // must state a content colour that contrasts with what is behind the bar.
    // The engine content behind the bar is Obsidian's own background, which
    // follows the system colour mode (Obsidian 外观 = 跟随系统), so the system
    // mode is the right input.
    let dark: boolean = false;
    try {
      const mode: ConfigurationConstant.ColorMode | undefined =
        this.context.config.colorMode;
      dark = mode === ConfigurationConstant.ColorMode.COLOR_MODE_DARK;
    } catch (colorModeException) {
      dark = false;
    }
    return dark ? '#FFFFFFFF' : '#FF000000';
  }

  // Transparent bar background + contrasted icons, re-asserted like the bars
  // themselves (the WMS resets bar properties on its own transitions).
  private ohsidianApplySystemBarProperties(win: window.Window): void {
    try {
      // Audit A-10 (same class as A-01): the status-bar properties are
      // APP-WIDE state, so only the primary window may write them. A popout
      // applying its own theme would otherwise re-colour the main window's bar.
      if (this.xcomponentId !== ConfigData.DEFAULT_WINDOW_ID) {
        return;
      }
      const contentColor: string = this.ohsidianStatusBarContentColor();
      const key: string = 'barColor:' + contentColor;
      if (this.ohsidianSystemBarColorApplied === key) {
        return;
      }
      const props: window.SystemBarProperties = {
        statusBarColor: '#00000000',
        statusBarContentColor: contentColor
      };
      win.setWindowSystemBarProperties(props);
      this.ohsidianSystemBarColorApplied = key;
    } catch (barColorException) {
      LogUtil.warn(TAG, 'setWindowSystemBarProperties failed: ' + JSON.stringify(barColorException));
    }
  }

  // Leaves the immersive presentation created for bar hiding and brings the
  // system bars back. recover() is the documented way out of
  // maximize(ENTER_IMMERSIVE_...); throttled because the poll calls this path
  // once per second.
  private ohsidianLeaveImmersive(win: window.Window): void {
    // Already restored: the poll must not call recover() every throttle period.
    try {
      if (win.getWindowAvoidArea(window.AvoidAreaType.TYPE_SYSTEM).topRect.height > 0) {
        this.ohsidianLeaveImmersiveAt = 0;
        this.ohsidianBarsHidden = false;
        return;
      }
    } catch (visibleException) {
    }
    if (this.ohsidianLeaveImmersiveAt !== 0 &&
      Date.now() - this.ohsidianLeaveImmersiveAt < 3000) {
      return;
    }
    this.ohsidianLeaveImmersiveAt = Date.now();
    this.ohsidianBarsHidden = false;
    this.ohsidianBarsReassertAt = 0;
    LogUtil.info(TAG, '[OHSidian] leaving immersive state, restoring the system bars');
    // Order matters. The bar API needs the full-screen LAYOUT off to accept a
    // "show", but the form's own layout must be back afterwards: with the layout
    // off the drawable rect starts BELOW the status bar while the engine still
    // renders the whole window, which shifts all content up by the bar height
    // (device: the tab strip slid under the status bar).
    // Audit R-11 (corrected by audit A-03): the third step used to hard-code
    // `true`. It now takes the value the current form asks for. With today's
    // call sites (FULL_SCREEN and MAXIMIZE only) ohsidianWantedLayoutFullscreen
    // is ALWAYS true, so this is behaviourally equivalent to the old constant -
    // keeping the variable means a future non-fullscreen caller cannot silently
    // get the touch layout. Do NOT claim a behaviour change for this in release
    // notes (see docs/WINDOW-BEHAVIOR.md §8.1).
    const restoreLayout: boolean = this.ohsidianWantedLayoutFullscreen;
    // Audit 2026-12-19 (WIN-03): capture the epochs this restore chain belongs
    // to. A form/pref change during the three async steps makes the rest stale.
    const layoutEpoch: number = ++this.ohsidianLayoutEpoch;
    const barsEpoch: number = ++this.ohsidianBarsEpoch;
    win.setWindowLayoutFullScreen(false)
      .then(() => {
        if (layoutEpoch !== this.ohsidianLayoutEpoch ||
          barsEpoch !== this.ohsidianBarsEpoch) return;
        return win.setWindowSystemBarEnable(['status', 'navigation']);
      })
      .then(() => {
        if (layoutEpoch !== this.ohsidianLayoutEpoch ||
          barsEpoch !== this.ohsidianBarsEpoch) return;
        return win.setWindowLayoutFullScreen(restoreLayout);
      })
      .then(() => {
        if (layoutEpoch !== this.ohsidianLayoutEpoch ||
          barsEpoch !== this.ohsidianBarsEpoch) return;
        if (restoreLayout !== this.ohsidianWantedLayoutFullscreen) return;
        this.ohsidianLayoutFullscreenApplied = restoreLayout;
        try {
          const p = win.getWindowProperties();
          LogUtil.info(TAG, '[OHSidian] bars restored: window=' + p.windowRect.width + 'x' +
            p.windowRect.height + ' drawable=' + p.drawableRect.width + 'x' + p.drawableRect.height +
            '@' + p.drawableRect.left + ',' + p.drawableRect.top);
        } catch (logException) {
        }
        this.ohsidianSchedulePublishMode(win, 150);
        this.ohsidianPushWindowSize(win, true);
      })
      .catch((recoverError: BusinessError) => {
        if (layoutEpoch !== this.ohsidianLayoutEpoch ||
          barsEpoch !== this.ohsidianBarsEpoch) return;
        LogUtil.warn(TAG, 'restore bars failed: ' + JSON.stringify(recoverError));
        // N-06: one rejected step must not leave the mode file / viewport
        // stale - the poll does not watch the layout flag.
        this.ohsidianSchedulePublishMode(win, 300);
        this.ohsidianScheduleViewportReconcile(win);
      });
  }

  private ohsidianApplySystemBars(win: window.Window): void {
    if (deviceInfo.deviceType !== 'tablet' && deviceInfo.deviceType !== 'phone') {
      return;
    }
    // System bars are app-wide state with a single owner. A popout/sub-window
    // ability must never drive them: doing so moved the layout flags of windows
    // that are not full-screen capable and broke their content.
    if (this.xcomponentId !== ConfigData.DEFAULT_WINDOW_ID) {
      return;
    }
    // Epochs are bumped only when a request is dispatched (and by
    // applyWindowMode/updateAvoidAreaStatus for a desired-state change), so a
    // normal poll observation does not invalidate a legitimate in-flight
    // completion.
    try {
      const hidePref: boolean = this.ohsidianReadUiPrefs().hideSystemBar;
      const fullscreenLike: boolean = this.ohsidianCoversDisplay(this.ohsidianWindowRect(win));
      const statusNow: number = this.ohsidianWindowStatusType(win);
      // S5 (audit B-05): FULL_SCREEN has no bars by definition - a "show" call
      // there would bring the system bar back over immersive content. MAXIMIZE
      // keeps its bars by design, so a "show" call in that state is a no-op IPC.
      if (statusNow === window.WindowStatusType.FULL_SCREEN) {
        // The user asked for the bars back: a full-screen state we created just
        // for hiding must be undone, otherwise the "隐藏系统状态栏" switch can
        // never restore them (the show call is a no-op outside full screen).
        if (!hidePref) {
          this.ohsidianLeaveImmersive(win);
          return;
        }
        // Pref is ON: re-assert instead of trusting the latch. The WMS re-shows
        // its bars on its own transitions, and a latched "already hidden" answer
        // meant we never hid them again.
        let observedVisible: boolean = false;
        try {
          observedVisible = win.getWindowAvoidArea(window.AvoidAreaType.TYPE_SYSTEM).topRect.height > 0;
        } catch (observeException) {
          observedVisible = true;
        }
        if (!observedVisible && this.ohsidianBarsHidden) {
          return;
        }
        if (this.ohsidianBarsReassertAt > Date.now()) {
          return;
        }
        this.ohsidianBarsHidden = true;
        this.ohsidianBarsReassertAt = Date.now() + 2000;
        const barsEpoch: number = ++this.ohsidianBarsEpoch;
        win.setWindowSystemBarEnable([])
          .then(() => {
            if (barsEpoch !== this.ohsidianBarsEpoch) return;
            this.ohsidianSchedulePublishMode(win, 120);
          })
          .catch((fullscreenBarError: BusinessError) => {
            LogUtil.warn(TAG, 'fullscreen bar hide rejected: ' +
              JSON.stringify(fullscreenBarError));
          });
        return;
      }
      // A maximize window keeps its bars by design; "showing" them there is a
      // no-op IPC on this platform (audit §3.1.3).
      if (statusNow === window.WindowStatusType.MAXIMIZE && !hidePref) {
        let observedMax: boolean = true;
        try {
          observedMax = win.getWindowAvoidArea(window.AvoidAreaType.TYPE_SYSTEM).topRect.height > 0;
        } catch (observeMaxException) {
          observedMax = true;
        }
        if (!observedMax) {
          this.ohsidianLeaveImmersive(win);
        }
        return;
      }
      const wantHidden: boolean = hidePref && fullscreenLike;
      // Observe what the WMS actually shows instead of trusting the latch: the
      // system re-enables its bars on its own transitions, and a blind re-issue
      // every poll tick cost one relayout each time (device log 23:15: five
      // "system bars hidden" calls, one per 2s).
      const avoid: window.AvoidArea = win.getWindowAvoidArea(window.AvoidAreaType.TYPE_SYSTEM);
      const observedHidden: boolean = avoid.topRect.height <= 0;
      if (wantHidden === observedHidden && wantHidden === this.ohsidianBarsHidden) {
        return;
      }
      if (this.ohsidianBarsReassertAt > Date.now()) {
        return;
      }
      // N-02: hiding the bars must NOT change the window status. Promoting a
      // maximized window to immersive FULL_SCREEN was a one-way door: turning
      // the preference back off restored the bars but never the maximize state,
      // so the system title bar and the three buttons were gone for good.
      // The four-step restore chain proves that layout-fullscreen + bar APIs
      // work in both directions here, so a maximized window hides its bars
      // through the same pair instead of a status transition.
      if (wantHidden && this.ohsidianWindowStatusType(win) === window.WindowStatusType.MAXIMIZE) {
        // The observation above already proved the bars are up again (a pure
        // latch would let the WMS restore them for good), so re-issuing here is
        // always the correction.
        LogUtil.info(TAG, '[OHSidian] maximize: bars hidden through the layout flag');
        const layoutEpoch: number = ++this.ohsidianLayoutEpoch;
        const barsEpoch: number = ++this.ohsidianBarsEpoch;
        win.setWindowLayoutFullScreen(true)
          .then(() => {
            if (layoutEpoch !== this.ohsidianLayoutEpoch ||
              barsEpoch !== this.ohsidianBarsEpoch) return;
            return win.setWindowSystemBarEnable([]);
          })
          .then(() => {
            if (layoutEpoch !== this.ohsidianLayoutEpoch ||
              barsEpoch !== this.ohsidianBarsEpoch) return;
            this.ohsidianLayoutFullscreenApplied = true;
            this.ohsidianBarsHidden = true;
            this.ohsidianBarsReassertAt = Date.now() + 2000;
            this.ohsidianSchedulePublishMode(win, 120);
          })
          .catch((maximizeBarError: BusinessError) => {
            LogUtil.warn(TAG, 'maximize bar hide failed: ' + JSON.stringify(maximizeBarError));
          });
        return;
      }
      const names: Array<'status' | 'navigation'> = wantHidden ? [] : ['status', 'navigation'];
      const barsEpoch: number = ++this.ohsidianBarsEpoch;
      win.setWindowSystemBarEnable(names)
        .then(() => {
          if (barsEpoch !== this.ohsidianBarsEpoch) return;
          const changed: boolean = this.ohsidianBarsHidden !== wantHidden;
          this.ohsidianBarsHidden = wantHidden;
          this.ohsidianBarsReassertAt = Date.now() + 2000;
          if (changed) {
            LogUtil.info(TAG, '[OHSidian] system bars ' + (wantHidden ? 'hidden' : 'shown'));
          }
          this.ohsidianSchedulePublishMode(win, 120);
        })
        .catch((barError: BusinessError) => {
          LogUtil.warn(TAG, 'setWindowSystemBarEnable rejected: ' + JSON.stringify(barError));
        });
    } catch (barException) {
      LogUtil.warn(TAG, 'system bar toggle threw: ' + JSON.stringify(barException));
    }
  }

  // Caption hidden + system bar + buttons + drag/resize capability, value-
  // latched (round-4 audit §4.2). Device note: setWindowTitleMoveEnabled
  // ALWAYS rejects with 801 on this tablet, so each setter gets its own
  // try/catch and the latch is written regardless - one throw must not turn
  // every subsequent apply into a full 5-setter re-issue.
  private ohsidianHideCaption(win: window.Window, keepButtons: boolean, layoutFullscreen: boolean): void {
    const decorKey: string = (layoutFullscreen ? 'L1' : 'L0') + (keepButtons ? 'B1' : 'B0');
    if (this.ohsidianDecorApplied === decorKey) {
      return;
    }
    const names: Array<string> = ['decorVisible', 'titleButtons', 'titleMove', 'resizeByDrag'];
    const calls: Array<() => void> = [
      (): void => { win.setWindowDecorVisible(false); this.ohsidianDecorVisibleLast = false; },
      (): void => { win.setWindowTitleButtonVisible(keepButtons, keepButtons, keepButtons); },
      (): void => { win.setWindowTitleMoveEnabled(true); },
      (): void => { win.setResizeByDragEnabled(!layoutFullscreen); }
    ];
    for (let i: number = 0; i < calls.length; i++) {
      try {
        calls[i]();
      } catch (setterException) {
        LogUtil.warn(TAG, 'decor setter failed (' + names[i] + '): ' + JSON.stringify(setterException));
      }
    }
    this.ohsidianDecorApplied = decorKey;
  }

  // main ensureSystemCaption: applied once per caption state, all setters
  // individually guarded (this tablet answers 801 to setWindowTitleMoveEnabled).
  // No delayed "did it really show?" verification: getWindowDecorVisible() can
  // report false on this device while the caption IS up, and the retraction
  // then alternated decor=system/none in every subsequent publication
  // (device log 23:16:57).
  private ohsidianEnsureSystemCaption(win: window.Window): boolean {
    // Round-21: with D-2 there is no external decor writer on this path (the
    // engine bridge only records a request), but the latch must still record
    // what OUR last write actually observed - a half-applied caption or a
    // rebuilt stage resets it. Only claim "already applied" when our last write
    // also recorded decor visible.
    if (this.ohsidianCaptionApplied && this.ohsidianDecorVisibleLast === true) {
      return true;
    }
    try {
      LogUtil.info(TAG, '[OHSidian] ensureSystemCaption: forcing decor+buttons');
      const calls: Array<() => void> = [
        (): void => { win.setWindowDecorVisible(true); this.ohsidianDecorVisibleLast = true; },
        (): void => { win.setWindowTitleButtonVisible(true, true, true); },
        (): void => { win.setWindowTitleMoveEnabled(true); },
        (): void => { win.setResizeByDragEnabled(true); }
      ];
      let decorOk: boolean = false;
      for (let i: number = 0; i < calls.length; i++) {
        try {
          calls[i]();
          if (i === 0) {
            decorOk = true;
          }
        } catch (captionSetterException) {
          LogUtil.warn(TAG, 'caption setter failed (' + i + '): ' +
            JSON.stringify(captionSetterException));
        }
      }
      // Audit F3/B-10: a half-applied caption (buttons without decor) must NOT
      // latch - main's enforceFrameStyle only latches on decorOk && buttonsOk.
      if (!decorOk) {
        this.ohsidianCaptionApplied = false;
        this.ohsidianDecorVisibleLast = undefined;
        this.ohsidianRecordCaptionCapability(false);
        return false;
      }
      this.ohsidianRecordCaptionCapability(true);
      this.ohsidianCaptionApplied = true;
      // A later hide must re-assert even if the value key repeats.
      this.ohsidianDecorApplied = undefined;
      return true;
    } catch (captionException) {
      LogUtil.warn(TAG, 'show system caption failed: ' + JSON.stringify(captionException));
      this.ohsidianCaptionApplied = false;
      this.ohsidianDecorVisibleLast = undefined;
      try {
        win.setWindowDecorVisible(false);
      } catch (rehideException) {
      }
      return false;
    }
  }

  // System font publication (main 2.3.0 parity). Two passes:
  //  1) static fonts via font.getSystemFontList + font.getFontByName;
  //  2) style fonts (/sys_prod) + remaining families via the text engine
  //     descriptor API, which is the only source that sees them.
  // Families without a resolvable file are dropped from the picker: Obsidian
  // probes every entry and warns 系统中不存在此字体 when the bridge cannot load it.
  // A cheap fingerprint of the (system-owned) family list lets later launches
  // skip the expensive 150+ lookups entirely.
  // Called from the window-mode poll: a user-installed font changes the list
  // size, which is the only cheap signal available without a font observer.
  private ohsidianMaybeRepublishFonts(): void {
    try {
      // Round-4 audit §4.1: font-list churn is a month-scale event; probing the
      // full table synchronously on every poll-detected change cost one whole
      // list IPC per second while dragging. One probe per minute is plenty.
      const now = Date.now();
      if (now - this.ohsidianFontCheckAt < 60000) {
        return;
      }
      this.ohsidianFontCheckAt = now;
      const list = font.getSystemFontList();
      if (!Array.isArray(list) || list.length === 0) {
        return;
      }
      if (this.ohsidianKnownFontCount < 0) {
        this.ohsidianKnownFontCount = list.length;
        return;
      }
      if (list.length !== this.ohsidianKnownFontCount) {
        this.ohsidianKnownFontCount = list.length;
        WebAbility.ohsidianFontsPublished = false;
        this.ohsidianScheduleFontPublish(500);
        LogUtil.info(TAG, 'font list changed, republishing (' + list.length + ')');
      }
    } catch (fontWatchException) {
    }
  }

  private ohsidianScheduleFontPublish(ms: number): void {
    setTimeout(() => {
      this.ohsidianPublishSystemFonts().catch((fontPublishException: Error) => {
        LogUtil.warn(TAG, 'font publish rejected: ' + JSON.stringify(fontPublishException));
      });
    }, ms);
  }

  private async ohsidianPublishSystemFonts(): Promise<void> {
    if (WebAbility.ohsidianFontsPublished) {
      return;
    }
    WebAbility.ohsidianFontsPublished = true;
    try {
      let families: Array<string> = [];
      try {
        const list = font.getSystemFontList();
        if (Array.isArray(list)) {
          families = list;
        }
      } catch (listException) {
        LogUtil.warn(TAG, 'getSystemFontList failed: ' + JSON.stringify(listException));
      }
      if (families.length === 0) {
        // Early-startup race: the font service may not be ready; the text
        // engine enumeration is the proven fallback (~154 names on device).
        try {
          const all = await this.ohsidianWithTimeout<Array<string>>(
            text.getSystemFontFullNamesByType(text.SystemFontType.ALL), 5000, []);
          if (Array.isArray(all)) {
            families = all;
            LogUtil.info(TAG, 'font list fallback: ' + families.length + ' names');
          }
        } catch (fallbackException) {
          LogUtil.warn(TAG, 'font fallback failed: ' + JSON.stringify(fallbackException));
        }
      }
      if (families.length === 0) {
        WebAbility.ohsidianFontsPublished = false;
        if (this.ohsidianFontRetries < 5) {
          this.ohsidianFontRetries++;
          LogUtil.info(TAG, 'font list still empty, retry ' + this.ohsidianFontRetries);
          this.ohsidianScheduleFontPublish(2000);
        } else {
          LogUtil.warn(TAG, 'font publish gave up after retries');
        }
        return;
      }
      this.ohsidianFontRetries = 0;
      const fingerprint: string = this.ohsidianFontFingerprint(families);
      const filePath: string = this.ohsidianFontsPath();
      try {
        const prevRead = this.ohsidianReadJsonFile(filePath);
        if (prevRead !== undefined) {
          const prev = prevRead;
          const prevList = prev['systemFonts'] as string | undefined;
          const prevMap = prev['fontFiles'] as string | undefined;
          if (prev['systemFontsFingerprint'] === fingerprint &&
            prevList !== undefined && prevList.length > 2 &&
            prevMap !== undefined && prevMap.length > 2) {
            LogUtil.info(TAG, 'fonts unchanged, skipping lookups');
            return;
          }
        }
      } catch (fingerprintException) {
        LogUtil.warn(TAG, 'font fingerprint read failed: ' + JSON.stringify(fingerprintException));
      }
      const mappings: Array<Record<string, string>> = [];
      const seen: Set<string> = new Set<string>();
      // Async descriptor passes FIRST: they resolve nearly every family without a
      // synchronous font-service round-trip, so the main-thread stall of the
      // first launch shrinks to the few leftovers the static query still owns.
      await this.ohsidianAppendDescriptorFonts(mappings, seen, text.SystemFontType.STYLISH);
      await this.ohsidianAppendDescriptorFonts(mappings, seen, text.SystemFontType.ALL);
      let staticCalls: number = 0;
      for (let i = 0; i < families.length; i++) {
        const family: string = families[i];
        if (seen.has(family)) {
          continue;
        }
        staticCalls++;
        try {
          const info = font.getFontByName(family);
          if (info !== undefined && info.path !== undefined && info.path.length > 0) {
            const entry: Record<string, string> = {};
            entry['f'] = family;
            entry['p'] = this.ohsidianSandboxFontCopy(family, info.path);
            mappings.push(entry);
            seen.add(family);
          }
        } catch (fontInfoException) {
        }
      }
      LogUtil.info(TAG, 'font static pass (leftovers): ' + staticCalls + ' lookups');
      const pickable: Array<string> = [];
      for (let i = 0; i < families.length; i++) {
        if (seen.has(families[i])) {
          pickable.push(families[i]);
        }
      }
      for (let i = 0; i < mappings.length; i++) {
        const nm = mappings[i]['f'];
        if (pickable.indexOf(nm) < 0) {
          pickable.push(nm);
        }
      }
      // Font payload lives in ohsidian-fonts.json: the mode file is rewritten on
      // every geometry change, so keeping ~30KB of font data there meant a full
      // read/parse/serialize/write cycle per frame while dragging a window.
      const fonts: Record<string, Object> = {};
      fonts['systemFonts'] = JSON.stringify(pickable);
      fonts['fontFiles'] = JSON.stringify(mappings);
      fonts['systemFontsFingerprint'] = fingerprint;
      this.ohsidianWriteModeFile(filePath, fonts);
      // Drop the legacy copies from the mode file (older builds wrote them there).
      this.ohsidianRemoveModeFields(['systemFonts', 'fontFiles', 'systemFontsFingerprint']);
      LogUtil.info(TAG, 'fonts published: mappings=' + mappings.length +
        ', pickable=' + pickable.length);
    } catch (fontsException) {
      LogUtil.warn(TAG, 'publish fonts failed: ' + JSON.stringify(fontsException));
    }
  }

  // Cheap, stable fingerprint of the system family list (order-independent set).
  private ohsidianFontFingerprint(families: Array<string>): string {
    let hash: number = 0;
    const joined: string = families.join('|') + '|sdk' + deviceInfo.sdkApiVersion;
    for (let i = 0; i < joined.length; i++) {
      hash = ((hash * 31) + joined.charCodeAt(i)) >>> 0;
    }
    return families.length + ':' + hash.toString(16);
  }

  private async ohsidianWithTimeout<T>(promise: Promise<T>, ms: number, fallback: T): Promise<T> {
    return Promise.race<T>([
      promise,
      new Promise<T>((resolve: (v: T) => void) => {
        setTimeout(() => resolve(fallback), ms);
      }),
    ]);
  }

  // Family/full-name -> file map for fonts the static query cannot see.
  private async ohsidianAppendDescriptorFonts(fontFiles: Array<Record<string, string>>,
    seen: Set<string>, fontType: text.SystemFontType): Promise<void> {
    let names: Array<string> = [];
    try {
      const resolved = await this.ohsidianWithTimeout<Array<string>>(
        text.getSystemFontFullNamesByType(fontType), 5000, []);
      if (Array.isArray(resolved)) {
        names = resolved;
      }
    } catch (namesException) {
      LogUtil.warn(TAG, 'descriptor names failed: ' + JSON.stringify(namesException));
      return;
    }
    if (names.length === 0) {
      return;
    }
    const lookups: Array<Promise<text.FontDescriptor | null>> = [];
    for (let i = 0; i < names.length; i++) {
      lookups.push(text.getFontDescriptorByFullName(names[i], fontType)
        .then((d: text.FontDescriptor): text.FontDescriptor | null => d)
        .catch((err: Error): text.FontDescriptor | null => null));
    }
    let descs: Array<text.FontDescriptor | null> = [];
    try {
      descs = await this.ohsidianWithTimeout<Array<text.FontDescriptor | null>>(
        Promise.all(lookups), 8000, []);
    } catch (descriptorException) {
      LogUtil.warn(TAG, 'descriptor batch failed: ' + JSON.stringify(descriptorException));
      return;
    }
    let added: number = 0;
    for (let i = 0; i < descs.length; i++) {
      const d = descs[i];
      if (d === null || d.path === undefined || d.path.length === 0) {
        continue;
      }
      const lower: string = d.path.toLowerCase();
      if (!lower.endsWith('.ttf') && !lower.endsWith('.otf')) {
        continue;
      }
      const family: string = d.fontFamily !== undefined ? d.fontFamily : '';
      const fullName: string = d.fullName !== undefined ? d.fullName : '';
      const resolvedPath: string = this.ohsidianSandboxFontCopy(family, d.path);
      const keys: Array<string> = [family, fullName];
      for (let k = 0; k < keys.length; k++) {
        const key: string = keys[k];
        if (key.length > 0 && !seen.has(key)) {
          seen.add(key);
          const entry: Record<string, string> = {};
          entry['f'] = key;
          entry['p'] = resolvedPath;
          fontFiles.push(entry);
          added++;
        }
      }
    }
    LogUtil.info(TAG, 'descriptor pass: +' + added + ' (total ' + fontFiles.length + ')');
  }

  // Web-renderer fs cannot read /sys_prod or app-private raw font dirs, so copy
  // them into the app sandbox once (cached by size). /system fonts resolve
  // natively and pass through untouched.
  private ohsidianSandboxFontCopy(family: string, sourcePath: string): string {
    if (sourcePath.startsWith('/system/fonts')) {
      return sourcePath;
    }
    const copyable: boolean = sourcePath.startsWith('/sys_prod') ||
      sourcePath.startsWith('/data/');
    if (!copyable) {
      return sourcePath;
    }
    try {
      const filesDir: string = this.context.getApplicationContext().filesDir;
      const destDir: string = filesDir + '/fonts';
      if (!fileIo.accessSync(destDir)) {
        fileIo.mkdirSync(destDir);
      }
      const safe: string = family.replace(/[^0-9A-Za-z.\-\u4e00-\u9fa5]/g, '_');
      const dest: string = destDir + '/font-' + safe + '.ttf';
      try {
        if (fileIo.accessSync(dest) &&
          fileIo.statSync(sourcePath).size === fileIo.statSync(dest).size) {
          return dest;
        }
      } catch (statException) {
      }
      if (this.ohsidianSandboxCopyCount >= 24) {
        LogUtil.warn(TAG, 'font copy cap reached: ' + family);
        return sourcePath;
      }
      fileIo.copyFileSync(sourcePath, dest);
      this.ohsidianSandboxCopyCount++;
      LogUtil.info(TAG, 'font copied: ' + family + ' -> ' + dest);
      return dest;
    } catch (copyException) {
      LogUtil.warn(TAG, 'font copy failed (' + family + '): ' + JSON.stringify(copyException));
      return sourcePath;
    }
  }

  // One-shot startup publishes that need the window alive and the font/pandoc
  // services answering. Documents/pandoc/sandbox run on every window (cheap and
  // idempotent); the font family/style work runs once per process.
  private ohsidianDeferredStartupPublishes(): void {
    try {
      this.ohsidianPublishDocumentsDir();
    } catch (documentsException) {
      LogUtil.warn(TAG, 'deferred documents publish failed: ' + JSON.stringify(documentsException));
    }
    try {
      this.ohsidianPublishPandocDir();
    } catch (pandocException) {
      LogUtil.warn(TAG, 'deferred pandoc publish failed: ' + JSON.stringify(pandocException));
    }
    try {
      this.ohsidianRegisterSystemConfigListener();
    } catch (configException) {
      LogUtil.warn(TAG, 'config listener failed: ' + JSON.stringify(configException));
    }
    if (WebAbility.ohsidianBootPublishesDone) {
      return;
    }
    WebAbility.ohsidianBootPublishesDone = true;
    this.ohsidianScheduleFontPublish(1200);
    try {
      const initialFontId: string | undefined = this.context.config.fontId;
      if (initialFontId !== undefined && initialFontId.length > 0) {
        this.ohsidianPublishFontId(initialFontId);
      }
    } catch (fontIdException) {
      LogUtil.warn(TAG, 'initial fontId read failed: ' + JSON.stringify(fontIdException));
    }
    this.ohsidianPublishStyleFonts();
    this.ohsidianPublishThemeFontPath().catch((themeFontException: Error) => {
      LogUtil.warn(TAG, 'theme font publish failed: ' + JSON.stringify(themeFontException));
    });
  }

  // The renderer needs the REAL directory holding pandoc-service.cjs; resourceDir
  // semantics differ between install layouts, so probe candidates and publish the
  // one that resolves (plus the tried list for diagnostics).
  private ohsidianPublishPandocDir(): void {
    let resourceDir: string = '';
    let bundleCodeDir: string = '';
    try {
      resourceDir = this.context.resourceDir || '';
    } catch (resException) {
      LogUtil.warn(TAG, 'resourceDir read failed: ' + JSON.stringify(resException));
    }
    try {
      bundleCodeDir = this.context.getApplicationContext().bundleCodeDir || '';
    } catch (bundleException) {
      LogUtil.warn(TAG, 'bundleCodeDir read failed: ' + JSON.stringify(bundleException));
    }
    const roots: Array<string> = [];
    if (resourceDir.length > 0) {
      roots.push(resourceDir);
    }
    if (bundleCodeDir.length > 0 && roots.indexOf(bundleCodeDir) < 0) {
      roots.push(bundleCodeDir);
    }
    const suffixes: Array<string> = ['', '/resources/resfile', '/resources'];
    const tried: Array<string> = [];
    let chosen: string = '';
    for (let ri = 0; ri < roots.length && chosen.length === 0; ri++) {
      for (let si = 0; si < suffixes.length; si++) {
        const dir: string = roots[ri] + suffixes[si] + '/pandoc';
        tried.push(dir);
        try {
          if (fileIo.accessSync(dir + '/pandoc-service.cjs')) {
            chosen = dir;
            break;
          }
        } catch (probeException) {
        }
      }
    }
    if (chosen.length === 0) {
      const fallback: string = '/data/storage/el1/bundle/resources/resfile/pandoc';
      tried.push(fallback);
      try {
        if (fileIo.accessSync(fallback + '/pandoc-service.cjs')) {
          chosen = fallback;
        }
      } catch (fallbackException) {
      }
    }
    const patch: Record<string, Object> = {};
    patch['pandocDir'] = chosen;
    patch['pandocDirTried'] = JSON.stringify(tried);
    patch['resourceDir'] = resourceDir;
    patch['bundleCodeDir'] = bundleCodeDir;
    this.ohsidianPatchModeField(patch);
    LogUtil.info(TAG, 'pandoc dir published: ' + (chosen.length > 0 ? chosen : '(not found)'));
  }

  private static ohsidianIsShareWant(want: Want): boolean {
    if (!want) {
      return false;
    }
    const action = want.action;
    return action === wantConstant.Action.ACTION_SEND_DATA ||
      action === wantConstant.Action.ACTION_SEND_MULTIPLE_DATA;
  }

  // Mount root of OUR sandbox: a sender-supplied URI under it is a private-file
  // exfil attempt, never legitimate share content.
  private ohsidianOwnSandboxBase(): string {
    try {
      const filesDir: string = this.context.getApplicationContext().filesDir;
      const idx: number = filesDir.lastIndexOf('/files');
      return idx > 0 ? filesDir.substring(0, idx) : filesDir;
    } catch (sandboxException) {
      return '';
    }
  }

  private static ohsidianIsAcceptableSharedUri(value: string, sandboxBase: string): boolean {
    if (!value) {
      return false;
    }
    const uri: string = value.trim();
    if (!uri.startsWith('file://')) {
      return false;
    }
    const path: string = uri.substring('file://'.length);
    if (uri.startsWith('file:///')) {
      if (path.startsWith('/data/storage/')) {
        return false;
      }
      if (sandboxBase.length > 0 && (path === sandboxBase || path.startsWith(sandboxBase + '/'))) {
        return false;
      }
    }
    return true;
  }

  // Standard share-parameter keys only (a scan over every parameter turned any
  // path-shaped value into an exfil channel).
  private static ohsidianWantSharedFileUris(want: Want, sandboxBase: string): Array<string> {
    const uris: Array<string> = [];
    if (!want || !want.parameters) {
      return uris;
    }
    const keys: Array<string> = ['uris', 'uriList', 'ability.want.params.uris',
      'ability.want.params.uriList', 'fileUris'];
    for (let i = 0; i < keys.length; i++) {
      const value = want.parameters[keys[i]];
      if (Array.isArray(value)) {
        const list = value as Array<Object>;
        for (let j = 0; j < list.length; j++) {
          const item = list[j];
          if (typeof item === 'string' &&
            WebAbility.ohsidianIsAcceptableSharedUri(item as string, sandboxBase)) {
            uris.push(item as string);
          }
        }
      } else if (typeof value === 'string' && value.length > 0) {
        if (WebAbility.ohsidianIsAcceptableSharedUri(value as string, sandboxBase)) {
          uris.push(value as string);
        }
      }
    }
    return uris;
  }

  private static ohsidianWantSharedText(want: Want): string {
    if (!want || !want.parameters) {
      return '';
    }
    const keys: Array<string> = ['content', 'ability.want.params.content', 'text'];
    for (let i = 0; i < keys.length; i++) {
      const value = want.parameters[keys[i]];
      if (typeof value === 'string' && value.length > 0) {
        return value as string;
      }
    }
    return '';
  }

  private ohsidianIngestSharedWantHeuristics(want: Want): void {
    const sandboxBase: string = this.ohsidianOwnSandboxBase();
    const uris = WebAbility.ohsidianWantSharedFileUris(want, sandboxBase);
    const text: string = WebAbility.ohsidianWantSharedText(want);
    if (uris.length > 0 || text.length > 0) {
      Inject.getOrCreate(DragDropAdapter).ingestExternalContent('', uris, text, '');
    }
  }

  private ohsidianIngestSharedWant(want: Want): void {
    if (!WebAbility.ohsidianIsShareWant(want)) {
      this.ohsidianIngestSharedWantHeuristics(want);
      return;
    }
    try {
      systemShare.getSharedData(want).then((data: systemShare.SharedData) => {
        const uris: Array<string> = [];
        let text: string = '';
        const records = data.getRecords();
        for (let i = 0; i < records.length; i++) {
          const record = records[i];
          if (record.uri !== undefined && record.uri.length > 0) {
            uris.push(record.uri);
          } else if (text.length === 0 && record.content !== undefined && record.content.length > 0) {
            text = record.content;
          }
        }
        LogUtil.info(TAG, 'shared data: uris=' + uris.length + ', text=' + text.length);
        if (uris.length > 0 || text.length > 0) {
          Inject.getOrCreate(DragDropAdapter).ingestExternalContent('', uris, text, '');
        } else {
          this.ohsidianIngestSharedWantHeuristics(want);
        }
      }).catch((shareException: Error) => {
        LogUtil.info(TAG, 'getSharedData failed, heuristics: ' + JSON.stringify(shareException));
        this.ohsidianIngestSharedWantHeuristics(want);
      });
    } catch (shareException) {
      LogUtil.info(TAG, 'getSharedData threw, heuristics: ' + JSON.stringify(shareException));
      this.ohsidianIngestSharedWantHeuristics(want);
    }
  }

  // obsidian:// deep links (OAuth callbacks from Remotely Save / 坚果云 etc.) must
  // reach the RUNNING instance. Queue them in a small JSON file the renderer
  // polls; the native kOpenURL path would open a browser window instead.
  private ohsidianWriteProtocolUri(uri: string): void {
    try {
      const filesDir: string = this.context.getApplicationContext().filesDir;
      const filePath: string = filesDir + '/ohsidian-protocol.json';
      const readCfg: Record<string, Object> | undefined = this.ohsidianReadJsonFile(filePath);
      let cfg: Record<string, Object> = readCfg === undefined ? {} : readCfg;
      let items: Array<Record<string, Object>> = [];
      const rawItems = cfg['items'];
      if (rawItems !== undefined && rawItems !== null) {
        items = rawItems as Array<Record<string, Object>>;
      }
      let seq: number = 0;
      const rawSeq = cfg['seq'];
      if (rawSeq !== undefined && typeof rawSeq === 'number') {
        seq = rawSeq as number;
      }
      seq = seq + 1;
      const entry: Record<string, Object> = {};
      entry['uri'] = uri;
      entry['seq'] = seq;
      items.push(entry);
      while (items.length > 5) {
        items.shift();
      }
      cfg['items'] = items;
      cfg['seq'] = seq;
      this.ohsidianWriteModeFile(filePath, cfg);
      const queryIndex: number = uri.indexOf('?');
      const logSafe: string = queryIndex > 0 ? uri.substring(0, queryIndex) + '?…' : uri;
      LogUtil.info(TAG, 'protocol uri queued: ' + logSafe);
    } catch (protocolException) {
      LogUtil.warn(TAG, 'protocol uri write failed: ' + JSON.stringify(protocolException));
    }
  }

  private ohsidianPublishFontId(fontId: string): void {
    const patch: Record<string, Object> = {};
    patch['fontId'] = fontId;
    this.ohsidianPatchModeField(patch);
    LogUtil.info(TAG, 'font id published: ' + fontId);
  }

  // [{id, family}] for the STYLISH (系统设置里选的字体样式) families: the renderer
  // resolves cfg.fontId to a CSS family name with this table.
  private ohsidianPublishStyleFonts(): void {
    text.getSystemFontFullNamesByType(text.SystemFontType.STYLISH)
      .then((names: Array<string>) => {
        const limited: Array<string> = names.slice(0, 40);
        const jobs: Array<Promise<Record<string, string> | null>> = [];
        for (let i = 0; i < limited.length; i++) {
          const name: string = limited[i];
          jobs.push(new Promise<Record<string, string> | null>((resolve) => {
            try {
              text.getFontDescriptorByFullName(name, text.SystemFontType.STYLISH)
                .then((desc: text.FontDescriptor) => {
                  const entry: Record<string, string> = {};
                  entry['id'] = name;
                  entry['family'] = desc.fontFamily !== undefined && desc.fontFamily.length > 0
                    ? desc.fontFamily : name;
                  resolve(entry);
                })
                .catch(() => {
                  const fallback: Record<string, string> = {};
                  fallback['id'] = name;
                  fallback['family'] = name;
                  resolve(fallback);
                });
            } catch (descriptorException) {
              const thrown: Record<string, string> = {};
              thrown['id'] = name;
              thrown['family'] = name;
              resolve(thrown);
            }
          }));
        }
        Promise.all(jobs).then((resolved: Array<Record<string, string> | null>) => {
          const entries: Array<Record<string, string>> = [];
          for (let i = 0; i < resolved.length; i++) {
            const item = resolved[i];
            if (item !== null) {
              entries.push(item);
            }
          }
          const fontsPath: string = this.ohsidianFontsPath();
          const fontsRead = this.ohsidianReadJsonFile(fontsPath);
          let fonts: Record<string, Object> = fontsRead === undefined ? {} : fontsRead;
          fonts['styleFonts'] = JSON.stringify(entries);
          this.ohsidianWriteModeFile(fontsPath, fonts);
          this.ohsidianRemoveModeFields(['styleFonts']);
          LogUtil.info(TAG, 'style fonts published: ' + entries.length);
        }).catch((allException: Error) => {
          LogUtil.warn(TAG, 'style font resolve failed: ' + JSON.stringify(allException));
        });
      })
      .catch((listException: Error) => {
        LogUtil.warn(TAG, 'STYLISH list failed: ' + JSON.stringify(listException));
      });
  }

  // Theme font (设置 → 显示与字体 → 字体样式) is registered by ArkUI as family
  // "OhosThemeFont" and is invisible to Skia, so the renderer loads the FILE as a
  // FontFace. Copy it into the app sandbox (readable by the web process) and keep
  // the published path UNIQUE per font so the renderer reloads on a style change.
  private ohsidianPublishThemeFont(sourcePath: string): void {
    try {
      const st = fileIo.statSync(sourcePath);
      if (st.size < 8192) {
        // Default style ships a stub that even Ace cannot load - publish none.
        LogUtil.warn(TAG, 'theme font is a stub (' + st.size + 'B), resetting');
        this.ohsidianWriteThemeFontPath('');
        return;
      }
    } catch (statException) {
      LogUtil.warn(TAG, 'theme font stat failed, publishing anyway: ' + JSON.stringify(statException));
    }
    let published: string = sourcePath;
    try {
      const filesDir: string = this.context.getApplicationContext().filesDir;
      const destDir: string = filesDir + '/fonts';
      if (!fileIo.accessSync(destDir)) {
        fileIo.mkdirSync(destDir);
      }
      const sep: number = Math.max(sourcePath.lastIndexOf('/'), sourcePath.lastIndexOf('\\'));
      const base: string = sep >= 0 ? sourcePath.substring(sep + 1) : sourcePath;
      const dot: number = base.lastIndexOf('.');
      const stem: string = dot > 0 ? base.substring(0, dot) : base;
      const suffix: string = dot > 0 ? base.substring(dot) : '.ttf';
      const dest: string = destDir + '/theme-font-' + stem + suffix;
      fileIo.copyFileSync(sourcePath, dest);
      published = dest;
      LogUtil.info(TAG, 'theme font copied: ' + sourcePath + ' -> ' + dest);
      try {
        const names: Array<string> = fileIo.listFileSync(destDir);
        for (let i = 0; i < names.length; i++) {
          const nm: string = names[i];
          if (nm.startsWith('theme-font') && destDir + '/' + nm !== dest) {
            try {
              fileIo.unlinkSync(destDir + '/' + nm);
            } catch (unlinkException) {
            }
          }
        }
      } catch (listException) {
      }
    } catch (copyException) {
      LogUtil.warn(TAG, 'theme font copy failed: ' + JSON.stringify(copyException));
    }
    this.ohsidianWriteThemeFontPath(published);
  }

  private ohsidianWriteThemeFontPath(fontPath: string): void {
    const patch: Record<string, Object> = {};
    patch['themeFontPath'] = fontPath;
    this.ohsidianPatchModeField(patch);
    LogUtil.info(TAG, 'theme font path published: ' + (fontPath.length > 0 ? fontPath : '(reset)'));
  }

  // /data/themes/<a|b>/app/fonts/manifest.json is what ArkUI itself renders with;
  // the public enumeration APIs never expose it (CUSTOMIZED=[], ALL=static only).
  private ohsidianProbeThemeManifestFont(): string {
    this.ohsidianManifestFontIsStub = false;
    let slot: string = '';
    try {
      if (fileIo.accessSync('/data/themes/a/app/flag') &&
        fileIo.accessSync('/data/themes/a/app/fonts')) {
        slot = '/data/themes/a/app';
      }
    } catch (slotAException) {
      slot = '';
    }
    if (slot.length === 0) {
      try {
        if (fileIo.accessSync('/data/themes/b/app/flag') &&
          fileIo.accessSync('/data/themes/b/app/fonts')) {
          slot = '/data/themes/b/app';
        }
      } catch (slotBException) {
        slot = '';
      }
    }
    if (slot.length === 0) {
      return '';
    }
    const fontsDir: string = slot + '/fonts';
    try {
      const manifestPath: string = fontsDir + '/manifest.json';
      if (!fileIo.accessSync(manifestPath)) {
        return '';
      }
      const manifest = JSON.parse(fileIo.readTextSync(manifestPath).replace(/^\uFEFF/, '')) as Record<string, Object>;
      const entries: Array<string> = [];
      const mainSrc = manifest['ttfFileSrc'];
      if (typeof mainSrc === 'string' && (mainSrc as string).length > 0) {
        entries.push(mainSrc as string);
      }
      const extSrcs = manifest['ttfFileSrcExt'];
      if (Array.isArray(extSrcs)) {
        const extList = extSrcs as Array<Object>;
        for (let i = 0; i < extList.length; i++) {
          const item = extList[i];
          if (typeof item === 'string' && (item as string).length > 0) {
            entries.push(item as string);
          }
        }
      }
      for (let i = 0; i < entries.length; i++) {
        const entry: string = entries[i];
        const sep: number = Math.max(entry.lastIndexOf('/'), entry.lastIndexOf('\\'));
        const name: string = sep >= 0 ? entry.substring(sep + 1) : entry;
        const lower: string = name.toLowerCase();
        if (!lower.endsWith('.ttf') && !lower.endsWith('.otf')) {
          continue;
        }
        const candidate: string = fontsDir + '/' + name;
        try {
          if (fileIo.accessSync(candidate) && fileIo.statSync(candidate).size >= 8192) {
            return candidate;
          }
        } catch (candidateException) {
        }
        if (entry !== candidate && entry.startsWith('/data/themes/')) {
          try {
            if (fileIo.accessSync(entry) && fileIo.statSync(entry).size >= 8192) {
              return entry;
            }
          } catch (absoluteException) {
          }
        }
      }
      this.ohsidianManifestFontIsStub = true;
      LogUtil.info(TAG, 'theme manifest fonts all stubs (default style)');
    } catch (manifestException) {
      LogUtil.warn(TAG, 'theme manifest read failed: ' + JSON.stringify(manifestException));
    }
    return '';
  }

  private async ohsidianPublishThemeFontPath(): Promise<void> {
    const manifestFont: string = this.ohsidianProbeThemeManifestFont();
    if (manifestFont.length > 0) {
      this.ohsidianPublishThemeFont(manifestFont);
      return;
    }
    if (this.ohsidianManifestFontIsStub) {
      this.ohsidianWriteThemeFontPath('');
      return;
    }
    let fontPath: string = '';
    try {
      const custom = text.getFontPathsByType(text.SystemFontType.CUSTOMIZED);
      if (Array.isArray(custom)) {
        const paths = custom as Array<string>;
        for (let i = 0; i < paths.length; i++) {
          const candidate: string = paths[i];
          if (candidate.endsWith('.ttf') || candidate.endsWith('.otf')) {
            fontPath = candidate;
            break;
          }
        }
      }
    } catch (customException) {
      LogUtil.warn(TAG, 'CUSTOMIZED paths failed: ' + JSON.stringify(customException));
    }
    if (fontPath.length > 0) {
      this.ohsidianPublishThemeFont(fontPath);
      return;
    }
    // Last resort: sweep ALL descriptors for a non-static font file (bounded).
    try {
      const names = await this.ohsidianWithTimeout<Array<string>>(
        text.getSystemFontFullNamesByType(text.SystemFontType.ALL), 5000, []);
      const limit: number = Math.min(names.length, 60);
      for (let i = 0; i < limit && fontPath.length === 0; i++) {
        const pending: Promise<text.FontDescriptor | null> =
          text.getFontDescriptorByFullName(names[i], text.SystemFontType.ALL)
            .then((d: text.FontDescriptor): text.FontDescriptor | null => d)
            .catch((err: Error): text.FontDescriptor | null => null);
        const desc = await this.ohsidianWithTimeout<text.FontDescriptor | null>(pending, 3000, null);
        if (desc === null || desc.path === undefined || desc.path.length === 0) {
          continue;
        }
        const candidate: string = desc.path;
        const isStatic: boolean = candidate.startsWith('/system/fonts') ||
          candidate.startsWith('/sys_prod');
        if (!isStatic && (candidate.endsWith('.ttf') || candidate.endsWith('.otf'))) {
          fontPath = candidate;
        }
      }
    } catch (sweepException) {
      LogUtil.warn(TAG, 'theme font sweep failed: ' + JSON.stringify(sweepException));
    }
    if (fontPath.length > 0) {
      this.ohsidianPublishThemeFont(fontPath);
    } else {
      this.ohsidianWriteThemeFontPath('');
    }
  }

  // API-24 system configuration pushes (font style id / font size scale).
  private ohsidianRegisterSystemConfigListener(): void {
    if (WebAbility.ohsidianConfigListenerRegistered) {
      return;
    }
    try {
      const appContext = this.context.getApplicationContext();
      appContext.onSystemConfigurationUpdated({
        onFontIdUpdated: (fontId: string) => {
          this.ohsidianPublishFontId(fontId);
          this.ohsidianPublishStyleFonts();
          this.ohsidianPublishThemeFontPath().catch((themeException: Error) => {
          });
        },
        onFontSizeScaleUpdated: (fontSizeScale: number) => {
          const patch: Record<string, Object> = {};
          patch['fontScale'] = fontSizeScale > 0 ? fontSizeScale : 1;
          this.ohsidianPatchModeField(patch);
        },
      });
      WebAbility.ohsidianConfigListenerRegistered = true;
      LogUtil.info(TAG, 'system configuration listener registered');
    } catch (listenerException) {
      LogUtil.warn(TAG, 'onSystemConfigurationUpdated failed: ' + JSON.stringify(listenerException));
    }
  }

  // Publish the user-visible Documents directory (and its grant state) so the
  // renderer can default new vaults / the local trash there instead of the
  // app sandbox (which is wiped on uninstall).
  private ohsidianApplyDocumentsDir(granted: boolean): void {
    let documentsDir: string = "";
    if (granted) {
      try {
        documentsDir = environment.getUserDocumentDir();
      } catch (dirException) {
        LogUtil.warn(TAG, 'getUserDocumentDir failed: ' + JSON.stringify(dirException));
      }
    }
    const patch: Record<string, Object> = {};
    patch['documentsDir'] = documentsDir;
    patch['documentsDirGranted'] = granted;
    this.ohsidianPatchModeField(patch);
    LogUtil.info(TAG, 'documents dir published: granted=' + granted);
  }

  private ohsidianPublishDocumentsDir(): void {
    try {
      const permissionManager: PermissionManagerAdapter = Inject.get(PermissionManagerAdapter);
      permissionManager.checkPermissions('directory_document', (granted: boolean) => {
        this.ohsidianApplyDocumentsDir(granted);
      });
    } catch (documentsException) {
      LogUtil.warn(TAG, 'publish documents dir failed: ' + JSON.stringify(documentsException));
    }
  }

  // Re-push the window bounds into the engine after a mode/size change. The
  // NodeHandle content surface keeps the viewport from its creation moment;
  // without this a fullscreen->free-window switch draws the old fullscreen
  // viewport (white band right/bottom) and the reverse switch keeps the
  // free-window viewport (page stretched / clipped on the right).
  // Runtime viewport update. This MUST be a resize event: OnWindowInitSize only
  // stores the CREATION-time rect inside the native window adapter and never
  // constructs a WindowSizeChangeEvent, so Chromium keeps laying out the old
  // viewport after a fullscreen <-> free-window switch (the white band on the
  // right/bottom, and the stretched page on the way back).
  // Round-8 (sixth report R-A/F-1): status is the EVENT status when the caller
  // has one. Every downstream decision must use the same status the shape
  // machine used, never a fresh live read - the mid-transition live value is
  // what pushed a free-window drawableRect viewport during the
  // return-to-fullscreen animation.
  private ohsidianPushWindowSize(frameWindow: window.Window, force: boolean = false,
    status: number = -1): void {
    try {
      const bound: WindowBound =
        this.ohsidianComputeViewportBound(frameWindow.getWindowProperties(), status, frameWindow);
      // Audit R-03: the latched factor belongs to the rect it was learned from.
      // Two situations must NOT use it: (a) the leave-window-form settle timer
      // is still pending, so the form decision (and the engine scale that goes
      // with it) belongs to the OLD form; (b) the rect already moved away from
      // the calibrated one - that is the "status event won the race against the
      // density restore" case, and using the old factor pushed ~3293px into a
      // 2800px window. Send the uncalibrated rect instead; the form-flip apply
      // and the follow-up reconcile push carry the calibrated one.
      const formInFlux: boolean = this.ohsidianFormSettleTimer !== -1 ||
        Math.abs(bound.width - this.ohsidianCalibratedRectW) > 8 ||
        Math.abs(bound.height - this.ohsidianCalibratedRectH) > 8;
      // Width and height are calibrated SEPARATELY: a free window with a system
      // caption has a drawableRect shorter than windowRect, so averaging the two
      // ratios over-scaled the width (audit §5.4).
      if (!formInFlux && Math.abs(this.ohsidianViewportScaleW - 1) > 0.001) {
        bound.width = Math.round(bound.width * this.ohsidianViewportScaleW);
      }
      if (!formInFlux && Math.abs(this.ohsidianViewportScaleH - 1) > 0.001) {
        bound.height = Math.round(bound.height * this.ohsidianViewportScaleH);
      }
      // 2026-12-31: the rev255 floating viewport clamp is WITHDRAWN. The device
      // log shows the engine ignores viewport pushes for touch-windowed
      // placement (it keeps laying out the whole window), while the clamp
      // itself distorted the closed-loop calibration into latching 0.854/0.941.
      // Off-screen overflow is expressed by insets and on-screen placement
      // instead (WINDOW-BEHAVIOR §12.6/§12.7).
      const key: string = bound.left + ',' + bound.top + ',' + bound.width + ',' + bound.height;
      const now: number = Date.now();
      if (!force && key === this.ohsidianLastPushedKey &&
        now - this.ohsidianLastPushedAt < WebAbility.OHSIDIAN_REPUSH_DEDUPE_MS) {
        return;
      }
      this.nativeContext.OnWindowSizeChange(this.xcomponentId, bound);
      // Spec v2.0 D-6 / Round-21: publish the causal push signal BEFORE committing
      // the sequence. A failed write must not advance ohsidianPushSeq: the
      // renderer can only echo the last file it read, so an advanced seq with an
      // old file would reject every report until the next successful push. The
      // per-stage nonce also defeats a previous stage's seq (shared viewport
      // report, seq resets to 1) and a sibling window's equal seq.
      const nextSeq: number = this.ohsidianPushSeq + 1;
      if (this.ohsidianPushNonce === '') {
        this.ohsidianPushNonce = Date.now().toString(36) + '-' +
          Math.floor(Math.random() * 1000000).toString(36);
      }
      const pushSignal: Record<string, Object> = {
        'id': this.xcomponentId,
        'nonce': this.ohsidianPushNonce,
        'seq': nextSeq, 'key': key, 'ts': now
      };
      this.ohsidianWriteModeFile(this.ohsidianPushSignalPath(), pushSignal);
      this.ohsidianPushSeq = nextSeq;
      this.ohsidianLastPushedKey = key;
      this.ohsidianLastPushedAt = now;
      LogUtil.info(TAG, '[OHSidian] viewport pushed: ' + JSON.stringify(bound) +
        ' seq=' + this.ohsidianPushSeq);
    } catch (pushSizeException) {
      LogUtil.warn(TAG, 'push viewport failed: ' + JSON.stringify(pushSizeException));
    }
  }

  // main computeViewportBound: a display-covering touch layout uses the full
  // windowRect. A window-form window, or an ordinary-tablet touch layout that
  // the system placed in FLOATING/SPLIT, uses drawableRect so the system
  // caption/window chrome is carved out of the viewport. Presentation remains
  // touch; only the physical content rectangle changes.
  private ohsidianComputeViewportBound(prop: window.WindowProperties, status: number = -1,
    frameWindow?: window.Window): WindowBound {
    const windowedPlacement: boolean = this.ohsidianHasLiveWindowPlacement(status) ||
      !this.ohsidianCoversDisplay(prop.windowRect);
    if (!this.ohsidianInWindowForm(status) && !windowedPlacement) {
      return {
        left: prop.windowRect.left,
        top: prop.windowRect.top,
        width: prop.windowRect.width,
        height: prop.windowRect.height
      };
    }
    if (!(prop.drawableRect.width > 0) || !(prop.drawableRect.height > 0)) {
      return {
        left: prop.windowRect.left,
        top: prop.windowRect.top,
        width: prop.windowRect.width,
        height: prop.windowRect.height
      };
    }
    const base: WindowBound = {
      left: prop.windowRect.left + prop.drawableRect.left,
      top: prop.windowRect.top + prop.drawableRect.top,
      width: prop.drawableRect.width,
      height: prop.drawableRect.height
    };
    // 2026-12-31 device verification + official HarmonyOS immersive guide:
    // with setWindowLayoutFullScreen(false), ArkUI already puts the Web
    // XComponent inside the safe area. For touch SPLIT the actual surface is
    // the window minus the top window-control strip (72px here) and the
    // bottom navigation avoid area (63px here). Our engine viewport used the
    // full windowRect (1840px), which made the web page 60 CSS px taller than
    // its XComponent and clipped the file-explorer bottom controls. Feed the
    // measured safe viewport size instead of moving that height into a CSS
    // bottom inset. Floating keeps its existing geometry; only SPLIT owns this
    // non-immersive safe viewport.
    const liveStatus: number = status >= 0 ? status : this.ohsidianWindowStatusType(frameWindow);
    if (frameWindow !== undefined && !this.ohsidianInWindowForm(liveStatus) &&
      liveStatus === window.WindowStatusType.SPLIT_SCREEN) {
      const rawTop: number = this.ohsidianTopBarPx(frameWindow, prop);
      const referenceTop: number = this.ohsidianStatusBarPx > 0
        ? Math.min(rawTop, this.ohsidianStatusBarPx) : rawTop;
      const topPx: number = Math.max(0,
        referenceTop - prop.windowRect.top - prop.drawableRect.top);
      const bars: OhsidianBottomBars = this.ohsidianBottomBarPx(frameWindow, prop);
      const bottomCarvePx: number = Math.max(0,
        prop.windowRect.height - prop.drawableRect.top - prop.drawableRect.height);
      const vpBottomPx: number = prop.windowRect.top + prop.windowRect.height - bottomCarvePx;
      const primaryDisp = display.getPrimaryDisplaySync();
      const onPrimaryDisplay: boolean = prop.displayId === primaryDisp.id;
      const overhangPx: number = onPrimaryDisplay && primaryDisp.height > 0
        ? Math.max(0, vpBottomPx - primaryDisp.height) : 0;
      const bottomPx: number = Math.max(bars.systemPx, bars.indicatorPx, bars.cutoutPx,
        bottomCarvePx, overhangPx);
      base.height = Math.max(0, base.height - topPx - bottomPx);
    }
    return base;
  }

  // A status transition fires BEFORE the WMS animation settles (main Round 88),
  // and the trailing windowSizeChange is not guaranteed on this device. The
  // generic path schedules one forced re-assert 300ms later. rev254 adds a
  // bounded ladder for touch FLOATING/SPLIT placement changes (see below).
  private ohsidianScheduleViewportReconcile(frameWindow: window.Window): void {
    // The placement ladder already owns the 300ms slot while it is armed.
    // Do not double-publish or postpone its bounded deadline on every event.
    if (this.ohsidianWindowedSettleTimer !== -1) {
      return;
    }
    if (this.ohsidianReconcileTimer !== -1) {
      clearTimeout(this.ohsidianReconcileTimer);
    }
    this.ohsidianReconcileTimer = setTimeout(() => {
      this.ohsidianReconcileTimer = -1;
      this.ohsidianPushWindowSize(frameWindow, true);
      // The WMS re-enables its own bars while the transition settles: re-assert
      // the status-bar decision once the animation is over.
      this.ohsidianApplySystemBars(frameWindow);
      this.ohsidianPublishSystemMode(frameWindow);
    }, 300);
  }

  // Physical placement of a touch-presented tablet window. -1 means the
  // ordinary non-windowed touch full-screen presentation; FLOATING and
  // SPLIT_SCREEN are the two values that trigger the rev254 settle ladder.
  private ohsidianTouchWindowedPlacement(status: number): number {
    if (!this.ohsidianHasLiveWindowPlacement(status)) {
      return -1;
    }
    if (this.ohsidianInWindowForm(status)) {
      return -1;
    }
    return status;
  }

  private ohsidianCancelWindowedSettle(): void {
    if (this.ohsidianWindowedSettleTimer !== -1) {
      clearTimeout(this.ohsidianWindowedSettleTimer);
      this.ohsidianWindowedSettleTimer = -1;
    }
    // Invalidate a callback that was already queued even after clearTimeout.
    this.ohsidianWindowedSettleEpoch++;
    this.ohsidianWindowedSettleTries = 0;
    this.ohsidianWindowedSettlePrev = '';
  }

  // Stage teardown/rebuild must not inherit a placement session, its good
  // insets or a settle snapshot from the previous window instance.
  private ohsidianResetWindowedSettleState(): void {
    this.ohsidianCancelWindowedSettle();
    this.ohsidianWindowedPlacementLast = -1;
    this.ohsidianWindowedSettleRectSig = '';
    this.ohsidianStatusBarPx = 0;
    this.ohsidianOverhangMoves = 0;
    this.ohsidianWindowedGoodInsetTop = 0;
    this.ohsidianWindowedGoodInsetBottom = 0;
    this.ohsidianPublishedInsetsTop = 0;
    this.ohsidianPublishedInsetsBottom = 0;
    this.ohsidianPublishedInsetsSeen = false;
  }

  private ohsidianPublishedInsetsSnapshot(): string {
    if (!this.ohsidianPublishedInsetsSeen) {
      return '';
    }
    return this.ohsidianPublishedInsetsTop + ',' + this.ohsidianPublishedInsetsBottom;
  }

  // 8px-granularity signature of the window rectangle. Used to detect a
  // material geometry change while the placement stays FLOATING/SPLIT.
  private ohsidianWindowedRectSignature(frameWindow: window.Window): string {
    try {
      const rect: window.Rect = frameWindow.getWindowProperties().windowRect;
      return Math.floor(rect.left / 8) + ',' + Math.floor(rect.top / 8) + ',' +
        Math.floor(rect.width / 8) + ',' + Math.floor(rect.height / 8);
    } catch (signatureException) {
      return '';
    }
  }

  // Enter, leave and FLOATING<->SPLIT switches all reset the ladder. The top
  // good-value cache is tied to one placement (the forms' top bars differ).
  // Both forms share the bottom gesture strip, so FLOATING<->SPLIT carries the
  // bottom cache; entering/leaving the windowed family drops it, and a
  // fullscreen/desktop exit can never inherit a ghost padding.
  private ohsidianTrackWindowedPlacement(frameWindow: window.Window, placement: number): boolean {
    const previous: number = this.ohsidianWindowedPlacementLast;
    if (previous === placement) {
      return false;
    }
    this.ohsidianCancelWindowedSettle();
    if (this.ohsidianReconcileTimer !== -1) {
      clearTimeout(this.ohsidianReconcileTimer);
      this.ohsidianReconcileTimer = -1;
    }
    this.ohsidianWindowedPlacementLast = placement;
    // Remember the rect this placement ladder was armed for. Otherwise the
    // first trailing geometry publish after entry would mistake the new
    // placement's own rect for a drag and would re-arm the ladder a second time.
    this.ohsidianWindowedSettleRectSig = placement === -1 ? '' :
      this.ohsidianWindowedRectSignature(frameWindow);
    const enteredOrLeftFamily: boolean = previous === -1 || placement === -1;
    this.ohsidianWindowedGoodInsetTop = 0;
    if (enteredOrLeftFamily) {
      this.ohsidianWindowedGoodInsetBottom = 0;
    }
    this.ohsidianPublishedInsetsTop = 0;
    this.ohsidianPublishedInsetsBottom = 0;
    this.ohsidianPublishedInsetsSeen = false;
    // A non-windowed start has nothing to settle. Both entering and leaving a
    // windowed placement (and switching FLOATING<->SPLIT) arm the ladder.
    if (previous !== -1 || placement !== -1) {
      this.ohsidianArmWindowedSettle(frameWindow,
        WebAbility.OHSIDIAN_WINDOWED_SETTLE_FIRST_MS);
    }
    return true;
  }

  private ohsidianArmWindowedSettle(frameWindow: window.Window, delay: number): void {
    const epoch: number = this.ohsidianWindowedSettleEpoch;
    const placement: number = this.ohsidianWindowedPlacementLast;
    this.ohsidianWindowedSettleTimer = setTimeout(() => {
      this.ohsidianWindowedSettleTimer = -1;
      if (epoch !== this.ohsidianWindowedSettleEpoch ||
        placement !== this.ohsidianWindowedPlacementLast) {
        return;
      }
      this.ohsidianRunWindowedSettleStep(frameWindow, epoch, placement);
    }, delay);
  }

  private ohsidianRunWindowedSettleStep(frameWindow: window.Window, epoch: number,
    placement: number): void {
    if (epoch !== this.ohsidianWindowedSettleEpoch ||
      placement !== this.ohsidianWindowedPlacementLast) {
      return;
    }
    this.ohsidianPushWindowSize(frameWindow, true);
    this.ohsidianApplySystemBars(frameWindow);
    this.ohsidianPublishSystemMode(frameWindow);
    const snapshot: string = this.ohsidianPublishedInsetsSnapshot();
    const tries: number = this.ohsidianWindowedSettleTries + 1;
    this.ohsidianWindowedSettleTries = tries;
    // Equal stale zeros are NOT stability: a WMS transition often reports 0
    // for several hundred milliseconds. Stop early only after two equal
    // readings with at least one non-zero inset in the current regime.
    const livePlacement: number =
      this.ohsidianTouchWindowedPlacement(this.ohsidianWindowStatusType(frameWindow));
    const stable: boolean = livePlacement === placement && snapshot !== '' &&
      snapshot === this.ohsidianWindowedSettlePrev &&
      (this.ohsidianPublishedInsetsTop > 0 || this.ohsidianPublishedInsetsBottom > 0);
    LogUtil.info(TAG, '[OHSidian] windowed settle ' + tries + '/' +
      WebAbility.OHSIDIAN_WINDOWED_SETTLE_MAX_TRIES + ' placement=' + placement +
      ' insets=' + snapshot + ' stable=' + stable);
    this.ohsidianWindowedSettlePrev = snapshot;
    if (stable || tries >= WebAbility.OHSIDIAN_WINDOWED_SETTLE_MAX_TRIES) {
      return;
    }
    const nextDelay: number = tries === 1
      ? WebAbility.OHSIDIAN_WINDOWED_SETTLE_SECOND_MS - WebAbility.OHSIDIAN_WINDOWED_SETTLE_FIRST_MS
      : WebAbility.OHSIDIAN_WINDOWED_SETTLE_LAST_MS - WebAbility.OHSIDIAN_WINDOWED_SETTLE_SECOND_MS;
    this.ohsidianArmWindowedSettle(frameWindow, nextDelay);
  }

  private ohsidianIsTouchTablet(): boolean {
    if (deviceInfo.deviceType !== 'tablet') {
      return false;
    }
    const cached: boolean | undefined = this.ohsidianTouchTabletCache;
    if (cached !== undefined) {
      return cached;
    }
    return this.ohsidianRefreshTouchTablet();
  }

  // Reads the system setting and refreshes the cache. Called from the
  // window_pcmode_switch_status observer (so a PC-mode switch invalidates it)
  // and lazily on the first geometry event.
  private ohsidianRefreshTouchTablet(): boolean {
    if (deviceInfo.deviceType !== 'tablet') {
      this.ohsidianTouchTabletCache = false;
      return false;
    }
    try {
      const value: string = settings.getValueSync(this.context, 'window_pcmode_switch_status',
        'false', settings.domainName.USER_PROPERTY);
      const touch: boolean = value !== 'true';
      this.ohsidianTouchTabletCache = touch;
      return touch;
    } catch (pcModeException) {
      this.ohsidianTouchTabletCache = false;
      return false;
    }
  }

  // ---- main form predicates (freeWindowForm / inWindowForm) ---------------
  // PC mode is a tablet whose pcmode switch reads 'true'.
  private ohsidianPcMode(): boolean {
    return deviceInfo.deviceType === 'tablet' && !this.ohsidianIsTouchTablet();
  }

  private ohsidianPcModeOffWithinMs(ms: number): boolean {
    return this.ohsidianPcModeOffAt > 0 &&
      Date.now() - this.ohsidianPcModeOffAt < ms;
  }

  // Phone-only legacy classification. On a tablet an isolated
  // FLOATING/SPLIT_SCREEN status does NOT select desktop presentation: I6 keeps
  // ordinary-tablet rendering in touch mode and lets only PC mode, 2in1 or the
  // free-window flag select window-family layout.
  private ohsidianStatusIsFreeWindow(status: number): boolean {
    if (deviceInfo.deviceType !== 'phone') {
      return false;
    }
    return status === window.WindowStatusType.FLOATING ||
      status === window.WindowStatusType.SPLIT_SCREEN;
  }

  // Physical system placement of an ordinary touch-presented tablet window.
  // It controls geometry/layout-insets only, never the touch-vs-desktop form.
  private ohsidianHasLiveWindowPlacement(status: number): boolean {
    return deviceInfo.deviceType === 'tablet' &&
      (status === window.WindowStatusType.FLOATING ||
        status === window.WindowStatusType.SPLIT_SCREEN);
  }

  private ohsidianWindowStatusType(winObj: window.Window | undefined): number {
    const target: window.Window | undefined = winObj === undefined ? this.ohsidianWindow : winObj;
    if (target === undefined) {
      return -1;
    }
    try {
      return target.getWindowStatus() as number;
    } catch (statusException) {
      return -1;
    }
  }

  // main inWindowForm(): every geometry/decor decision gates on this - PC mode
  // OR a live free window. Its complement is the touch regime.
  // With an explicit status (an event value, or -1 for "read live") the answer
  // is PURE - no getWindowStatus() call - so a mid-transition window is judged
  // by the event, not by the animation (main invariant I2).
  // Raw (un-debounced) window-form predicate.
  private ohsidianWindowFormWanted(winObj: window.Window | undefined, status: number): boolean {
    if (this.ohsidianPcMode() || deviceInfo.deviceType === '2in1') {
      return true;
    }
    // 自由多窗: stays true while the window inside it is maximized/fullscreen,
    // so "fullscreen in window mode" keeps the window-mode layout.
    if (this.ohsidianInFreeWindowMode(winObj)) {
      return true;
    }
    const st: number = status >= 0 ? status : this.ohsidianWindowStatusType(winObj);
    return this.ohsidianStatusIsFreeWindow(st);
  }

  // Settled predicate used by every geometry/decor decision.
  private ohsidianInWindowForm(status: number = -1): boolean {
    // A live FLOATING/SPLIT window is a window-form window by definition; this
    // keeps the viewport/clamp decisions correct even while the form state is
    // still settling (or when a flag lags a transition).
    const st: number = status >= 0 ? status : this.ohsidianWindowStatusType(this.ohsidianWindow);
    if (this.ohsidianStatusIsFreeWindow(st)) {
      return true;
    }
    return this.ohsidianWindowFormStable;
  }

  // Updates the settled form. Entering window mode is immediate; leaving it
  // waits 400ms so a multi-step transition cannot flip the publication back and
  // forth. The delayed flip re-runs the apply for the touch layout.
  private ohsidianSettleWindowForm(win: window.Window, status: number): boolean {
    const want: boolean = this.ohsidianWindowFormWanted(win, status);
    if (want) {
      if (this.ohsidianFormSettleTimer !== -1) {
        clearTimeout(this.ohsidianFormSettleTimer);
        this.ohsidianFormSettleTimer = -1;
      }
      this.ohsidianWindowFormStable = true;
      return true;
    }
    if (!this.ohsidianWindowFormStable) {
      return false;
    }
    if (this.ohsidianFormSettleTimer === -1) {
      this.ohsidianFormSettleTimer = setTimeout(() => {
        this.ohsidianFormSettleTimer = -1;
        this.ohsidianWindowFormStable = false;
        this.ohsidianFastPollUntil = Date.now() + 2000;
        LogUtil.info(TAG, '[OHSidian] window form settled: touch regime');
        const w: window.Window | undefined = this.ohsidianWindow;
        if (w !== undefined) {
          this.ohsidianLayoutFullscreenApplied = undefined;
          this.ohsidianDecorApplied = undefined;
          this.ohsidianCaptionApplied = false;
          this.ohsidianDecorVisibleLast = undefined;
          this.ohsidianApplyWindowMode(w);
          this.ohsidianScheduleViewportReconcile(w);
        }
      }, 200);
    }
    return true;
  }

  private ohsidianWindowFullscreenShape(status: number): boolean {
    return status === window.WindowStatusType.FULL_SCREEN ||
      status === window.WindowStatusType.MAXIMIZE;
  }

  // Pure read of the event-maintained cache. The cache is written ONLY by the
  // boot read, the freeWindowModeChange event and the poll comparison - never by
  // a live query: the WMS updates its own flag slightly AFTER firing the event,
  // so re-reading here returned false right after "entered 自由多窗" and the
  // form snapped back to touch (viewport pushed as windowRect -> content
  // shifted, the window looked like it did not fill).
  private ohsidianInFreeWindowMode(winObj?: window.Window): boolean {
    return this.ohsidianFreeWindowModeCache;
  }

  private ohsidianQueryFreeWindowMode(winObj?: window.Window): boolean | undefined {
    const target: window.Window | undefined = winObj === undefined ? this.ohsidianWindow : winObj;
    if (target === undefined || deviceInfo.sdkApiVersion < 22) {
      return undefined;
    }
    try {
      return target.isInFreeWindowMode();
    } catch (freeModeException) {
      return undefined;
    }
  }

  // Feeds the shape machine exactly once per distinct status value. The event
  // path feeds it directly; poll/geometry/boot paths come here.
  private ohsidianFeedShapeStatus(status: number): void {
    if (status < 0 || status === this.ohsidianShapeFedStatus) {
      return;
    }
    this.ohsidianShapeFedStatus = status;
    const result = this.ohsidianShape.onStatus(WindowShapeMachine.fromWindowStatus(status));
    if (result.shapeChanged || result.correctTouchFullscreen) {
      LogUtil.info(TAG, '[OHSidian] window shape ' + result.previous + ' -> ' + result.current +
        ' (' + result.note + '), ' + this.ohsidianShape.snapshot());
    }
  }

  private ohsidianDensityPixels(): number {
    try {
      const d: number = display.getDefaultDisplaySync().densityPixels;
      return d > 0 ? d : 0;
    } catch (densityException) {
      return 0;
    }
  }

  // Audit R-01/R-02/R-03: a form flip, a density flip or a material window
  // change invalidates the whole calibration group (factors, latched rect,
  // handled-report signature) and re-arms the loop after a short settle window.
  // The settle window is mandatory: the renderer report on disk right after the
  // change still describes the OLD geometry, and deriving a factor from it is
  // what pushed a 3293px viewport into a 2800px window on the way out of 自由多窗.
  // The signature and the rects are part of the same state - leaving the
  // signature set made the SECOND round trip look like "already handled" and
  // froze the 18% overshoot permanently (audit R-02).
  private ohsidianResetCalibration(reason: string): void {
    this.ohsidianViewportScaleW = 1;
    this.ohsidianViewportScaleH = 1;
    this.ohsidianCalibratedRectW = 0;
    this.ohsidianCalibratedRectH = 0;
    this.ohsidianCalibReportSig = '';
    this.ohsidianCalibDeferUntil = Date.now() + 400;
    LogUtil.info(TAG, '[OHSidian] viewport calibration re-armed: ' + reason);
  }

  // Detects a display-density change (自由多窗 enters/leaves) and, once the
  // system value has settled, re-feeds the engine: the device mode push makes
  // it re-latch its window scale, the display-change notification makes it
  // re-query the display info, and the forced viewport push re-asserts the
  // window rect against the new scale.
  private ohsidianCheckDensity(win: window.Window): void {
    const density: number = this.ohsidianDensityPixels();
    if (density <= 0 || density === this.ohsidianLastDensity) {
      return;
    }
    const first: boolean = this.ohsidianLastDensity === 0;
    this.ohsidianLastDensity = density;
    if (first) {
      this.ohsidianNormalDensity = density;
      return;
    }
    // Audit R-07: keep one remembered value per REGIME instead of a max-ever
    // latch. The free-window tier is "the minimum tier" (this device 1.9125 for
    // a 2.25 display), and a DPI the user changed inside 自由多窗 is kept by the
    // system on exit - so the fixed 90%-of-normal drop test alone can miss the
    // next entry. An exact tier match is the second signal.
    const nearFreeTier: boolean = this.ohsidianFreeDensity > 0 &&
      Math.abs(density - this.ohsidianFreeDensity) < 0.02;
    const freeByDensity: boolean = this.ohsidianNormalDensity > 0 &&
      (density < this.ohsidianNormalDensity * 0.9 || nearFreeTier);
    if (freeByDensity) {
      this.ohsidianFreeDensity = density;
    } else {
      this.ohsidianNormalDensity = density;
    }
    // Density fallback for the form: a drop means 自由多窗 opened. A rise means
    // it closed, and that direction is left to the API/event so the two signals
    // cannot fight each other.
    if (freeByDensity && !this.ohsidianFreeWindowModeCache) {
      this.ohsidianFreeWindowModeCache = true;
      WindowShapeMachine.setFreeWindowMode(true);
      LogUtil.info(TAG, '[OHSidian] free window mode (density fallback): true');
      this.ohsidianFastPollUntil = Date.now() + 2000;
      this.ohsidianApplyWindowMode(win);
    }
    // A density change invalidates the latched calibration (§5.7).
    this.ohsidianResetCalibration('density ' + density);
    LogUtil.info(TAG, '[OHSidian] display density changed: ' + density +
      ', re-feeding the engine');
    if (this.ohsidianDensityTimer !== -1) {
      clearTimeout(this.ohsidianDensityTimer);
    }
    this.ohsidianDensityTimer = setTimeout(() => {
      this.ohsidianDensityTimer = -1;
      try {
        const settled: number = this.ohsidianDensityPixels();
        const context: Context = getContext(this) as Context;
        Inject.get(DeviceInfoAdapter).refreshEngineDeviceMode(context);
        this.nativeContext.OnDisplayChangeCallback('change', display.getPrimaryDisplaySync().id);
        this.ohsidianPushWindowSize(win, true);
        LogUtil.info(TAG, '[OHSidian] density reconciled: settled=' + settled +
          ', window=' + win.getWindowProperties().windowRect.width + 'x' +
          win.getWindowProperties().windowRect.height);
      } catch (reconcileException) {
        LogUtil.warn(TAG, 'density reconcile failed: ' + JSON.stringify(reconcileException));
      }
    }, 250);
  }

  // Round-8: ohsidian-ui-prefs.json is written by the renderer settings page.
  // A change must not wait for the next launch: reset the decor/status-bar
  // latches and re-apply the window mode once the file moves.
  // Reads the renderer's reported viewport and derives the calibration factors.
  // The renderer owns ohsidian-viewport.json (its own file: sharing the mode
  // file made the two read-modify-write cycles clobber each other's fields,
  // audit §5.6).
  private ohsidianViewportReportPath(): string {
    return this.context.getApplicationContext().filesDir + "/ohsidian-viewport.json";
  }

  private ohsidianCalibrateViewport(win: window.Window): void {
    try {
      // The on-screen keyboard shrinks innerHeight without changing the window:
      // calibrating during that window would inflate the height factor (§5.5).
      if (this.ohsidianKeyboardCss > 0) {
        return;
      }
      // 2026-12-31 FIX-G: never learn in touch-windowed placement. The MatePad
      // Air log proves the engine ignores viewport pushes there (the renderer
      // echoes the causal seq but keeps its whole-window layout), so the
      // bound-vs-rendered ratio is not a density error; learning it latched
      // meaningless 0.854/0.941 factors. Free-window/window-form calibration
      // (ohsidianInWindowForm) is untouched: touch-windowed placement is -1 for
      // those forms.
      if (this.ohsidianTouchWindowedPlacement(this.ohsidianWindowStatusType(win)) !== -1) {
        return;
      }
      const p: string = this.ohsidianViewportReportPath();
      if (!fileIo.accessSync(p)) {
        return;
      }
      // Audit A-08: BOM-tolerant like the prefs reader. A BOM used to make
      // JSON.parse throw into the silent catch below, disabling calibration
      // with NO log at all.
      const vp = JSON.parse(fileIo.readTextSync(p).replace(/^\uFEFF/, '')) as Record<string, Object>;
      if (vp === undefined || vp === null) {
        return;
      }
      const cw: number = vp['w'] as number;
      const ch: number = vp['h'] as number;
      const dpr: number = vp['dpr'] as number;
      if (!(cw > 0) || !(ch > 0) || !(dpr > 0)) {
        return;
      }
      // Audit R-03: after a form/density/rect change the report on disk still
      // describes the previous geometry. Do not learn from it - the push that
      // followed the change has not been measured yet.
      if (Date.now() < this.ohsidianCalibDeferUntil) {
        return;
      }
      // Spec v2.0 D-6 / Round-21: the report must prove it has seen THIS stage's
      // latest push. The report is a SHARED file, so id alone is not enough:
      // id+nonce+seq is the causal tuple (the nonce also rejects a previous
      // stage's report whose seq happens to coincide after the reset). The old
      // timestamp fallback is gone - a report without the tuple cannot be
      // attributed, and "ts is newer than the last push" let a B-02 ambiguous
      // (anonymous) report be learned by whichever window last pushed. Refusing
      // is the safe direction: calibration waits for a report that carries the
      // causal fields (the current renderer always echoes them when its own
      // entry is trustworthy).
      const reportId: string = vp['pushId'] as string;
      if (reportId !== this.xcomponentId) {
        return;
      }
      const reportNonce: string = vp['pushNonce'] as string;
      const reportSeq: number = vp['pushSeq'] as number;
      if (this.ohsidianPushSeq <= 0 || this.ohsidianPushNonce === '' ||
        !(reportSeq > 0) || reportSeq !== this.ohsidianPushSeq ||
        reportNonce !== this.ohsidianPushNonce) {
        return;
      }
      const renderedW: number = cw * dpr;
      const renderedH: number = ch * dpr;
      if (renderedW < 1 || renderedH < 1) {
        return;
      }
      // Numerator = what we actually PUSH (drawableRect based), not windowRect:
      // the caption strip is not part of the web viewport (§5.4).
      const bound = this.ohsidianComputeViewportBound(win.getWindowProperties(), -1, win);
      if (!(bound.width > 0) || !(bound.height > 0)) {
        return;
      }
      // A material window change invalidates the latched coefficient AND the
      // handled-report signature: the report we just read was measured against
      // the old rect, so this round only re-arms - the next fresh measurement
      // does the learning. (Audit R-01: the old order checked the signature
      // first, so "the window changed, the report did not" - which is exactly
      // what an ignored compensating push looks like - returned forever.)
      const rectChanged: boolean = Math.abs(bound.width - this.ohsidianCalibratedRectW) > 8 ||
        Math.abs(bound.height - this.ohsidianCalibratedRectH) > 8;
      if (rectChanged) {
        this.ohsidianResetCalibration('window rect ' + this.ohsidianCalibratedRectW + 'x' +
          this.ohsidianCalibratedRectH + ' -> ' + bound.width + 'x' + bound.height);
        this.ohsidianCalibratedRectW = bound.width;
        this.ohsidianCalibratedRectH = bound.height;
        return;
      }
      // Only learn from a NEW measurement: if the renderer still reports the
      // size it had before our last push, the engine ignored that push and
      // adjusting again would compound the error.
      const reportSig: string = cw + 'x' + ch + 'x' + dpr.toFixed(4);
      if (reportSig === this.ohsidianCalibReportSig) {
        return;
      }
      // MULTIPLICATIVE update: rendered = pushed * dpr / engineScale, so
      // s_next = s_now * (bound / rendered). Once converged rendered == bound and
      // the factor stops moving - no clearing, no oscillation (audit §5.2). A
      // "ratio ~ 1 means we can drop the factor" rule was exactly the bug: after
      // a compensating push the renderer's viewport IS 1:1 with the window.
      const ratioW: number = Math.max(0.7, Math.min(1.4, bound.width / renderedW));
      const ratioH: number = Math.max(0.7, Math.min(1.4, bound.height / renderedH));
      let scaleW: number = Math.max(0.5, Math.min(2, this.ohsidianViewportScaleW * ratioW));
      let scaleH: number = Math.max(0.5, Math.min(2, this.ohsidianViewportScaleH * ratioH));
      if (Math.abs(ratioW - 1) <= 0.01) {
        scaleW = this.ohsidianViewportScaleW;
      }
      if (Math.abs(ratioH - 1) <= 0.01) {
        scaleH = this.ohsidianViewportScaleH;
      }
      if (Math.abs(ratioW - 1) <= 0.01 && Math.abs(ratioH - 1) <= 0.01) {
        // N-01: convergence is a decision too - record the report it was
        // based on, or the next round trip falls through as 'unhandled'.
        this.ohsidianCalibReportSig = reportSig;
        return;
      }
      if (Math.abs(scaleW - this.ohsidianViewportScaleW) > 0.01 ||
        Math.abs(scaleH - this.ohsidianViewportScaleH) > 0.01) {
        this.ohsidianViewportScaleW = scaleW;
        this.ohsidianViewportScaleH = scaleH;
        this.ohsidianCalibReportSig = reportSig;
        LogUtil.info(TAG, '[OHSidian] viewport calibration: bound=' + bound.width + 'x' +
          bound.height + ' rendered=' + Math.round(renderedW) + 'x' + Math.round(renderedH) +
          ' -> ' + scaleW.toFixed(3) + '/' + scaleH.toFixed(3));
        this.ohsidianPushWindowSize(win, true);
      }
    } catch (calibrateException) {
      // Audit A-08: never silent - a read/parse failure here disables the
      // calibration loop entirely. Throttled to one line per 10s.
      const errNow: number = Date.now();
      if (errNow - this.ohsidianCalibErrorAt > 10000) {
        this.ohsidianCalibErrorAt = errNow;
        LogUtil.warn(TAG, 'viewport calibration skipped (viewport report unreadable): ' +
          JSON.stringify(calibrateException));
      }
    }
  }

  private ohsidianCheckUiPrefs(win: window.Window): void {
    try {
      // Audit R-09: BOM-tolerant read (see ohsidianReadPrefsJson). The mtime
      // fast-path was blind in two ways - the FIRST call only recorded the
      // stamp (so a frameStyle the renderer wrote before the first poll never
      // applied: "打开还有系统边框，全屏再缩小又没了"), and stat.mtime is
      // second-precision. Compare the values that matter instead.
      const cfg = this.ohsidianReadPrefsJson();
      if (cfg === undefined) {
        return;
      }
      const style: string = cfg['frameStyle'] === undefined ? '' : cfg['frameStyle'] as string;
      const key: string = style + '|' + (cfg['keepSystemTitleButtons'] === true) + '|' +
        (cfg['hideSystemBar'] === true);
      if (key === this.ohsidianAppliedPrefsKey) {
        return;
      }
      this.ohsidianAppliedPrefsKey = key;
      LogUtil.info(TAG, '[OHSidian] ui-prefs changed, re-applying the window mode');
      this.ohsidianDecorApplied = undefined;
      this.ohsidianBarsReassertAt = 0;
      this.ohsidianSystemBarColorApplied = '';
      this.ohsidianCaptionApplied = false;
      this.ohsidianDecorVisibleLast = undefined;
      this.ohsidianApplyWindowMode(win);
      this.ohsidianSchedulePublishMode(win);
    } catch (prefsException) {
      // The file is being renamed: retry on the next tick.
    }
  }

  // Resolve the active vault's Electron window-state file next to obsidian.json
  // (<filesDir>/<vaultId>.json, CSS/DIP bounds). Empty when unavailable.
  private ohsidianWindowStateForActiveVault(): string {
    try {
      const filesDir: string = this.context.getApplicationContext().filesDir;
      const regPath: string = filesDir + '/obsidian.json';
      const reg = this.ohsidianReadJsonFile(regPath);
      if (reg === undefined) {
        return '';
      }
      const vaults = reg['vaults'] as Record<string, OhsidianVaultRecord> | undefined;
      if (vaults === undefined || vaults === null) {
        return '';
      }
      let active: string = '';
      const keys: string[] = Object.keys(vaults);
      for (let i = 0; i < keys.length; i++) {
        const v = vaults[keys[i]];
        if (v !== undefined && v !== null && v.open === true) {
          active = keys[i];
          break;
        }
      }
      if (active.length === 0) {
        return '';
      }
      const statePath: string = filesDir + '/' + active + '.json';
      return fileIo.accessSync(statePath) ? statePath : '';
    } catch (stateException) {
      return '';
    }
  }

  private ohsidianCaptureWindowState(): void {
    if (this.xcomponentId !== ConfigData.DEFAULT_WINDOW_ID) {
      return;
    }
    const statePath: string = this.ohsidianWindowStateForActiveVault();
    if (statePath.length === 0) {
      return;
    }
    const state = this.ohsidianReadJsonFile(statePath);
    if (state === undefined) {
      return;
    }
    const rawX = state['x'];
    const rawY = state['y'];
    const rawW = state['width'];
    const rawH = state['height'];
    if (typeof rawX !== 'number' || typeof rawY !== 'number' ||
      typeof rawW !== 'number' || typeof rawH !== 'number') {
      return;
    }
    const x: number = rawX as number;
    const y: number = rawY as number;
    const width: number = rawW as number;
    const height: number = rawH as number;
    if (!Number.isFinite(x) || !Number.isFinite(y) ||
      !Number.isFinite(width) || !Number.isFinite(height) ||
      !(width > 0) || !(height > 0)) {
      return;
    }
    let effectiveX: number = x;
    let effectiveY: number = y;
    let effectiveW: number = width;
    let effectiveH: number = height;
    const mode = this.ohsidianPreviousModeBounds;
    if (mode !== undefined &&
      Math.abs(mode.left - x) <= 6 && Math.abs(mode.top - y) <= 6 &&
      Math.abs(mode.width - width) <= 6 && Math.abs(mode.height - height) <= 6) {
      // The engine's DIP save rounds x/y down and w/h up. The mode entry was
      // derived from the live windowRect/density, so it is the drift-free
      // version of the same geometry.
      state['x'] = mode.left;
      state['y'] = mode.top;
      state['width'] = mode.width;
      state['height'] = mode.height;
      effectiveX = mode.left;
      effectiveY = mode.top;
      effectiveW = mode.width;
      effectiveH = mode.height;
      LogUtil.info(TAG, '[OHSidian] saved window state refined by mode entry');
    }
    this.ohsidianRestoreRecord = state;
    this.ohsidianRestoreStatePath = statePath;
    LogUtil.info(TAG, '[OHSidian] saved window state: ' + Math.round(effectiveX) + ',' +
      Math.round(effectiveY) + ' ' + Math.round(effectiveW) + 'x' + Math.round(effectiveH) +
      ' dip, maximized=' +
      (state['isMaximized'] === true));
  }

  private ohsidianCapturePreviousModeBounds(): void {
    if (this.xcomponentId !== ConfigData.DEFAULT_WINDOW_ID) {
      return;
    }
    try {
      const cfg = this.ohsidianReadJsonFile(this.ohsidianModePath());
      if (cfg === undefined) {
        return;
      }
      const winsRaw = cfg['windows'];
      if (winsRaw !== undefined && winsRaw !== null) {
        const wins = winsRaw as Record<string, Object>;
        // A force-stopped process still has its windows[id] entry; it is the
        // freshest geometry. A graceful close removed it, so fall through to
        // the top-level copy taken by ohsidianRemoveWindowEntry().
        const live = this.ohsidianBoundsFromModeRow(wins[this.xcomponentId]);
        if (live !== undefined) {
          this.ohsidianPreviousModeBounds = live;
          return;
        }
      }
      const saved = this.ohsidianBoundsFromModeRow(cfg['lastPrimaryWindow']);
      if (saved !== undefined) {
        this.ohsidianPreviousModeBounds = saved;
      }
    } catch (modeException) {
      this.ohsidianPreviousModeBounds = undefined;
    }
  }

  private ohsidianBoundsFromModeRow(rowRaw: Object | undefined): WindowBound | undefined {
    if (rowRaw === undefined || rowRaw === null) {
      return undefined;
    }
    const row = rowRaw as Record<string, Object>;
    const rawL = row['l'];
    const rawT = row['t'];
    const rawW = row['w'];
    const rawH = row['h'];
    if (typeof rawL !== 'number' || typeof rawT !== 'number' ||
      typeof rawW !== 'number' || typeof rawH !== 'number') {
      return undefined;
    }
    const l: number = rawL as number;
    const t: number = rawT as number;
    const w: number = rawW as number;
    const h: number = rawH as number;
    if (!Number.isFinite(l) || !Number.isFinite(t) ||
      !Number.isFinite(w) || !Number.isFinite(h) || !(w > 0) || !(h > 0)) {
      return undefined;
    }
    return { left: l, top: t, width: w, height: h };
  }

  private ohsidianScheduleWindowStateRestore(winObj: window.Window): void {
    if (this.ohsidianRestoreRecord === undefined) {
      return;
    }
    if (this.ohsidianRestoreTimer !== -1) {
      clearTimeout(this.ohsidianRestoreTimer);
    }
    this.ohsidianRestoreTimer = setTimeout(() => {
      this.ohsidianRestoreTimer = -1;
      this.ohsidianApplySavedWindowState(winObj);
    }, 500);
  }

  private ohsidianApplySavedWindowState(winObj: window.Window): void {
    const state = this.ohsidianRestoreRecord;
    if (state === undefined) {
      return;
    }
    try {
      if (state['isMaximized'] === true) {
        LogUtil.info(TAG, '[OHSidian] window state restore skipped: saved maximized');
        this.ohsidianRestoreRecord = undefined;
        return;
      }
      const status: number = this.ohsidianWindowStatusType(winObj);
      if (!this.ohsidianInWindowForm(status)) {
        LogUtil.info(TAG, '[OHSidian] window state restore skipped: touch form factor');
        this.ohsidianRestoreRecord = undefined;
        return;
      }
      if (status !== window.WindowStatusType.FLOATING &&
        status !== window.WindowStatusType.SPLIT_SCREEN) {
        LogUtil.info(TAG, '[OHSidian] window state restore skipped: status=' + status);
        this.ohsidianRestoreRecord = undefined;
        return;
      }
      const savedX: number = state['x'] as number;
      const savedY: number = state['y'] as number;
      const savedW: number = state['width'] as number;
      const savedH: number = state['height'] as number;
      const disp = display.getDefaultDisplaySync();
      const density: number = disp.densityPixels > 0 ? disp.densityPixels : 1;
      const targetW: number = Math.max(1,
        Math.min(Math.round(savedW * density), Math.round(disp.width)));
      const targetH: number = Math.max(1,
        Math.min(Math.round(savedH * density), Math.round(disp.height)));
      const targetL: number = Math.max(0,
        Math.min(Math.round(savedX * density), Math.max(0, Math.round(disp.width) - targetW)));
      const targetT: number = Math.max(0,
        Math.min(Math.round(savedY * density), Math.max(0, Math.round(disp.height) - targetH)));
      const current = winObj.getWindowProperties().windowRect;
      if (Math.abs(current.left - targetL) <= 8 && Math.abs(current.top - targetT) <= 8 &&
        Math.abs(current.width - targetW) <= 8 && Math.abs(current.height - targetH) <= 8) {
        LogUtil.info(TAG, '[OHSidian] window state restore already matched: ' +
          targetL + ',' + targetT + ' ' + targetW + 'x' + targetH);
        this.ohsidianRestoreRecord = undefined;
        return;
      }
      // A sub-8px size mismatch is the engine's DIP rounding, not a user
      // resize; resize would add it back on every launch. Only move.
      const sizeChanged: boolean = Math.abs(current.width - targetW) > 8 ||
        Math.abs(current.height - targetH) > 8;
      const move = sizeChanged ?
        winObj.resize(targetW, targetH).then(() => winObj.moveWindowTo(targetL, targetT)) :
        winObj.moveWindowTo(targetL, targetT);
      move.then(() => {
        LogUtil.info(TAG, '[OHSidian] window state restored: ' +
          Math.round(savedX) + ',' + Math.round(savedY) + ' ' +
          Math.round(savedW) + 'x' + Math.round(savedH) + ' dip -> ' +
          targetL + ',' + targetT + ' ' + targetW + 'x' + targetH + ' px');
        this.ohsidianRestoreRecord = undefined;
        this.ohsidianSyncWindowStateFromWindow(winObj, this.ohsidianRestoreStatePath);
        this.ohsidianPushWindowSize(winObj, true);
        this.ohsidianSchedulePublishMode(winObj, 150);
      }).catch((restoreError: BusinessError) => {
        LogUtil.warn(TAG, 'window state restore failed: ' + JSON.stringify(restoreError));
      });
    } catch (restoreException) {
      LogUtil.warn(TAG, 'window state restore threw: ' + JSON.stringify(restoreException));
    }
  }

  private ohsidianSyncWindowStateFromWindow(winObj: window.Window, statePath: string): void {
    if (statePath.length === 0) {
      return;
    }
    try {
      const state = this.ohsidianReadJsonFile(statePath);
      if (state === undefined) {
        return;
      }
      const disp = display.getDefaultDisplaySync();
      const density: number = disp.densityPixels > 0 ? disp.densityPixels : 1;
      const rect = winObj.getWindowProperties().windowRect;
      state['x'] = Math.round(rect.left / density);
      state['y'] = Math.round(rect.top / density);
      state['width'] = Math.round(rect.width / density);
      state['height'] = Math.round(rect.height / density);
      state['isMaximized'] = false;
      this.ohsidianWriteModeFile(statePath, state);
    } catch (syncException) {
      LogUtil.warn(TAG, 'window state sync failed: ' + JSON.stringify(syncException));
    }
  }

  // main 2.3.0 BUG-003: the engine sizes its BrowserWindow from
  // <filesDir>/<vaultId>.json (CSS/DIP bounds). A remembered free-window rect
  // makes a touch-fullscreen launch create a small surface in the corner - the
  // "content does not fill the screen" shape. Rewrite it to the display size
  // before loadContent starts the engine.
  private ohsidianRepairTouchWindowState(winObj: window.Window): void {
    if (deviceInfo.deviceType !== 'tablet' || !this.ohsidianIsTouchTablet() ||
      this.ohsidianInFreeWindowMode(winObj)) {
      return;
    }
    try {
      const filesDir: string = this.context.getApplicationContext().filesDir;
      const regPath: string = filesDir + '/obsidian.json';
      if (!fileIo.accessSync(regPath)) {
        return;
      }
      const reg = JSON.parse(fileIo.readTextSync(regPath).replace(/^\uFEFF/, '')) as Record<string, Object>;
      const vaults = reg['vaults'] as Record<string, OhsidianVaultRecord> | undefined;
      if (vaults === undefined || vaults === null) {
        return;
      }
      let active: string = '';
      const keys: string[] = Object.keys(vaults);
      for (let i = 0; i < keys.length; i++) {
        const v = vaults[keys[i]];
        if (v !== undefined && v !== null && v.open === true) {
          active = keys[i];
          break;
        }
      }
      if (active.length === 0) {
        return;
      }
      const statePath: string = filesDir + '/' + active + '.json';
      if (!fileIo.accessSync(statePath)) {
        return;
      }
      const state = JSON.parse(fileIo.readTextSync(statePath).replace(/^\uFEFF/, '')) as OhsidianWindowStateRecord;
      const disp = display.getDefaultDisplaySync();
      // Engine bounds are CSS/DIP; writing physical px made the renderer lay
      // out a 2800 CSS-px page on a 2.25x tablet (whole UI doubled + clipped).
      const dpr: number = disp.densityPixels > 0 ? disp.densityPixels : 1;
      const dipW: number = Math.round(disp.width / dpr);
      const dipH: number = Math.round(disp.height / dpr);
      const w: number = state.width !== undefined ? state.width : 0;
      const h: number = state.height !== undefined ? state.height : 0;
      if (w === dipW && h === dipH && state.isMaximized === true) {
        return;
      }
      const out: Record<string, Object> = {};
      out['x'] = 0;
      out['y'] = 0;
      out['width'] = dipW;
      out['height'] = dipH;
      out['isMaximized'] = true;
      out['devTools'] = state.devTools === true;
      out['zoom'] = state.zoom !== undefined ? state.zoom : 0;
      this.ohsidianWriteModeFile(statePath, out);
      LogUtil.info(TAG, '[OHSidian] touch window state repaired: ' + w + 'x' + h + ' -> ' +
        dipW + 'x' + dipH + ' dip (vault ' + active + ')');
    } catch (repairException) {
      LogUtil.warn(TAG, 'touch window state repair failed: ' + JSON.stringify(repairException));
    }
  }

  // 2026-12-31 FIX-F: a restored touch FLOATING window can come back partly
  // outside the display (MatePad Air log: 1983,242 954x1696 on 2800x1840, i.e.
  // 137px right + 98px bottom off-screen). Bottom overhang has a CSS channel
  // (FIX-B), the right edge has none, so the window itself must be moved back.
  // This runs ONLY when the placement enters FLOATING (or the first boot
  // geometry callback that establishes FLOATING): geometry events never call
  // it, so dragging stays untouched. 24px threshold ignores rounding/shadows;
  // at most two moves per ability stage, failures only log.
  private ohsidianMoveFloatingOnScreen(winObj: window.Window): void {
    try {
      const prop = winObj.getWindowProperties();
      const rect: window.Rect = prop.windowRect;
      const disp = display.getPrimaryDisplaySync();
      // 2026-12-31 audit F-2: a window on an external display may legitimately
      // sit outside the primary display. Moving it to the primary display's
      // bounds would drag it back to the tablet/PC screen. Only primary-display
      // windows are restored by this entry path.
      if (prop.displayId !== disp.id) {
        return;
      }
      if (!(disp.width > 0) || !(disp.height > 0) || !(rect.width > 0) || !(rect.height > 0)) {
        return;
      }
      const overL: number = Math.max(0, -rect.left);
      const overT: number = Math.max(0, -rect.top);
      const overR: number = Math.max(0, rect.left + rect.width - disp.width);
      const overB: number = Math.max(0, rect.top + rect.height - disp.height);
      const worst: number = Math.max(overL, overT, overR, overB);
      if (worst <= 24 || this.ohsidianOverhangMoves >= 2) {
        return;
      }
      const clampedLeft: number = Math.min(Math.max(rect.left, 0),
        Math.max(0, disp.width - rect.width));
      const clampedTop: number = Math.min(Math.max(rect.top, 0),
        Math.max(0, disp.height - rect.height));
      if (clampedLeft === rect.left && clampedTop === rect.top) {
        // Larger than the display: moving cannot bring the far edge on-screen.
        // Never resize the user's floating window from this entry path.
        return;
      }
      this.ohsidianOverhangMoves++;
      LogUtil.info(TAG, '[OHSidian] floating window moved on-screen: ' +
        rect.left + ',' + rect.top + ' -> ' + clampedLeft + ',' + clampedTop +
        ' (overhang ' + worst + 'px)');
      winObj.moveWindowTo(clampedLeft, clampedTop)
        .then(() => {
          this.ohsidianPushWindowSize(winObj, true);
        })
        .catch((moveError: BusinessError) => {
          LogUtil.warn(TAG, 'floating window on-screen move failed: ' + JSON.stringify(moveError));
        });
    } catch (moveException) {
      LogUtil.warn(TAG, 'floating window on-screen move threw: ' + JSON.stringify(moveException));
    }
  }

  // main 2.3.0: converting a fullscreen window into a free window can push the
  // bottom/right edge beyond the display ("bottom of the window is not visible").
  // Only a FLOATING/SPLIT window on the PRIMARY display is corrected: a window on
  // an external monitor legitimately sits outside the primary display, and
  // clamping it there dragged it back to the tablet/PC screen on every event.
  private ohsidianClampWindowToWorkArea(winObj: window.Window, status: number = -1): void {
    // 2026-12-31 FIX-F + split entry evidence: touch FLOATING is owned by the
    // entry-only mover above, and touch SPLIT is owned by WMS's split
    // animation/layout. The MatePad Air WMS reports its one-step entry at
    // (-1265,0,1391,1840) before the second app is paired; the old clamp
    // called moveWindowTo(0,0) on that transient frame. WMS accepted the
    // request, but app-side windowRect stayed at -1265 and the pane was still
    // a ~126px visible sliver four seconds later. Once the second app paired,
    // WMS itself moved the split window to 0. Never move either touch placement.
    // Window-form/free windows keep this general clamp.
    const touchPlacement: number = this.ohsidianTouchWindowedPlacement(status);
    if (touchPlacement === window.WindowStatusType.FLOATING ||
      touchPlacement === window.WindowStatusType.SPLIT_SCREEN) {
      return;
    }
    // Ordinary-tablet FLOATING/SPLIT is still touch presentation
    // (inWindowForm=false) but is a real window placement. Admit either form so
    // the live placement branch in ohsidianApplyWindowMode reaches the status
    // checks below instead of returning here as a no-op.
    if (!this.ohsidianInWindowForm(status) && !this.ohsidianHasLiveWindowPlacement(status)) {
      return;
    }
    try {
      const prop = winObj.getWindowProperties();
      const st: number = winObj.getWindowStatus() as number;
      if (st !== window.WindowStatusType.FLOATING && st !== window.WindowStatusType.SPLIT_SCREEN) {
        return;
      }
      const primaryId: number = display.getPrimaryDisplaySync().id;
      if (prop.displayId !== primaryId) {
        return;
      }
      // Use the same display that passed the primary-display gate above; the
      // default display may differ from the primary one on multi-display PCs.
      const disp = display.getPrimaryDisplaySync();
      if (!(disp.width > 0) || !(disp.height > 0)) {
        return;
      }
      const rect = prop.windowRect;
      // Keep the remembered size: an off-screen edge must be translated back
      // into the display, not turned into an 80%-centered window. The old
      // behavior overwrote the engine's remembered geometry on every event and
      // made the user's chosen size unrecoverable. A window larger than the
      // display is the one exception: it is clamped to the display, because
      // moving it alone cannot bring the bottom/right edge on-screen
      // (audit 2026-12-21: non-primary windows, e.g. browser2+ or windows left
      // after the primary closes, were previously left oversized).
      const tolerance: number = 8;
      const fits: boolean = rect.left >= -tolerance && rect.top >= -tolerance &&
        rect.left + rect.width <= disp.width + tolerance &&
        rect.top + rect.height <= disp.height + tolerance;
      if (fits) {
        return;
      }
      const width: number = Math.min(rect.width, Math.round(disp.width));
      const height: number = Math.min(rect.height, Math.round(disp.height));
      const left: number = Math.min(Math.max(0, Math.round(rect.left)),
        Math.max(0, Math.round(disp.width - width)));
      const top: number = Math.min(Math.max(0, Math.round(rect.top)),
        Math.max(0, Math.round(disp.height - height)));
      const sizeChanged: boolean = width !== rect.width || height !== rect.height;
      const move = sizeChanged ? winObj.resize(width, height).then(() => winObj.moveWindowTo(left, top))
        : winObj.moveWindowTo(left, top);
      move
        .then(() => {
          LogUtil.info(TAG, 'clamped window into display: ' + left + ',' + top + ' ' +
            width + 'x' + height);
        })
        .catch((clampError: BusinessError) => {
          LogUtil.warn(TAG, 'clamp window failed: ' + JSON.stringify(clampError));
        });
    } catch (clampException) {
      LogUtil.warn(TAG, 'clamp window threw: ' + JSON.stringify(clampException));
    }
  }

  // main 2.3.0: maximize(ENTER_IMMERSIVE) is not reliable on API 24 tablets -
  // it can stop at a smaller rect than the display. Force the display rect.
  // Round-8 (sixth report R-D/F-2): the gate uses the EVENT status, so a
  // FULL_SCREEN/MAXIMIZE event that arrives while the live value is still
  // FLOATING still attempts the correction - that live FLOATING state is the
  // only one in which the WMS honours resize().
  private ohsidianForceFullscreenWindow(winObj: window.Window, status: number = -1): void {
    const placementStatus: number = status >= 0 ? status : this.ohsidianWindowStatusType(winObj);
    if (this.ohsidianHasLiveWindowPlacement(placementStatus)) {
      // Ordinary-tablet split/floating is a real system placement, not a lost
      // full-display rect. Expanding here would destroy the user's window.
      return;
    }
    // main forceFullscreenWindow: the display-rect correction belongs to the
    // TOUCH regime only. On a window-form window it would override the
    // remembered floating rect (round 102 "flashes full-size, then returns").
    // Audit M1/B-09: the 400ms form hysteresis must never eat R-D's window of
    // opportunity. When the EVENT says FULL_SCREEN/MAXIMIZE the window is on its
    // way back to the touch regime, so the display-rect correction runs even if
    // the settled form still reports window mode.
    // R4: only a FULL_SCREEN event in the TOUCH regime opens the correction
    // window; a MAXIMIZE event inside 自由多窗 must not be "corrected" to the
    // display rect (that would fight the window the user just maximized).
    const eventFullscreen: boolean = status === window.WindowStatusType.FULL_SCREEN &&
      !this.ohsidianInFreeWindowMode(winObj);
    if (!eventFullscreen && this.ohsidianInWindowForm(status)) {
      return;
    }
    if (deviceInfo.deviceType !== 'tablet' && deviceInfo.deviceType !== 'phone') {
      return;
    }
    try {
      const disp = display.getDefaultDisplaySync();
      const rect = winObj.getWindowProperties().windowRect;
      // Audit §2.5.2: ">=" also matched a window LARGER than the display, so an
      // oversized restore was never shrunk back ("窗口过大、底部超出屏幕").
      const sameW: boolean = Math.abs(rect.width - disp.width) <= 1;
      const sameH: boolean = Math.abs(rect.height - disp.height) <= 1;
      if (sameW && sameH && rect.left <= 0 && rect.top <= 0) {
        return;
      }
      winObj.resize(disp.width, disp.height)
        .then(() => winObj.moveWindowTo(0, 0))
        .then(() => {
          LogUtil.info(TAG, 'forced fullscreen rect: ' + disp.width + 'x' + disp.height);
          // Correction landed: a later mode switch starts a fresh budget.
          this.ohsidianFullscreenRetryCount = 0;
          this.ohsidianPushWindowSize(winObj, true);
        })
        .catch((forceError: BusinessError) => {
          LogUtil.warn(TAG, 'force fullscreen failed: ' + JSON.stringify(forceError));
          if (forceError.code === 1300002) {
            this.ohsidianScheduleFullscreenRetry(winObj);
          }
        });
    } catch (forceException) {
      LogUtil.warn(TAG, 'force fullscreen threw: ' + JSON.stringify(forceException));
    }
  }

  // main Round 153: ONE delayed retry after the WMS rejects the touch rect
  // correction with 1300002. The old retry had no cap and no form guard: while
  // the window sat in FULL_SCREEN (where the WMS rejects resize) it re-fired
  // every 350ms forever.
  private ohsidianScheduleFullscreenRetry(winObj: window.Window): void {
    if (this.ohsidianFullscreenRetryTimer !== -1 || this.ohsidianFullscreenRetryCount >= 1) {
      return;
    }
    this.ohsidianFullscreenRetryCount++;
    this.ohsidianFullscreenRetryTimer = setTimeout(() => {
      this.ohsidianFullscreenRetryTimer = -1;
      if (this.ohsidianInWindowForm()) {
        // The user is back in window mode (or a free window) - the display
        // rect would be wrong.
        return;
      }
      LogUtil.info(TAG, 'retrying forced fullscreen rect after 1300002');
      this.ohsidianForceFullscreenWindow(winObj);
    }, 350);
  }

  // main 2.3.0 detachWindowListeners: a stage rebuild (display/projection
  // switch) reuses the ability, so listeners of the old window would keep
  // forwarding geometry of a destroyed window.
  private ohsidianDetachWindowListeners(): void {
    const winObj: window.Window | undefined = this.ohsidianWindow;
    if (winObj !== undefined) {
      try { winObj.off('windowStatusChange'); } catch (e1) {}
      try { winObj.off('windowSizeChange'); } catch (e2) {}
      try { winObj.off('windowRectChange'); } catch (e3) {}
      try { winObj.off('avoidAreaChange'); } catch (e4) {}
      try { winObj.off('windowEvent'); } catch (e5) {}
      try { winObj.off('windowVisibilityChange'); } catch (e6) {}
      try { winObj.off('keyboardHeightChange'); } catch (e7) {}
      try { winObj.off('displayIdChange'); } catch (e8) {}
      try { winObj.off('windowTitleButtonRectChange'); } catch (e9) {}
      try { winObj.off('freeWindowModeChange'); } catch (e10) {}
    }
    this.ohsidianWindow = undefined;
    // Audit 2026-12-19 (WIN-03): completions from the old window instance are
    // stale from this point on.
    this.ohsidianLayoutEpoch++;
    this.ohsidianBarsEpoch++;
    // A different window instance owns these latches now.
    this.ohsidianDecorApplied = undefined;
    this.ohsidianBarsReassertAt = 0;
    this.ohsidianSystemBarColorApplied = '';
  }

  // Trailing debounce for geometry-driven publishes: a window drag fires
  // size/rect events every frame, and each publish rewrites the shared file.
  private ohsidianSchedulePublishMode(frameWindow: window.Window, delay: number = 180): void {
    if (this.ohsidianPublishTimer !== -1) {
      clearTimeout(this.ohsidianPublishTimer);
    }
    this.ohsidianPublishTimer = setTimeout(() => {
      this.ohsidianPublishTimer = -1;
      this.ohsidianPublishSystemMode(frameWindow);
      // 2026-12-31 FIX-C: a divider drag changes the window rectangle without
      // changing the placement (SPLIT -> SPLIT), so the rev254 ladder armed
      // only on placement change never runs again. The single debounced
      // publish above may have read WMS transition values; re-arm the same
      // bounded 300/800/1500ms ladder when the rect moved materially.
      // Running inside the trailing callback makes repeated drag frames reset
      // the debounce: the ladder starts after the drag goes quiet.
      const placement: number =
        this.ohsidianTouchWindowedPlacement(this.ohsidianWindowStatusType(frameWindow));
      if (placement !== -1 && placement === this.ohsidianWindowedPlacementLast) {
        const sig: string = this.ohsidianWindowedRectSignature(frameWindow);
        if (sig !== '' && sig !== this.ohsidianWindowedSettleRectSig) {
          this.ohsidianWindowedSettleRectSig = sig;
          this.ohsidianCancelWindowedSettle();
          // FIX-D: the good-value caches were learned from the previous
          // geometry; carrying them across a material rect change is exactly
          // how a ghost top inset (or a stale bottom) becomes permanent.
          this.ohsidianWindowedGoodInsetTop = 0;
          this.ohsidianWindowedGoodInsetBottom = 0;
          this.ohsidianWindowedSettleTries = 0;
          this.ohsidianWindowedSettlePrev = this.ohsidianPublishedInsetsSnapshot();
          LogUtil.info(TAG, '[OHSidian] windowed geometry changed, settle re-armed: ' +
            'placement=' + placement + ' rect=' + sig);
          this.ohsidianArmWindowedSettle(frameWindow,
            WebAbility.OHSIDIAN_WINDOWED_SETTLE_FIRST_MS);
        }
      }
    }, delay);
  }

  private ohsidianPublishSystemMode(frameWindow?: window.Window, status: number = -1): void {
    try {
      const filePath: string = this.ohsidianModePath();
      let raw: string = '';
      let cfg: Record<string, Object> = {};
      if (fileIo.accessSync(filePath)) {
        raw = fileIo.readTextSync(filePath);
        let parsed: Record<string, Object> | null = null;
        try {
          parsed = JSON.parse(raw.replace(/^\uFEFF/, '')) as Record<string, Object>;
        } catch (parseException) {
          parsed = null;
        }
        if (parsed === null) {
          // Round-21 (F10 self-audit): a present-but-unreadable mode file must
          // not be silently rewritten from {} (that dropped other windows'
          // entries and renderer-owned fields). Preserve it as *.corrupt and
          // rebuild a fresh file; if it cannot be preserved, skip this publish
          // instead of overwriting it.
          let preserved: boolean = false;
          try {
            fileIo.renameSync(filePath, filePath + '.corrupt');
            preserved = true;
          } catch (renameCorruptException) {
            try {
              fileIo.renameSync(filePath, filePath + '.corrupt-' + Date.now());
              preserved = true;
            } catch (renameCorruptAltException) {
              preserved = false;
            }
          }
          if (!preserved) {
            LogUtil.warn(TAG, 'mode publish skipped (mode file unreadable and could not be preserved)');
            return;
          }
          LogUtil.warn(TAG, 'mode file unreadable; preserved as .corrupt and rebuilding');
          cfg = {};
          raw = '';
        } else {
          cfg = parsed;
        }
      }
      // Round-6: the systemMode follows the LIVE form (inWindowForm = PC mode
      // or a live FLOATING/SPLIT window). The pcmode switch alone used to
      // decide, so a 自由多窗 window with the switch OFF kept publishing
      // 'touch' and the renderer kept the touch layout inside a floating
      // window. Non-tablet/phone devices publish desktop.
      const touchDevice: boolean = deviceInfo.deviceType === 'tablet' || deviceInfo.deviceType === 'phone';
      // ROUND-9: the publication follows the LIVE form, which now includes the
      // authoritative 自由多窗 signal (window.isInFreeWindowMode()). That signal
      // stays true while the window inside 自由多窗 is maximized/fullscreen, so
      // "fullscreen in window mode" publishes desktop and only LEAVING 自由多窗
      // returns the app to the touch layout. The shape machine is NOT used here:
      // entered from touch, its shape stays TOUCH_FULL through a FLOATING event
      // (main's "lost display rect" rule) and would publish touch inside a
      // window-mode window.
      const touchLayout: boolean = touchDevice && !this.ohsidianInWindowForm(status);
      const publishedStatus: number = status >= 0 ? status
        : this.ohsidianWindowStatusType(this.ohsidianWindow);
      const publishedWindowPlacement: boolean = this.ohsidianHasLiveWindowPlacement(publishedStatus);
      // A live FLOATING/SPLIT window still hosts the touch layout on an ordinary
      // tablet. Its windowRect no longer covers the display, but the system
      // status strip is drawn OVER the window (observed 87px floating / 72px
      // split). Publish those avoid insets just like the touch-fullscreen case;
      // otherwise the renderer receives 0 and its top content sits under the
      // strip. Only the touch presentation takes this path: a desktop-mode
      // floating window keeps its own caption and must not receive mobile
      // safe-area padding.
      const touchWindowed: boolean = touchLayout && publishedWindowPlacement;
      const layoutFullscreen: boolean = touchDevice &&
        (this.ohsidianInWindowForm(status) ? this.ohsidianWindowFullscreenShape(publishedStatus) :
          !publishedWindowPlacement);
      // Audit A-01 (new-commit audit): the mode file is PROCESS-wide, but only
      // the PRIMARY window may write its SHARED fields. A popout window
      // (BrowserAbility, xcomponentId browser2+) used to publish its own
      // FLOATING form here as systemMode='desktop'; every renderer reads the
      // same file, so a touch-fullscreen main window reloaded into the desktop
      // layout ~2s later. Each window still publishes its own windows[id]
      // entry below (now including systemMode), and the renderer resolves its
      // OWN entry first, falling back to the shared field only when missing.
      const isPrimaryWindow: boolean = this.xcomponentId === ConfigData.DEFAULT_WINDOW_ID;
      const windowSystemMode: string = touchLayout ? 'touch' : 'desktop';
      if (isPrimaryWindow) {
        cfg['systemMode'] = windowSystemMode;
        // System font-size scale: the renderer applies it with webFrame zoom.
        try {
          const scaleRaw: number | undefined = this.context.config.fontSizeScale;
          const fontScale: number = (scaleRaw !== undefined && scaleRaw > 0) ? scaleRaw : 1;
          cfg['fontScale'] = fontScale;
        } catch (fontScaleException) {
          cfg['fontScale'] = 1;
        }
        // System colour scheme: the MAIN process feeds it to Electron's own
        // nativeTheme (themeSource), which is what drives Chromium's
        // prefers-color-scheme - the signal Obsidian's 外观=跟随系统 reads.
        try {
          const colorMode: ConfigurationConstant.ColorMode | undefined =
            this.context.config.colorMode;
          cfg['colorScheme'] =
            colorMode === ConfigurationConstant.ColorMode.COLOR_MODE_DARK ? 'dark' :
              (colorMode === ConfigurationConstant.ColorMode.COLOR_MODE_LIGHT ? 'light' : 'system');
        } catch (colorSchemeException) {
          cfg['colorScheme'] = 'system';
        }
        // decor: what the caption policy actually applied (main Round 154:
        // 'system' tells the renderer to hide its own .titlebar).
        cfg['windowDecor'] = this.ohsidianDecorPublished;
        // Diagnostics: this build has no CUSTOM_SANDBOX ACL, so js runtime is strong.
        cfg['sandbox'] = 'strong';
        cfg['sandboxDeclared'] = 'false';
        cfg['sandboxApi'] = '' + deviceInfo.sdkApiVersion;
      }
      // Renderer identity cannot rely on document focus or a single stale
      // window entry. Publish the live ability count so a session with more
      // than one window never trusts a lone entry. Every window writes the
      // same derived value; it is not a per-window preference.
      let liveWindowCount: number = 1;
      try {
        const proxyCount: number = this.abilityManager === undefined ? 0 :
          this.abilityManager.getBrowserProxyCount();
        if (proxyCount > 0) {
          liveWindowCount = proxyCount;
        }
      } catch (countException) {
      }
      cfg['windowCount'] = liveWindowCount;
      let topInset: number = 0;
      let bottomInset: number = 0;
      let winW: number = 0;
      let winH: number = 0;
      let winL: number = 0;
      let winT: number = 0;
      let insetsComputed: boolean = false;
      let settleSnapshotValid: boolean = false;
      if (frameWindow) {
        try {
          const prop = frameWindow.getWindowProperties();
          const disp = display.getDefaultDisplaySync();
          const primaryDisp = display.getPrimaryDisplaySync();
          const onPrimaryDisplay: boolean = prop.displayId === primaryDisp.id;
          const density: number = disp.densityPixels;
          const fullscreenLike: boolean = this.ohsidianCoversDisplay(prop.windowRect);
          if (density > 0) {
            // Insets = the system-bar strips the CONTENT must avoid:
            //   bars hidden  -> only the gesture pill still floats (main round 90
            //                   device finding), so bottom-only;
            //   bars shown   -> the real status-bar + pill heights;
            //   not covering the display (desktop floating window) -> nothing
            //                   overlaps;
            //   FLOATING/SPLIT touch presentation -> the status strip still
            //                   overlaps the window and its real height must be
            //                   published (Issue #3 follow-up).
            // S1 (audit B-02): the gesture pill is reported through
            // TYPE_NAVIGATION_INDICATOR on this platform; TYPE_SYSTEM only
            // carries the three-button bar. Take the max of both.
            // S2 (audit B-03 / main BUG-007): the avoid rect is measured in the
            // window frame while the web content may ALREADY be pushed down by
            // drawableRect.top - publishing the full bar height double-pads the
            // top. Subtract the drawable offset and clamp at 0.
            if (fullscreenLike || touchWindowed) {
              // 2026-12-31 FIX-A: the top avoid value is screen-anchored (a
              // floating window at screen y=242 still reads the whole 87px
              // status bar). Only the part that reaches down to the viewport's
              // SCREEN top edge is real avoidance: top = barBottom - windowTop
              // - drawableTop. SPLIT may merge its handle into TYPE_SYSTEM, so
              // cap the reference with the sampled pure status-bar height.
              const avoidTopPx: number = this.ohsidianTopBarPx(frameWindow, prop);
              if (publishedStatus !== window.WindowStatusType.SPLIT_SCREEN && avoidTopPx > 0) {
                this.ohsidianStatusBarPx = avoidTopPx;
              }
              const barRefPx: number = this.ohsidianStatusBarPx > 0
                ? Math.min(avoidTopPx, this.ohsidianStatusBarPx) : avoidTopPx;
              const topPx: number = Math.max(0,
                barRefPx - prop.windowRect.top - prop.drawableRect.top);
              // 2026-12-31 FIX-B: bottom avoidance is the max of the three
              // system bars, the drawable bottom carve, and the part of the
              // viewport that lies BELOW the display. A missing indicator
              // cannot erase the off-screen strip (the 43.6dip overhang in the
              // MatePad Air log is larger than the 32px CSS floor).
              const bars: OhsidianBottomBars = this.ohsidianBottomBarPx(frameWindow, prop);
              const bottomCarvePx: number = Math.max(0,
                prop.windowRect.height - prop.drawableRect.top - prop.drawableRect.height);
              const vpBottomPx: number = prop.windowRect.top + prop.windowRect.height - bottomCarvePx;
              // 2026-12-31 audit F-2: only a window on the primary display is
              // measured against the primary display height. A window on an
              // external display is legitimately beyond it; counting that as
              // overhang would shrink its content with a phantom bottom inset.
              const overhangPx: number = onPrimaryDisplay && primaryDisp.height > 0
                ? Math.max(0, vpBottomPx - primaryDisp.height) : 0;
              const bottomPx: number = Math.max(bars.systemPx, bars.indicatorPx, bars.cutoutPx,
                bottomCarvePx, overhangPx);
              const splitViewportOwnsAvoidance: boolean =
                touchWindowed && publishedStatus === window.WindowStatusType.SPLIT_SCREEN;
              if (splitViewportOwnsAvoidance) {
                // Non-immersive ArkUI layout already places the XComponent in
                // the safe area. The engine viewport below is now the real
                // XComponent rectangle (window minus the measured avoid
                // strips), so applying getWindowAvoidArea values here again
                // would double-pad the web content.
                topInset = 0;
                bottomInset = 0;
              } else if (fullscreenLike && this.ohsidianBarsHidden) {
                bottomInset = bottomPx / density;
              } else {
                // Publish the real safe area in BOTH touch windowed forms. The
                // rev253 SPLIT top=0 calibration stays retired.
                topInset = topPx / density;
                bottomInset = bottomPx / density;
              }
              // FIX-H: one throttled line makes the next drag log answer which
              // input was dirty (drawableTop, drawableHeight, avoid, bars).
              const avoidLogNow: number = Date.now();
              if (avoidLogNow - this.ohsidianAvoidInputsLogAt >= 500) {
                this.ohsidianAvoidInputsLogAt = avoidLogNow;
                LogUtil.info(TAG, '[OHSidian] avoid inputs: win=' + prop.windowRect.left + ',' +
                  prop.windowRect.top + ',' + prop.windowRect.width + ',' + prop.windowRect.height +
                  ' draw=' + prop.drawableRect.left + ',' + prop.drawableRect.top + ',' +
                  prop.drawableRect.width + ',' + prop.drawableRect.height +
                  ' avoidTop=' + avoidTopPx + ' barsB=' + bars.systemPx + '/' + bars.indicatorPx +
                  '/' + bars.cutoutPx + ' carve=' + bottomCarvePx + ' overhang=' + overhangPx +
                  ' status=' + publishedStatus + ' touchWin=' + touchWindowed + ' full=' + fullscreenLike +
                  ' -> insets ' + topInset.toFixed(1) + ',' + bottomInset.toFixed(1));
              }
              if (touchWindowed) {
                // rev255 P4: a windowed status can still report a
                // fullscreen-like rect during a WMS drag/animation. That
                // transient branch must not write a stale zero either, so
                // the guard is keyed on touchWindowed, not !fullscreenLike.
                // Top is not restored when bars are deliberately hidden;
                // the regular positive-reading update handles that regime.
                let keptTop: boolean = false;
                let keptBottom: boolean = false;
                if (!(fullscreenLike && this.ohsidianBarsHidden)) {
                  if (topInset === 0 && this.ohsidianWindowedGoodInsetTop > 0) {
                    topInset = this.ohsidianWindowedGoodInsetTop;
                    keptTop = true;
                  } else if (topInset > 0) {
                    this.ohsidianWindowedGoodInsetTop = topInset;
                  }
                }
                if (bottomInset === 0 && this.ohsidianWindowedGoodInsetBottom > 0) {
                  bottomInset = this.ohsidianWindowedGoodInsetBottom;
                  keptBottom = true;
                } else if (bottomInset > 0) {
                  this.ohsidianWindowedGoodInsetBottom = bottomInset;
                }
                if (keptTop || keptBottom) {
                  LogUtil.info(TAG, '[OHSidian] stale-zero guard kept insets top=' +
                    topInset + ' bottom=' + bottomInset + ' window=' + this.xcomponentId);
                }
              }
            }
            winL = prop.windowRect.left / density;
            winT = prop.windowRect.top / density;
            winW = prop.windowRect.width / density;
            winH = prop.windowRect.height / density;
          }
          insetsComputed = true;
          const publishedPlacement: number = this.ohsidianTouchWindowedPlacement(publishedStatus);
          settleSnapshotValid = this.ohsidianWindowedPlacementLast === -1
            ? (publishedPlacement === -1 && !touchWindowed)
            : (publishedPlacement === this.ohsidianWindowedPlacementLast &&
              touchWindowed && !fullscreenLike);
        } catch (avoidException) {
          topInset = 0;
          bottomInset = 0;
        }
      }
      if (insetsComputed && settleSnapshotValid) {
        // rev254 P2: only insets from the regime being settled count as a
        // stability sample; a pre-animation fullscreen-like frame must not
        // make the entering ladder stop before the real split/floating rect.
        this.ohsidianPublishedInsetsTop = topInset;
        this.ohsidianPublishedInsetsBottom = bottomInset;
        this.ohsidianPublishedInsetsSeen = true;
      }
      // Per-window insets live in the entry below; the TOP-LEVEL insets belong
      // to the primary window (they are the renderer fallback only - audit A-01).
      if (isPrimaryWindow) {
        const primaryInsets: Record<string, number> = { 'top': topInset, 'bottom': bottomInset };
        cfg['insets'] = primaryInsets;
      }
      const winEntry: Record<string, Object> = {
        'l': winL, 't': winT, 'w': winW, 'h': winH,
        'insetsTop': topInset, 'insetsBottom': bottomInset,
        'decor': this.ohsidianDecorPublished,
        // Audit A-01: the renderer resolves THIS entry (by size/focus) and uses
        // its systemMode for its own layout, so a popout's 'desktop' can never
        // flip the touch-fullscreen main window again.
        'systemMode': windowSystemMode,
        'keyboard': this.ohsidianKeyboardCss, 'xcomponentId': this.xcomponentId
      };
      // Read-modify-write: multi-window (free/PC mode) keeps the OTHER windows'
      // entries. Replacing the map lost their geometry/keyboard, and the renderer
      // then fell back to the top-level fields (keyboard/insets crossing windows).
      const existingWins = cfg['windows'];
      const wins: Record<string, Object> = (existingWins !== undefined && existingWins !== null)
        ? existingWins as Record<string, Object> : {};
      wins[this.xcomponentId] = winEntry;
      cfg['windows'] = wins;
      // Focus follows the WMS (WINDOW_ACTIVE/INACTIVE + stage ACTIVE), not the
      // publish order. Single-window fallback: when no window ever claimed the
      // slot, the primary window takes it so the renderer always has an answer.
      if (this.ohsidianFocused) {
        cfg['focusedWindow'] = this.xcomponentId;
      } else {
        const focusedNow = cfg['focusedWindow'];
        if (focusedNow === this.xcomponentId) {
          cfg['focusedWindow'] = '';
        }
        if (cfg['focusedWindow'] === '' &&
          this.xcomponentId === ConfigData.DEFAULT_WINDOW_ID) {
          cfg['focusedWindow'] = this.xcomponentId;
        }
      }
      // Round-21 (self-audit of rev244/rev245): the B-01 "non-primary re-read"
      // workaround is REMOVED. Every ArkTS writer of this file runs synchronously
      // on the one UI thread per process, so two ArkTS publishes cannot
      // interleave (same conclusion as archive round-31; BackPressBridge.ets
      // documents the same invariant). The workaround narrowed no reachable
      // race and, worse, restored the stale focusedWindow that the branch above
      // had deliberately cleared. The genuinely concurrent writer is the
      // RENDERER (patchModeFile / writeModeFileSync); that whole-file
      // read-modify-write debt is disclosed in WINDOW-BEHAVIOR §7 instead of
      // being masked here.
      const nextJson: string = JSON.stringify(cfg);
      if (nextJson === raw) {
        return;
      }
      this.ohsidianWriteModeFile(filePath, cfg);
      LogUtil.info(TAG, '[OHSidian] mode published: window=' + this.xcomponentId +
        ' systemMode=' + windowSystemMode + ' windowDecor=' + this.ohsidianDecorPublished +
        (isPrimaryWindow ? ' (shared fields updated)' : ' (per-window entry only)'));
    } catch (publishException) {
      LogUtil.warn(TAG, 'publish ohsidian-mode failed: ' + JSON.stringify(publishException));
    }
  }

  // Read-modify-write one field of the shared mode file (keyboard height,
  // font scale): the renderer owns other fields and must keep them.
  // IME animations fire keyboardHeightChange many times per open/close and
  // each publish rewrote the whole mode file. Round to whole CSS px and fire
  // once the animation settles.
  private ohsidianScheduleKeyboard(cssHeight: number): void {
    if (Math.abs(cssHeight - this.ohsidianKeyboardCss) < 1 && this.ohsidianKeyboardPending < 0) {
      return;
    }
    this.ohsidianKeyboardPending = cssHeight;
    if (this.ohsidianKeyboardTimer !== -1) {
      clearTimeout(this.ohsidianKeyboardTimer);
    }
    this.ohsidianKeyboardTimer = setTimeout(() => {
      this.ohsidianKeyboardTimer = -1;
      const pending: number = this.ohsidianKeyboardPending;
      this.ohsidianKeyboardPending = -1;
      if (pending < 0) {
        return;
      }
      this.ohsidianKeyboardCss = pending;
      this.ohsidianPublishKeyboard(pending);
    }, 100);
  }

  private ohsidianPublishKeyboard(cssHeight: number): void {
    try {
      const filesDir: string = this.context.getApplicationContext().filesDir;
      const filePath: string = filesDir + "/ohsidian-mode.json";
      const readCfg: Record<string, Object> | undefined = this.ohsidianReadJsonFile(filePath);
      let cfg: Record<string, Object> = readCfg === undefined ? {} : readCfg;
      cfg['keyboard'] = cssHeight;
      const winsRaw = cfg['windows'];
      if (winsRaw !== undefined && winsRaw !== null) {
        const wins = winsRaw as Record<string, Object>;
        const entryRaw = wins[this.xcomponentId];
        if (entryRaw !== undefined && entryRaw !== null) {
          const entry = entryRaw as Record<string, Object>;
          entry['keyboard'] = cssHeight;
        }
      }
      this.ohsidianWriteModeFile(filePath, cfg);
    } catch (keyboardException) {
      LogUtil.warn(TAG, 'keyboard publish failed: ' + JSON.stringify(keyboardException));
    }
  }

  // JSON has no "delete": rebuild the object without the retired keys so the
  // hot mode file stops carrying the font payload written by older builds.
  private ohsidianRemoveModeFields(fields: Array<string>): void {
    try {
      const filePath: string = this.ohsidianModePath();
      if (!fileIo.accessSync(filePath)) {
        return;
      }
      const cfg = this.ohsidianReadJsonFile(filePath);
      if (cfg === undefined) {
        return;
      }
      let found: boolean = false;
      for (let i = 0; i < fields.length; i++) {
        if (cfg[fields[i]] !== undefined) {
          found = true;
          break;
        }
      }
      if (!found) {
        return;
      }
      const kept: Record<string, Object> = {};
      const keys: string[] = Object.keys(cfg);
      for (let i = 0; i < keys.length; i++) {
        const k: string = keys[i];
        if (fields.indexOf(k) >= 0) {
          continue;
        }
        kept[k] = cfg[k];
      }
      this.ohsidianWriteModeFile(filePath, kept);
    } catch (removeException) {
      LogUtil.warn(TAG, 'remove mode fields failed: ' + JSON.stringify(removeException));
    }
  }

  private ohsidianPatchModeField(patch: Record<string, Object>): void {
    try {
      const filesDir: string = this.context.getApplicationContext().filesDir;
      const filePath: string = filesDir + "/ohsidian-mode.json";
      const readCfg: Record<string, Object> | undefined = this.ohsidianReadJsonFile(filePath);
      let cfg: Record<string, Object> = readCfg === undefined ? {} : readCfg;
      const keys: string[] = Object.keys(patch);
      for (let i = 0; i < keys.length; i++) {
        cfg[keys[i]] = patch[keys[i]];
      }
      this.ohsidianWriteModeFile(filePath, cfg);
    } catch (patchException) {
      LogUtil.warn(TAG, 'patch ohsidian-mode failed: ' + JSON.stringify(patchException));
    }
  }

  private ohsidianWriteModeFile(filePath: string, cfg: Record<string, Object>): void {
    const json: string = JSON.stringify(cfg);
    // Audit 2026-12-19 (WIN-02): a per-writer/per-write temp name prevents two
    // processes from truncating each other's file; the JSON is read back and
    // parsed before the atomic rename. No direct-truncate fallback: a failure
    // must surface to the caller instead of leaving a partial target.
    const tmpPath: string = filePath + '.tmp-' + this.xcomponentId + '-' +
      Date.now() + '-' + Math.floor(Math.random() * 1000000000);
    try {
      const tmp = fileIo.openSync(tmpPath,
        fileIo.OpenMode.READ_WRITE | fileIo.OpenMode.CREATE | fileIo.OpenMode.TRUNC);
      try {
        fileIo.writeSync(tmp.fd, json);
      } finally {
        fileIo.closeSync(tmp);
      }
      JSON.parse(fileIo.readTextSync(tmpPath));
      fileIo.renameSync(tmpPath, filePath);
    } catch (writeException) {
      try {
        fileIo.unlinkSync(tmpPath);
      } catch (unlinkException) {
      }
      const writeError: Error = new Error(
        'write mode file failed: ' + filePath + ' :: ' + JSON.stringify(writeException));
      LogUtil.warn(TAG, writeError.message);
      throw writeError;
    }
  }

  // Round-5 F5: called for EVERY window (it used to run on the touch boot path
  // only, so a PC-mode session never registered the avoidAreaChange listener
  // and got no safe-area / viewport refresh on rotation; main registers it
  // unconditionally). The status-bar side effects stay gated on the LIVE form
  // factor: a free window does not extend under the status bar, so a non-zero
  // inset there would be one the window rect has already excluded.
  private onPadWindowStageCreate(windowClass: window.Window, storage: LocalStorage) {
    // Platform stage extras only. Layout-fullscreen, system bars and decor are
    // owned by ohsidianApplyWindowMode (this used to force updateAvoidAreaStatus
    // (false) here - i.e. fullscreen layout for a window that may be a free one -
    // and set the decor a second time).
    this.ohsidianPublishSystemMode(windowClass);

    if (!this.ohsidianInWindowForm()) {
      const prefs: OhsidianUiPrefs = this.ohsidianReadUiPrefs();
      const avoidArea = windowClass.getWindowAvoidArea(window.AvoidAreaType.TYPE_SYSTEM);
      const barHeight: number = avoidArea.topRect.height;
      storage.setOrCreate('statusBarHeight', prefs.drawsFrame ? 0 : barHeight);
      this.displayAdapter?.setStatusBarHeight(barHeight);
    }

    windowClass.on('avoidAreaChange', (data) => {
      const avoidType: window.AvoidAreaType = data.type;
      // rev254 P1: the gesture pill can be reported as NAVIGATION_INDICATOR,
      // not SYSTEM. Cutout is included for completeness. All three must
      // schedule a new publish; only SYSTEM drives the status-bar side effects.
      if (avoidType !== window.AvoidAreaType.TYPE_SYSTEM &&
        avoidType !== window.AvoidAreaType.TYPE_NAVIGATION_INDICATOR &&
        avoidType !== window.AvoidAreaType.TYPE_CUTOUT) {
        return;
      }

      const barHeight: number = data.area.topRect.height;
      // §6-9: go through the shared publish debounce instead of writing the
      // mode file inline (rotation can burst several avoidArea events).
      this.ohsidianSchedulePublishMode(windowClass);
      LogUtil.info(TAG, 'Avoidarea changes,type:' + avoidType + ',statusBarHeight:' + barHeight);
      // Live form factor (the PC-mode observer resets the cache), so a session
      // that switches to touch mid-way starts forwarding the inset.
      if (avoidType === window.AvoidAreaType.TYPE_SYSTEM && !this.ohsidianInWindowForm()) {
        const prefs: OhsidianUiPrefs = this.ohsidianReadUiPrefs();
        storage.setOrCreate('statusBarHeight', prefs.drawsFrame ? 0 : barHeight);
        this.displayAdapter?.setStatusBarHeight(barHeight);
        if (deviceInfo.sdkApiVersion >= 20) {
          this.nativeContext.OnAvoidAreaChangeCallback(barHeight);
        }
      }

      // Same per-side viewport computation as the geometry listeners (the old
      // inline formula subtracted the status bar a second time).
      this.nativeContext.OnWindowRectChange(this.xcomponentId,
        this.ohsidianComputeViewportBound(windowClass.getWindowProperties(), -1, windowClass), 0);
    });
  }

  private checkSingleInstance(): boolean {
    if (!CheckEmptyUtils.isEmpty(this.xcomponentId)) {
      return false;
    }
    this.openNewWindow(this.startUri);
    this.closeWindow();
    return true;
  }

  private openNewWindow(open_url: string) {
    this.nativeContext.ExecuteCommand(CommandType.kNewWindow, { url: open_url });
  }

  public getWindowName(window: window.Window) {
    try {
      let prop = window.getWindowProperties();
      if (prop && prop.name) {
        return prop.name;
      }
    } catch (error) {
      LogUtil.warn(TAG, `Failed to get main window name, id: ${this.xcomponentId}`);
    }
    return "";
  }

  private openURL(url: string) {
    LogUtil.debug(TAG, 'openURL is called, url: ' + url);
    // obsidian:// deep links (OAuth callbacks) belong to the RUNNING app: queue
    // them for the renderer instead of opening a browser window.
    if (url.startsWith('obsidian://')) {
      this.ohsidianWriteProtocolUri(url);
      return;
    }
    this.nativeContext.ExecuteCommand(CommandType.kOpenURL, { url: url });
  }

  private setDarkModeButton(window: window.Window) {
    let isPadDarkButtonSupported = deviceInfo.deviceType === 'tablet' && deviceInfo.sdkApiVersion >= 18;
    if (deviceInfo.deviceType !== '2in1' && !isPadDarkButtonSupported) {
      return;
    }
    try {
      let buttonStyle: window.DecorButtonStyle = {
        colorMode: ConfigurationConstant.ColorMode.COLOR_MODE_DARK
      };
      window.setDecorButtonStyle(buttonStyle);
    } catch (exception) {
      LogUtil.error(TAG, 'Failed to set the style of button: ' + JSON.stringify(exception));
    }
  }
};
