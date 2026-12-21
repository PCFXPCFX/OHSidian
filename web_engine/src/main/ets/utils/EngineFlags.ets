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

import fs from '@ohos.file.fs';
import LogUtil from './LogUtil';

const TAG: string = 'EngineFlags';

interface EngineFlagsConfig {
  touchSlopDistance?: number;
  forceDeviceScaleFactor?: number;
  extraFlags?: string[];
}

/**
 * Loads optional Chromium engine tuning flags from
 * <resourceDir>/resources/app/ohsidian-flags.json (packaged, changes need a
 * rebuild) and optionally from <filesDir>/ohsidian-flags-user.json (round
 * 96: the USER layer - app-private storage, editable without repacking, so
 * experimental switch sets can be distributed as a plain JSON file). The
 * user layer only contributes extraFlags, appended AFTER the packaged ones.
 *
 * The USER layer is writable by the engine process and therefore untrusted:
 * its flags are allowlisted (scale factor, touch slop, enable/disable
 * features) so it cannot persist --inspect, --remote-debugging-*, --no-sandbox,
 * --disable-web-security, --js-flags, --user-data-dir or an arbitrary switch.
 *
 * Either file is optional; when absent or invalid it is skipped (invalid
 * packaged file resets to defaults). Available knobs:
 *  - touchSlopDistance: gesture-recognition touch slop, enlarges the effective
 *    tap tolerance so small finger jitter no longer cancels clicks.
 *  - forceDeviceScaleFactor: force Chromium UI scale; 0 keeps the engine default.
 *  - extraFlags: raw command-line switches appended verbatim.
 */
export class EngineFlags {
  private static cachedFlags: string[] | undefined = undefined;

  private static isFeatureList(value: string): boolean {
    if (value.length === 0) {
      return false;
    }
    const parts: string[] = value.split(',');
    for (let i = 0; i < parts.length; i++) {
      const part: string = parts[i];
      if (part.length === 0) {
        return false;
      }
      for (let j = 0; j < part.length; j++) {
        const code: number = part.charCodeAt(j);
        const letter: boolean = (code >= 48 && code <= 57) || (code >= 65 && code <= 90) ||
          (code >= 97 && code <= 122);
        if (!letter && code !== 95 && code !== 45 && code !== 46) {
          return false;
        }
      }
    }
    return true;
  }

  private static isNumberInRange(value: string, min: number, max: number): boolean {
    if (value.length === 0) {
      return false;
    }
    const parsed: number = Number(value);
    return Number.isFinite(parsed) && parsed >= min && parsed <= max;
  }

  /** Whether a flag from filesDir/ohsidian-flags-user.json may reach argv. */
  static isAllowedUserFlag(flag: string): boolean {
    const enablePrefix: string = '--enable-features=';
    const disablePrefix: string = '--disable-features=';
    const scalePrefix: string = '--force-device-scale-factor=';
    const slopPrefix: string = '--touch-slop-distance=';
    if (flag.startsWith(enablePrefix)) {
      return EngineFlags.isFeatureList(flag.substring(enablePrefix.length));
    }
    if (flag.startsWith(disablePrefix)) {
      return EngineFlags.isFeatureList(flag.substring(disablePrefix.length));
    }
    if (flag.startsWith(scalePrefix)) {
      return EngineFlags.isNumberInRange(flag.substring(scalePrefix.length), 0, 4);
    }
    if (flag.startsWith(slopPrefix)) {
      const raw: string = flag.substring(slopPrefix.length);
      if (!EngineFlags.isNumberInRange(raw, 1, 200)) {
        return false;
      }
      return Math.floor(Number(raw)) === Number(raw);
    }
    return false;
  }

  static getFlags(resourceDir: string, filesDir?: string): string[] {
    if (EngineFlags.cachedFlags !== undefined) {
      return EngineFlags.cachedFlags;
    }
    const flags: string[] = [];
    try {
      const filePath = resourceDir + '/resources/app/ohsidian-flags.json';
      if (fs.accessSync(filePath)) {
        const config = JSON.parse(fs.readTextSync(filePath)) as EngineFlagsConfig;
        if (config.touchSlopDistance !== undefined && config.touchSlopDistance > 0) {
          flags.push('--touch-slop-distance=' + Math.round(config.touchSlopDistance));
        }
        if (config.forceDeviceScaleFactor !== undefined && config.forceDeviceScaleFactor > 0) {
          flags.push('--force-device-scale-factor=' + config.forceDeviceScaleFactor);
        }
        if (config.extraFlags !== undefined) {
          config.extraFlags.forEach((flag: string) => {
            if (flag.length > 0) {
              flags.push(flag);
            }
          });
        }
      } else {
        LogUtil.info(TAG, 'no ohsidian-flags.json found, using defaults');
      }
    } catch (e) {
      LogUtil.warn(TAG, 'failed to load ohsidian-flags.json: ' + JSON.stringify(e));
      flags.length = 0;
    }
    if (filesDir !== undefined && filesDir.length > 0) {
      try {
        const userPath = filesDir + '/ohsidian-flags-user.json';
        if (fs.accessSync(userPath)) {
          const user = JSON.parse(fs.readTextSync(userPath)) as EngineFlagsConfig;
          if (user.extraFlags !== undefined) {
            user.extraFlags.forEach((flag: string) => {
              if (flag.length > 0 && EngineFlags.isAllowedUserFlag(flag)) {
                flags.push(flag);
              } else if (flag.length > 0) {
                const shown: string = flag.length > 120 ? flag.substring(0, 120) + '...' : flag;
                LogUtil.warn(TAG, 'user flag rejected (not in allowlist): ' + shown);
              }
            });
          }
          LogUtil.info(TAG, 'user flags loaded from ' + userPath);
        }
      } catch (e) {
        // invalid user layer only disables the user layer - the packaged
        // flags keep working
        LogUtil.warn(TAG, 'user flags load failed: ' + JSON.stringify(e));
      }
    }
    LogUtil.info(TAG, 'engine flags: ' + flags.join(' '));
    EngineFlags.cachedFlags = flags;
    return flags;
  }
}
