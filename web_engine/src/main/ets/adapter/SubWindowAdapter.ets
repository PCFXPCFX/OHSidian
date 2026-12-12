// Copyright (c) 2024 Huawei Device Co., Ltd. All rights reserved.
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

import { inject, injectable } from 'inversify';
import window from '@ohos.window';
import { display } from '@kit.ArkUI';
import { IParams,
         ISubWindowInfo,
         NewWindowParam,
         WindowBound,
         AdapterType } from '../interface/CommonInterface';
import { AbilityManager } from '../common/AbilityManager';
import { BaseAdapter } from '../common/BaseAdapter';
import LogUtil from '../utils/LogUtil';
import LogMethod from '../common/LogDecorator';
import { BusinessError } from '@kit.BasicServicesKit';
import { deviceInfo } from '@kit.BasicServicesKit';
import { SystemFloatingWindowManager } from '../common/SystemFloatingWindowManager';
import { NodeHandleManager } from '../common/NodeHandleManager';
import { WindowStyle } from '../common/WindowStyle';
import { ContextAdapter } from './ContextAdapter';

const TAG: string = 'SubWindow';
const FEEDBACK_X: number = 2;
const MAX_TOTAL_SUB_WINDOW_NUM: number = 20;

@injectable()
export class SubWindowAdapter extends BaseAdapter {
  private abilityManager: AbilityManager;
  private ctxAdapter: ContextAdapter;
  private systemFloatingWindowManager: SystemFloatingWindowManager;
  private subWindowList: (ISubWindowInfo)[] = [];
  private reusableSubWindow: Map<string, (ISubWindowInfo)[]> =
    new Map<string, (ISubWindowInfo)[]>();
  private globalCache: (ISubWindowInfo)[] = [];
  private nodeHandleManager: NodeHandleManager;
  private backgroundColors: Map<string, string> = new Map<string, string>();
  private pendingShows: Map<string, number> = new Map<string, number>();
  private showRequestSequence: number = 0;

  constructor(
    @inject(AbilityManager) abilityManager: AbilityManager,
    @inject(ContextAdapter) ctxAdapter: ContextAdapter,
    @inject(SystemFloatingWindowManager) systemFloatingWindowManager: SystemFloatingWindowManager,
    @inject(NodeHandleManager) nodeHandleManager: NodeHandleManager,
  ) {
    super();
    this.abilityManager = abilityManager;
    this.ctxAdapter = ctxAdapter;
    this.systemFloatingWindowManager = systemFloatingWindowManager;
    this.nodeHandleManager = nodeHandleManager;
  }

  @LogMethod
  createSubWindow(param: NewWindowParam) {
    LogUtil.info(
        TAG,
        `[ohoswindow] in SubWindowAdapter createSubWindow, param is:\n` +
            `parent_id=${param.parent_id}\n` + `window_id=${param.window_id}\n` +
            `bounds={ left=${param.bounds.left}, top=${param.bounds.top}, ` +
            `width=${param.bounds.width}, height=${param.bounds.height} }\n` +
            `init_color_argb=${param.init_color_argb}\n` +
            `hide_title_bar=${param.hide_title_bar}\n` +
            `use_dark_mode=${param.use_dark_mode}\n` +
            `caption_button_visible=${param.caption_button_visible}\n` +
            `ability_type=${param.ability_type}\n` + `app_id=${param.app_id}`);
    let parentId = param.parent_id
    // Mobile-emulated flows send no geometry: adjustBounds would dereference
    // undefined and abort the whole sub-window creation.
    let rawBounds: WindowBound = param.bounds;
    if (rawBounds === undefined || rawBounds === null) {
      const parentWindow = this.getParentWindow(parentId);
      const parentProp = parentWindow?.getWindowProperties();
      rawBounds = parentProp !== undefined ?
        { left: parentProp.windowRect.left, top: parentProp.windowRect.top,
          width: Math.max(0, parentProp.windowRect.width), height: Math.max(0, parentProp.windowRect.height) } :
        { left: 0, top: 0, width: 800, height: 600 };
      LogUtil.warn(TAG, 'reuseSubWindow without bounds, using the parent rect');
    }
    let fixedBounds = this.adjustBounds(parentId, rawBounds);
    const para: Record<string, IParams> = {
      'subWindowParams': {
        id: param.window_id,
        size: [fixedBounds.width, fixedBounds.height],
        initColorRgb: param.init_color_argb,
      }
    };
    let subStorage: LocalStorage = new LocalStorage(para);
    subStorage.setOrCreate('windowOpacity', 1);
    this.createNewWindow(parentId, param.window_id, fixedBounds, subStorage,
      param.hide_title_bar, this.nativeContext.IsSupportNodeHandleFeature() && param.focusable,
      param.focus_on_show !== false);
  }

  @LogMethod
  reuseSubWindow(param: NewWindowParam): string {
    let parentId = param.parent_id
    // Mobile-emulated flows send no geometry: adjustBounds would dereference
    // undefined and abort the whole sub-window creation.
    let rawBounds: WindowBound = param.bounds;
    if (rawBounds === undefined || rawBounds === null) {
      const parentWindow = this.getParentWindow(parentId);
      const parentProp = parentWindow?.getWindowProperties();
      rawBounds = parentProp !== undefined ?
        { left: parentProp.windowRect.left, top: parentProp.windowRect.top,
          width: Math.max(0, parentProp.windowRect.width), height: Math.max(0, parentProp.windowRect.height) } :
        { left: 0, top: 0, width: 800, height: 600 };
      LogUtil.warn(TAG, 'reuseSubWindow without bounds, using the parent rect');
    }
    let fixedBounds = this.adjustBounds(parentId, rawBounds);
    const reusableWindow =
      this.findReuseableSubWindow(param.window_id, parentId, fixedBounds.width, fixedBounds.height);
    if (reusableWindow) {
      let proxy = this.abilityManager.getProxy(parentId);
      if (!proxy) {
        let mainWindowId = this.systemFloatingWindowManager.getMainWindowId(parentId);
        proxy = this.abilityManager.getProxy((mainWindowId as string));
      }
      // No ability => the native bind receives an undefined abilityId (the crash
      // class documented in findReuseableSubWindow). Fall back to a fresh create.
      if (!proxy) {
        LogUtil.warn(TAG, `[ohoswindow] reuseSubWindow: parent ability unresolved: ${parentId}`);
        return "";
      }
      const ownerAbilityId: string = proxy.getAbilityId();
      this.nativeContext.OnWindowCreated(ownerAbilityId, reusableWindow.subWindow.getWindowProperties().id,
        reusableWindow.subWindow.getWindowProperties().name, reusableWindow.id, AdapterType.kSubWindow);
      LogUtil.info(
          TAG,
          `[ohoswindow] in SubWindowAdapter reuseSubWindow, param is:\n` +
              `parent_id=${param.parent_id}\n` + `window_id=${param.window_id}\n` +
              `bounds={ left=${param.bounds.left}, top=${param.bounds.top}, ` +
              `width=${param.bounds.width}, height=${param.bounds.height} }\n` +
              `init_color_argb=${param.init_color_argb}\n` +
              `hide_title_bar=${param.hide_title_bar}\n` +
              `use_dark_mode=${param.use_dark_mode}\n` +
              `caption_button_visible=${param.caption_button_visible}\n` +
              `ability_type=${param.ability_type}\n` + `app_id=${param.app_id}`);
      try {
        // A pooled system window belongs to a new BrowserWindow now. Restore
        // its default input state before OnContentLoaded binds the new owner;
        // that owner then reapplies its own pending ignore-mouse request.
        const reuseId = reusableWindow.id;
        const showRequest = this.beginShowRequest(reuseId);
        const touchableReset = reusableWindow.subWindow.setWindowTouchable(true).catch((err: BusinessError) => {
          LogUtil.error(TAG, 'Failed to reset reused SubWindow touchable: ' + JSON.stringify(err));
        });
        reusableWindow.subWindow.setWindowDecorVisible(!param.hide_title_bar);
        this.enableRelativePosition(reusableWindow.subWindow);
        reusableWindow.localStorage.setOrCreate('windowOpacity', 1);
        let paramsLink: SubscribedAbstractProperty<IParams> =
          reusableWindow.localStorage.link('subWindowParams');
        let lastParams = paramsLink.get();
        lastParams.initColorRgb = param.init_color_argb;
        paramsLink.set(lastParams);
        this.resizeSubWindow(reusableWindow.subWindow, fixedBounds.width, fixedBounds.height);
        this.moveSubWindow(reusableWindow.subWindow, fixedBounds.left, fixedBounds.top, parentId);
        touchableReset.then(() => {
          // A cancelled/reassigned pool entry must not bind or show its old owner.
          if (this.pendingShows.get(reuseId) !== showRequest ||
              reusableWindow.id !== reuseId || this.findSubWindow(reuseId) !== reusableWindow) {
            return;
          }
          this.nativeContext.OnContentLoaded(ownerAbilityId, reusableWindow.subWindow.getWindowProperties().id,
            reuseId, this.nodeHandleManager.getNodeContent(reuseId));
          return reusableWindow.subWindow.setWindowFocusable(
            this.nativeContext.IsSupportNodeHandleFeature() && param.focusable);
        })
          .then(() => {
            if (this.pendingShows.get(reuseId) !== showRequest ||
              reusableWindow.id !== reuseId || this.findSubWindow(reuseId) !== reusableWindow) {
              return;
            }
            return this.showWindowWithFocus(reusableWindow.subWindow, param.focus_on_show !== false);
          })
          .catch((err: BusinessError) => {
            // A stale failure must not clear the next owner's identity.
            if (this.pendingShows.get(reuseId) === showRequest && reusableWindow.id === reuseId) {
              reusableWindow.id = "";
            }
            LogUtil.error(TAG, 'Failed to reuseSubWindow: ' + reuseId + ', err: ' + JSON.stringify(err));
          });
        return reusableWindow.id;
      } catch (e) {
        LogUtil.error(TAG,'[ohoswindow] reuseSubWindow error' + reusableWindow.id);
      }
    }
    return "";
  }

  private beginShowRequest(id: string): number {
    const request = ++this.showRequestSequence;
    this.pendingShows.set(id, request);
    return request;
  }

  private showWindowWithFocus(windowClass: window.Window, focusOnShow: boolean): Promise<void> {
    // Keep the window focusable for later clicks without activating showInactive.
    if (focusOnShow) {
      return windowClass.showWindow();
    }
    if (deviceInfo.sdkApiVersion >= 20) {
      return windowClass.showWindow({ focusOnShow: false });
    }
    // Older systems have no atomic non-activating show. Preserve their original
    // show behavior rather than race Hide/Close by toggling focus asynchronously.
    LogUtil.warn(TAG, 'showInactive requires API 20; using legacy show behavior');
    return windowClass.showWindow();
  }

  private getParentWindow(parentId: string): window.Window | undefined {
    let mainWindow = this.abilityManager.getProxy(parentId)?.getWindow();
    if (!mainWindow) {
      let mainWindowId = this.systemFloatingWindowManager.getMainWindowId(parentId);
      mainWindow = this.abilityManager.getProxy((mainWindowId as string))?.getWindow();
    }
    return mainWindow;
  }

  private adjustBounds(parentId: string, bounds: WindowBound): WindowBound {
    // Do not mutate the bounds object received from the native bridge. Popup
    // parameters can be retained and reused by the native side; changing the
    // object in place makes the correction accumulate across menu/tooltip
    // reuse and causes their anchor position to drift.
    let adjustedBounds: WindowBound = {
      left: bounds.left,
      top: bounds.top,
      width: bounds.width,
      height: bounds.height
    };
    let mainWindow = this.getParentWindow(parentId);
    if (!mainWindow) {
      return adjustedBounds;
    }
    const windowProp = mainWindow.getWindowProperties();
    // The caption sits at the TOP: adding drawableRect.left shifted the popup
    // sideways on windows whose frame has a left border.
    if (windowProp && windowProp.drawableRect.top !== 0) {
      adjustedBounds.top += windowProp.drawableRect.top;
    } else {
      // In full-screen mode, when a sub-window is created, the window is
      // moved left by two pixels to adjust its position relative to the cursor point.
      adjustedBounds.top += FEEDBACK_X;
    }
    return adjustedBounds;
  }

  // H6-02 (API 20): a sub-window follows its parent when the parent moves or
  // the free-window layout reflows. Without it a popup inside 自由多窗 stays at
  // the old screen position. Only first-level sub-windows support this; the
  // call is guarded and failing devices simply keep the old behaviour.
  private enableRelativePosition(subWindow: window.Window): void {
    try {
      if (deviceInfo.sdkApiVersion < 20) {
        return;
      }
      subWindow.setRelativePositionToParentWindowEnabled(true)
        .then(() => {
          LogUtil.info(TAG, '[ohoswindow] sub-window follows the parent window');
        })
        .catch((relativeError: BusinessError) => {
          LogUtil.warn(TAG, 'relative position not enabled: ' + JSON.stringify(relativeError));
        });
    } catch (relativeException) {
      LogUtil.warn(TAG, 'relative position call failed: ' + JSON.stringify(relativeException));
    }
  }

  private findSubWindow(id: string): ISubWindowInfo | undefined {
    for (let i = 0; i < this.subWindowList.length; i++) {
      const item = this.subWindowList[i];
      if (item && item.id === id) {
        return item;
      }
    }
    return undefined;
  }

  private findReuseableSubWindow(windowId: string, parentId: string, width: number, height: number)
    : ISubWindowInfo | undefined {
    let reusableSubWindowList = this.reusableSubWindow.get(parentId);
    if (!reusableSubWindowList) {
      return undefined;
    }
    for (let i = 0; i < reusableSubWindowList.length; i++) {
      const reusableWindow = reusableSubWindowList[i];
      if (!reusableWindow) {
        continue;
      }
      try {
        // 复用要在原生侧重新登记这个窗口(OnWindowCreated/OnContentLoaded)，而这些通知需要
        // parent 能解析出 ability。子窗不是独立 ability：popup 挂在子窗上时这里两级都取不到，
        // 继续复用会把 undefined 当作 abilityId 传给原生接口，JSBind 参数类型不匹配后原生层
        // 崩溃。因此把它当作不可复用条目摘掉(清理方式与 dc221e31983 一致)，交回上层走 Create。
        let parentProxy = this.abilityManager.getProxy(reusableWindow.parentId);
        if (!parentProxy) {
          let mainWindowId = this.systemFloatingWindowManager.getMainWindowId(reusableWindow.parentId);
          parentProxy = this.abilityManager.getProxy((mainWindowId as string));
        }
        if (!parentProxy) {
          LogUtil.warn(
            TAG,
            `[ohoswindow] drop reusable subwindow ${reusableWindow.id}, ` +
                `parent ability not found: ${reusableWindow.parentId}`);
          this.nodeHandleManager.removeNodeContent(reusableWindow.id);
          reusableSubWindowList.splice(i, 1);
          i--;
          continue;
        }
        const rect = reusableWindow.subWindow.getWindowProperties().windowRect;
        const maxDistance:number = 2;
        if (Math.abs(rect.width - width) <= maxDistance &&
          Math.abs(rect.height - height) <= maxDistance) {
          reusableSubWindowList.splice(i, 1);
          let found = false;
          for (let j = 0; j < this.globalCache.length; j++) {
            if (this.globalCache[j].parentId === reusableWindow.parentId &&
                this.globalCache[j].id === reusableWindow.id) {
              found = true;
              this.globalCache.splice(j, 1);
              break;
            }
          }
          if (!found) {
            LogUtil.error(TAG, '[ohoswindow] Global cache is inconsistent with cache of ' + reusableWindow.parentId);
          }
          LogUtil.info(TAG, `[ohoswindow] reusableWindow ${reusableWindow.id} size ${reusableSubWindowList.length}`);
          let nodeContent = this.nodeHandleManager.getNodeContent(reusableWindow.id);
          if (nodeContent == undefined) {
            LogUtil.error(TAG, 'Not find nodecontent of subwindow, id: ' + reusableWindow.id);
            return undefined;
          }
          this.nodeHandleManager.removeNodeContent(reusableWindow.id);
          this.nodeHandleManager.addNodeContent(windowId, nodeContent);
          reusableWindow.id = windowId;
          this.subWindowList.push(reusableWindow);
          return reusableWindow;
        }
      } catch (exception) {
        this.nodeHandleManager.removeNodeContent(reusableWindow.id);
        reusableSubWindowList.splice(i, 1);
        i--;
        LogUtil.warn(TAG, `[ohoswindow] Failed to find reuseable subwindow, exception ${JSON.stringify(exception)}`);
      }
    }
    return undefined;
  }

  private createNewWindow(parentId: string,
                          id: string,
                          bounds: WindowBound,
                          subStorage: LocalStorage,
                          hideTitleBar: boolean,
                          focusable: boolean,
                          focusOnShow: boolean) {
    LogUtil.info(TAG, `[ohoswindow] in SubWindowAdapter createNewWindow, id is ${id}, parent id is ${parentId}`);
    let proxy = this.abilityManager.getProxy(parentId);
    if (!proxy) {
      let mainWindowId = this.systemFloatingWindowManager.getMainWindowId(parentId);
      proxy = this.abilityManager.getProxy((mainWindowId as string));
    }
    if (!proxy) {
      proxy = this.ctxAdapter.getActiveProxy();
    }
    if (!proxy) {
      LogUtil.error(TAG, 'createNewWindow: no proxy to create the sub-window with');
      return;
    }
    proxy.createSubWindow(id, !hideTitleBar)
      .then((data: window.Window) => {
        this.nativeContext.OnWindowCreated(proxy?.getAbilityId(), data.getWindowProperties().id,
          data.getWindowProperties().name, id, AdapterType.kSubWindow);
        subStorage.setOrCreate('abilityId', proxy?.getAbilityId());
        subStorage.setOrCreate('originWindowId', data.getWindowProperties().id);
        this.initSubWindow(data, parentId, id, bounds, subStorage, hideTitleBar, focusable, focusOnShow);
      }).catch((error: BusinessError) => {
      LogUtil.error(TAG, '[ohoswindow] Failed to create the subWindow. Cause: ' + JSON.stringify(error));
    });
  }

  private initSubWindow(data: window.Window,
                        parentId: string,
                        id: string,
                        bounds: WindowBound,
                        subStorage: LocalStorage,
                        hideTitleBar: boolean,
                        focusable: boolean,
                        focusOnShow: boolean) {
    LogUtil.info(TAG, `[ohoswindow] in SubWindowAdapter initSubWindow, id is ${id}, parent id is ${parentId}`);
    try {
      let windowClass = data;
      windowClass.keepKeyboardOnFocus(true);
      this.enableRelativePosition(windowClass);
      const windowInfo: ISubWindowInfo = {
        id: id,
        parentId: parentId,
        subWindow: windowClass,
        localStorage: subStorage
      };
      this.subWindowList.push(windowInfo);
      const showRequest = this.beginShowRequest(id);

      windowClass.on('windowSizeChange', (size) => {
        const prop = data.getWindowProperties();
        let windowBound: WindowBound = {
          left: prop.windowRect.left,
          top: prop.windowRect.top,
          width: size.width,
          height: size.height
        };
        this.nativeContext.OnWindowSizeChange(windowInfo.id, windowBound);
      });

      if (this.nativeContext.IsSupportNodeHandleFeature()) {
        windowClass.on('windowRectChange', (option) => {
          this.nativeContext.OnWindowRectChange(windowInfo.id, option.rect, option.reason.valueOf());
        });
      }

      this.moveSubWindow(windowClass, bounds.left, bounds.top, parentId);
      if (bounds.width > 0 && bounds.height > 0) {
        this.resizeSubWindow(windowClass, bounds.width, bounds.height);
      }
      windowClass.loadContent(this.getContentPath(), subStorage, (err) => {
        if (err.code) {
          LogUtil.error(TAG, '[ohoswindow] Failed to load the subwindow. Cause:' + JSON.stringify(err));
          return;
        }
        if (this.pendingShows.get(id) !== showRequest) {
          return;
        }
        windowClass.setWindowFocusable(focusable)
          .then(() => {
            if (this.pendingShows.get(id) !== showRequest) {
              return;
            }
            this.showWindowWithFocus(windowClass, focusOnShow)
              .then(() => {
                try {
                  windowClass.setWindowDecorVisible(!hideTitleBar);
                  this.resizeSubWindow(windowClass, bounds.width, bounds.height);
                  this.moveSubWindow(windowClass, bounds.left, bounds.top, parentId);
                } catch (exception) {
                  LogUtil.error(TAG, '[ohoswindow] Failed to update subwindow decor. Cause: ' +
                    JSON.stringify(exception));
                }
              })
              .catch((err: BusinessError) => {
                LogUtil.error(TAG, '[ohoswindow] Failed to show SubWindow. Cause: ' + JSON.stringify(err));
              });
          }).catch(() => {
          LogUtil.error(TAG, '[ohoswindow] set focusable failed')
        });
      });
    } catch (exception) {
      LogUtil.error(TAG,'[ohoswindow] Failed to create sub window. Cause: ' + JSON.stringify(exception));
    }
  }

  private getContentPath(): string {
    if (this.nativeContext.IsSupportNodeHandleFeature()) {
      return 'pages/NodeHandleSubWindow';
    } else {
      return 'pages/SubWindow';
    }
  }

  private async resizeSubWindow(windowClass: window.Window, width: number, height: number) {
    return await windowClass.resize(width, height);
  }

  private moveSubWindow(windowClass: window.Window, x: number, y: number, parentId: string) {
    if (deviceInfo.sdkApiVersion >= 15) {
      let displayId : number | undefined;
      let mainWindow = this.getParentWindow(parentId);
      if (mainWindow) {
        const prop = mainWindow.getWindowProperties();
        displayId = prop.displayId;
      }
      try {
        let config: window.MoveConfiguration = {
          displayId: displayId
        };
        let promise = windowClass.moveWindowToAsync(x, y, config);
        promise.then(() => {
          LogUtil.info(TAG, `Succeeded in moving the window, display id: ${displayId}`);
        }).catch((err: BusinessError) => {
          LogUtil.error(TAG, `Failed to move the window. Cause code: ${err.code},
            message: ${err.message}, display id: ${displayId}`);
        });
      } catch (exception) {
        LogUtil.error(TAG, `Failed to move the window. Cause code: ${exception.code},
          message: ${exception.message}, display id: ${displayId}`);
      }
    } else {
      windowClass.moveWindowTo(x, y, (err) => {
        if (err.code) {
          LogUtil.error(TAG, 'Failed to move the subWindow. Cause:' + JSON.stringify(err));
        }
      });
    }
  }

  @LogMethod
  cancelSubWindow(id: string) {
    this.pendingShows.delete(id);
    const index = this.subWindowList.findIndex(item => item?.id === id);
    if (index === -1) {
      LogUtil.error(TAG, 'Failed to find and cancel SubWindow, id' + id);
      return;
    }
    const item = this.subWindowList[index];
    item.subWindow.minimize().catch((minimizeError: BusinessError) => {
      LogUtil.warn(TAG, 'cancelSubWindow minimize failed: ' + JSON.stringify(minimizeError));
    });
    this.addReuseWindow(item);
    this.subWindowList.splice(index, 1);
    let proxy = this.abilityManager.getProxy(item.parentId);
    if (!proxy) {
      let mainWindowId = this.systemFloatingWindowManager.getMainWindowId(item.parentId);
      proxy = this.abilityManager.getProxy((mainWindowId as string));
    }
    if (!proxy) {
      // 窗口已经 minimize 并放回复用缓存，这里只是补原生通知。parent 取不到 ability 时
      // (例如子窗已销毁)不能把 undefined 当 abilityId 传给原生接口，跳过通知即可。
      LogUtil.warn(TAG, `[ohoswindow] cancelSubWindow: parent ability not found: ${item.parentId}`);
      return;
    }
    this.nativeContext.OnContentUnloaded(proxy.getAbilityId(), item.subWindow.getWindowProperties().id, item.id);
    this.nativeContext.OnWindowClosed(proxy.getAbilityId(), item.subWindow.getWindowProperties().id);
  }

  private addReuseWindow(item: ISubWindowInfo) {
    LogUtil.info(TAG, `[ohoswindow] in SubWindowAdapter addReuseWindow.`);
    if (!item) {
      LogUtil.error(TAG, 'addReuseWindow fail');
      return;
    }
    let total = this.getTotalSubWindowNum();
    this.globalCache.push(item);
    let reuseWindowList = this.reusableSubWindow.get(item.parentId);
    if (reuseWindowList) {
      reuseWindowList.push(item);
    } else {
      this.reusableSubWindow.set(item.parentId, [item]);
    }
    if (total > MAX_TOTAL_SUB_WINDOW_NUM) {
      let oldest = this.globalCache.shift();
      if (oldest) {
        let target = this.reusableSubWindow.get(oldest.parentId);
        if (!target) {
          LogUtil.error(TAG, 'Global cache is inconsistent with cache of ' + oldest.parentId);
        } else {
          let found = false;
          for (let i = 0; i < target.length; i++) {
            if (oldest.id === target[i].id) {
              found = true;
              target.splice(i, 1);
              break;
            }
          }
          if (!found) {
            LogUtil.error(TAG, 'Global cache is inconsistent with cache of ' + oldest.parentId);
          }
        }
        oldest.subWindow.destroyWindow().catch((err: BusinessError) => {
          LogUtil.error(TAG, 'Failed to destroy the subWindow. Cause:' + JSON.stringify(err));
        });
        // Round-4 audit §5.6: every other teardown path clears the NodeContent
        // mapping; the eviction path leaked one entry per eviction.
        this.nodeHandleManager.removeNodeContent(oldest.id);
      } else {
        LogUtil.error(TAG, 'Global cache should not be empty at this point');
      }
    }
  }

  private getTotalSubWindowNum(): number {
    return this.subWindowList.length + this.globalCache.length;
  }

  @LogMethod
  hideSubWindow(id: string) {
    this.pendingShows.delete(id);
    const item = this.findSubWindow(id);
    if (item == undefined) {
      LogUtil.error(TAG, 'Failed to find and hide SubWindow, id: ' + id);
      return;
    }
    item.subWindow.minimize().catch((err: BusinessError) => {
      LogUtil.error(TAG, 'Failed to hide SubWindow. Cause: ' + JSON.stringify(err));
    });
  }

  @LogMethod
  showSubWindow(id: string, focusOnShow: boolean = true) {
    LogUtil.info(TAG, `[ohoswindow] in SubWindowAdapter showSubWindow, id is ${id}`);
    const item = this.findSubWindow(id);
    if (!item) {
      return;
    }
    this.beginShowRequest(id);
    this.showWindowWithFocus(item.subWindow, focusOnShow).catch((err: BusinessError) => {
      LogUtil.error(TAG, '[ohoswindow] Failed to show SubWindow. Cause: ' + JSON.stringify(err));
    });
  }

  @LogMethod
  setSubWindowBounds(id: string, r: WindowBound) {
    const item = this.findSubWindow(id);
    if (item == undefined) {
      LogUtil.error(TAG, 'Failed to find and set SubWindow bounds, id: ' + id);
      return;
    }
    let windowClass = item.subWindow;
    try {
      windowClass.resize(r.width, r.height, (err) => {
        if (err.code) {
          LogUtil.error(TAG, 'Failed to change the subWindow size. Cause:' + JSON.stringify(err));
          return;
        }
      });
      windowClass.moveWindowTo(r.left, r.top, (err) => {
        if (err.code) {
          LogUtil.error(TAG, 'Failed to move the subwindow. Cause:' + JSON.stringify(err));
          return;
        }
      });
    } catch (exception) {
      LogUtil.error(TAG, 'Failed to set SubWindow bounds. Cause: ' + JSON.stringify(exception));
    }
  }

  @LogMethod
  setWindowLimits(minWidth: number, minHeight: number, maxWidth: number,
                  maxHeight: number, id: string) {
    const item = this.findSubWindow(id);
    if (!item) {
      LogUtil.error(TAG, 'Failed to find and set SubWindow limits, id: ' + id);
      return;
    }
    const prop = item.subWindow.getWindowProperties();
    // Audit F5/B-12: per-side borders, same formula as AppWindowAdapter
    // (main round 95). The symmetric formula added one caption too many to
    // minHeight and one border too many to minWidth.
    const xComLeft: number = prop?.drawableRect.left || 0;
    const xComTop: number = prop?.drawableRect.top || 0;
    let xComRight: number = 0;
    let xComBottom: number = 0;
    if (prop && prop.drawableRect.width > 0 && prop.drawableRect.height > 0) {
      xComRight = Math.max(0, prop.windowRect.width - prop.drawableRect.left - prop.drawableRect.width);
      xComBottom = Math.max(0, prop.windowRect.height - prop.drawableRect.top - prop.drawableRect.height);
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

    const limits: window.WindowLimits = {
      minWidth: toPx(minWidth) === 0 ? 0 : toPx(minWidth) + xComLeft + xComRight,
      minHeight: toPx(minHeight) === 0 ? 0 : toPx(minHeight) + xComTop + xComBottom,
      maxWidth: toPx(maxWidth) === 0 ? 0 : toPx(maxWidth) + xComLeft + xComRight,
      maxHeight: toPx(maxHeight) === 0 ? 0 : toPx(maxHeight) + xComTop + xComBottom,
    };
    item.subWindow.setWindowLimits(limits, true).catch((err: BusinessError) => {
      LogUtil.error(TAG, 'Failed to set SubWindow limits: ' + JSON.stringify(err));
    });
  }

  @LogMethod
  setMovable(id: string, movable: boolean): void {
    const item = this.findSubWindow(id);
    if (!item) {
      LogUtil.error(TAG, 'Failed to find SubWindow for setMovable, id: ' + id);
      return;
    }
    item.subWindow.setWindowTitleMoveEnabled(movable);
  }

  @LogMethod
  setEnabled(id: string, enable: boolean): boolean {
    const item = this.findSubWindow(id);
    if (!item) {
      LogUtil.error(TAG, 'Failed to find and enable SubWindow, id: ' + id);
      return false;
    }
    item.subWindow.setWindowTouchable(enable).catch((err: BusinessError) => {
      LogUtil.error(TAG, 'Failed to set SubWindow touchable: ' + JSON.stringify(err));
    });
    return true;
  }

  @LogMethod
  setBackgroundColor(id: string, argbColor: number) {
    const item = this.findSubWindow(id);
    if (!item) {
      return;
    }
    const color = WindowStyle.decimalColorToHex(argbColor);
    this.backgroundColors.set(id, color);
    item.subWindow.setWindowBackgroundColor(`#${color}`);
  }

  @LogMethod
  setOpacity(id: string, opacity: number) {
    const item = this.findSubWindow(id);
    if (!item) {
      return;
    }
    const color = this.backgroundColors.get(id) ?? 'ffffffff';
    item.localStorage.setOrCreate('windowOpacity', opacity);
    item.subWindow.setWindowBackgroundColor(
      `#${WindowStyle.decimalOpacityToHex(opacity)}${color.slice(2)}`);
  }

  @LogMethod
  setContentProtection(id: string, enable: boolean) {
    const item = this.findSubWindow(id);
    try {
      item?.subWindow.setWindowPrivacyMode(enable, (err: BusinessError) => {
        if (err.code) {
          LogUtil.error(TAG, 'Failed to set SubWindow privacy mode: ' + JSON.stringify(err));
        }
      });
    } catch (exception) {
      LogUtil.error(TAG, 'Failed to set SubWindow privacy mode: ' + JSON.stringify(exception));
    }
  }

  @LogMethod
  startWindowMoving(id: string) {
    this.findSubWindow(id)?.subWindow.startMoving().catch((err: BusinessError) => {
      LogUtil.error(TAG, 'Failed to start moving SubWindow: ' + JSON.stringify(err));
    });
  }

  @LogMethod
  getOriginWindowId(id: string): number {
    try {
      return this.findSubWindow(id)?.subWindow.getWindowProperties().id ?? -1;
    } catch (exception) {
      LogUtil.error(TAG, 'Failed to get SubWindow origin id: ' + JSON.stringify(exception));
      return -1;
    }
  }

  @LogMethod
  setWindowShadow(id: string, hasShadow: boolean) {
    const item = this.findSubWindow(id);
    if (item && deviceInfo.sdkApiVersion >= 17) {
      item.subWindow.setWindowShadowRadius(hasShadow ? 15 : 0);
    }
  }

  private getWindowName(window: window.Window) {
    try {
      let prop = window.getWindowProperties();
      return prop?.name;
    } catch (error) {
      LogUtil.warn(TAG, 'Failed to get window name');
    }
    return "";
  }
}
