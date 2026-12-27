#!/usr/bin/env node
/**
 * Behavioural gate for the pure ArkTS window shape machine.
 *
 * The production WindowShapeMachine.ets has no imports, so a narrow syntax
 * lowering (enums, modifiers, type annotations) lets these tests execute the
 * shipped class on Node 20 without a compiler service or generated output.
 * The main regression is Issue #3:
 * a tablet touch window that entered SPLIT (or another window-family shape)
 * must return to TOUCH_FULL when FULL_SCREEN arrives, re-arming the Round-153
 * self-heal for later FLOATING/MAXIMIZE glitches.
 *
 * Usage: node scripts/verify-window-shape-machine.cjs
 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const SOURCE_PATH = path.join(__dirname, '..', 'web_engine', 'src', 'main', 'ets',
  'common', 'WindowShapeMachine.ets');
const source = fs.readFileSync(SOURCE_PATH, 'utf8');

function lowerTypes(text) {
  let out = text.replace(/export\s+enum\s+(\w+)\s*\{([\s\S]*?)\n\}/g, (_, name, body) => {
    const members = body.split(',').map((entry) => entry.trim()).filter((entry) => entry.length > 0)
      .map((entry) => {
        const match = entry.match(/^([A-Za-z_$][\w$]*)\s*=\s*(.+)$/);
        if (!match) throw new Error('unsupported enum member: ' + entry);
        return match[1] + ': ' + match[2].trim();
      });
    return 'const ' + name + ' = Object.freeze({ ' + members.join(', ') + ' });';
  });
  out = out.replace(/\bexport\s+(?=class\b)/g, '');
  out = out.replace(/\b(?:private|public|protected|readonly)\s+/g, '');
  const type = '([A-Za-z_$][\\w$]*(?:\\s*\\|\\s*[A-Za-z_$][\\w$]*)*)';
  // Field, local and parameter annotations: `name: SimpleType` before = , ) {
  out = out.replace(new RegExp('([A-Za-z_$][\\w$]*)\\s*:\\s*' + type + '(?=\\s*[,){=])', 'g'), '$1');
  // Method return types: `): SimpleType {`
  out = out.replace(new RegExp('\\)\\s*:\\s*' + type + '\\s*\\{', 'g'), ') {');
  return out;
}

const compiled = lowerTypes(source) + '\nmodule.exports = { WindowShapeMachine, WindowShape, ' +
  'ShapeEvent, PublishMode, LayoutProfile };\n';
const sandbox = { module: { exports: {} }, exports: {}, console };
vm.createContext(sandbox);
vm.runInContext(compiled, sandbox, { filename: 'WindowShapeMachine.ets' });
const {
  WindowShapeMachine, WindowShape, ShapeEvent, PublishMode, LayoutProfile,
} = sandbox.module.exports;

let failures = 0;
const results = [];
function check(name, condition, detail) {
  if (condition) results.push('  OK   ' + name);
  else {
    failures++;
    results.push('  FAIL ' + name + (detail ? ' :: ' + detail : ''));
  }
}
function fresh(deviceType) {
  WindowShapeMachine.setFreeWindowMode(false);
  return new WindowShapeMachine(deviceType || 'tablet');
}

{
  const machine = fresh();
  machine.seedStatus(ShapeEvent.FULL_SCREEN);
  check('boot FULL_SCREEN touch seed is TOUCH_FULL', machine.getShape() === WindowShape.TOUCH_FULL);
  const result = machine.onStatus(ShapeEvent.SPLIT_SCREEN);
  check('ordinary tablet SPLIT records SPLIT but publishes TOUCH',
    result.current === WindowShape.SPLIT && result.shapeChanged &&
    result.publish === PublishMode.TOUCH && machine.isTouchRegime(),
    'shape=' + result.current + ' publish=' + result.publish);
  const floating = machine.onStatus(ShapeEvent.FLOATING);
  check('ordinary tablet FLOATING records FREE_FLOAT, publishes TOUCH, no fullscreen rewrite',
    floating.current === WindowShape.FREE_FLOAT && floating.publish === PublishMode.TOUCH &&
    !floating.correctTouchFullscreen && machine.isTouchRegime(),
    'shape=' + floating.current + ' publish=' + floating.publish +
    ' correct=' + floating.correctTouchFullscreen);
  const maximize = machine.onStatus(ShapeEvent.MAXIMIZE);
  check('ordinary tablet maximizing from FLOATING returns TOUCH_FULL and requests correction',
    maximize.current === WindowShape.TOUCH_FULL && maximize.publish === PublishMode.TOUCH &&
    maximize.correctTouchFullscreen === true,
    'shape=' + maximize.current + ' correct=' + maximize.correctTouchFullscreen);
}

{
  const machine = fresh();
  machine.seedStatus(ShapeEvent.FULL_SCREEN);
  machine.onStatus(ShapeEvent.SPLIT_SCREEN);
  const back = machine.onStatus(ShapeEvent.FULL_SCREEN);
  check('Issue #3 SPLIT -> FULL_SCREEN returns to TOUCH_FULL',
    back.current === WindowShape.TOUCH_FULL && back.publish === PublishMode.TOUCH,
    'shape=' + back.current + ' publish=' + back.publish);
  check('Issue #3 split return records the touch-return edge',
    back.note.indexOf('TOUCH_FULL') >= 0, back.note);
  const floating = machine.onStatus(ShapeEvent.FLOATING);
  check('ordinary tablet FLOATING after a split round trip stays touch presentation',
    floating.current === WindowShape.FREE_FLOAT && floating.publish === PublishMode.TOUCH &&
    floating.correctTouchFullscreen === false,
    'shape=' + floating.current + ' correct=' + floating.correctTouchFullscreen);
  const maximize = machine.onStatus(ShapeEvent.MAXIMIZE);
  check('ordinary tablet MAXIMIZE from floating returns to TOUCH_FULL with correction',
    maximize.current === WindowShape.TOUCH_FULL && maximize.correctTouchFullscreen === true,
    'shape=' + maximize.current + ' correct=' + maximize.correctTouchFullscreen);
}

{
  const machine = fresh();
  machine.seedStatus(ShapeEvent.SPLIT_SCREEN);
  check('ordinary tablet seeded in SPLIT still publishes TOUCH', machine.isTouchRegime() &&
    machine.publishValue() === PublishMode.TOUCH);
  const back = machine.onStatus(ShapeEvent.FULL_SCREEN);
  check('Issue #3 app launched in SPLIT also returns to TOUCH_FULL on exit',
    back.current === WindowShape.TOUCH_FULL && back.publish === PublishMode.TOUCH);
}

{
  const machine = fresh();
  machine.setPcMode(true);
  machine.onStatus(ShapeEvent.FLOATING);
  machine.onStatus(ShapeEvent.FULL_SCREEN);
  check('tablet PC mode keeps FULLSCREEN as a window shape',
    machine.getShape() === WindowShape.FULLSCREEN && machine.isPcMode());
  machine.setPcMode(false);
  const eviction = machine.onStatus(ShapeEvent.FULL_SCREEN);
  check('PC-mode OFF eviction still returns to TOUCH_FULL after pending removal',
    eviction.current === WindowShape.TOUCH_FULL && eviction.publish === PublishMode.TOUCH);
}

{
  const machine = fresh('2in1');
  machine.onStatus(ShapeEvent.SPLIT_SCREEN);
  const full = machine.onStatus(ShapeEvent.FULL_SCREEN);
  check('2in1 keeps FULLSCREEN as a window shape',
    full.current === WindowShape.FULLSCREEN && full.publish === PublishMode.DESKTOP);
}

{
  const machine = fresh();
  WindowShapeMachine.setFreeWindowMode(true);
  machine.onStatus(ShapeEvent.SPLIT_SCREEN);
  const full = machine.onStatus(ShapeEvent.FULL_SCREEN);
  check('free-window mode keeps its FULLSCREEN immersive shape',
    full.current === WindowShape.FULLSCREEN && full.publish === PublishMode.DESKTOP);
  WindowShapeMachine.setFreeWindowMode(false);
  const left = machine.onStatus(ShapeEvent.FULL_SCREEN);
  check('leaving free-window mode then FULL_SCREEN returns to TOUCH_FULL',
    left.current === WindowShape.TOUCH_FULL && left.publish === PublishMode.TOUCH);
}

{
  const machine = fresh();
  machine.seedStatus(ShapeEvent.FULL_SCREEN);
  const floating = machine.onStatus(ShapeEvent.FLOATING);
  const maximize = machine.onStatus(ShapeEvent.MAXIMIZE);
  check('ordinary touch FLOATING is a real placement, still published TOUCH',
    floating.current === WindowShape.FREE_FLOAT && floating.publish === PublishMode.TOUCH &&
    floating.correctTouchFullscreen === false);
  check('MAXIMIZE from ordinary FLOATING returns TOUCH_FULL and requests correction',
    maximize.current === WindowShape.TOUCH_FULL && maximize.correctTouchFullscreen === true);
}

{
  const machine = fresh();
  machine.onStatus(ShapeEvent.SPLIT_SCREEN);
  machine.onStatus(ShapeEvent.FULL_SCREEN);
  const full = machine.onStatus(ShapeEvent.FULL_SCREEN);
  check('repeated FULL_SCREEN in touch mode remains TOUCH_FULL',
    full.current === WindowShape.TOUCH_FULL && full.publish === PublishMode.TOUCH);
}

check('source no longer carries the one-shot pcModeLeftPending',
  source.indexOf('pcModeLeftPending') < 0);
check('tablet SPLIT is still part of the touch-return predicate',
  /previous === WindowShape\.SPLIT[\s\S]*?previous === WindowShape\.MAXIMIZED/.test(source));
check('free-window mode still vetoes the touch return',
  source.includes('!WindowShapeMachine.freeWindowModeFlag'));
check('PC mode and 2in1 remain window shapes in the touch-return predicate',
  source.includes('this.profile === LayoutProfile.TABLET') &&
  source.includes('!this.pcMode'));
check('ordinary tablet publishes TOUCH in every settled window shape',
  /profile === LayoutProfile\.TABLET && !this\.pcMode &&[\s\S]*?return PublishMode\.TOUCH;/.test(source));
check('touch regime covers real FLOATING/SPLIT placements but excludes visibility/unknown shapes',
  source.includes('this.shape !== WindowShape.STARTING') &&
  source.includes('this.shape !== WindowShape.MINIMIZED') &&
  source.includes('this.shape !== WindowShape.UNKNOWN'));
check('production class loaded with both enums intact',
  LayoutProfile.TABLET === 0 && ShapeEvent.SPLIT_SCREEN === 5 &&
  WindowShape.TOUCH_FULL === 1);

console.log('WINDOW-SHAPE VERIFY: production WindowShapeMachine.ets');
for (const line of results) console.log(line);
console.log(failures
  ? 'WINDOW-SHAPE VERIFY: FAILURES (' + failures + ')'
  : 'WINDOW-SHAPE VERIFY: OK (' + results.length + ' checks)');
process.exit(failures ? 1 : 0);
