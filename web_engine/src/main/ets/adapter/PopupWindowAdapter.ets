/*
 * Copyright (c) 2023-2025 Haitai FangYuan Co., Ltd.
 * Redistribution and use in source and binary forms, with or without modification,
 * are permitted provided that the following conditions are met:
 *
 * 1. Redistributions of source code must retain the above copyright notice, this list of
 *    conditions and the following disclaimer.
 *
 * 2. Redistributions in binary form must reproduce the above copyright notice, this list
 *    of conditions and the following disclaimer in the documentation and/or other materials
 *    provided with the distribution.
 *
 * 3. Neither the name of the copyright holder nor the names of its contributors may be used
 *    to endorse or promote products derived from this software without specific prior written
 *    permission.
 *
 * THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS
 * "AS IS" AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO,
 * THE IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR
 * PURPOSE ARE DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT HOLDER OR
 * CONTRIBUTORS BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL,
 * EXEMPLARY, OR CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT LIMITED TO,
 * PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES; LOSS OF USE, DATA, OR PROFITS;
 * OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON ANY THEORY OF LIABILITY,
 * WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT (INCLUDING NEGLIGENCE OR
 * OTHERWISE) ARISING IN ANY WAY OUT OF THE USE OF THIS SOFTWARE, EVEN IF
 * ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
 */

import bundleManager from '@ohos.bundle.bundleManager';
import { BusinessError } from '@ohos.base';
import { Size, window } from '@kit.ArkUI';

import { AbilityManager } from '../common/AbilityManager';
import { BaseWindowAdapter } from '../common/BaseWindowAdapter';
import { ContextAdapter } from './ContextAdapter';
import { inject, injectable } from 'inversify';
import LogMethod from '../common/LogDecorator';
import LogUtil from '../utils/LogUtil';
import { NewWindowParam, WindowType, WindowBound, IParams } from "../interface/CommonInterface"
import { WindowStyle, IStyleData, IUpdateStyle } from '../common/WindowStyle';

const TAG: string = 'PopupWindow';

@injectable()
export class PopupWindowAdapter extends BaseWindowAdapter {
  private abilityManager: AbilityManager;
  private bundleName: string = 'com.huawei.ohos_electron';
  private bundleFlags = bundleManager.BundleFlag.GET_BUNDLE_INFO_WITH_APPLICATION |
                        bundleManager.BundleFlag.GET_BUNDLE_INFO_WITH_METADATA;

  constructor(
    @inject(AbilityManager) abilityManager: AbilityManager,
    @inject(ContextAdapter) ctxAdapter: ContextAdapter
  ) {
    super(ctxAdapter);
    this.abilityManager = abilityManager;

    try {
      let data = bundleManager.getBundleInfoForSelfSync(this.bundleFlags);
      this.bundleName = data.name;
    } catch (err) {
      let message = (err as BusinessError).message;
      LogUtil.error(TAG, `getBundleInfoForSelfSync failed.: ${message}`);
    }
  }

  @LogMethod
  createWindow(param: NewWindowParam) {
    let proxy = this.abilityManager.getProxy(param.parent_id);
    if (!proxy) {
      // The optional-chained call below would short-circuit into a silent
      // no-op; make the missing parent visible instead.
      LogUtil.error(TAG, 'Failed to resolve the parent proxy: ' + param.parent_id);
      return;
    }
    // Capture the owning ability's context now: the popup proxy answers
    // getWindowContext() with it for the lifetime of the window.
    this.windowContext = proxy.getWindowContext();
    proxy.createSubWindow(param.window_id)
      .then((data: window.Window) => {
        this.adjustWindow(data, param, WindowType.SUB_WINDOW);
      }).catch((err: BusinessError) => {
      LogUtil.error(TAG, 'Failed to create the subWindow. Cause: ' + JSON.stringify(err));
    });
  }

  @LogMethod
  private adjustWindow(windowClass: window.Window, param: NewWindowParam, windowType: WindowType) {
    super.initialize(param.window_id, windowClass);
    this.abilityManager?.addProxy(this);
    windowClass.setSubWindowModal(param.is_modal === true);
    // The engine can ask for a popup without geometry ({} / undefined): NaN
    // move/resize is rejected by the WMS with 1300010 and the popup stays where
    // it was created.
    const bounds: WindowBound = param.bounds;
    let left: number = 0;
    let top: number = 0;
    let width: number = 0;
    let height: number = 0;
    // Round-4 audit §6-6: no bounds at all must stay unmoved at the system
    // default position; (0,0) itself remains a legitimate popup position.
    const hasBounds: boolean = bounds !== undefined && bounds !== null;
    if (hasBounds) {
      left = bounds.left;
      top = bounds.top;
      width = bounds.width;
      height = bounds.height;
    }
    // (0,0) is a legitimate popup position: gate on validity, not on > 0.
    if (hasBounds && !isNaN(left) && !isNaN(top)) {
      windowClass.moveWindowTo(left, top, (moveError: BusinessError) => {
        if (moveError.code) {
          LogUtil.error(TAG, `${windowType} move failed. Cause:${JSON.stringify(moveError)}`);
        }
      });
    }
    if (width > 0 && height > 0) {
      windowClass.resize(width, height, (resizeError: BusinessError) => {
        if (resizeError.code) {
          LogUtil.error(TAG, `${windowType} resize failed. Cause:${JSON.stringify(resizeError)}`);
        }
      });
    }

    const para: Record<string, string | IUpdateStyle | IParams> = {
      'xcomponentId': param.window_id,
      // WebNodeHandleSubWindow reads its identity from these three keys; with only
      // xcomponentId it got abilityId='' / originWindowId=0 / params.id='' and
      // OnContentLoaded bound an empty identity, so the popup content never
      // attached to the engine (blank dropdown/date/colour panels).
      'subWindowParams': {
        id: param.window_id,
        size: [width > 0 ? width : 0, height > 0 ? height : 0],
        initColorRgb: param.init_color_argb
      },
      'updateStyle': {
        'registerUpdateStyleFunction': WindowStyle.registerUpdateStyleFunction,
        'removeUpdateStyleFunction': WindowStyle.removeUpdateStyleFunction
      }
    };
    let storage: LocalStorage = new LocalStorage(para);
    const ownerAbilityId: string = this.abilityManager.getProxy(param.parent_id)?.getAbilityId() ?? '';
    storage.setOrCreate('abilityId', ownerAbilityId);
    storage.setOrCreate('originWindowId', windowClass.getWindowProperties().id);
    windowClass.loadContent("pages/NodeHandleSubWindow", storage, (err: BusinessError) => {
      let errCode: number = err.code;
      if (errCode) {
        LogUtil.error(TAG, `${windowType} failed to load the content. Cause:${JSON.stringify(err)}`);
        return;
      }
      LogUtil.info(TAG, `${windowType} succeeded in loading the content.`);
      (windowClass as window.Window).showWindow((err: BusinessError) => {
        let errCode: number = err.code;
        if (errCode) {
          LogUtil.error(TAG, `${windowType} failed to show the window. Cause:${JSON.stringify(err)}`);
          return;
        }
        LogUtil.info(TAG, `${windowType} succeeded in showing the window.`);
      });
    });
  }

  @LogMethod
  closePopupWindow(id: number) {
    let windowClass = this.abilityManager.getProxy(id)?.getWindow();
    windowClass?.destroyWindow((err: BusinessError) => {
      let errCode: number = err.code;
      if (errCode) {
        LogUtil.error(TAG, 'Failed to destroy the window. Cause: ' + JSON.stringify(err));
        return;
      }
      // Drop the proxy registration: the singleton adapter registered itself
      // under this id, and a stale entry both blocks re-registration of a
      // new popup with the same id (addProxy dedup) and routes show/hide/
      // setBounds calls to the destroyed window.
      this.abilityManager.removeProxy(id);
      LogUtil.info(TAG, 'Succeeded in destroying the window.');
    });
  }

  @LogMethod
  showWindow(id: number) {
    let windowClass = this.abilityManager.getProxy(id)?.getWindow();
    let promise = windowClass?.showWindow();
    promise?.then(() => {
        LogUtil.info(TAG, 'Succeeded in showing the window.');
    }).catch((err: BusinessError) => {
        LogUtil.error(TAG, `Failed to show the window. Cause code: ${err.code}, message: ${err.message}`);
    });
  }

  @LogMethod
  hidePopupWindow(id: number) {
    let windowClass = this.abilityManager.getProxy(id)?.getWindow();
    let promise = windowClass?.minimize();
    promise?.then(() => {
        LogUtil.info(TAG, 'Succeeded in hiding the window.');
    }).catch((err: BusinessError) => {
        LogUtil.error(TAG, `Failed to hide the window. Cause code: ${err.code}, message: ${err.message}`);
    });
  }

  @LogMethod
  activateWindow(id: number) {
    this.showWindow(id);
  }

  @LogMethod
  setBounds(id: number,
            bounds: WindowBound) {
    let windowClass = this.abilityManager.getProxy(id)?.getWindow();
    if (!windowClass) {
      LogUtil.error(TAG, 'Failed to obtain the popup window.');
      return;
    }

    try {
      windowClass.moveWindowToAsync(bounds.left, bounds.top)
        .catch((err: BusinessError) => {
        LogUtil.error(TAG, 'Failed to move the window. Cause:' + JSON.stringify(err));
        });
      windowClass?.resizeAsync(bounds.width, bounds.height)
        .catch((err: BusinessError) => {
          LogUtil.error(TAG, 'Failed to change the window size. Cause:' + JSON.stringify(err));
        });
    } catch (exception) {
      LogUtil.error(TAG, 'move the window exception. Cause:' + JSON.stringify(exception));
    }
  }

  @LogMethod
  setWindowLimits(minWidth: number,
                  minHeight: number,
                  maxWidth: number,
                  maxHeight: number,
                  id: number) {
    let windowClass = this.abilityManager.getProxy(id)?.getWindow();
    const mainWindowProp = windowClass?.getWindowProperties();
    let xComBorder: number = mainWindowProp?.drawableRect.left || 0;
    let xComTop: number = mainWindowProp?.drawableRect.top || 0;
    // Per-side borders (round 95, Bug 2 - see AppWindowAdapter.setBounds):
    // the symmetric "+2x each" assumed bottom == top, but native frames
    // carry only the top caption (left/right/bottom are 0), so the min/max
    // heights were skewed by one caption. Limits apply to the OUTER window.
    let xComRight: number = 0;
    let xComBottom: number = 0;
    if (mainWindowProp && mainWindowProp.drawableRect.width > 0 &&
      mainWindowProp.drawableRect.height > 0) {
      xComRight = Math.max(0, mainWindowProp.windowRect.width -
        mainWindowProp.drawableRect.left - mainWindowProp.drawableRect.width);
      xComBottom = Math.max(0, mainWindowProp.windowRect.height -
        mainWindowProp.drawableRect.top - mainWindowProp.drawableRect.height);
    }

    try {
      let windowLimits: window.WindowLimits = {
        minWidth: minWidth === 0 ? minWidth : minWidth + xComBorder + xComRight,
        minHeight: minHeight === 0 ? minHeight : minHeight + xComTop + xComBottom,
        maxWidth: maxWidth === 0 ? maxWidth : maxWidth + xComBorder + xComRight,
        maxHeight: maxHeight === 0 ? maxHeight : maxHeight + xComTop + xComBottom,
      };

      windowClass?.setWindowLimits(windowLimits)
        .catch((err: BusinessError) => {
          LogUtil.error(TAG, 'Failed to change the window limits. Cause: ' + JSON.stringify(err));
        });
    } catch (exception) {
      LogUtil.error(TAG, 'change the window limits exception. Cause:' + JSON.stringify(exception));
    }
  }
};
