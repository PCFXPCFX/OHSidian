/*
 * Window shape state machine (handover 2026-11-17, landed 2026-11-18).
 *
 * Layer 1 DeviceProfile  - locked once from deviceInfo.deviceType.
 * Layer 2 WindowShape    - the only place that interprets WMS mode events.
 * Layer 3 PublishMode    - derive-only: the mode file has ONE writer (the
 *                          publication action below), never the event callback.
 *
 * The HAP manifest now also declares `phone` so ordinary tablets receive the
 * system multi-window entry. Only `tablet` has the ordinary-touch profile;
 * `2in1` is PC2IN1 and every other device type, including phone, maps to OTHER.
 * Phone adaptation is not a supported product surface.
 *
 * Invariants this class is responsible for (spec §八):
 *   I1  the publish value is derived from the shape only - no geometry, no
 *       live getWindowStatus() read inside an event callback;
 *   I2  transitions consume the event value + the current shape variable
 *       (transition-start semantics), never a fresh status read;
 *   I6  an ordinary tablet (no PC/free-window mode) stays in touch presentation
 *       even when the system places it in split/floating; only PC, 2in1 or the
 *       free-window flag selects desktop presentation;
 *   I7  unknown/failed values change nothing (KEEP);
 *   I11 P-2IN1 publishes desktop unconditionally and never requests the
 *       touch-regime corrections.
 *
 * The class is deliberately pure: it performs no WMS calls, so it can be unit
 * reasoned about and the callers keep all side effects.
 */

export enum LayoutProfile {
  TABLET = 0,
  PC2IN1 = 1,
  OTHER = 2
}

export enum WindowShape {
  STARTING = 0,
  TOUCH_FULL = 1,
  FREE_FLOAT = 2,
  SPLIT = 3,
  MAXIMIZED = 4,
  FULLSCREEN = 5,
  MINIMIZED = 6,
  UNKNOWN = 7
}

export enum PublishMode {
  KEEP = 0,
  DESKTOP = 1,
  TOUCH = 2
}

/* window.WindowStatusType values (SDK 6.1.1): UNDEFINED=0, FULL_SCREEN=1,
   MAXIMIZE=2, MINIMIZE=3, FLOATING=4, SPLIT_SCREEN=5. Kept as a local enum so
   this module stays import-free; WebAbility converts with fromWindowStatus. */
export enum ShapeEvent {
  UNKNOWN = 0,
  FULL_SCREEN = 1,
  MAXIMIZE = 2,
  MINIMIZE = 3,
  FLOATING = 4,
  SPLIT_SCREEN = 5
}

export class ShapeEventResult {
  previous: WindowShape = WindowShape.STARTING;
  current: WindowShape = WindowShape.STARTING;
  shapeChanged: boolean = false;
  publish: PublishMode = PublishMode.KEEP;
  // Round 153 self-heal edge: the touch regime lost its fullscreen rect and the
  // window must be re-asserted (only ever true for a tablet in TOUCH_FULL).
  correctTouchFullscreen: boolean = false;
  note: string = '';
}

export class WindowShapeMachine {
  private profile: LayoutProfile = LayoutProfile.OTHER;
  private pcMode: boolean = false;
  private shape: WindowShape = WindowShape.STARTING;
  private returnShape: WindowShape = WindowShape.TOUCH_FULL;

  // Process-wide handle for the adapters that guard WMS calls (AppWindowAdapter
  // is a singleton owned by the injector, WebAbility is one instance per
  // window). The LAST bound live window wins; see bind().
  private static shared: WindowShapeMachine | null = null;

  constructor(deviceType: string) {
    this.profile = WindowShapeMachine.profileOf(deviceType);
  }

  static profileOf(deviceType: string): LayoutProfile {
    if (deviceType === '2in1') {
      return LayoutProfile.PC2IN1;
    }
    if (deviceType === 'tablet') {
      return LayoutProfile.TABLET;
    }
    return LayoutProfile.OTHER;
  }

  static fromWindowStatus(status: number): ShapeEvent {
    switch (status) {
      case 1:
        return ShapeEvent.FULL_SCREEN;
      case 2:
        return ShapeEvent.MAXIMIZE;
      case 3:
        return ShapeEvent.MINIMIZE;
      case 4:
        return ShapeEvent.FLOATING;
      case 5:
        return ShapeEvent.SPLIT_SCREEN;
      default:
        return ShapeEvent.UNKNOWN;
    }
  }

  static bind(machine: WindowShapeMachine): void {
    WindowShapeMachine.shared = machine;
  }

  static unbind(machine: WindowShapeMachine): void {
    if (WindowShapeMachine.shared === machine) {
      WindowShapeMachine.shared = null;
    }
  }

  static sharedMachine(): WindowShapeMachine | null {
    return WindowShapeMachine.shared;
  }

  // Round-12 (audit F1/M2): 自由多窗 is a PROCESS-level fact, not a per-ability
  // one. The adapters (setUseNativeFrame / setBounds / setFullscreen) guard WMS
  // calls and must answer with the same predicate WebAbility uses; without this
  // they read the window status only, which is FULL_SCREEN/MAXIMIZE inside a
  // maximized free window and therefore the opposite answer. Kept as a static
  // so the pure class still performs no WMS calls - WebAbility maintains it.
  private static freeWindowModeFlag: boolean = false;

  // Spec v2.0 F10 / D-2 (bridge = request, single executor): the engine's
  // `AppWindow.SetUseNativeFrame` is a REQUEST source only. AppWindowAdapter
  // records the request here and performs NO WMS write; the single executor
  // (WebAbility.applyWindowMode -> applyCaption) owns every decor write. This
  // replaces the R-04/R-05 "two predicate mirrors + decor epoch handshake"
  // transitional protocol (the epoch is retired: with one writer there is no
  // external write to detect). Pure counters, no WMS calls in this class.
  private static frameRequestEpoch: number = 0;
  private static frameRequestWindow: string = '';
  private static frameRequestNative: boolean = false;

  static setFreeWindowMode(on: boolean): void {
    WindowShapeMachine.freeWindowModeFlag = on;
  }

  static isFreeWindowMode(): boolean {
    return WindowShapeMachine.freeWindowModeFlag;
  }

  static requestUseNativeFrame(windowId: string, useNativeFrame: boolean): void {
    WindowShapeMachine.frameRequestWindow = windowId;
    WindowShapeMachine.frameRequestNative = useNativeFrame;
    WindowShapeMachine.frameRequestEpoch++;
  }

  static getFrameRequestEpoch(): number {
    return WindowShapeMachine.frameRequestEpoch;
  }

  static describeFrameRequest(): string {
    return 'window=' + WindowShapeMachine.frameRequestWindow +
      ' useNativeFrame=' + WindowShapeMachine.frameRequestNative +
      ' epoch=' + WindowShapeMachine.frameRequestEpoch;
  }

  getProfile(): LayoutProfile {
    return this.profile;
  }

  getShape(): WindowShape {
    return this.shape;
  }

  isPcMode(): boolean {
    return this.pcMode;
  }

  // Window form includes the tablet's PC-mode switch and the 2in1 profile.
  // Shape transitions for both must use window shapes, never touch shapes.
  private isWindowMode(): boolean {
    return this.pcMode || this.profile === LayoutProfile.PC2IN1;
  }

  // Boot: adopt the live status WITHOUT treating it as a transition and without
  // publishing (spec S0 -> S1/S2: the disk value stays authoritative until the
  // first real mode event).
  seedStatus(status: number): void {
    const event: ShapeEvent = WindowShapeMachine.fromWindowStatus(status);
    this.shape = this.shapeOfEvent(event, this.shape);
    if (this.shape === WindowShape.MINIMIZED) {
      this.returnShape = this.isWindowMode() ? WindowShape.FREE_FLOAT : WindowShape.TOUCH_FULL;
    }
  }

  // E2 (observer) and the boot read: PC mode is a profile parameter, not a
  // publication input (D2). Returns the publication the caller should apply.
  setPcMode(on: boolean): PublishMode {
    this.pcMode = on;
    return this.publishValue();
  }

  onStatus(event: ShapeEvent): ShapeEventResult {
    const result = new ShapeEventResult();
    result.previous = this.shape;
    result.note = '';
    if (event === ShapeEvent.UNKNOWN) {
      // I7: an unknown value must not move either the shape or the layout.
      result.current = this.shape;
      result.publish = PublishMode.KEEP;
      result.note = 'unknown status, keep shape';
      return result;
    }
    if (event === ShapeEvent.MINIMIZE) {
      if (this.shape !== WindowShape.MINIMIZED) {
        this.returnShape = this.shape;
      }
      this.shape = WindowShape.MINIMIZED;
      result.current = this.shape;
      result.shapeChanged = true;
      result.publish = PublishMode.KEEP;
      result.note = 'minimize: visibility change, publication unchanged';
      return result;
    }
    const previousShape: WindowShape = this.shape;
    const next: WindowShape = this.shapeOfEvent(event, previousShape);
    this.shape = next;
    result.current = next;
    result.shapeChanged = next !== result.previous;
    result.publish = this.publishValue();
    // Round 153 edge: a touch-regime window that reports FLOATING/MAXIMIZE lost
    // its display rect (or the WMS "helpfully" maximized it, reason:1). The
    // shape stays TOUCH_FULL and the caller re-asserts the display rect.
    if (this.profile !== LayoutProfile.PC2IN1 &&
      this.shape === WindowShape.TOUCH_FULL &&
      (event === ShapeEvent.FLOATING || event === ShapeEvent.MAXIMIZE)) {
      result.correctTouchFullscreen = true;
      result.note = 'touch regime lost the display rect, re-assert';
    } else if (event === ShapeEvent.FULL_SCREEN && next === WindowShape.TOUCH_FULL &&
      previousShape !== WindowShape.TOUCH_FULL && previousShape !== WindowShape.STARTING) {
      result.note = 'window family returned to TOUCH_FULL';
    } else if (result.shapeChanged) {
      result.note = 'shape transition';
    }
    return result;
  }

  publishValue(): PublishMode {
    if (this.profile === LayoutProfile.OTHER) {
      return PublishMode.DESKTOP;
    }
    if (this.profile === LayoutProfile.PC2IN1) {
      // I11 / D1: a profile constant. Boot, observer and every event path agree.
      return PublishMode.DESKTOP;
    }
    if (this.shape === WindowShape.STARTING) {
      return PublishMode.KEEP;
    }
    if (this.pcMode) {
      // Tablet in PC mode: the touch regime is not reachable, every shape is a
      // desktop window (S2/S3/S4/S5 semantics).
      return PublishMode.DESKTOP;
    }
    // I6: ordinary tablet layout stays touch in every physical placement,
    // including system split/floating. Window-family shapes still record the
    // real WMS placement for geometry and state-machine consumers; they do not
    // switch the app to desktop presentation without PC/free-window mode.
    if (this.profile === LayoutProfile.TABLET && !this.pcMode &&
      !WindowShapeMachine.freeWindowModeFlag) {
      return PublishMode.TOUCH;
    }
    if (this.shape === WindowShape.TOUCH_FULL) {
      return PublishMode.TOUCH;
    }
    if (this.shape === WindowShape.MINIMIZED || this.shape === WindowShape.UNKNOWN) {
      return PublishMode.KEEP;
    }
    return PublishMode.DESKTOP;
  }

  // True while the app is in touch presentation. I6: an ordinary tablet stays
  // touch in FLOATING/SPLIT/MAXIMIZED too; the physical placement still lives
  // in WindowShape so geometry can distinguish a pane/window from the display.
  isTouchRegime(): boolean {
    return this.profile === LayoutProfile.TABLET &&
      !this.pcMode &&
      !WindowShapeMachine.freeWindowModeFlag &&
      this.shape !== WindowShape.STARTING &&
      this.shape !== WindowShape.MINIMIZED &&
      this.shape !== WindowShape.UNKNOWN;
  }

  isFreeWindowShape(): boolean {
    return this.shape === WindowShape.FREE_FLOAT ||
      this.shape === WindowShape.SPLIT ||
      this.shape === WindowShape.MAXIMIZED ||
      this.shape === WindowShape.FULLSCREEN;
  }

  // ---- E9 guard table (spec §6.4) -----------------------------------------

  allowMaximize(): boolean {
    if (this.shape === WindowShape.MAXIMIZED) {
      return false;
    }
    if (this.isTouchRegime()) {
      return false;
    }
    return true;
  }

  allowEnterImmersive(): boolean {
    if (this.shape === WindowShape.FULLSCREEN) {
      return false;
    }
    if (this.isTouchRegime()) {
      return false;
    }
    return true;
  }

  // fromBridge = this entry point opened the immersive (setFullScreen / simple
  // fullscreen); such a window must always be exitable or F11 traps it in S5.
  allowExitImmersive(fromBridge: boolean): boolean {
    if (fromBridge) {
      return true;
    }
    return !this.isTouchRegime();
  }

  allowMinimize(): boolean {
    return !this.isTouchRegime();
  }

  allowRestore(isLiveMinimized: boolean): boolean {
    if (this.profile === LayoutProfile.PC2IN1) {
      return true;
    }
    return isLiveMinimized;
  }

  // Audit F-10 (2026-12): the former allowSetBounds() had zero callers - the
  // setBounds bridge keeps its own live isTouchFullscreen() judgement (safer
  // under multiple windows). Removed instead of leaving a dead guard; the
  // spec table in docs/window-state-machine.md now lists the 5 wired guards.
  shapeName(): string {
    switch (this.shape) {
      case WindowShape.STARTING:
        return 'STARTING';
      case WindowShape.TOUCH_FULL:
        return 'TOUCH_FULL';
      case WindowShape.FREE_FLOAT:
        return 'FREE_FLOAT';
      case WindowShape.SPLIT:
        return 'SPLIT';
      case WindowShape.MAXIMIZED:
        return 'MAXIMIZED';
      case WindowShape.FULLSCREEN:
        return 'FULLSCREEN';
      case WindowShape.MINIMIZED:
        return 'MINIMIZED';
      default:
        return 'UNKNOWN';
    }
  }

  profileName(): string {
    switch (this.profile) {
      case LayoutProfile.TABLET:
        return 'tablet';
      case LayoutProfile.PC2IN1:
        return '2in1';
      default:
        return 'other';
    }
  }

  snapshot(): string {
    return 'profile=' + this.profileName() + ', pcMode=' + this.pcMode +
      ', shape=' + this.shapeName();
  }

  // In the tablet touch regime, a FULL_SCREEN event from any window-family
  // shape is a return to the touch display: this covers both the WMS eviction
  // after PC mode is switched off and leaving system split-screen. PC mode,
  // 2in1 and 自由多窗/normal free windows keep FULLSCREEN as a window shape.
  private fullScreenReturnsToTouch(previous: WindowShape): boolean {
    return this.profile === LayoutProfile.TABLET &&
      !this.pcMode &&
      !WindowShapeMachine.freeWindowModeFlag &&
      (previous === WindowShape.FREE_FLOAT || previous === WindowShape.SPLIT ||
        previous === WindowShape.MAXIMIZED || previous === WindowShape.FULLSCREEN);
  }

  // Transition table (spec §6.3), transition-start semantics (I2): the target
  // shape depends on the event AND on where the window came from.
  private shapeOfEvent(event: ShapeEvent, previous: WindowShape): WindowShape {
    // In a window form (tablet PC mode or 2in1) WMS statuses are window shapes.
    // The touch-regime "MAXIMIZE/FULL_SCREEN is the display filling itself"
    // rule must not be applied here: it would seed/move the machine to
    // TOUCH_FULL and make later touch-regime guards ignore the PC window.
    if (this.isWindowMode()) {
      switch (event) {
        case ShapeEvent.FLOATING:
          return WindowShape.FREE_FLOAT;
        case ShapeEvent.SPLIT_SCREEN:
          return WindowShape.SPLIT;
        case ShapeEvent.MAXIMIZE:
          return WindowShape.MAXIMIZED;
        case ShapeEvent.FULL_SCREEN:
          return WindowShape.FULLSCREEN;
        case ShapeEvent.MINIMIZE:
          return WindowShape.MINIMIZED;
        default:
          return previous;
      }
    }
    switch (event) {
      case ShapeEvent.FLOATING:
        // With phone in deviceTypes the system legitimately hands an ordinary
        // tablet to FLOATING; record the placement. Presentation remains TOUCH
        // via publishValue()/WebAbility, and I6 stops using the status as a
        // desktop window-form trigger.
        return WindowShape.FREE_FLOAT;
      case ShapeEvent.SPLIT_SCREEN:
        return WindowShape.SPLIT;
      case ShapeEvent.MAXIMIZE:
        // In ordinary tablet mode maximizing a split/floating pane returns to
        // the touch display. PC mode/2in1 and free-window mode retain their
        // window-family maximize semantics.
        if (this.profile === LayoutProfile.TABLET && !this.pcMode &&
          !WindowShapeMachine.freeWindowModeFlag &&
          (previous === WindowShape.FREE_FLOAT || previous === WindowShape.SPLIT ||
            previous === WindowShape.MAXIMIZED || previous === WindowShape.FULLSCREEN)) {
          return WindowShape.TOUCH_FULL;
        }
        if (previous === WindowShape.TOUCH_FULL || previous === WindowShape.STARTING) {
          return WindowShape.TOUCH_FULL;
        }
        return WindowShape.MAXIMIZED;
      case ShapeEvent.FULL_SCREEN:
        // No PC mode and no free-window mode: a window-family shape has
        // rejoined the tablet's touch display. This closes both the PC-mode
        // OFF eviction and a split-screen round trip; leaving FULLSCREEN as a
        // window shape would keep correctTouchFullscreen disarmed forever.
        if (this.fullScreenReturnsToTouch(previous)) {
          return WindowShape.TOUCH_FULL;
        }
        // Immersive fullscreen is a member of the free-window family (S5); from
        // the touch regime it is simply the touch fullscreen.
        if (previous === WindowShape.FREE_FLOAT || previous === WindowShape.SPLIT ||
          previous === WindowShape.MAXIMIZED || previous === WindowShape.FULLSCREEN) {
          return WindowShape.FULLSCREEN;
        }
        return WindowShape.TOUCH_FULL;
      case ShapeEvent.MINIMIZE:
        return WindowShape.MINIMIZED;
      default:
        return previous;
    }
  }
}
