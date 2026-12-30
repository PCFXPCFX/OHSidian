// Copyright (c) 2024 Huawei Device Co., Ltd. All rights reserved.
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

import { inject, injectable } from 'inversify';
import { BaseAdapter } from '../common/BaseAdapter';
import LogUtil from '../utils/LogUtil';
import LogMethod from '../common/LogDecorator';
import { BusinessError } from '@ohos.base';
import window from '@ohos.window';
import { ContextAdapter } from './ContextAdapter';
import {runningLock, deviceInfo} from '@kit.BasicServicesKit';

const TAG: string = 'RunningLock';

@injectable()
export class RunningLockAdapter extends BaseAdapter {
  private ctxAdapter: ContextAdapter;
  private recordLock: runningLock.RunningLock | null = null;

  constructor(@inject(ContextAdapter) ctxAdapter: ContextAdapter) {
    super();
    this.ctxAdapter = ctxAdapter;
  }

  @LogMethod
  start(lockType: string) {
    if (lockType === 'prevent-app-suspension') {
      this.ohsidianWantsAppAwake = true;
      this.holdRunningLock(true);
    } else if (lockType === 'prevent-display-sleep') {
      this.ohsidianWantsDisplayOn = true;
      this.keepScreenOn(true);
    }
  }

  @LogMethod
  stop(lockType: string) {
    if (lockType === 'prevent-app-suspension') {
      this.ohsidianWantsAppAwake = false;
      this.holdRunningLock(false);
    } else if (lockType === 'prevent-display-sleep') {
      this.ohsidianWantsDisplayOn = false;
      this.keepScreenOn(false);
    }
  }

  private keepScreenOn(isKeepScreenOn: boolean) {
    window.getLastWindow(this.ctxAdapter.getActiveContext()).then((data) => {
      try {
        data.setWindowKeepScreenOn(isKeepScreenOn, (err: BusinessError) => {
          const errCode: number = err.code;
          if (errCode) {
            LogUtil.error(TAG, 'Failed to set the screen on. Cause: ' + JSON.stringify(err));
            return;
          }
        });
      } catch (exception) {
        LogUtil.error(TAG, 'Failed to set the screen on. Cause: ' + JSON.stringify(exception));
      }
    }).catch((err: BusinessError) => {
      LogUtil.error(TAG, 'Failed to obtain the top window. Cause: ' + JSON.stringify(err));
    });
  }

  private holdRunningLock(isHold: boolean) {
    if (deviceInfo.sdkApiVersion < 23) {
      LogUtil.error(TAG, 'Failed to hold RunningLock. Cause: sdkApiVersion < 23');
      return;
    }
    if (isHold) {
      if (this.recordLock) {
        return;
      }
      runningLock.create('prevent_app_suspension', runningLock.RunningLockType.BACKGROUND_USER_IDLE, (err: Error, lock: runningLock.RunningLock) => {
        // 部分 OpenHarmony 版本成功时回传 err = null，typeof null 是 object，
        // 旧的 typeof 判断会把「创建成功」当成失败并把锁丢掉。
        if (!err) {
          LogUtil.error(TAG, 'create running lock: ' + lock);
          this.recordLock = lock;
          try {
            this.recordLock.hold(-1);
            LogUtil.info(TAG, 'hold running lock success');
          } catch(err) {
            LogUtil.error(TAG, 'hold running lock failed, err: ' + err);
          }
        } else {
          LogUtil.error(TAG, 'create running lock failed, err: ' + err);
        }
      });
    } else {
      if (this.recordLock) {
        try {
          let isHolding = this.recordLock.isHolding();
          if (!isHolding) {
            LogUtil.info(TAG, 'hold lock already release');
            this.recordLock = null;
            return;
          }
          this.recordLock.unhold();
          this.recordLock = null;
          LogUtil.info(TAG, 'hold running unlock success');
        } catch(err) {
          LogUtil.error(TAG, 'hold running unlock failed, err: ' + err);
        }
      }
    }
  }

  // OHSidian (main 2.3.0 parity, keyed by window identity): the engine can hold
  // "keep screen on" / an app suspension lock; those must not outlive app
  // visibility. Recorded here so the LAST backgrounded window releases them,
  // and the first foreground window re-applies the ones the renderer asked for.
  private ohsidianWantsDisplayOn: boolean = false;
  private ohsidianWantsAppAwake: boolean = false;
  // The WebAbility instances that are currently foreground. The old boolean
  // released on the first window to background; a bare counter over-counts a
  // repeated onForeground and leaks when an ability dies without onBackground.
  // A set keyed by the ability instance makes both cases idempotent and still
  // separates an old and a new instance that briefly reuse one abilityId.
  private ohsidianForegroundWindows: Set<Object> = new Set<Object>();

  notifyAppForeground(window: Object): void {
    const wasEmpty: boolean = this.ohsidianForegroundWindows.size === 0;
    this.ohsidianForegroundWindows.add(window);
    if (!wasEmpty) {
      return;
    }
    if (this.ohsidianWantsDisplayOn) {
      this.keepScreenOn(true);
    }
    if (this.ohsidianWantsAppAwake) {
      this.holdRunningLock(true);
    }
  }

  notifyAppBackground(window: Object): void {
    this.ohsidianForegroundWindows.delete(window);
    if (this.ohsidianForegroundWindows.size > 0) {
      return;
    }
    this.ohsidianReleaseAppLocks();
  }

  // WebAbility.onDestroy calls this: an ability destroyed while foreground may
  // not receive onBackground, so without it its entry would keep the set
  // non-empty forever and the battery guard would stop releasing the flags.
  notifyAppWindowDestroyed(window: Object): void {
    this.notifyAppBackground(window);
  }

  private ohsidianReleaseAppLocks(): void {
    try {
      this.keepScreenOn(false);
    } catch (displayException) {
      LogUtil.warn(TAG, 'background keepScreenOn(false) failed: ' + JSON.stringify(displayException));
    }
    try {
      this.holdRunningLock(false);
    } catch (lockException) {
      LogUtil.warn(TAG, 'background runningLock release failed: ' + JSON.stringify(lockException));
    }
  }
}
