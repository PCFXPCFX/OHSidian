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

import LogUtil from './LogUtil';

const TAG: string = 'SurfaceReady';

export class SurfaceReady {
  private static POLL_INTERVAL_MS: number = 50;
  private static MAX_ATTEMPTS: number = 100;
  // The surface reports non-zero while the window is still settling into
  // its final geometry (first launch: restored rect -> forced fullscreen;
  // mode switches). The engine latches the FIRST size, so starting on the
  // first non-zero report freezes a transitional viewport - seen as content
  // overflowing the screen edges until the app is restarted. Require the
  // same non-zero rect on several consecutive polls before starting.
  private static REQUIRED_STABLE_POLLS: number = 3;

  // The engine reads the XComponent surface size exactly once, when the
  // browser starts. At XComponent onLoad the surface exists but the first
  // layout pass has not run yet, so that query returns 0x0 (seen in device
  // logs as "Get xcomponent surface size success:0 0") and the browser
  // renders into a zero/default-size viewport - the window never fills the
  // screen on cold start. Poll the surface rect until it reports a real,
  // stable size, then run the start callback.
  //
  // isCancelled: checked on every poll tick and before start(). The sub-
  // window adapter flips the token when the window fails/destroys, so a
  // still-running poll never fires start() for a dead window (which would
  // contradict an earlier callback(false) and desync the engine's state).
  // Audit S-04 (2026-12): the old gate required 3 consecutive 50 ms polls, a
  // fixed >=150 ms tax before the engine could start. The XComponent
  // controller already receives onSurfaceChanged(rect) on the UI thread with
  // the SAME rect type the poll reads, so two same-size events (or one event
  // confirmed by a single read) are enough. The poll stays as the fallback and
  // the 5 s escape is unchanged; a transitional rect still cannot start the
  // engine because a single event alone is never trusted.
  static whenReady(getRect: () => SurfaceRect, start: () => void,
    isCancelled?: () => boolean,
    watchRect?: (notify: (rect: SurfaceRect) => void) => (() => void)): void {
    let attempts: number = 0;
    let lastWidth: number = -1;
    let lastHeight: number = -1;
    let stablePolls: number = 0;
    let finished: boolean = false;
    let pollTimer: number = -1;
    let unwatch: (() => void) | undefined = undefined;
    let lastEventWidth: number = -1;
    let lastEventHeight: number = -1;

    const finish = (ready: boolean, size: string, note: string): void => {
      if (finished) {
        return;
      }
      finished = true;
      if (pollTimer !== -1) {
        clearTimeout(pollTimer);
        pollTimer = -1;
      }
      if (unwatch !== undefined) {
        try { unwatch(); } catch (e0) {}
        unwatch = undefined;
      }
      if (isCancelled && isCancelled()) {
        LogUtil.info(TAG, 'surface readiness finished after cancel');
        return;
      }
      if (ready) {
        LogUtil.info(TAG, 'surface ready (' + note + '): ' + size);
      } else {
        LogUtil.warn(TAG, 'surface size unknown/unstable after ' + attempts +
          ' poll(s), starting anyway');
      }
      start();
    };

    // Event path: two same-size onSurfaceChanged events, or one event verified
    // by a direct read 50 ms later (a lone transitional rect must not latch).
    const onRectEvent = (rect: SurfaceRect): void => {
      if (finished || !rect || rect.surfaceWidth <= 0 || rect.surfaceHeight <= 0) {
        return;
      }
      const size: string = rect.surfaceWidth + 'x' + rect.surfaceHeight;
      if (rect.surfaceWidth === lastEventWidth && rect.surfaceHeight === lastEventHeight) {
        finish(true, size, 'event x2');
        return;
      }
      lastEventWidth = rect.surfaceWidth;
      lastEventHeight = rect.surfaceHeight;
      setTimeout(() => {
        if (finished) {
          return;
        }
        try {
          const nowRect: SurfaceRect = getRect();
          if (nowRect.surfaceWidth > 0 && nowRect.surfaceWidth === rect.surfaceWidth &&
            nowRect.surfaceHeight === rect.surfaceHeight) {
            finish(true, size, 'event + read');
          }
        } catch (e1) {}
      }, 50);
    };
    if (watchRect !== undefined) {
      try {
        unwatch = watchRect(onRectEvent);
      } catch (e2) {
        unwatch = undefined;
      }
    }

    const poll = (): void => {
      if (finished) {
        return;
      }
      if (isCancelled && isCancelled()) {
        LogUtil.info(TAG, 'surface readiness poll cancelled, not starting');
        finished = true;
        // Audit F-2 (2026-12): the cancelled window must not leave the
        // controller listener (or a pending timer) behind.
        if (pollTimer !== -1) {
          clearTimeout(pollTimer);
          pollTimer = -1;
        }
        if (unwatch !== undefined) {
          try { unwatch(); } catch (eC) {}
          unwatch = undefined;
        }
        return;
      }
      let ready: boolean = false;
      let size: string = 'unknown';
      try {
        const rect: SurfaceRect = getRect();
        size = rect.surfaceWidth + 'x' + rect.surfaceHeight;
        if (rect.surfaceWidth > 0 && rect.surfaceHeight > 0) {
          if (rect.surfaceWidth === lastWidth && rect.surfaceHeight === lastHeight) {
            stablePolls++;
          } else {
            stablePolls = 1;
            lastWidth = rect.surfaceWidth;
            lastHeight = rect.surfaceHeight;
          }
          ready = stablePolls >= SurfaceReady.REQUIRED_STABLE_POLLS;
        } else {
          stablePolls = 0;
        }
      } catch (exception) {
        ready = false;
        stablePolls = 0;
      }
      attempts++;
      if (!ready && attempts < SurfaceReady.MAX_ATTEMPTS) {
        pollTimer = setTimeout(poll, SurfaceReady.POLL_INTERVAL_MS);
        return;
      }
      finish(ready, size, ready ? 'poll x' + stablePolls : 'fallback');
    };
    poll();
  }
}
