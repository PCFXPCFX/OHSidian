// Copyright (c) 2024 Huawei Device Co., Ltd. All rights reserved.
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

import { StartOptions, Want } from '@kit.AbilityKit';
import LogUtil from './LogUtil';
import common from '@ohos.app.ability.common';
import { BusinessError } from '@kit.BasicServicesKit';

const TAG: string = 'LaunchHelper';

export default class LaunchHelper {
  private static describeWant(want: Want): string {
    let keys: string = '';
    try {
      keys = want?.parameters ? Object.keys(want.parameters).join(',') : '';
    } catch (describeException) {
      keys = '<unreadable>';
    }
    return 'bundle=' + want?.bundleName + ', ability=' + want?.abilityName +
      ', uriPresent=' + (want?.uri !== undefined) + ', parameterKeys=' + keys;
  }

  // Round 106 (restored after the v40 rebase dropped it): the optional
  // onAllFailed callback is called once when the retry ladder is exhausted,
  // when the context is missing, or when the first error is one the ladder
  // does not handle. A rejected startAbility used to leave only a log line and
  // the engine waited ~20 s for a window that would never appear.
  static LaunchWithOptions(uiContext: Context | undefined,
                           want: Want,
                           options: StartOptions,
                           onAllFailed?: () => void): boolean {
    const notifyFailed = (): void => {
      if (onAllFailed === undefined) {
        return;
      }
      try {
        onAllFailed();
      } catch (callbackException) {
        LogUtil.warn(TAG, 'onAllFailed callback threw: ' + JSON.stringify(callbackException));
      }
    };
    try {
      let context = uiContext as common.UIAbilityContext ||
        uiContext as common.UIExtensionContext;
      if (!context) {
        LogUtil.error(TAG, '[ohoswindow] excute failed, launch context missing, options: ' +
          JSON.stringify(options));
        notifyFailed();
        return false;
      }
      context.startAbility(want, options)
        .then(() => {
          LogUtil.info(TAG, '[ohoswindow] excute success');
        })
        .catch((error: BusinessError) => {
          LogUtil.error(TAG, `[ohoswindow] excute failed. Cause: ${JSON.stringify(error)}`);
          // This WMS build rejects parts of the full option set with 16000067
          // ("The StartOptions check failed") - observed even with valid
          // geometry, which points at the processMode/startupVisibility pair.
          // Retry ladder: geometry-only StartOptions (keeps the intended size,
          // placement, limits and windowMode), then a bare want.
          if (error.code === 16000067) {
            LaunchHelper.retryWithGeometryOnly(context, want, options, notifyFailed);
          } else {
            notifyFailed();
          }
          return false;
        });
    } catch (exception) {
      LogUtil.error(TAG, `[ohoswindow] excute failed exception. Cause: ${JSON.stringify(exception)}`);
      notifyFailed();
      return false;
    }
    return true;
  }

  private static retryWithGeometryOnly(
      context: common.UIAbilityContext | common.UIExtensionContext,
      want: Want,
      options: StartOptions,
      notifyFailed: () => void): void {
    let reduced: StartOptions = {};
    if (options.windowLeft !== undefined) {
      reduced.windowLeft = options.windowLeft;
    }
    if (options.windowTop !== undefined) {
      reduced.windowTop = options.windowTop;
    }
    if (options.windowWidth !== undefined) {
      reduced.windowWidth = options.windowWidth;
    }
    if (options.windowHeight !== undefined) {
      reduced.windowHeight = options.windowHeight;
    }
    if (options.displayId !== undefined) {
      reduced.displayId = options.displayId;
    }
    if (options.minWindowWidth !== undefined) {
      reduced.minWindowWidth = options.minWindowWidth;
    }
    if (options.minWindowHeight !== undefined) {
      reduced.minWindowHeight = options.minWindowHeight;
    }
    if (options.maxWindowWidth !== undefined) {
      reduced.maxWindowWidth = options.maxWindowWidth;
    }
    if (options.maxWindowHeight !== undefined) {
      reduced.maxWindowHeight = options.maxWindowHeight;
    }
    if (options.startWindowBackgroundColor !== undefined) {
      reduced.startWindowBackgroundColor = options.startWindowBackgroundColor;
    }
    // Round 99: windowMode MUST survive the ladder. Dropping it turned a
    // fullscreen touch-mode launch into a system-default floating window that
    // was only corrected afterwards (the visible "window jumps" bug). The
    // rejected pair is processMode/startupVisibility, not windowMode.
    if (options.windowMode !== undefined) {
      reduced.windowMode = options.windowMode;
    }
    LogUtil.warn(TAG, '[ohoswindow] status-bar launch rejected (16000067), retrying as regular window');
    LaunchHelper.startRung(context, want, reduced, 'regular-window retry', false, notifyFailed);
  }

  // One rung of the retry ladder. startAbility can also throw synchronously for
  // an invalid/terminating context, so every rung is wrapped and the last rung
  // always notifies the caller.
  private static startRung(context: common.UIAbilityContext | common.UIExtensionContext,
                           want: Want,
                           options: StartOptions,
                           label: string,
                           isLast: boolean,
                           notifyFailed: () => void): void {
    try {
      context.startAbility(want, options)
        .then(() => {
          LogUtil.info(TAG, `[ohoswindow] ${label} succeeded`);
        })
        .catch((error: BusinessError) => {
          if (isLast) {
            LogUtil.error(TAG, `[ohoswindow] ${label} failed. Cause: ${JSON.stringify(error)}`);
            notifyFailed();
            return;
          }
          LogUtil.error(TAG, `[ohoswindow] ${label} failed: ${JSON.stringify(error)} - launching bare`);
          LaunchHelper.startRung(context, want, {}, 'bare launch', true, notifyFailed);
        });
    } catch (exception) {
      LogUtil.error(TAG, `[ohoswindow] ${label} threw: ${JSON.stringify(exception)}`);
      notifyFailed();
    }
  }

  static Launch(uiContext: Context | undefined, want: Want): boolean {
    return LaunchHelper.LaunchWithOptions(uiContext, want, {});
  }

  static async AsyncLaunch(uiContext: Context | undefined,
                           want: Want,
                           options: StartOptions = {}): Promise<boolean> {
    try {
      let context = uiContext as common.UIAbilityContext ||
        uiContext as common.UIExtensionContext;
      if (!context) {
        LogUtil.error(TAG, `excute failed, ${LaunchHelper.describeWant(want)}, options: ${JSON.stringify(options)}`);
        return false;
      }
      await context.startAbility(want, options);
      return true;
    } catch (exception) {
      LogUtil.error(TAG, `excute failed exception. Cause: ${JSON.stringify(exception)}`);
      return false;
    }
  }
}
