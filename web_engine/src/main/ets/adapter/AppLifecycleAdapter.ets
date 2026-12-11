// Copyright (c) 2024 Huawei Device Co., Ltd. All rights reserved.
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

import { inject, injectable } from 'inversify';
import common from '@ohos.app.ability.common';
import { BusinessError } from '@ohos.base';
import { AbilityManager } from '../common/AbilityManager';
import { BaseAdapter } from '../common/BaseAdapter';
import { WebStatus } from '../common/Constants';
import LogMethod from '../common/LogDecorator';
import LogUtil from '../utils/LogUtil';

const TAG: string = 'AppLifecycle';

@injectable()
export class AppLifecycleAdapter extends BaseAdapter {
  private abilityManager: AbilityManager;
  private webStatus: WebStatus;

  constructor(
    @inject(AbilityManager) abilityManager: AbilityManager,
  ) {
    super();
    this.abilityManager = abilityManager;
    this.webStatus = WebStatus.kInit;
  }

  @LogMethod
  onWebCreate() {
    this.webStatus = WebStatus.kStart;
    this.start();
  }

  @LogMethod
  onWebDestroy() {
    this.webStatus = WebStatus.kDestroy;
    this.destroy();
  }

  getWebStatus(): number {
    return this.webStatus;
  }

  start() {}

  destroy() {
    let proxy_list = this.abilityManager.getProxyList();
    // Sub/floating-window proxies share their parent ability's context, and one
    // ability can own several windows: terminating the same context N+1 times
    // only works once and then rejects with "already terminating". Terminate each
    // DISTINCT context once - killing the owner also tears down its child windows.
    let terminated: Set<Object> = new Set<Object>();
    for (let i = 0; i < proxy_list.length; i++) {
      const context = proxy_list[i].getWindowContext() as common.UIAbilityContext;
      if (!context || terminated.has(context)) {
        continue;
      }
      terminated.add(context);
      try {
        context.terminateSelf()?.catch((terminateError: BusinessError) => {
          LogUtil.error(TAG, 'terminateSelf failed: ' + JSON.stringify(terminateError));
        });
      } catch (terminateException) {
        LogUtil.error(TAG, 'terminateSelf threw: ' + JSON.stringify(terminateException));
      }
    }
  }
}
