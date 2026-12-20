// Blocks for sensor activities (Arduino C++ projects):
// - digitalWrite with a socket, so digitalRead / a variable / HIGH-LOW plugs in
// - typed variables ("long duration = …") and the types guessed for plain set blocks
// - the C++ expression block ("duration * 0.0343 / 2" used as code, not text)
// - the ultrasonic distance block (no NewPing library needed)
//
// The C++ is compiled with g++ against the API's Arduino shim (the same one "Run"
// uses) and run, so values are checked, not just the text. The simulator code runs
// against a fake engine.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { getToolbox, setBoard, jsonToCpp, jsonToSim } from './hardware.mjs';
import { prepareForWandbox } from '../../../api/src/lib/arduino-shim.ts';

// ── Building programs ───────────────────────────────────────────────────────

const n = (v) => ({ shadow: { type: 'math_number', fields: { NUM: v } } });
const b = (block) => ({ block });
function chain(list) {
  if (!list.length) return undefined;
  const [head, ...rest] = list;
  return { block: rest.length ? { ...head, next: chain(rest) } : head };
}
const VARS = ['duration', 'distance', 'count', 'state', 'level'].map((name) => ({
  name,
  id: `id_${name}`,
}));
const v = (name) => ({ id: `id_${name}` });
const sketch = (setup, loop = []) => ({
  blocks: {
    languageVersion: 0,
    blocks: [
      {
        type: 'arduino_program',
        x: 0,
        y: 0,
        inputs: Object.fromEntries(
          [
            ['SETUP', chain(setup)],
            ['LOOP', chain(loop)],
          ].filter(([, x]) => x),
        ),
      },
    ],
  },
  variables: VARS,
});

const declare = (type, name, value) => ({
  type: 'arduino_declare_var',
  fields: { TYPE: type, VAR: v(name) },
  inputs: value ? { VALUE: value } : {},
});
const set = (name, value) => ({
  type: 'variables_set',
  fields: { VAR: v(name) },
  inputs: { VALUE: value },
});
const get = (name) => b({ type: 'variables_get', fields: { VAR: v(name) } });
const expr = (text) => b({ type: 'arduino_expression', fields: { EXPR: text } });
const arith = (op, a, c) =>
  b({ type: 'math_arithmetic', fields: { OP: op }, inputs: { A: a, B: c } });
const num = (x) => b({ type: 'math_number', fields: { NUM: x } });
const println = (value) => ({ type: 'arduino_serial_println', inputs: { VALUE: value } });
const serialBegin = { type: 'arduino_serial_begin', fields: { BAUD: '9600' } };
const digitalWrite = (pin, value) => ({
  type: 'arduino_digital_write',
  fields: { PIN: pin, VALUE: value },
});
const writeValue = (pin, value) => ({
  type: 'arduino_digital_write_value',
  fields: { PIN: pin },
  inputs: { VALUE: value },
});
const digitalRead = (pin) => b({ type: 'arduino_digital_read', fields: { PIN: pin } });
const highLow = (x) => b({ type: 'arduino_high_low', fields: { VALUE: x } });
const pulseIn = (pin) =>
  b({ type: 'arduino_pulse_in', fields: { STATE: 'HIGH' }, inputs: { PIN: n(pin) } });
const ultrasonic = (trig, echo) =>
  b({ type: 'arduino_ultrasonic_cm', fields: { TRIG: trig, ECHO: echo } });
const ifThen = (cond, then, otherwise) => ({
  type: 'controls_if',
  ...(otherwise ? { extraState: { hasElse: true } } : {}),
  inputs: {
    IF0: cond,
    DO0: chain(then),
    ...(otherwise ? { ELSE: chain(otherwise) } : {}),
  },
});

// ── Running the C++ ─────────────────────────────────────────────────────────

const hasGpp = (() => {
  try {
    execFileSync('g++', ['--version'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
})();
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'tg-vars-'));
process.on('exit', () => fs.rmSync(tmp, { recursive: true, force: true }));
let compiled = 0;

/** Compiles a sketch with the "Run" shim and returns what setup() printed. */
function runSetup(cpp) {
  const file = path.join(tmp, `s${++compiled}.cpp`);
  fs.writeFileSync(file, prepareForWandbox(cpp).code);
  try {
    execFileSync('g++', ['-std=c++17', '-w', '-o', `${file}.out`, file], { stdio: 'pipe' });
  } catch (err) {
    throw new Error(`does not compile:\n${cpp}\n${String(err.stderr)}`);
  }
  const out = execFileSync(`${file}.out`, { encoding: 'utf8' });
  return out.split('--- loop() running')[0];
}

// ── C++ ─────────────────────────────────────────────────────────────────────

test(
  'digitalWrite takes digitalRead, HIGH/LOW, variables and comparisons',
  { skip: !hasGpp && 'no g++' },
  () => {
    setBoard('arduino:avr:uno');
    const cpp = jsonToCpp(
      sketch([
        digitalWrite('8', 'HIGH'),
        writeValue('13', digitalRead('8')),
        writeValue('12', highLow('LOW')),
        declare('int', 'state', num(1)),
        writeValue('11', get('state')),
        writeValue('10', expr('5 > 9')),
      ]),
    );
    assert.match(cpp, /digitalWrite\(13, digitalRead\(8\)\);/);
    assert.match(cpp, /digitalWrite\(12, LOW\);/);
    assert.match(cpp, /digitalWrite\(10, \(5 > 9\)\);/);
    const out = runSetup(cpp);
    assert.match(out, /digitalWrite\(13, HIGH\)/);
    assert.match(out, /digitalWrite\(12, LOW\)/);
    assert.match(out, /digitalWrite\(11, HIGH\)/);
    assert.match(out, /digitalWrite\(10, LOW\)/);
  },
);

test('distance meter, built three ways, gives 20 cm', { skip: !hasGpp && 'no g++' }, async (t) => {
  setBoard('arduino:avr:uno');
  // The shim's pulseIn echoes after 1166 µs: 1166 * 0.0343 / 2 = 19.997 cm.
  await t.test('ultrasonic block (no library)', () => {
    const cpp = jsonToCpp(
      sketch([
        serialBegin,
        declare('int', 'distance', ultrasonic('3', '2')),
        println(get('distance')),
      ]),
    );
    assert.match(cpp, /long readUltrasonicCM\(int trigPin, int echoPin\)/);
    assert.match(cpp, /distance = readUltrasonicCM\(3, 2\);/);
    assert.doesNotMatch(cpp, /NewPing/);
    assert.match(runSetup(cpp), /^20$/m);
  });
  await t.test('pulseIn + maths blocks (the screenshot, done with real variables)', () => {
    const cpp = jsonToCpp(
      sketch([
        serialBegin,
        set('duration', pulseIn(2)),
        set('distance', arith('DIVIDE', arith('MULTIPLY', get('duration'), num(0.0343)), num(2))),
        println(get('distance')),
      ]),
    );
    // Guessed types: pulseIn needs long, the decimal maths needs float.
    assert.match(cpp, /^long duration = 0;$/m);
    assert.match(cpp, /^float distance = 0\.0;$/m);
    assert.match(runSetup(cpp), /^19\.99\d*$/m);
  });
  await t.test('expression block', () => {
    const cpp = jsonToCpp(
      sketch([
        serialBegin,
        declare('long', 'duration', pulseIn(2)),
        set('distance', expr('duration * 0.0343 / 2')),
        ifThen(
          expr('distance < 30 && distance > 0'),
          [writeValue('13', highLow('HIGH'))],
          [writeValue('13', highLow('LOW'))],
        ),
        println(get('distance')),
      ]),
    );
    assert.match(cpp, /distance = \(duration \* 0\.0343 \/ 2\);/);
    assert.match(cpp, /if \(\(distance < 30 && distance > 0\)\)/);
    assert.doesNotMatch(cpp, /String\("duration/);
    const out = runSetup(cpp);
    assert.match(out, /digitalWrite\(13, HIGH\)/);
    assert.match(out, /^19\.99\d*$/m);
  });
});

test('variable types', async (t) => {
  setBoard('arduino:avr:uno');
  await t.test('declared type wins, wherever the blocks are', () => {
    const cpp = jsonToCpp(sketch([set('count', num(1.5))], [declare('int', 'count', num(0))]));
    assert.match(cpp, /^int count = 0;$/m);
    assert.doesNotMatch(cpp, /float count/);
  });
  await t.test('each type', () => {
    for (const [type, decl] of [
      ['int', 'int level = 0;'],
      ['long', 'long level = 0;'],
      ['float', 'float level = 0.0;'],
      ['bool', 'bool level = false;'],
      ['String', 'String level = "";'],
    ]) {
      assert.ok(jsonToCpp(sketch([declare(type, 'level', null)])).includes(decl), type);
    }
  });
  await t.test('millis is long, plain whole numbers stay int', () => {
    const cpp = jsonToCpp(
      sketch([set('count', b({ type: 'arduino_millis' })), set('level', num(7))]),
    );
    assert.match(cpp, /^long count = 0;$/m);
    assert.match(cpp, /^int level = 0;$/m);
  });
  await t.test('a variable only widens', () => {
    const cpp = jsonToCpp(sketch([set('count', num(2.5)), set('count', num(1))]));
    assert.match(cpp, /^float count = 0\.0;$/m);
  });
  await t.test('an empty or unsafe expression cannot break the sketch', () => {
    const cpp = jsonToCpp(sketch([set('count', expr('')), set('level', expr('1; } int x = {2'))]));
    assert.match(cpp, /count = 0;/);
    assert.doesNotMatch(cpp, /level = .*[;{}].*;.*;/);
  });
});

test('every new block makes C++ on every board', async (t) => {
  for (const board of ['arduino:avr:uno', 'esp8266:esp8266:nodemcuv2', 'esp32:esp32:esp32c3']) {
    setBoard(board);
    const digital = getToolbox('hardware', board).contents.find(
      (c) => c.name === '⚡ Digital Pins',
    );
    for (const entry of digital.contents) {
      await t.test(`${board} ${entry.type}`, () => {
        const block = { ...entry };
        delete block.kind;
        const output = [
          'arduino_digital_read',
          'arduino_high_low',
          'arduino_ultrasonic_cm',
          'arduino_pulse_in',
        ];
        const program = output.includes(block.type) ? println(b(block)) : block;
        const cpp = jsonToCpp(sketch([program]));
        assert.doesNotMatch(cpp, /undefined|NaN/);
      });
    }
  }
  setBoard('arduino:avr:uno');
});

test('the expression block is only in the Arduino C++ toolbox', () => {
  const has = (mode, category) =>
    getToolbox(mode, 'arduino:avr:uno')
      .contents.find((c) => c.name === category)
      ?.contents?.some((e) => e.type === 'arduino_expression') ?? false;
  assert.ok(has('hardware', '🔀 Logic'));
  assert.ok(has('hardware', '🔢 Math'));
  assert.ok(!has('software', '🔀 Logic'));
  assert.ok(!has('python', '🔀 Logic'));
});

// ── Simulator ───────────────────────────────────────────────────────────────

async function runSim(code) {
  const writes = [];
  const printed = [];
  const hooks = {};
  const pins = { 8: 1 };
  const api = {
    onSetup: (f) => (hooks.setup = f),
    onLoop: (f) => (hooks.loop = f),
    digitalWrite: async (pin, value) => writes.push([pin, value]),
    digitalRead: async (pin) => pins[pin] ?? 0,
    serialBegin: async () => {},
    serialPrintln: async (x) => printed.push(x),
    pinMode: async () => {},
    millis: () => 0,
    tick: async () => {},
    delay: async () => {},
  };
  new Function('api', code)(api);
  await hooks.setup();
  return { writes, printed };
}

test('the simulator runs the new blocks', async () => {
  setBoard('arduino:avr:uno');
  const { writes, printed } = await runSim(
    jsonToSim(
      sketch([
        writeValue('13', digitalRead('8')),
        writeValue('12', highLow('LOW')),
        writeValue('11', expr('3 < 4')),
        declare('int', 'count', num(7.9)),
        println(get('count')),
        declare('int', 'distance', ultrasonic('3', '2')),
        set('level', expr('distance * 2')),
        println(get('level')),
        // Not JavaScript: simulates as 0 instead of stopping the whole program.
        set('state', expr('(int)3.7')),
        println(get('state')),
        println(pulseIn(2)),
      ]),
    ),
  );
  assert.deepEqual(writes, [
    ['13', 1],
    ['12', 0],
    ['11', 1],
  ]);
  assert.deepEqual(printed, [7, 50, 0, 0]);
});
