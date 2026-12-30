/**
 * arduino-sim-generator.ts
 *
 * Compiles the hardware blocks into JavaScript that drives ArduinoSimEngine —
 * the same trick scratch-generator.ts plays for the Scratch blocks, and the
 * reason simulation works on every board: we know exactly what each block
 * means, so we can run it directly instead of emulating a CPU to find out.
 *
 * Note this is a *second* consumer of Blockly's shared `javascriptGenerator`.
 * That is safe here: block type names never collide (`arduino_*` vs
 * `scratch_*`), and unlike the Scratch generator this one needs no `scrub_`
 * override, because `arduino_program` has neither a previous nor a next
 * connection — nothing can chain after it, so Blockly never tries.
 *
 * Every standard block in the hardware toolbox (logic, loops, math, text,
 * lists, variables, procedures) already ships a JavaScript generator, so the
 * 11 handlers below are the entire job.
 */
import { javascriptGenerator, Order } from 'blockly/javascript';
import type { Workspace } from 'blockly/core';
import {
  PROCEDURE_DEF_TYPES,
  installAsyncProcedureCalls,
  markProcedureDefinitionsAsync,
} from './blockly-async-procedures';
import { detectServoObjects } from './arduino-generator';

installAsyncProcedureCalls();

/**
 * Statement blocks all emit `await`, including ones that look instantaneous
 * like digitalWrite.
 *
 * That is deliberate: every await is a yield point, which is what lets Stop
 * actually stop a running sketch mid-`loop()`. The Scratch engine learned this
 * the hard way — a `forever` loop whose body happened to be parked in an
 * un-awaited call sailed straight through the abort and kept running.
 */

// ─── STRUCTURE ──────────────────────────────────────────────────────────────

javascriptGenerator.forBlock['arduino_program'] = function (block, generator) {
  const setup = generator.statementToCode(block, 'SETUP');
  const loop = generator.statementToCode(block, 'LOOP');
  return `api.onSetup(async () => {\n${setup}});\napi.onLoop(async () => {\n${loop}});\n`;
};

// ─── DIGITAL I/O ────────────────────────────────────────────────────────────

javascriptGenerator.forBlock['arduino_pin_mode'] = function (block) {
  const pin = block.getFieldValue('PIN') as string;
  const mode = block.getFieldValue('MODE') as string;
  return `await api.pinMode(${JSON.stringify(pin)}, ${JSON.stringify(mode)});\n`;
};

javascriptGenerator.forBlock['arduino_digital_write'] = function (block) {
  const pin = block.getFieldValue('PIN') as string;
  const value = block.getFieldValue('VALUE') as string;
  return `await api.digitalWrite(${JSON.stringify(pin)}, ${JSON.stringify(value)});\n`;
};

javascriptGenerator.forBlock['arduino_digital_read'] = function (block) {
  const pin = block.getFieldValue('PIN') as string;
  return [`(await api.digitalRead(${JSON.stringify(pin)}))`, Order.FUNCTION_CALL];
};

javascriptGenerator.forBlock['arduino_digital_write_value'] = function (block, generator) {
  const pin = block.getFieldValue('PIN') as string;
  const value = generator.valueToCode(block, 'VALUE', Order.NONE) || '0';
  // Number(): a comparison gives true/false, which the engine reads as 1/0.
  return `await api.digitalWrite(${JSON.stringify(pin)}, Number(${value}));\n`;
};

javascriptGenerator.forBlock['arduino_high_low'] = function (block) {
  return [block.getFieldValue('VALUE') === 'LOW' ? '0' : '1', Order.ATOMIC];
};

// The simulator has no echo to time and no ultrasonic part: pulseIn reads 0
// ("no echo") and the distance block a steady 25 cm, so sketches still run.
javascriptGenerator.forBlock['arduino_pulse_in'] = function () {
  return ['(await api.tick(), 0)', Order.ATOMIC];
};

javascriptGenerator.forBlock['arduino_ultrasonic_cm'] = function () {
  return ['(await api.tick(), 25)', Order.ATOMIC];
};

// ─── VARIABLES & CODE ───────────────────────────────────────────────────────

javascriptGenerator.forBlock['arduino_declare_var'] = function (block, generator) {
  const name = generator.getVariableName(block.getFieldValue('VAR') as string);
  const type = block.getFieldValue('TYPE') as string;
  const fallback = type === 'String' ? '""' : type === 'bool' ? 'false' : '0';
  const value = generator.valueToCode(block, 'VALUE', Order.ASSIGNMENT) || fallback;
  // C++ int/long drop the decimals when storing; do the same here.
  const stored = type === 'int' || type === 'long' ? `Math.trunc(Number(${value}))` : value;
  return `${name} = ${stored};\n`;
};

/**
 * The typed C++ expression, run as JavaScript. Plain maths and comparisons
 * (duration * 0.0343 / 2, distance < 10 && distance > 0) mean the same in
 * both; anything that isn't valid JavaScript simulates as 0 instead of
 * breaking the whole program.
 */
/** Arduino functions a typed expression may use, for the preview. */
const SIM_FUNCTIONS: Record<string, string> = {
  map: '((x, a, b, c, d) => Math.trunc(((x - a) * (d - c)) / (b - a)) + c)',
  constrain: '((x, a, b) => Math.min(b, Math.max(a, x)))',
  random:
    '((a, b) => (b === undefined ? 0 : a) + Math.floor(Math.random() * (b === undefined ? a : b - a)))',
  isnan: 'Number.isNaN',
  abs: 'Math.abs',
  min: 'Math.min',
  max: 'Math.max',
  sqrt: 'Math.sqrt',
  pow: 'Math.pow',
  sin: 'Math.sin',
  cos: 'Math.cos',
  tan: 'Math.tan',
  round: 'Math.round',
  floor: 'Math.floor',
  ceil: 'Math.ceil',
};

javascriptGenerator.forBlock['arduino_expression'] = function (block) {
  const typed = String(block.getFieldValue('EXPR') ?? '')
    .replace(/[;{}]/g, ' ')
    .trim();
  let known = true;
  const expr = typed.replace(/(?<![.\w])([A-Za-z_]\w*)\s*\(/g, (_all, name: string) => {
    known &&= name in SIM_FUNCTIONS;
    return `${SIM_FUNCTIONS[name] ?? name}(`;
  });
  // Something only a real board can answer.
  if (!known) return ['0', Order.ATOMIC];
  if (!typed) return ['0', Order.ATOMIC];
  try {
    // Only checks the syntax; the function is never called.
    // eslint-disable-next-line @typescript-eslint/no-implied-eval
    new Function(`return (${expr});`);
  } catch {
    return ['0', Order.ATOMIC];
  }
  return [`(${expr})`, Order.ATOMIC];
};

// ─── ANALOG I/O ─────────────────────────────────────────────────────────────

javascriptGenerator.forBlock['arduino_analog_write'] = function (block, generator) {
  const pin = block.getFieldValue('PIN') as string;
  const value = generator.valueToCode(block, 'VALUE', Order.NONE) || '0';
  return `await api.analogWrite(${JSON.stringify(pin)}, ${value});\n`;
};

// ─── BUZZER, SENSORS AND LIGHTS ─────────────────────────────────────────────
// The preview has no picture for these: sensors give an ordinary reading and
// the rest just takes its turn. The Circuit Simulator shows them for real.

javascriptGenerator.forBlock['arduino_dht_read'] = function (block) {
  const value = { C: 25, F: 77, H: 50 }[block.getFieldValue('WHAT') as string] ?? 25;
  return [`(await api.tick(), ${value})`, Order.ATOMIC];
};
javascriptGenerator.forBlock['arduino_clock_read'] = function (block) {
  const read: Record<string, string> = {
    hour: 'getHours()',
    minute: 'getMinutes()',
    second: 'getSeconds()',
    day: 'getDate()',
    month: 'getMonth() + 1',
    year: 'getFullYear()',
    dayOfTheWeek: 'getDay()',
  };
  const part = read[block.getFieldValue('PART') as string] ?? 'getHours()';
  return [`(await api.tick(), new Date().${part})`, Order.ATOMIC];
};
javascriptGenerator.forBlock['arduino_clock_text'] = function (block) {
  const how =
    block.getFieldValue('WHAT') === 'true'
      ? "toLocaleDateString('en-GB')"
      : "toLocaleTimeString('en-GB')";
  return [`(await api.tick(), new Date().${how})`, Order.ATOMIC];
};
javascriptGenerator.forBlock['arduino_sd_read'] = () => ['(await api.tick(), "")', Order.ATOMIC];
javascriptGenerator.forBlock['arduino_ir_button'] = () => ['(await api.tick(), -1)', Order.ATOMIC];
javascriptGenerator.forBlock['arduino_ir_key'] = (block) => [
  String(block.getFieldValue('KEY')),
  Order.ATOMIC,
];
for (const type of ['arduino_colour', 'arduino_colour_rgb', 'arduino_colour_hue']) {
  javascriptGenerator.forBlock[type] = () => ['0', Order.ATOMIC];
}
for (const type of [
  'arduino_statement',
  'arduino_tone',
  'arduino_tone_for',
  'arduino_no_tone',
  'arduino_ir_setup',
  'arduino_neo_setup',
  'arduino_neo_set',
  'arduino_neo_fill',
  'arduino_neo_clear',
  'arduino_neo_brightness',
  'arduino_neo_show',
  'arduino_clock_setup',
  'arduino_clock_set',
  'arduino_sd_setup',
  'arduino_sd_write',
  'arduino_sd_delete',
]) {
  javascriptGenerator.forBlock[type] = () => 'await api.tick();\n';
}

// ─── SERVO MOTOR ────────────────────────────────────────────────────────────
// Same maths as the C++ helpers in arduino-generator.ts (whole degrees,
// clamped, timed from the start), shown through analogWrite: the simulator's
// servo turns duty 0-255 into 0-180 degrees (hardware-binding.ts).

type JsGen = typeof javascriptGenerator & { FUNCTION_NAME_PLACEHOLDER_: string };

function simServoWriteFn(generator: typeof javascriptGenerator): string {
  const g = generator as JsGen;
  return g.provideFunction_(
    'simServoWrite',
    `async function ${g.FUNCTION_NAME_PLACEHOLDER_}(pin, angle) {
  angle = Math.max(0, Math.min(180, Math.trunc(Number(angle) || 0)));
  await api.analogWrite(pin, Math.round((angle * 255) / 180));
}`,
  );
}

javascriptGenerator.forBlock['arduino_servo_write'] = function (block, generator) {
  const pin = JSON.stringify(block.getFieldValue('PIN') as string);
  const angle = generator.valueToCode(block, 'ANGLE', Order.NONE) || '90';
  return `await ${simServoWriteFn(generator)}(${pin}, ${angle});\n`;
};

javascriptGenerator.forBlock['arduino_servo_sweep'] = function (block, generator) {
  const g = generator as JsGen;
  const pin = JSON.stringify(block.getFieldValue('PIN') as string);
  const from = generator.valueToCode(block, 'FROM', Order.NONE) || '0';
  const to = generator.valueToCode(block, 'TO', Order.NONE) || '180';
  const seconds = generator.valueToCode(block, 'SECONDS', Order.NONE) || '1';
  const write = simServoWriteFn(generator);
  const fn = g.provideFunction_(
    'simServoSweep',
    `async function ${g.FUNCTION_NAME_PLACEHOLDER_}(pin, from, to, seconds) {
  const clamp = (a) => Math.max(0, Math.min(180, Math.trunc(Number(a) || 0)));
  from = clamp(from);
  to = clamp(to);
  const steps = Math.abs(to - from);
  const total = Number(seconds) > 0 ? Number(seconds) * 1000 : 0;
  const start = api.millis();
  await ${write}(pin, from);
  for (let i = 1; i <= steps; i++) {
    const wait = (total * i) / steps - (api.millis() - start);
    if (wait > 0) await api.delay(wait);
    await ${write}(pin, to > from ? from + i : from - i);
  }
  if (steps === 0 && total > 0) await api.delay(total);
}`,
  );
  return `await ${fn}(${pin}, ${from}, ${to}, ${seconds});\n`;
};

javascriptGenerator.forBlock['arduino_servo_spin'] = function (block, generator) {
  const pin = JSON.stringify(block.getFieldValue('PIN') as string);
  const speed = generator.valueToCode(block, 'SPEED', Order.NONE) || '0';
  const write = simServoWriteFn(generator);
  return `await ${write}(${pin}, 90 + Math.trunc((Math.max(-100, Math.min(100, Math.trunc(Number(${speed}) || 0))) * 9) / 10));\n`;
};

javascriptGenerator.forBlock['arduino_servo_release'] = function () {
  // A released servo just stops holding; the picture keeps its last angle.
  return 'await api.tick();\n';
};

// ─── LCD DISPLAY ────────────────────────────────────────────────────────────

javascriptGenerator.forBlock['arduino_lcd_init'] = function (block) {
  const size = (block.getFieldValue('SIZE') as string) || '16x2';
  const [cols, rows] = size === '20x4' ? [20, 4] : [16, 2];
  return `await api.lcdInit(${cols}, ${rows});\n`;
};

javascriptGenerator.forBlock['arduino_lcd_print_at'] = function (block, generator) {
  const text = generator.valueToCode(block, 'TEXT', Order.NONE) || '""';
  const col = generator.valueToCode(block, 'COL', Order.NONE) || '0';
  const row = generator.valueToCode(block, 'ROW', Order.NONE) || '0';
  return `await api.lcdSetCursor(${col}, ${row});\nawait api.lcdPrint(${text});\n`;
};

javascriptGenerator.forBlock['arduino_lcd_set_cursor'] = function (block, generator) {
  const col = generator.valueToCode(block, 'COL', Order.NONE) || '0';
  const row = generator.valueToCode(block, 'ROW', Order.NONE) || '0';
  return `await api.lcdSetCursor(${col}, ${row});\n`;
};

javascriptGenerator.forBlock['arduino_lcd_print'] = function (block, generator) {
  const text = generator.valueToCode(block, 'TEXT', Order.NONE) || '""';
  return `await api.lcdPrint(${text});\n`;
};

javascriptGenerator.forBlock['arduino_lcd_clear'] = function () {
  return 'await api.lcdClear();\n';
};

javascriptGenerator.forBlock['arduino_lcd_backlight'] = function (block) {
  const on = block.getFieldValue('STATE') !== 'OFF';
  return `await api.lcdBacklight(${on ? 'true' : 'false'});\n`;
};

// ─── OLED DISPLAY ───────────────────────────────────────────────────────────

javascriptGenerator.forBlock['arduino_oled_init'] = function (block) {
  const size = (block.getFieldValue('SIZE') as string) || '128x64';
  const [w, h] = size === '128x32' ? [128, 32] : [128, 64];
  return `await api.oledInit(${w}, ${h});\n`;
};

javascriptGenerator.forBlock['arduino_oled_print_at'] = function (block, generator) {
  const text = generator.valueToCode(block, 'TEXT', Order.NONE) || '""';
  const x = generator.valueToCode(block, 'X', Order.NONE) || '0';
  const y = generator.valueToCode(block, 'Y', Order.NONE) || '0';
  const size = Number(block.getFieldValue('SIZE') || '1');
  return `await api.oledPrintAt(${text}, ${x}, ${y}, ${size});\n`;
};

javascriptGenerator.forBlock['arduino_oled_draw_rect'] = function (block, generator) {
  const fill = block.getFieldValue('MODE') === 'FILL';
  const x = generator.valueToCode(block, 'X', Order.NONE) || '0';
  const y = generator.valueToCode(block, 'Y', Order.NONE) || '0';
  const w = generator.valueToCode(block, 'W', Order.NONE) || '10';
  const h = generator.valueToCode(block, 'H', Order.NONE) || '10';
  return `await api.oledRect(${x}, ${y}, ${w}, ${h}, ${fill ? 'true' : 'false'});\n`;
};

javascriptGenerator.forBlock['arduino_oled_draw_circle'] = function (block, generator) {
  const fill = block.getFieldValue('MODE') === 'FILL';
  const x = generator.valueToCode(block, 'X', Order.NONE) || '64';
  const y = generator.valueToCode(block, 'Y', Order.NONE) || '32';
  const r = generator.valueToCode(block, 'R', Order.NONE) || '10';
  return `await api.oledCircle(${x}, ${y}, ${r}, ${fill ? 'true' : 'false'});\n`;
};

javascriptGenerator.forBlock['arduino_oled_clear'] = function () {
  return 'await api.oledClear();\n';
};

javascriptGenerator.forBlock['arduino_oled_invert'] = function (block) {
  const on = block.getFieldValue('STATE') !== 'OFF';
  return `await api.oledInvert(${on ? 'true' : 'false'});\n`;
};

// ─── ESP32-CAM ──────────────────────────────────────────────────────────────

const CAM_FRAME_DIM: Record<string, string> = {
  FRAMESIZE_QVGA: '320x240',
  FRAMESIZE_VGA: '640x480',
  FRAMESIZE_SVGA: '800x600',
  FRAMESIZE_HD: '1280x720',
};

javascriptGenerator.forBlock['arduino_cam_init'] = function (block) {
  const rawSize = (block.getFieldValue('SIZE') as string) || 'FRAMESIZE_QVGA';
  const dim = CAM_FRAME_DIM[rawSize] ?? '320x240';
  const quality = Number(block.getFieldValue('QUALITY') ?? 12);
  return `await api.camInit(${JSON.stringify(dim)}, ${quality});\n`;
};

javascriptGenerator.forBlock['arduino_cam_capture'] = function () {
  return ['(await api.camCaptureBytes())', Order.FUNCTION_CALL];
};

javascriptGenerator.forBlock['arduino_cam_flash'] = function (block) {
  const on = block.getFieldValue('STATE') !== 'OFF' && block.getFieldValue('STATE') !== 'LOW';
  return `await api.camFlash(${on ? 'true' : 'false'});\n`;
};

javascriptGenerator.forBlock['arduino_cam_deinit'] = function () {
  return 'await api.camDeinit();\n';
};

javascriptGenerator.forBlock['arduino_analog_read'] = function (block) {
  const pin = block.getFieldValue('PIN') as string;
  return [`(await api.analogRead(${JSON.stringify(pin)}))`, Order.FUNCTION_CALL];
};

// ─── TIMING ─────────────────────────────────────────────────────────────────

javascriptGenerator.forBlock['arduino_delay'] = function (block, generator) {
  // Input is DELAY_TIME with a TIME_UNIT dropdown (ms / μs / s) — mirrors
  // arduino-generator.ts, which is the source of truth for these field names.
  const time = generator.valueToCode(block, 'DELAY_TIME', Order.ATOMIC) || '0';
  const unit = block.getFieldValue('TIME_UNIT') as string;
  if (unit === 'sec') return `await api.delay((${time}) * 1000);\n`;
  // Microseconds are converted to fractional milliseconds. The browser cannot
  // actually sleep for 500µs, so sub-millisecond delays round to roughly
  // nothing — same as on hardware, where delayMicroseconds is a busy-wait far
  // shorter than anything a student can perceive.
  if (unit === 'micro') return `await api.delay((${time}) / 1000);\n`;
  return `await api.delay(${time});\n`;
};

javascriptGenerator.forBlock['arduino_millis'] = function () {
  return [`api.millis()`, Order.FUNCTION_CALL];
};

// ─── SERIAL ─────────────────────────────────────────────────────────────────

javascriptGenerator.forBlock['arduino_serial_begin'] = function (block) {
  const baud = block.getFieldValue('BAUD') as string;
  return `await api.serialBegin(${Number(baud) || 9600});\n`;
};

javascriptGenerator.forBlock['arduino_serial_print'] = function (block, generator) {
  const value = generator.valueToCode(block, 'VALUE', Order.NONE) || '""';
  return `await api.serialPrint(${value});\n`;
};

javascriptGenerator.forBlock['arduino_serial_println'] = function (block, generator) {
  const value = generator.valueToCode(block, 'VALUE', Order.NONE) || '""';
  return `await api.serialPrintln(${value});\n`;
};

/**
 * Generates the runnable JavaScript for a hardware workspace.
 *
 * Compiles `arduino_program` plus any custom block definitions. Other loose
 * blocks are ignored exactly as they are by the C++ generator — on real
 * hardware, code outside setup()/loop() never runs either, and silently
 * executing it here would teach the wrong mental model. Definitions are the
 * exception because they are declarations, not code that runs on its own.
 */
export function workspaceToArduinoSimCode(workspace: Workspace): string {
  /**
   * Yield inside every loop body, so a runaway loop cannot freeze the tab.
   *
   * The Arduino blocks all emit `await`, but the standard Blockly loops do not:
   * `repeat 1000000 [ set count to count + 1 ]` compiles to a plain `for` with
   * no await anywhere, which blocks the main thread until it finishes — and
   * `repeat while true` with no hardware block inside never finishes at all.
   * A child writing that is not doing anything wrong; the page just dies.
   *
   * INFINITE_LOOP_TRAP is Blockly's own hook for this: it injects the given
   * code at the top of every loop body, so we get an abort check and a periodic
   * yield in exactly the places that need one. `api.tick()` is nearly free when
   * the loop is short — it only actually yields every 16ms.
   */
  javascriptGenerator.INFINITE_LOOP_TRAP = 'await api.tick();\n';

  javascriptGenerator.init(workspace);
  let code = '';

  for (const block of workspace.getTopBlocks(true)) {
    const isProgram = block.type === 'arduino_program';
    // Definitions must be visited or they never reach the output at all: a
    // custom block's body lives on its own top-level definition block, so
    // skipping it left the *call* emitted with no function behind it and the
    // sketch died on "flashOnce is not defined".
    if (!isProgram && !PROCEDURE_DEF_TYPES.has(block.type)) continue;
    try {
      const blockCode = javascriptGenerator.blockToCode(block);
      // Definition blocks return null — they register themselves into the
      // generator's definition table, which finish() prepends below.
      if (isProgram && typeof blockCode === 'string') code += blockCode;
    } catch (e) {
      console.error('Failed to generate simulator code for block:', e);
    }
  }

  markProcedureDefinitionsAsync();

  const rawCode = javascriptGenerator.finish(code);
  const servoObjects = detectServoObjects(rawCode);
  if (servoObjects.length === 0) {
    return rawCode;
  }

  const simServoPreamble = `
class SimServo {
  constructor(api, name) {
    this.api = api;
    this.name = name;
    this.pin = null;
    this.angle = 0;
  }
  async attach(pin) {
    this.pin = String(pin);
    await this.api.pinMode(this.pin, 'OUTPUT');
    await this.api.tick();
    return 1;
  }
  async write(angle) {
    this.angle = Math.max(0, Math.min(180, Number(angle) || 0));
    if (this.pin !== null) {
      const duty = Math.round((this.angle / 180) * 255);
      await this.api.analogWrite(this.pin, duty);
    }
    await this.api.tick();
  }
  async writeMicroseconds(us) {
    const angle = Math.round(((Number(us) - 544) / (2400 - 544)) * 180);
    await this.write(angle);
  }
  read() { return this.angle; }
  attached() { return this.pin !== null; }
  async detach() {
    this.pin = null;
    await this.api.tick();
  }
}
${servoObjects.map((s) => `const ${s} = new SimServo(api, ${JSON.stringify(s)});`).join('\n')}
`;

  return simServoPreamble + rawCode;
}
