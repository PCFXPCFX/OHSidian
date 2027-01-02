// Copyright (c) 2024 Huawei Device Co., Ltd. All rights reserved.
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

import bundleManager from '@ohos.bundle.bundleManager';
import { inject, injectable } from 'inversify';
import { BusinessError } from '@ohos.base';
import common from '@ohos.app.ability.common';
import { display, NodeContent, window } from '@kit.ArkUI';
import { deviceInfo, settings } from '@kit.BasicServicesKit';
import { image } from '@kit.ImageKit';
import Want from '@ohos.app.ability.Want';
import AbilityConstant from '@ohos.app.ability.AbilityConstant';
import { BaseAdapter } from '../common/BaseAdapter';
import LogUtil from '../utils/LogUtil';
import { AbilityManager } from '../common/AbilityManager';
import LogMethod from '../common/LogDecorator';
import { contextConstant, StartOptions } from '@kit.AbilityKit';
import { ILogin, ILoginInfo, NewWindowParam, PointCoordinate, WindowBound, WindowPreferences, kAbilityMap,
  AbilityType, NotificationAdapterImage } from '../interface/CommonInterface';
import { WebProxy } from '../interface/WebProxy';
import LaunchHelper from '../utils/LaunchHelper';
import { ContextAdapter } from './ContextAdapter';
import { DeviceInfoAdapter } from "../adapter/DeviceInfoAdapter";
import { WindowShapeMachine } from '../common/WindowShapeMachine';
import { NativeThemeAdapter } from './NativeThemeAdapter';
import { NodeHandleManager } from '../common/NodeHandleManager';
import { kTitleBarHeightVP, ConfigData } from '../common/Constants';
import { WindowStyle } from '../common/WindowStyle';
import CheckEmptyUtils from '../utils/CheckEmptyUtils';

const TAG: string = 'AppWindow';

@injectable()
export class AppWindowAdapter extends BaseAdapter {
  private abilityManager: AbilityManager;
  private bundleName: string = 'com.huawei.ohos_chromium';
  private bundleFlags = bundleManager.BundleFlag.GET_BUNDLE_INFO_WITH_APPLICATION |
                        bundleManager.BundleFlag.GET_BUNDLE_INFO_WITH_METADATA;
  private queryWindowNum: number = 10;                      
  private ctxAdapter: ContextAdapter;
  private deviceInfoAdapter: DeviceInfoAdapter;
  private themeAdapter: NativeThemeAdapter;
  private nodeHandleManager: NodeHandleManager;
  private windowButtonVisibility: Map<number, boolean> = new Map<number, boolean>();
  private hiddenByElectron: Set<number> = new Set<number>();
  // Round 106, restored after the v40 rebase dropped it: window.close() /
  // terminateSelf() is asynchronous, so the proxy of a window already asked
  // to close stays in abilityManager.getProxyList() with a non-null
  // getWindowContext() until onWindowStageDestroy. createWindow must never
  // launch a new window FROM such a window: its context is already
  // terminating and startAbility is rejected. (2027-01-02: the vault-open
  // patch only schedules flush+destroy, so at createWindow time the old vault
  // window is usually not marked closing yet - see ohsidianLaunchContext for
  // the background-caller rule that also has to be handled.)
  private closingWindows: Set<string> = new Set<string>();
  private loginWindow: window.Window | null = null;
  private loginWindowOwnerId: number | null = null;
  private loginWindowCleanup: (() => void) | null = null;
  private loginWindowReconcile: (() => void) | null = null;
  private loginWindowRequestedVisible: boolean = false;
  private loginWindowAccountUeaActive: boolean = false;
  private loginWindowBounds: WindowBound | null = null;

  constructor(
    @inject(AbilityManager) abilityManager: AbilityManager,
    @inject(ContextAdapter) ctxAdapter: ContextAdapter,
    @inject(DeviceInfoAdapter) deviceInfoAdapter: DeviceInfoAdapter,
    @inject(NativeThemeAdapter) themeAdapter: NativeThemeAdapter,
    @inject(NodeHandleManager) nodeHandleManager: NodeHandleManager
  ) {
    super();
    this.abilityManager = abilityManager;
    this.ctxAdapter = ctxAdapter;
    this.deviceInfoAdapter = deviceInfoAdapter;
    this.themeAdapter = themeAdapter;
    this.nodeHandleManager = nodeHandleManager;

    // Resolve the real bundle name synchronously so createWindow cannot race
    // the async lookup below and launch a Want with the upstream placeholder.
    try {
      const selfInfo = bundleManager.getBundleInfoForSelfSync(this.bundleFlags);
      if (selfInfo && selfInfo.name) {
        this.bundleName = selfInfo.name;
      }
    } catch (syncErr) {
      LogUtil.error(TAG, `getBundleInfoForSelfSync failed. Cause: ${(syncErr as BusinessError).message}`);
    }
    try {
      bundleManager.getBundleInfoForSelf(this.bundleFlags).then((data) => {
        this.bundleName = data?.name;
      }).catch((err: BusinessError) => {
        LogUtil.error(TAG, `getBundleInfoForSelf failed. Cause: ${err.message}`);
      });
    } catch (err) {
      let message = (err as BusinessError).message;
      LogUtil.error(TAG, `getBundleInfoForSelf failed.: ${message}`);
    }
  }

  private isClosing(proxyId: string): boolean {
    return this.closingWindows.has(proxyId);
  }

  private pruneClosingWindows(list: WebProxy[]): void {
    if (this.closingWindows.size === 0) {
      return;
    }
    const live: Set<string> = new Set<string>();
    for (let i = 0; i < list.length; i++) {
      live.add(list[i].getWindowId());
    }
    const stale: Array<string> = [];
    this.closingWindows.forEach((id: string) => {
      if (!live.has(id)) {
        stale.push(id);
      }
    });
    for (let i = 0; i < stale.length; i++) {
      this.closingWindows.delete(stale[i]);
    }
  }

  // Round 99 preferred the primary window because launching from the vault
  // chooser while it destroyed itself made the new window lose focus.
  // Round 106 added: never use a window already asked to close.
  // 2027-01-02 device log corrected both:
  //  - the primary browser1 is the OLD vault window and is in the BACKGROUND
  //    while the vault chooser (browser4) is focused;
  //  - the OHSidian vault-open patch only *schedules* flush+destroy, so at
  //    createWindow time browser1 is not closing yet (no "marked closing"
  //    log), and the closingWindows guard cannot see it;
  //  - startAbility from that backgrounded UIAbility is rejected with 201
  //    (11:45:51.098 "launch from primary window context" -> 16000067 -> 201).
  // HarmonyOS checks the CALLER UIAbility, not just the process: the focused
  // window is the only safe caller, so prefer it when it is alive and fall
  // back to the live primary, then the oldest live window, when it is not.
  private ohsidianLaunchContext(): Context | undefined {
    try {
      const list = this.abilityManager.getProxyList();
      this.pruneClosingWindows(list);
      const activeWindowId: string = this.ctxAdapter.getActiveWindow();
      let fallback: Context | undefined = undefined;
      let fallbackId: string = '';
      for (let i = 0; i < list.length; i++) {
        if (this.isClosing(list[i].getWindowId())) {
          LogUtil.warn(TAG, 'launch context: window ' + list[i].getWindowId() +
            ' is closing, skipping');
          continue;
        }
        const ctx = list[i].getWindowContext() as Context | undefined;
        if (ctx === undefined) {
          continue;
        }
        if (list[i].getWindowId() === activeWindowId) {
          LogUtil.info(TAG, 'launch from active window context: ' + activeWindowId);
          return ctx;
        }
        if (list[i].getWindowId() === ConfigData.DEFAULT_WINDOW_ID) {
          // The primary stays the fallback when the active window has no
          // usable context (e.g. the first window of the process).
          fallback = ctx;
          fallbackId = list[i].getWindowId();
        } else if (fallback === undefined) {
          fallback = ctx;
          fallbackId = list[i].getWindowId();
        }
      }
      if (fallback !== undefined) {
        LogUtil.info(TAG, 'launch from fallback window context: ' + fallbackId +
          ' (active ' + activeWindowId + ' unavailable)');
        return fallback;
      }
      // Every window is closing: there is no stable context left. Fall back to
      // the active context - it may already be terminating, in which case the
      // failure callback reports it.
      LogUtil.warn(TAG, 'launch context: no live window, falling back to active context');
    } catch (launchContextException) {
      LogUtil.warn(TAG, 'launch context resolve failed: ' + JSON.stringify(launchContextException));
    }
    return this.ctxAdapter.getActiveContext();
  }

  private getWindow(id: number): window.Window | undefined {
    return this.abilityManager.getProxy(id)?.getWindow();
  }

  isHiddenWindow(id: number): boolean {
    return this.hiddenByElectron.has(id);
  }

  private applyShadow(windowClass: window.Window, id: number, hasShadow: boolean): void {
    if (deviceInfo.sdkApiVersion < 20) {
      LogUtil.warn(TAG, `[shadow] setWindowShadowEnabled requires API 20, current API is ${deviceInfo.sdkApiVersion}`);
      return;
    }
    try {
      windowClass.setWindowShadowEnabled(hasShadow).then(() => {
        LogUtil.info(TAG, `[shadow] setWindowShadowEnabled succeeded, id: ${id}, enabled: ${hasShadow}`);
      }).catch((err: BusinessError) => {
        LogUtil.error(TAG, `[shadow] setWindowShadowEnabled failed, id: ${id}: ${JSON.stringify(err)}`);
      });
    } catch (err) {
      LogUtil.warn(TAG, `[shadow] setWindowShadowEnabled unavailable, id: ${id}: ${JSON.stringify(err)}`);
    }
  }

  private backgroundColor(useDarkMode: boolean): string {
    if (useDarkMode || this.themeAdapter.isDarkMode()) {
      return NativeThemeAdapter.DARK_BACKGROUND_COLOR;
    }
    return NativeThemeAdapter.LIGHT_BACKGROUND_COLOR;
  }

  @LogMethod
  createWindow(param: NewWindowParam) {
    LogUtil.info(TAG, `[ohoswindow] in AppWindowAdapter createWindow, param is ${JSON.stringify(param)}`);
    let abilityName: string = kAbilityMap.get(param.ability_type) ?? 'EntryAbility';
    // Preferences are only forwarded when the engine actually set them: writing
    // undefined/false here overrode WebBaseAbility.initParameters() defaults
    // (minimizable = !hideTitleBar ...) and early windows lost their buttons.
    const wantParams: Record<string, Object> = {};
    wantParams['xcomponentId'] = param.window_id;
    wantParams['hideTitleBar'] = param.hide_title_bar === true;
    wantParams['useDarkMode'] = param.use_dark_mode === true;
    wantParams['titleButtonVisible'] = param.caption_button_visible === true;
    wantParams['focusable'] = param.focusable === true;
    if (param.minimizable !== undefined) { wantParams['minimizable'] = param.minimizable; }
    if (param.maximizable !== undefined) { wantParams['maximizable'] = param.maximizable; }
    if (param.closable !== undefined) { wantParams['closable'] = param.closable; }
    if (param.always_on_top !== undefined) { wantParams['alwaysOntop'] = param.always_on_top; }
    if (param.resizable !== undefined) { wantParams['resizable'] = param.resizable; }
    if (param.is_modal !== undefined) { wantParams['isModal'] = param.is_modal; }
    if (param.is_panel !== undefined) { wantParams['isPanel'] = param.is_panel; }
    wantParams['instanceKey'] = param.window_id;
    wantParams['electronManagedWindow'] = true;
    wantParams['webappWindow'] = param.app_id;
    wantParams['initStatus'] = param.status;
    const want: Want = {
      bundleName: this.bundleName,
      abilityName: abilityName,
      parameters: wantParams
    };

    const windowClass = this.ctxAdapter.getActiveProxy().getWindow();
    const windowProp = windowClass?.getWindowProperties();
    const uiContext = windowClass?.getUIContext();
    // Per-side borders (main round 95, Bug 2): HarmonyOS native frames carry
    // ONLY a top caption; left/right/bottom are 0. Borders are px, engine
    // bounds are DIP - convert the borders before adding them.
    let leftBorder: number = param.hide_title_bar ? 0 : (windowProp?.drawableRect.left || 0);
    let topBorder: number = param.hide_title_bar ? 0 : (windowProp?.drawableRect.top || 0);
    let rightBorder: number = 0;
    let bottomBorder: number = 0;
    if (!param.hide_title_bar && windowProp && windowProp.drawableRect.width > 0 &&
      windowProp.drawableRect.height > 0) {
      rightBorder = Math.max(0, windowProp.windowRect.width -
        windowProp.drawableRect.left - windowProp.drawableRect.width);
      bottomBorder = Math.max(0, windowProp.windowRect.height -
        windowProp.drawableRect.top - windowProp.drawableRect.height);
    }

    // The engine can request a window without geometry (mobile-emulated flows
    // send undefined/{} fields). NaN/zero in StartOptions fails the launch with
    // 16000067 and the engine then waits ~20s for a window that never appears.
    let bounds: WindowBound = param.bounds;
    if (bounds === undefined || bounds === null) {
      bounds = { left: 0, top: 0, width: 0, height: 0 };
    }
    const density: number = this.getDisplayDensity();
    const invalidSize = (v: number): boolean => isNaN(v) || !(v > 0);
    let centered: boolean = false;
    if (invalidSize(bounds.width) || invalidSize(bounds.height) ||
      isNaN(bounds.left) || isNaN(bounds.top)) {
      bounds = { left: 0, top: 0, width: 800, height: 650 };
      leftBorder = 0;
      topBorder = 0;
      rightBorder = 0;
      bottomBorder = 0;
      centered = true;
      LogUtil.warn(TAG, 'createWindow without valid bounds, using 800x650 DIP centered');
    }
    // StartOptions units (main round 29): windowLeft/windowTop are px,
    // windowWidth/windowHeight are vp. Engine DIP == vp, so sizes pass through
    // and only the position converts.
    const widthDip: number = Math.round(bounds.width + (leftBorder + rightBorder) / density);
    const heightDip: number = Math.round(bounds.height + (topBorder + bottomBorder) / density);
    let outerLeft: number = Math.floor(bounds.left * density) - Math.floor(leftBorder);
    let outerTop: number = Math.floor(bounds.top * density) - Math.floor(topBorder);
    if (centered) {
      try {
        const disp = display.getDefaultDisplaySync();
        outerLeft = Math.floor((disp.width - widthDip * density) / 2);
        outerTop = Math.floor((disp.height - heightDip * density) / 2);
      } catch (centerException) {
        LogUtil.warn(TAG, 'center fallback failed: ' + JSON.stringify(centerException));
      }
    }
    // Touch form factor runs single-window: a STARTUP_HIDE window would leave
    // the app with NO visible window while the page loads (the "app exits,
    // icon flies home" flash). Show it there.
    const touchFullscreen: boolean = deviceInfo.deviceType === 'tablet' && this.isTouchFormFactorStrict();
    const startupVisibility: contextConstant.StartupVisibility =
      (param.show || touchFullscreen) ? contextConstant.StartupVisibility.STARTUP_SHOW :
        contextConstant.StartupVisibility.STARTUP_HIDE;
    const options: StartOptions = {
      processMode: contextConstant.ProcessMode.ATTACH_TO_STATUS_BAR_ITEM,
      startupVisibility: startupVisibility,
      windowLeft: outerLeft,
      windowTop: outerTop,
      windowWidth: widthDip,
      windowHeight: heightDip,
      startWindowBackgroundColor: this.backgroundColor(param.use_dark_mode)
    };
    const limits = param.window_limit;
    if (limits !== undefined && limits !== null && uiContext !== undefined) {
      options.minWindowWidth = limits.min_width > 0 ? uiContext.px2vp(limits.min_width) : 0;
      options.minWindowHeight = limits.min_height > 0 ? uiContext.px2vp(limits.min_height) : 0;
      options.maxWindowWidth = limits.max_width > 0 ? uiContext.px2vp(limits.max_width) : 0;
      options.maxWindowHeight = limits.max_height > 0 ? uiContext.px2vp(limits.max_height) : 0;
    }
    if (touchFullscreen) {
      // The engine asks for desktop-sized bounds (800x650) which land as a small
      // floating rect on a touch tablet ("vault chooser has the wrong size").
      options.windowMode = AbilityConstant.WindowMode.WINDOW_MODE_FULLSCREEN;
      options.windowLeft = 0;
      options.windowTop = 0;
    }
    if (param.display_id !== 0) {
      options.displayId = param.display_id;
    }
    LaunchHelper.LaunchWithOptions(this.ohsidianLaunchContext(), want, options, () => {
      // Round 106: the whole retry ladder is exhausted - this window id will
      // never get an XComponent. Without this line the only trace was the
      // engine's own "getProxy failed, proxyId: browserN" loop for ~20 s.
      LogUtil.error(TAG, 'createWindow: every launch attempt failed for window ' +
        param.window_id + ' - no XComponent will be created for it');
    });
  }

  @LogMethod
  closeWindow(id: number) {
    this.hiddenByElectron.delete(id);
    this.windowButtonVisibility.delete(id);
    let proxy = this.abilityManager.getProxy(id);
    // Round 106: record the close BEFORE terminateSelf (async). createWindow
    // may run in the same task and must not choose this window as its launch
    // context (see closingWindows).
    let closingId: string = '';
    if (proxy !== undefined) {
      closingId = proxy.getWindowId();
      this.closingWindows.add(closingId);
      LogUtil.info(TAG, 'closeWindow: window ' + closingId + ' marked closing');
    }
    let context = proxy?.getWindowContext() as common.UIAbilityContext;
    if (!context) {
      // Without a context the terminate call is a silent no-op and the engine
      // believes the window closed while it is still on screen.
      LogUtil.error(TAG, 'closeWindow: no context for window ' + id +
        ', proxy=' + JSON.stringify(proxy !== undefined));
      // The close did not happen - do not blacklist a live window.
      if (closingId !== '') {
        this.closingWindows.delete(closingId);
      }
      return;
    }
    context.terminateSelf()
      .then(() => {
        LogUtil.info(TAG, 'closeWindow success: ' + id);
      })
      .catch((err: BusinessError) => {
        LogUtil.error(TAG, 'Failed to close window. Cause: ' + JSON.stringify(err));
        // A rejected terminate means the window may still be alive; keep it
        // eligible as a launch context.
        if (closingId !== '') {
          this.closingWindows.delete(closingId);
        }
      });
  }

  @LogMethod
  hideWindow(id: number) {
    const proxy = this.abilityManager.getProxy(id);
    if (!proxy) {
      LogUtil.error(TAG, 'Failed to find and hide the window, id: ' + id);
      return;
    }
    this.hiddenByElectron.add(id);
    const context = proxy.getWindowContext() as common.UIAbilityContext;
    context.hideAbility()
      .then(() => LogUtil.info(TAG, 'hideAbility success, id: ' + id))
      .catch((err: BusinessError) => {
        // Without a status bar item the platform rejects hideAbility(16000067).
        // A main Window has no hideWindow API; minimize it as a compatibility fallback.
        LogUtil.warn(TAG, 'hideAbility failed, falling back to minimize, id: ' + id +
          ', cause: ' + JSON.stringify(err));
        proxy.getWindow()?.minimize().catch((hideErr: BusinessError) => {
          this.hiddenByElectron.delete(id);
          LogUtil.error(TAG, 'minimize failed, id: ' + id + ', cause: ' + JSON.stringify(hideErr));
        });
      });
  }

  @LogMethod
  getWindowId(id: number): number {
    const windowId = this.getWindow(id)?.getWindowProperties().id;
    if (windowId === undefined) {
      LogUtil.error(TAG, 'getWindowId failed, return -1.');
      return -1;
    }
    return windowId;
  }

  @LogMethod
  showWindow(id: number) {
    LogUtil.info(TAG, `[ohoswindow] in AppWindowAdapter showWindow, id is ${id}`);
    const proxy = this.abilityManager.getProxy(id);
    if (!proxy) {
      LogUtil.error(TAG, '[ohoswindow] Failed to find and show the window, id: ' + id);
      return;
    }
    this.hiddenByElectron.delete(id);
    const context = proxy.getWindowContext() as common.UIAbilityContext;
    context.showAbility()
      .then(() => LogUtil.info(TAG, 'showAbility success, id: ' + id))
      .catch((err: BusinessError) => {
        LogUtil.warn(TAG, 'showAbility failed, falling back to restore, id: ' + id +
          ', cause: ' + JSON.stringify(err));
        proxy.getWindow()?.restore().catch((showErr: BusinessError) =>
          LogUtil.error(TAG, 'restore failed, id: ' + id + ', cause: ' + JSON.stringify(showErr)));
      });
  }

  @LogMethod
  activateWindow(id: number) {
    LogUtil.info(TAG, `[ohoswindow] in AppWindowAdapter activateWindow, id is ${id}`);
    this.showWindow(id);
  }

  @LogMethod
  setFullscreen(id: number) {
    let windowClass = this.getWindow(id);
    if (!windowClass) {
      LogUtil.error(TAG, 'Failed to obtain the main window.');
      return;
    }
    // OHSidian (main WM-2): a touch window that already IS the display has
    // nothing to add - ENTER_IMMERSIVE would only produce a status event that
    // the publish path then has to interpret (event -> mode file -> reload).
    if (this.touchWindowAlreadyDisplay(windowClass)) {
      LogUtil.info(TAG, 'setFullscreen ignored: window ' + id + ' is already the display');
      return;
    }

    if (this.isTouchRegime(windowClass)) {
      this.abilityManager.getProxy(id)?.updateAvoidAreaStatus(true);
    }

    if (deviceInfo.sdkApiVersion >= 14) {
      windowClass.maximize(window.MaximizePresentation.ENTER_IMMERSIVE_DISABLE_TITLE_AND_DOCK_HOVER)
        .catch((err: BusinessError) => {
          LogUtil.error(TAG, 'Failed to maximize the window. Cause:' + JSON.stringify(err));
        });
    } else {
      windowClass.maximize(window.MaximizePresentation.ENTER_IMMERSIVE)
        .catch((err: BusinessError) => {
          LogUtil.error(TAG, 'Failed to maximize the window. Cause:' + JSON.stringify(err));
        });
    }
  }

  @LogMethod
  setBounds(id: number, bounds: WindowBound) {
    let windowClass = this.getWindow(id);
    if (!windowClass) {
      LogUtil.error(TAG, 'Failed to obtain the main window.');
      return;
    }

    // OHSidian (main 2.3.0 parity): a touch fullscreen window IS the display, so
    // the engine's remembered-rect restore must be dropped instead of being
    // rejected by the WMS on every push.
    if (this.isTouchFullscreen(windowClass)) {
      LogUtil.info(TAG, 'setBounds skipped: touch fullscreen window ' + id);
      return;
    }
    const windowProp = windowClass.getWindowProperties();
    // Geometry guard: mobile-emulated requests can carry no geometry at all ({}).
    if (!(bounds.width > 0) || !(bounds.height > 0)) {
      LogUtil.error(TAG, 'setBounds without usable geometry, keeping current rect');
      return;
    }
    if (!(bounds.left >= 0)) {
      bounds.left = windowProp?.windowRect.left || 0;
    }
    if (!(bounds.top >= 0)) {
      bounds.top = windowProp?.windowRect.top || 0;
    }
    // per-side borders (round 95, Bug 2): native frames carry only the TOP
    // caption; the old symmetric "+2x left / +2x top" grew the saved height by
    // one caption on every restore ("width remembers, height drifts").
    let xComBorder: number = windowProp?.drawableRect.left || 0;
    let xComTop: number = windowProp?.drawableRect.top || 0;
    let xComRight: number = 0;
    let xComBottom: number = 0;
    if (windowProp && windowProp.drawableRect.width > 0 && windowProp.drawableRect.height > 0) {
      xComRight = Math.max(0, windowProp.windowRect.width -
        windowProp.drawableRect.left - windowProp.drawableRect.width);
      xComBottom = Math.max(0, windowProp.windowRect.height -
        windowProp.drawableRect.top - windowProp.drawableRect.height);
    }
    bounds.left -= xComBorder;
    bounds.top -= xComTop;
    bounds.width = bounds.width + xComBorder + xComRight;
    bounds.height = bounds.height + xComTop + xComBottom;

    // Diagnostic for the hasFrame question: v40 binds SetBounds(id, bounds)
    // without the hasFrame flag, so the requested rect is compared against the
    // real window rect here (a double caption add shows up as +1 caption).
    // napi WindowBound/Rect stringify to "{}" on device, so print scalars.
    const rectNow = windowProp?.windowRect;
    const drawableNow = windowProp?.drawableRect;
    LogUtil.info(TAG, 'setBounds requested=' + bounds.left + ',' + bounds.top + ' ' +
      bounds.width + 'x' + bounds.height +
      ' actual=' + (rectNow?.left ?? -1) + ',' + (rectNow?.top ?? -1) + ' ' +
      (rectNow?.width ?? -1) + 'x' + (rectNow?.height ?? -1) +
      ' drawable=' + (drawableNow?.width ?? -1) + 'x' + (drawableNow?.height ?? -1));

    try {
      if (windowClass.getWindowStatus() !== window.WindowStatusType.MAXIMIZE &&
        windowClass.getWindowStatus() !== window.WindowStatusType.FULL_SCREEN) {
        windowClass.moveWindowToAsync(bounds.left, bounds.top)
          .then(() => {
            if (windowClass?.getWindowStatus() !== window.WindowStatusType.MAXIMIZE &&
              windowClass?.getWindowStatus() !== window.WindowStatusType.FULL_SCREEN) {
              windowClass?.resizeAsync(bounds.width, bounds.height)
                .catch((err: BusinessError) => {
                  LogUtil.error(TAG,
                    'Failed to change the window size. Cause:' + JSON.stringify(err) + ' window status:' +
                    windowClass?.getWindowStatus());
                });
            }
          }).catch((err: BusinessError) => {
          LogUtil.error(TAG, 'Failed to move the window. Cause:' + JSON.stringify(err) + ' window status:' +
          windowClass?.getWindowStatus());
        });
      }
    } catch (exception) {
      LogUtil.error(TAG, 'move the window exception. Cause:' + JSON.stringify(exception));
    }
  }

  @LogMethod
  setEnabled(enable: boolean, id: number): boolean {
    let windowClass = this.getWindow(id);
    if (!windowClass) {
      LogUtil.error(TAG, 'Failed to obtain the main window.');
      return false;
    }
    windowClass.setWindowTouchable(enable)
      .catch((err: BusinessError) => {
        LogUtil.error(TAG, 'Failed to set the window to be touchable. Cause:' + JSON.stringify(err));
        return false;
      });
    return true;
  }

  @LogMethod
  setWindowLimits(minWidth: number,
                  minHeight: number,
                  maxWidth: number,
                  maxHeight: number,
                  id: number) {
    let windowClass = this.getWindow(id);
    if (!windowClass) {
      LogUtil.error(TAG, 'Failed to obtain the main window.');
      return;
    }

    const windowProp = windowClass.getWindowProperties();
    let xComBorder: number = windowProp?.drawableRect.left || 0;
    let xComTop: number = windowProp?.drawableRect.top || 0;
    // Per-side borders (main round 95, Bug 2): native frames carry only a TOP
    // caption, so the symmetric "+2x left" skewed the min/max height by one
    // caption every time the engine re-applied its limits.
    let xComRight: number = 0;
    let xComBottom: number = 0;
    if (windowProp && windowProp.drawableRect.width > 0 && windowProp.drawableRect.height > 0) {
      xComRight = Math.max(0, windowProp.windowRect.width -
        windowProp.drawableRect.left - windowProp.drawableRect.width);
      xComBottom = Math.max(0, windowProp.windowRect.height -
        windowProp.drawableRect.top - windowProp.drawableRect.height);
    }


    // R5: the bridge speaks CSS/DIP (Electron semantics); window.WindowLimits is
    // px. Without this the min/max limits were enforced at 1/density of the
    // intended size (a 450-DIP minimum behaved like 200 DIP, so content could be
    // clipped). Borders below are already px.
    let densityPx: number = 1;
    try {
      const d: number = display.getDefaultDisplaySync().densityPixels;
      if (d > 0) {
        densityPx = d;
      }
    } catch (densityException) {
      densityPx = 1;
    }
    const toPx = (v: number): number => v === 0 ? 0 : Math.round(v * densityPx);

    try {
      let windowLimits: window.WindowLimits = {
        minWidth: toPx(minWidth) === 0 ? 0 : toPx(minWidth) + xComBorder + xComRight,
        minHeight: toPx(minHeight) === 0 ? 0 : toPx(minHeight) + xComTop + xComBottom,
        maxWidth: toPx(maxWidth) === 0 ? 0 : toPx(maxWidth) + xComBorder + xComRight,
        maxHeight: toPx(maxHeight) === 0 ? 0 : toPx(maxHeight) + xComTop + xComBottom,
      };
      windowClass.setWindowLimits(windowLimits, true)
        .catch((err: BusinessError) => {
          LogUtil.error(TAG, 'Failed to change the window limits. Cause: ' + JSON.stringify(err));
        });
    } catch (exception) {
      LogUtil.error(TAG, 'change the window limits exception. Cause:' + JSON.stringify(exception));
    }
  }

  @LogMethod
  setWindowButtonVisibility(id: number, visible: boolean) {
    this.windowButtonVisibility.set(id, visible);
    let windowClass = this.getWindow(id);
    if (!windowClass) {
      LogUtil.warn(TAG, `Window is not ready when setting title button visibility, id: ${id}.`);
      return;
    }
    if (this.ctxAdapter.isPadNormalModel()) {
      LogUtil.info(TAG, 'tablet free multi-window model is disabled');
      return;
    }
    try {
      windowClass.setWindowTitleButtonVisible(visible, visible, visible);
    } catch (exception) {
      LogUtil.error(TAG, 'Failed to set window title button visibility. Cause: ' + JSON.stringify(exception));
    }
  }

  @LogMethod
  getWindowButtonVisibility(id: number): boolean {
    return this.windowButtonVisibility.get(id) ?? true;
  }

  @LogMethod
  maximize(id: number) {
    let windowClass = this.getWindow(id);
    if (!windowClass) {
      LogUtil.error(TAG, 'Failed to obtain the main window.');
      return;
    }
    // main Round 111 / Round-6: the touch REGIME is "already the display". A
    // live free window (自由多窗 with the pcmode switch OFF) is a normal
    // windowed window and its maximize must go through.
    if (this.isTouchRegime(windowClass)) {
      LogUtil.info(TAG, 'maximize ignored: touch regime window is already the display');
      return;
    }

    if (windowClass.getWindowStatus() === window.WindowStatusType.MAXIMIZE) {
      return;
    }

    try {
      windowClass.maximize(window.MaximizePresentation.EXIT_IMMERSIVE).then(() => {
        LogUtil.info(TAG, 'Succeeded in maximizing the window.');
      }).catch((err: BusinessError) => {
        LogUtil.error(TAG, 'Failed to maximize the window. Cause:' + JSON.stringify(err));
      });
      // Round-4 audit §4.3: the updateAvoidAreaStatus(false) branch that lived
      // here was unreachable (same predicate as the touch guard at the top),
      // and its legacy semantics silently forced layout-fullscreen(true).
      // Window shape has ONE owner: ohsidianApplyWindowMode.
    } catch (exception) {
      LogUtil.error(TAG, 'maximize the window exception. Cause:' + JSON.stringify(exception));
    }
  }

  @LogMethod
  unMaximize(id: number) {
    let windowClass = this.getWindow(id);
    if (!windowClass) {
      LogUtil.error(TAG, 'Failed to obtain the main window.');
      return;
    }

    try {
      windowClass.recover().then(() => {
        LogUtil.info(TAG, 'Succeeded in setting the system bar to be invisible.');
      }).catch((err: BusinessError) => {
        LogUtil.error(TAG, 'Failed to recover the window. Cause: ' + JSON.stringify(err));
      });
    } catch (exception) {
      LogUtil.error(TAG, 'recover the window exception. Cause:' + JSON.stringify(exception));
    }
  }

  @LogMethod
  minimize(id: number) {
    let windowClass = this.getWindow(id);
    if (!windowClass) {
      LogUtil.error(TAG, 'Failed to obtain the main window.');
      return;
    }
    // main Round 111 / Round-6: a touch-REGIME window has no minimised state;
    // a live free window does.
    if (this.isTouchRegime(windowClass)) {
      LogUtil.warn(TAG, 'minimize ignored: touch regime window has no minimised state');
      return;
    }
    windowClass.minimize()
      .catch((err: BusinessError) => {
        LogUtil.error(TAG, 'Failed to minimize the window. Cause: ' + JSON.stringify(err));
      });
  }

  @LogMethod
  setTitle(title:string, id: number) {
    let proxy = this.abilityManager.getProxy(id);
    proxy?.setWindowTitle(title);
  }

  @LogMethod
  relaunch(): boolean {
    let applicationContext = this.ctxAdapter.getContext().getApplicationContext();
    let want: Want = {
      bundleName: this.bundleName,
      abilityName: 'EntryAbility'
    };
    try {
      applicationContext.restartApp(want);
      return true;
    } catch (err) {
      LogUtil.error(TAG, 'restartApp fail, error:' + JSON.stringify(err));
      return false;
    }
  }

  @LogMethod
  setAspectRatio(id: number, aspectRatio: number) {
    let windowClass = this.getWindow(id);
    try {
      if (aspectRatio <= 0) {
        windowClass?.resetAspectRatio()?.then(() => {
          LogUtil.info(TAG, 'Succeeded in setting aspect ratio of window.');
        }).catch((err: BusinessError) => {
          LogUtil.error(TAG, 'Failed to set the aspect ratio of window. Cause:' + JSON.stringify(err));
        });
      } else {
        let promise = deviceInfo.sdkApiVersion < 21 ? windowClass?.setAspectRatio(aspectRatio) :
          windowClass?.setContentAspectRatio(aspectRatio, false, true);
        promise?.then(() => {
          LogUtil.info(TAG, 'Succeeded in setting aspect ratio of window.');
        }).catch((err: BusinessError) => {
          LogUtil.error(TAG, 'Failed to set the aspect ratio of window. Cause:' + JSON.stringify(err));
        });
      }
    } catch (exception) {
      LogUtil.error(TAG, 'Failed to set the aspect ratio of window. Cause: ' + JSON.stringify(exception));
    }
  }

  @LogMethod
  setUseNativeFrame(id: number, useNativeFrame: boolean) {
    // Spec v2.0 F10 / D-2: the engine reports "I want a native frame"
    // (window:useNativeFrame) - that is a REQUEST, not a write. This bridge used
    // to duplicate the whole caption policy (frameStyle + free-window
    // forceCaption + MAXIMIZE guard) and write WMS decor itself; R-04 fixed one
    // predicate drift, but a second writer always CAN drift again. Now the
    // single executor (WebAbility.ohsidianApplyWindowMode) owns every decor
    // write, and this bridge only records the request so the executor re-runs
    // within one poll tick.
    try {
      let windowName: string = '';
      try {
        const w = this.getWindow(id);
        windowName = w === undefined ? '' : ('' + w.getWindowProperties().name);
      } catch (nameException) {
        windowName = '';
      }
      WindowShapeMachine.requestUseNativeFrame(windowName, useNativeFrame);
      LogUtil.info(TAG, '[OHSidian] SetUseNativeFrame request recorded (no write):' +
        ' useNativeFrame=' + useNativeFrame + ' window=' + windowName +
        ' -> ' + WindowShapeMachine.describeFrameRequest());
    } catch (exception) {
      LogUtil.error(TAG, `Failed to record the native-frame request. Cause code: ${exception.code}, message: ${exception.message}`);
    }
  }


  @LogMethod
  setBackgroundColor(id: number, argbColor: number) {
    let windowClass = this.getWindow(id);
    const backgroundColor = WindowStyle.decimalColorToHex(argbColor);
    let data = WindowStyle.getStyleData(id) ?? {
      backgroundColor: backgroundColor,
      opacity: 1
    };
    data.backgroundColor = backgroundColor;
    WindowStyle.updateStyleData(id, data);
    WindowStyle.getUpdateStyleFunc(id)?.(data);
    windowClass?.setWindowBackgroundColor(`#${backgroundColor}`);
  }

  @LogMethod
  setOpacity(id: number, opacity: number) {
    let windowClass = this.getWindow(id);
    let data = WindowStyle.getStyleData(id) ?? {
      backgroundColor: 'ffffffff',
      opacity: opacity
    };
    data.opacity = opacity;
    WindowStyle.updateStyleData(id, data);
    WindowStyle.getUpdateStyleFunc(id)?.(data);
    windowClass?.setWindowBackgroundColor(
      `#${WindowStyle.decimalOpacityToHex(opacity)}${data.backgroundColor.slice(2)}`);
  }

  @LogMethod
  setContentProtection(id: number, enable: boolean) {
    let windowClass = this.getWindow(id);
    try {
      windowClass?.setWindowPrivacyMode(enable, (err: BusinessError) => {
        const errCode: number = err.code;
        if (errCode) {
          LogUtil.error(TAG, `Failed to set the window to privacy mode. Cause code: ${err.code}, message: ${err.message}`);
          return;
        }
        LogUtil.info(TAG, 'Succeeded in setting the window to privacy mode.');
      });
    } catch (exception) {
      LogUtil.error(TAG, `Failed to set the window to privacy mode. Cause code: ${exception.code}, message: ${exception.message}`);
    }
  }

  @LogMethod
  setMovable(id: number, movable: boolean) {
    let windowClass = this.getWindow(id);
    try {
      windowClass?.setWindowTitleMoveEnabled(movable);
    } catch (exception) {
      LogUtil.error(TAG, `Failed to set the window Movable. Cause code: ${exception.code}, message: ${exception.message}`);
    }
  }

  @LogMethod
  setResizable(id: number, resizable: boolean) {
    let windowClass = this.getWindow(id);
    try {
      windowClass?.setResizeByDragEnabled(resizable).then(() => {}).catch((err: BusinessError) => {
        LogUtil.error(TAG, `Failed to set the window resizable. Cause ${JSON.stringify(err)}`);
      });
    } catch (exception) {
      LogUtil.error(TAG, `Failed to set the window resizable. Cause code: ${exception.code}, message: ${exception.message}`);
    }
  }

  @LogMethod
  setFocusable(id: number, focusable: boolean): void {
    const windowClass = this.getWindow(id);
    try {
      windowClass?.setWindowFocusable(focusable).then(() => {
        LogUtil.info(TAG, `setWindowFocusable succeeded, id: ${id}, focusable: ${focusable}`);
      }).catch((err: BusinessError) => {
        LogUtil.error(TAG, `setWindowFocusable failed, id: ${id}: ${JSON.stringify(err)}`);
      });
    } catch (exception) {
      LogUtil.error(TAG, `setWindowFocusable threw, id: ${id}: ${JSON.stringify(exception)}`);
    }
  }

  @LogMethod
  startWindowMoving(id: number) {
    let window = this.getWindow(id);
    if (deviceInfo.sdkApiVersion >= 14) {
      window?.startMoving().then(() => {
      }).catch((err: BusinessError) => {
        LogUtil.error(TAG, `startWindowMoving fail, error info: ${JSON.stringify(err)}`);
      });
    } else {
      LogUtil.error(TAG, 'startWindowMoving fail, sdkApiVersion is less than 14');
    }
  }

  @LogMethod
  startWindowMovingWithOffset(id: number, offsetX: number, offsetY: number) {
    let window = this.getWindow(id);
    if (deviceInfo.sdkApiVersion >= 15) {
      window?.startMoving(offsetX, offsetY).then(() => {
      }).catch((err: BusinessError) => {
        LogUtil.error(TAG, `startWindowMovingWithOffset fail, error info: ${JSON.stringify(err)}`);
      });
    } else {
      LogUtil.error(TAG, 'startWindowMovingWithOffset fail, sdkApiVersion is less than 15');
    }
  }

  @LogMethod
  getWindowsByCoordinate(coordinate: PointCoordinate,
                         callback: (windowIds: Array<string>) => void) {
    let windowIds = new Array<string>();
    if (deviceInfo.sdkApiVersion >= 14) {
      try {
        window.getWindowsByCoordinate(coordinate.displayId, this.queryWindowNum,
          coordinate.x, coordinate.y).then((windows) => {
          for (let win of windows) {
            let originWindowId: number = win.getWindowProperties().id
            let windowId = this.abilityManager.getWindowIdByOriginWindow(originWindowId);
            if (windowId) {
              windowIds.push(windowId);
            }
          }
          callback(windowIds);
        }).catch((err: BusinessError) => {
          LogUtil.error(TAG, 'window.getWindowsByCoordinate fail, code:' + JSON.stringify(err.code) +
            ',message:' + JSON.stringify(err.message));
          callback(windowIds);
        });
      } catch (err) {
        LogUtil.error(TAG, 'getWindowsByCoordinate fail, error:' + JSON.stringify(err));
        callback(windowIds);
      }
    } else {
      LogUtil.error(TAG, 'getWindowsByCoordinate fail, sdkApiVersion is less than 14');
      callback(windowIds);
    }
	}

  @LogMethod
  restore(id: number) {
    let windowClass = this.getWindow(id);
    if (!windowClass) {
      LogUtil.error(TAG, 'Failed to obtain the main window.');
      return;
    }
    // OHSidian (main Round 111): restore() means "come back from MINIMIZE". On
    // the touch regime a NON-minimized window would be turned back into a
    // floating window while the app is supposed to BE the display.
    if (this.isTouchRegime(windowClass) && !this.windowIsMinimized(windowClass)) {
      LogUtil.info(TAG, 'restore ignored: window ' + id + ' is not minimized in the touch regime');
      return;
    }
    windowClass.restore().then(() => {
      LogUtil.info(TAG, 'Succeeded in restoring the window.');
    }).catch((err: BusinessError) => {
      LogUtil.error(TAG, 'Failed to restore the window. Cause: ' + JSON.stringify(err));
    });
  }

  @LogMethod
  getOriginWindowIds(windowIds: Array<number>): Array<number> {
    let originWindowIds = new Array<number>();
    try {
      for (let i = 0; i < windowIds.length; i++) {
        let originWindowId = this.abilityManager.getProxy(windowIds[i])?.getOriginWindowId();
        originWindowIds.push(originWindowId ? originWindowId : -1);
      }
    } catch (err) {
      let message = (err as BusinessError).message;
      LogUtil.error(TAG, `getOriginWindowIds failed.: ${message}`);
    }
    return originWindowIds;
  }

  @LogMethod
  shiftWindowMouseEvent(sourceId: number, targetId: number,
    callback: (result: boolean) => void): void {
    if (deviceInfo.sdkApiVersion >= 15) {
      try {
        let sourceOriginWindowId = this.abilityManager.getProxy(sourceId)?.getOriginWindowId();
        let targetOriginWindowId = this.abilityManager.getProxy(targetId)?.getOriginWindowId();
        window.shiftAppWindowPointerEvent(sourceOriginWindowId, targetOriginWindowId).then(() => {
          LogUtil.info(TAG, 'shiftWindowEvent success.');
          callback(true);
        }).catch((err: BusinessError) => {
          LogUtil.error(TAG, 'Failed to shiftWindowEvent. Cause: ' + JSON.stringify(err));
          callback(false);
        })
      } catch (err) {
        let message = (err as BusinessError).message;
        LogUtil.error(TAG, `shiftWindowEvent failed.: ${message}`);
        callback(false);
      }
    } else {
      LogUtil.error(TAG, 'shiftWindowEvent fail, sdkApiVersion is less than 15');
      callback(false);
    }
  }

  @LogMethod
  bind(id: string, callback: (nodeContent: NodeContent | undefined) => void) {
    let nodeContent = this.nodeHandleManager.getNodeContent(id);
    if (!nodeContent) {
      LogUtil.warn(TAG, 'bind node handle with node content failed, not find node content for id' + id);
      callback(undefined);
      return;
    }
    callback(nodeContent);
  }

  @LogMethod
  unbind(id: string, callback: (nodeContent: NodeContent | undefined) => void) {
    let nodeContent = this.nodeHandleManager.getNodeContent(id);
    if (!nodeContent) {
      LogUtil.warn(TAG, 'unbind node handle with node content failed, not find node content for id' + id);
      callback(undefined);
      return;
    }
    callback(nodeContent);
  }

  @LogMethod
  shiftWindowTouchEvent(sourceId: number, targetId: number,
    fingerId: number, callback: (result: boolean) => void): void {
    if (deviceInfo.sdkApiVersion >= 20) {
      try {
        let sourceOriginWindowId = this.abilityManager.getProxy(sourceId)?.getOriginWindowId();
        let targetOriginWindowId = this.abilityManager.getProxy(targetId)?.getOriginWindowId();
        window.shiftAppWindowTouchEvent(sourceOriginWindowId, targetOriginWindowId, fingerId).then(() => {
          LogUtil.info(TAG, 'shiftWindowTouchEvent success.');
          callback(true);
        }).catch((err: BusinessError) => {
          LogUtil.error(TAG, 'Failed to shiftWindowTouchEvent. Cause: ' + JSON.stringify(err));
          callback(false);
        })
      } catch (err) {
        let message = (err as BusinessError).message;
        LogUtil.error(TAG, `shiftWindowTouchEvent failed.: ${message}`);
        callback(false);
      }
    } else {
      LogUtil.error(TAG, 'shiftWindowTouchEvent fail, sdkApiVersion is less than 20');
      callback(false);
    }
  }

  @LogMethod
  showHuaweiQuickLogin(
      id: number,
      show: boolean,
      bounds: WindowBound,
      callback: (resultJson: string) => void): void {
    const logPrefix: string = `[QuickLogin][ownerWindowId=${id}]`;
    const makeLoginFailure = (errorCode: string, errorMessage: string): ILoginInfo => ({
      resultSchemaVersion: 1,
      status: false,
      authCode: '',
      unionId: '',
      openId: '',
      idToken: '',
      anonymousPhone: '',
      errorCode: errorCode,
      errorMessage: errorMessage
    });

    LogUtil.info(TAG,
      `${logPrefix} request received, show=${show}, bounds=(${bounds.left},${bounds.top},${bounds.width},${bounds.height}), ` +
      `activeOwner=${this.loginWindowOwnerId === null ? 'none' : this.loginWindowOwnerId}`);

    if (!show) {
      if (this.loginWindowOwnerId === id) {
        this.loginWindowRequestedVisible = false;
        LogUtil.info(TAG, `${logPrefix} temporary hide requested`);
        this.loginWindowReconcile?.();
      }
      return;
    }

    if (this.loginWindow || this.loginWindowOwnerId !== null) {
      if (this.loginWindowOwnerId === id) {
        this.loginWindowRequestedVisible = true;
        this.loginWindowBounds = bounds;
        LogUtil.info(TAG, `${logPrefix} existing request will be shown with updated bounds`);
        this.loginWindowReconcile?.();
      } else {
        LogUtil.warn(TAG, `${logPrefix} rejected because another quick login request is active`);
        callback(JSON.stringify(
          makeLoginFailure('LOGIN_IN_PROGRESS', 'A quick login window is already open')));
      }
      return;
    }

    const activeContext = this.ctxAdapter.getActiveContext() as common.UIAbilityContext;
    if (!activeContext) {
      callback(JSON.stringify(
        makeLoginFailure('CONTEXT_UNAVAILABLE', 'Failed to get active UI context')));
      return;
    }

    const config: window.Configuration = {
      name: 'quick_login',
      windowType: window.WindowType.TYPE_DIALOG,
      ctx: activeContext
    };
    let createCancelled: boolean = false;
    this.loginWindowOwnerId = id;
    this.loginWindowRequestedVisible = true;
    this.loginWindowAccountUeaActive = false;
    this.loginWindowBounds = bounds;
    this.loginWindowCleanup = () => {
      createCancelled = true;
      this.loginWindowOwnerId = null;
      this.loginWindowCleanup = null;
      this.loginWindowReconcile = null;
      this.loginWindowRequestedVisible = false;
      this.loginWindowAccountUeaActive = false;
      this.loginWindowBounds = null;
      callback(JSON.stringify(
        makeLoginFailure('LOGIN_CANCELLED', 'Quick login window was closed')));
    };

    LogUtil.info(TAG, `${logPrefix} creating TYPE_DIALOG login window`);
    window.createWindow(config, (err: BusinessError, windowClass: window.Window) => {
      if (err.code) {
        LogUtil.error(TAG,
          `${logPrefix} failed to create login window, errorCode=${err.code}, errorMessage=${err.message}`);
        if (!createCancelled) {
          this.loginWindowOwnerId = null;
          this.loginWindowCleanup = null;
          this.loginWindowReconcile = null;
          this.loginWindowRequestedVisible = false;
          this.loginWindowAccountUeaActive = false;
          this.loginWindowBounds = null;
          callback(JSON.stringify(
            makeLoginFailure('CREATE_WINDOW_FAILED', 'Failed to create quick login window')));
        }
        return;
      }
      if (createCancelled) {
        windowClass.destroyWindow();
        return;
      }

      this.loginWindow = windowClass;
      let completed: boolean = false;
      let destroyed: boolean = false;
      let contentLoaded: boolean = false;
      const applyLatestBounds = (): void => {
        const latestBounds = this.loginWindowBounds;
        if (!latestBounds || destroyed) {
          return;
        }
        windowClass.moveWindowTo(latestBounds.left, latestBounds.top, (moveError: BusinessError) => {
          if (moveError.code) {
            LogUtil.error(TAG,
              `${logPrefix} failed to move login window, errorCode=${moveError.code}, errorMessage=${moveError.message}`);
          }
        });
        windowClass.resize(latestBounds.width, latestBounds.height, (resizeError: BusinessError) => {
          if (resizeError.code) {
            LogUtil.error(TAG,
              `${logPrefix} failed to resize login window, errorCode=${resizeError.code}, errorMessage=${resizeError.message}`);
          }
        });
      };
      const reconcileVisibility = (): void => {
        if (!contentLoaded || destroyed || completed) {
          return;
        }
        // Account Kit presents verification UI through this dialog's UI context.
        // Keep both the host window and Login.ets ancestry visible and interactive
        // while UEA is active so verification fields retain their input path.
        const shouldShow = this.loginWindowRequestedVisible || this.loginWindowAccountUeaActive;
        if (shouldShow) {
          windowClass.setWindowTouchable(true);
          windowClass.setWindowFocusable(true);
          applyLatestBounds();
          windowClass.showWindow((showError: BusinessError) => {
            if (showError.code) {
              LogUtil.error(TAG,
                `${logPrefix} failed to show login window, errorCode=${showError.code}, errorMessage=${showError.message}`);
              return;
            }
            LogUtil.info(TAG,
              `${logPrefix} login window available, accountUeaActive=${this.loginWindowAccountUeaActive}`);
            const latestShouldShow =
              this.loginWindowRequestedVisible || this.loginWindowAccountUeaActive;
            if (!destroyed && !completed && !latestShouldShow) {
              reconcileVisibility();
            }
          });
          return;
        }
        windowClass.setWindowTouchable(false);
        windowClass.setWindowFocusable(false);
        windowClass.moveWindowTo(-100000, -100000, (moveError: BusinessError) => {
          if (moveError.code) {
            LogUtil.error(TAG,
              `${logPrefix} failed to suspend login window, errorCode=${moveError.code}, errorMessage=${moveError.message}`);
            return;
          }
          LogUtil.info(TAG,
            `${logPrefix} login window temporarily hidden, requestedVisible=${this.loginWindowRequestedVisible}, ` +
            `accountUeaActive=${this.loginWindowAccountUeaActive}`);
          if (!destroyed && !completed &&
            this.loginWindowRequestedVisible && !this.loginWindowAccountUeaActive) {
            reconcileVisibility();
          }
        });
      };
      this.loginWindowReconcile = reconcileVisibility;

      const destroyLoginWindow = (): void => {
        if (destroyed) {
          return;
        }
        destroyed = true;
        if (this.loginWindow === windowClass) {
          this.loginWindow = null;
          this.loginWindowOwnerId = null;
          this.loginWindowCleanup = null;
          this.loginWindowReconcile = null;
          this.loginWindowRequestedVisible = false;
          this.loginWindowAccountUeaActive = false;
          this.loginWindowBounds = null;
        }
        windowClass.destroyWindow((destroyError: BusinessError) => {
          if (destroyError.code) {
            LogUtil.error(TAG,
              `${logPrefix} failed to destroy login window, errorCode=${destroyError.code}, errorMessage=${destroyError.message}`);
          } else {
            LogUtil.info(TAG, `${logPrefix} login window destroyed`);
          }
        });
      };
      const emitLoginResult = (loginInfo: ILoginInfo): void => {
        let resultJson: string;
        try {
          resultJson = JSON.stringify(loginInfo);
        } catch (serializationError) {
          LogUtil.error(TAG, `${logPrefix} failed to serialize login result`);
          resultJson = JSON.stringify(
            makeLoginFailure('RESULT_SERIALIZATION_FAILED', 'Failed to serialize quick login result'));
        }
        callback(resultJson);
      };
      const finish = (loginInfo: ILoginInfo): void => {
        if (completed) {
          LogUtil.warn(TAG, `${logPrefix} duplicate terminal callback ignored`);
          return;
        }
        completed = true;
        LogUtil.info(TAG,
          `${logPrefix} terminal callback received, status=${loginInfo.status}, errorCode=${loginInfo.errorCode ?? 'none'}, ` +
          `authCodePresent=${loginInfo.authCode.length > 0}, idTokenPresent=${loginInfo.idToken.length > 0}, ` +
          `anonymousPhonePresent=${loginInfo.anonymousPhone.length > 0}`);
        emitLoginResult(loginInfo);
        destroyLoginWindow();
      };
      this.loginWindowCleanup = () => {
        if (!completed) {
          completed = true;
          emitLoginResult(makeLoginFailure('LOGIN_CANCELLED', 'Quick login window was closed'));
        }
        destroyLoginWindow();
      };

      const parameters: Record<string, ILogin> = {
        'login': {
          loginCallbackFunc: finish,
          accountUeaStateCallbackFunc: (active: boolean) => {
            if (completed || destroyed || this.loginWindowOwnerId !== id) {
              return;
            }
            this.loginWindowAccountUeaActive = active;
            LogUtil.info(TAG, `${logPrefix} Account Kit UEA state updated, active=${active}`);
            reconcileVisibility();
          },
          ownerWindowId: id
        }
      };
      const storage = new LocalStorage(parameters);
      windowClass.loadContent('pages/Login', storage, (loadError: BusinessError) => {
        if (loadError.code) {
          LogUtil.error(TAG,
            `${logPrefix} failed to load pages/Login, errorCode=${loadError.code}, errorMessage=${loadError.message}`);
          finish(makeLoginFailure('LOAD_CONTENT_FAILED', 'Failed to load quick login content'));
          return;
        }
        windowClass.setWindowBackgroundColor('#00000000');
        contentLoaded = true;
        reconcileVisibility();
      });
    });
  }

  @LogMethod
  closeHuaweiQuickLogin(id: number): void {
    const logPrefix: string = `[QuickLogin][ownerWindowId=${id}]`;
    if (this.loginWindowOwnerId !== id) {
      LogUtil.warn(TAG,
        `${logPrefix} close ignored; activeOwner=${this.loginWindowOwnerId === null ? 'none' : this.loginWindowOwnerId}`);
      return;
    }
    LogUtil.info(TAG, `${logPrefix} terminal close requested`);
    this.loginWindowCleanup?.();
  }

  @LogMethod
  setWindowIcon(id: number, icon: NotificationAdapterImage): void {
    if (deviceInfo.sdkApiVersion < 22) {
      LogUtil.error(TAG, 'setWindowIcon fail, sdkApiVersion is less than 22');
      return;
    }

    const context = this.abilityManager.getProxy(id)?.getWindowContext() as common.UIAbilityContext;
    if (context === undefined) {
      LogUtil.error(TAG, `getWindowContext() failed, windowId: ${id}`);
      return;
    }
    const options: image.InitializationOptions = {
      editable: false,
      pixelFormat: image.PixelMapFormat.BGRA_8888,
      size: { height: icon.height, width: icon.width }
    };
    image.createPixelMap(icon.buff, options).then((pixelMap) => {
      context.setMissionWindowIcon(pixelMap).catch((err: BusinessError) => {
        LogUtil.error(TAG, `setMissionWindowIcon failed, err: ${JSON.stringify(err)}`);
      });
    }).catch((err: BusinessError) => {
      LogUtil.error(TAG, `createPixelMap failed, err: ${JSON.stringify(err)}`);
    });
  }

  @LogMethod
  setWindowShadow(id: number, hasShadow: boolean): void {
    const windowClass = this.getWindow(id);
    if (windowClass === undefined) {
      LogUtil.info(TAG, `[shadow] Window is not ready; state remains queued, id: ${id}`);
      return;
    }
    this.applyShadow(windowClass, id, hasShadow);
  }

  // ===== OHSidian parity (main 2.3.0) =====
  // Window-form helpers and window-state bridges the upstream v40 shell
  // dropped. Rebuilt on the v40 surface. Round-6: main's WindowShapeMachine is
  // ported; the live WebAbility binds it, and these predicates read the pc
  // mode from it (one source, no settings IPC per call) plus the live window
  // status for the free-window form (see isTouchRegime).

  private isFullscreenWindow(windowClass: window.Window | undefined): boolean {
    if (!windowClass) {
      return false;
    }
    try {
      return windowClass.getWindowStatus() === window.WindowStatusType.FULL_SCREEN;
    } catch (exception) {
      return false;
    }
  }

  private isTouchFullscreen(windowClass: window.Window | undefined): boolean {
    if (!this.isFullscreenWindow(windowClass)) {
      return false;
    }
    return this.isTouchRegime(windowClass);
  }

  private touchWindowAlreadyDisplay(windowClass: window.Window | undefined): boolean {
    if (!windowClass || !this.isTouchRegime(windowClass)) {
      return false;
    }
    try {
      const st: number = windowClass.getWindowStatus() as number;
      return st === window.WindowStatusType.FULL_SCREEN || st === window.WindowStatusType.MAXIMIZE;
    } catch (exception) {
      LogUtil.warn(TAG, 'fullscreen guard status read failed: ' + JSON.stringify(exception));
      return false;
    }
  }

  private windowIsMinimized(windowClass: window.Window | undefined): boolean {
    if (!windowClass) {
      return false;
    }
    try {
      return windowClass.getWindowStatus() === window.WindowStatusType.MINIMIZE;
    } catch (exception) {
      LogUtil.warn(TAG, 'minimize status read failed: ' + JSON.stringify(exception));
      return false;
    }
  }

  private isTouchFormFactorStrict(): boolean {
    if (deviceInfo.deviceType === 'phone') {
      return true;
    }
    if (deviceInfo.deviceType !== 'tablet') {
      return false;
    }
    // Round-6: the live WebAbility publishes its resolved pc mode through the
    // shared shape machine - one source, no settings IPC per bridge call. The
    // settings read below is the fallback before any window has bound.
    const shared: WindowShapeMachine | null = WindowShapeMachine.sharedMachine();
    if (shared !== null) {
      return !shared.isPcMode();
    }
    try {
      const ctx = this.ctxAdapter.getActiveContext() || this.ctxAdapter.getContext();
      // Round-5 F6: same key, same default, same predicate as WebAbility
      // .ohsidianRefreshTouchTablet (default 'false' = touch tablet). The old
      // default 'true' read a MISSING key as PC mode here while WebAbility
      // read it as touch mode, so setBounds' touch-fullscreen skip and the
      // viewport base disagreed about the same window.
      const value: string = settings.getValueSync(ctx, 'window_pcmode_switch_status',
        'false', settings.domainName.USER_PROPERTY);
      return value !== 'true';
    } catch (exception) {
      LogUtil.warn(TAG, 'touch form factor read failed, not skipping setBounds: ' +
        JSON.stringify(exception));
      return false;
    }
  }

  // main inWindowForm() for the adapter side: PC mode OR a live free window.
  private inWindowForm(windowClass: window.Window | undefined): boolean {
    if (this.isTabletPcMode() || deviceInfo.deviceType === '2in1') {
      return true;
    }
    // Round-12 (audit F1/M2): 自由多窗 is a PROCESS-level fact. Inside it the
    // window status is FULL_SCREEN/MAXIMIZE, so a status-only predicate answers
    // the opposite of WebAbility and the two writers fight over the decor. The
    // shape machine carries the flag WebAbility maintains.
    if (WindowShapeMachine.isFreeWindowMode()) {
      return true;
    }
    if (!windowClass) {
      return false;
    }
    try {
      const st: number = windowClass.getWindowStatus() as number;
      return st === window.WindowStatusType.FLOATING || st === window.WindowStatusType.SPLIT_SCREEN;
    } catch (exception) {
      return false;
    }
  }

  // The touch regime: touch tablet AND not a live free window. Touch-regime
  // only actions (ignore maximize/minimize/restore) gate on this, so a
  // 自由多窗 floating window keeps its pcmode switch OFF and still gets them.
  private isTouchRegime(windowClass: window.Window | undefined): boolean {
    return this.isTouchFormFactorStrict() && !this.inWindowForm(windowClass);
  }

  private getDisplayDensity(): number {
    try {
      let d = display.getDefaultDisplaySync().densityPixels;
      if (d && d > 0) {
        return d;
      }
    } catch (exception) {
      LogUtil.warn(TAG, 'getDisplayDensity failed: ' + JSON.stringify(exception));
    }
    return 1;
  }

  private isTabletPcMode(): boolean {
    try {
      let ctx = this.ctxAdapter.getActiveContext() || this.ctxAdapter.getContext();
      let value = settings.getValueSync(ctx, 'window_pcmode_switch_status', 'false',
        settings.domainName.USER_PROPERTY);
      return value === 'true';
    } catch (exception) {
      LogUtil.warn(TAG, 'isTabletPcMode read failed: ' + JSON.stringify(exception));
      return false;
    }
  }

  private applyWindowTitleButtonVisible(id: number) {
    let proxy = this.abilityManager.getProxy(id);
    let preferences: WindowPreferences | undefined = proxy?.getWindowPreferences();
    if (!preferences) {
      return;
    }
    const win = proxy?.getWindow();
    const preferenceSnapshot: WindowPreferences = preferences;
    try {
      win?.setWindowTitleButtonVisible(preferenceSnapshot.maximizable,
        preferenceSnapshot.minimizable, preferenceSnapshot.closable);
    } catch (e) { LogUtil.warn(TAG, 'titleButtons failed: ' + JSON.stringify(e)); }
  }

  private showWindowTitleButtons(id: number) {
    let proxy = this.abilityManager.getProxy(id);
    let preferences: WindowPreferences | undefined = proxy?.getWindowPreferences();
    if (preferences) {
      preferences.maximizable = true;
      preferences.minimizable = true;
      preferences.closable = true;
      proxy?.setWindowPreferences(preferences);
    }
    const titleButtonWin = proxy?.getWindow();
    try {
      titleButtonWin?.setWindowTitleButtonVisible(true, true, true);
    } catch (e) { LogUtil.warn(TAG, 'titleButtons failed: ' + JSON.stringify(e)); }
  }

  @LogMethod
  ohsidian_setMaximizable(id: number, maximizable: boolean) {
    let proxy = this.abilityManager.getProxy(id);
    let preferences: WindowPreferences | undefined = proxy?.getWindowPreferences();
    if (preferences) {
      preferences.maximizable = maximizable;
      proxy?.setWindowPreferences(preferences);
      this.applyWindowTitleButtonVisible(id);
    }
    let windowStage = proxy?.getWindowStage();
    if (!maximizable) {
      windowStage?.setSupportedWindowModes([bundleManager.SupportWindowMode.FLOATING]);
    } else {
      windowStage?.setSupportedWindowModes([bundleManager.SupportWindowMode.FLOATING, bundleManager.SupportWindowMode.SPLIT, bundleManager.SupportWindowMode.FULL_SCREEN]);
    }
  }

  @LogMethod
  ohsidian_setMinimizable(id: number, minimizable: boolean) {
    let proxy = this.abilityManager.getProxy(id);
    let preferences: WindowPreferences | undefined = proxy?.getWindowPreferences();
    if (preferences) {
      preferences.minimizable = minimizable;
      proxy?.setWindowPreferences(preferences);
      this.applyWindowTitleButtonVisible(id);
    }
  }

  @LogMethod
  ohsidian_setClosable(id: number, closable: boolean) {
    let proxy = this.abilityManager.getProxy(id);
    let preferences: WindowPreferences | undefined = proxy?.getWindowPreferences();
    if (preferences) {
      preferences.closable = closable;
      proxy?.setWindowPreferences(preferences);
      this.applyWindowTitleButtonVisible(id);
    }
  }

  @LogMethod
  ohsidian_setAlwaysOnTop(id: number, onTop: boolean) {
    let windowClass = this.getWindow(id);
    try {
      let promise = windowClass?.setWindowTopmost(onTop);
      promise?.then(() => {
        LogUtil.info(TAG, `Succeeded in setting the window to be topmost.`);
      }).catch((err: BusinessError) => {
        LogUtil.warn(TAG, 'topmost failed: ' + JSON.stringify(err));
      });
    } catch (exception) {
      LogUtil.warn(TAG, 'topmost failed: ' + JSON.stringify(exception));
    }
  }

  @LogMethod
  ohsidian_setContentProtection(id: number, enable: boolean) {
    let windowClass = this.getWindow(id);
    try {
      windowClass?.setWindowPrivacyMode(enable, (err: BusinessError) => {
        const errCode: number = err.code;
        if (errCode) {
          LogUtil.error(TAG, `Failed to set the window to privacy mode. Cause code: ${err.code}, message: ${err.message}`);
          return;
        }
        LogUtil.info(TAG, 'Succeeded in setting the window to privacy mode.');
      });
    } catch (exception) {
      LogUtil.error(TAG, `Failed to set the window to privacy mode. Cause code: ${exception.code}, message: ${exception.message}`);
    }
  }

  @LogMethod
  ohsidian_setWindowModal(modal: boolean, id: number) {
    let windowStage = this.abilityManager.getProxy(id)?.getWindowStage();
    try {
      windowStage?.setWindowModal(modal);
    } catch (e) { LogUtil.warn(TAG, 'modal failed: ' + JSON.stringify(e)); }
  }

  @LogMethod
  ohsidian_getWindowStatus(id: number): window.WindowStatusType {
    // Handover I7: this is a bridge the engine calls directly, so a throw here
    // would surface as an engine-side failure; answer UNDEFINED instead (the
    // engine already handles "unknown" by not changing anything).
    try {
      let windowClass = this.getWindow(id);
      let type = windowClass?.getWindowStatus();
      if (type !== undefined) {
        return type;
      }
    } catch (statusException) {
      LogUtil.warn(TAG, 'getWindowStatus bridge read failed: ' + JSON.stringify(statusException));
    }
    return window.WindowStatusType.UNDEFINED;
  }

  @LogMethod
  ohsidian_shiftWindowEvent(sourceId: number, targetId: number,
    callback: (result: boolean) => void): void {
    if (deviceInfo.sdkApiVersion >= 15) {
      try {
        let sourceOriginWindowId = this.abilityManager.getProxy(sourceId)?.getOriginWindowId();
        let targetOriginWindowId = this.abilityManager.getProxy(targetId)?.getOriginWindowId();
        window.shiftAppWindowPointerEvent(sourceOriginWindowId, targetOriginWindowId).then(() => {
          LogUtil.info(TAG, 'shiftWindowEvent success.');
          callback(true);
        }).catch((err: BusinessError) => {
          LogUtil.error(TAG, 'Failed to shiftWindowEvent. Cause: ' + JSON.stringify(err));
          callback(false);
        })
      } catch (err) {
        let message = (err as BusinessError).message;
        LogUtil.error(TAG, `shiftWindowEvent failed.: ${message}`);
        callback(false);
      }
    } else {
      LogUtil.error(TAG, 'shiftWindowEvent fail, sdkApiVersion is less than 15');
      callback(false);
    }
  }

  private bringWindowToFront(windowClass: window.Window): void {
    try {
      windowClass.restore()
        .catch((restoreError: BusinessError) => {
          LogUtil.warn(TAG, 'restore minimised window failed: ' + JSON.stringify(restoreError));
        })
        .then(() => windowClass.show())
        .then(() => {
          LogUtil.info(TAG, 'showAbility rejected; minimised window restored and shown');
        })
        .catch((err: BusinessError) => {
          LogUtil.warn(TAG, 'bring window to front failed: ' + JSON.stringify(err));
        });
    } catch (exception) {
      LogUtil.warn(TAG, 'bring window to front threw: ' + JSON.stringify(exception));
    }
  }
};
