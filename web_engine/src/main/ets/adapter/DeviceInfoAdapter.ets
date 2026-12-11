// Copyright (c) 2024 Huawei Device Co., Ltd. All rights reserved.
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

import { injectable } from 'inversify';
import Inject from '../common/InjectModule';
import { ChangeEventType, DeviceMode, NativeContext } from '../interface/CommonInterface';
import JsBindingUtils from '../utils/JsBindingUtils';
import { ContextType } from '../common/Constants';
import { settings } from '@kit.BasicServicesKit';
import LogUtil from '../utils/LogUtil';
import { AbilityManager } from '../common/AbilityManager';
 
const TAG: string = 'DeviceInfoAdapter';

@injectable()
export class DeviceInfoAdapter {
  private isRegisterDeviceModeChange: boolean = false;
  private  nativeContext: NativeContext =
    JsBindingUtils.getNativeContext(ContextType.kMainProcess);
  private deviceMode: DeviceMode = DeviceMode.kPcMode;
  private abilityManager: AbilityManager = Inject.get(AbilityManager);
 
  public registerDeviceModeChange(context: Context) : void {
    if (this.isRegisterDeviceModeChange) {
      return;
    }
 
    let res: boolean = settings.registerKeyObserver(context,
      'window_pcmode_switch_status', settings.domainName.USER_PROPERTY, () => {
        this.updateWindowDeviceModeSwitch(context);
      });
    if (!res) {
      LogUtil.error(TAG, 'Failed to register window_pcmode_switch_status.');
      return;
    }
    
    this.updateDeviceMode(this.getDeviceModeFromSystem(context));
    // OHSidian (round-5 F3): upstream called updateAvoidAreaStatus(false) on
    // every proxy here - hard-coded layout-fullscreen(true) before the round-4
    // parameter fix, layout-fullscreen(false) after it. Either way it fights
    // the single-owner ohsidianApplyWindowMode per window; window shape on a
    // pcmode switch is re-applied by WebAbility's own observer.
    this.isRegisterDeviceModeChange = true;
  }
 
  private updateWindowDeviceModeSwitch(context: Context) : void {
    try {
      this.updateDeviceMode(this.getDeviceModeFromSystem(context));
 
      let proxyList = this.abilityManager.getProxyList();
      for (let i = 0; i < proxyList.length; i++) {
        // OHSidian (round-5 F3): updateAvoidAreaStatus(false) removed here too -
        // see the comment in registerDeviceModeChange.
        if (this.deviceMode === DeviceMode.kNormalWindowMode) {
          this.abilityManager.getProxy(proxyList[i].getWindowId())?.setDeviceModeChangeEvent(ChangeEventType.CHANGE_TO_NORMAL_MODE);
        } else if (this.deviceMode === DeviceMode.kFreeWindowsMode) {
          this.abilityManager.getProxy(proxyList[i].getWindowId())?.setDeviceModeChangeEvent(ChangeEventType.CHANGE_TO_FREE_MODE);
        }
      }
    } catch (err) {
      LogUtil.error(TAG, 'Failed to update window devicemode, err:' + JSON.stringify(err));
    }
  }
 
  private getDeviceModeFromSystem(context: Context) : DeviceMode {
    let value = settings.getValueSync(context, 'window_pcmode_switch_status', 'false',
      settings.domainName.USER_PROPERTY);
    LogUtil.info(TAG, 'Get devicemode from system window_pcmode_switch_status, ' +
      'value:' + value);
 
    let newDeviceMode = value === 'true' ? DeviceMode.kFreeWindowsMode : DeviceMode.kNormalWindowMode;
    return newDeviceMode;
  }
 
  // Round-7: force the engine to re-latch its device mode (and with it the
  // window scale it derives from the display info). Device log 20:37: the
  // system lowers the display density to 1.9125 while 自由多窗 is open and
  // restores 2.25 on exit; the engine kept converting window px with 1.9125
  // (renderer: 2800 px / 1.9125 = 1465 CSS px instead of 1244 -> the web
  // contents end up 18% larger than the window).
  public refreshEngineDeviceMode(context: Context) : void {
    try {
      const mode: DeviceMode = this.getDeviceModeFromSystem(context);
      this.deviceMode = mode;
      this.nativeContext.UpdateWindowDeviceModeSwitchCB(mode);
      LogUtil.info(TAG, 'device mode re-pushed to engine: ' + mode);
    } catch (pushException) {
      LogUtil.warn(TAG, 'device mode re-push failed: ' + JSON.stringify(pushException));
    }
  }

  private updateDeviceMode(newDeviceMode: DeviceMode) : void {    if (this.deviceMode === newDeviceMode) {
      return;
    }
    this.deviceMode = newDeviceMode;
    this.nativeContext.UpdateWindowDeviceModeSwitchCB(newDeviceMode);
  }
 
  public isPcMode() : boolean {
    return this.deviceMode === DeviceMode.kPcMode;
  }
 
  public isNormalWindowMode() : boolean {
    return this.deviceMode === DeviceMode.kNormalWindowMode;
  }
 
  public isFreeWindowsMode() : boolean {
    return this.deviceMode === DeviceMode.kFreeWindowsMode;
  }
 
}