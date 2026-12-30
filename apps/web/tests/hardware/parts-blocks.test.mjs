// Buzzer, DHT, IR remote, NeoPixel, clock and SD card blocks: the C++ they make for each board,
// reading that C++ back, and code that has no block. The sketches marked
// `fixture` are compiled for a real Uno and run in tests/circuit/phase2 and phase3.test.mjs;
// set UPDATE=1 to write their .ino files again.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { runnerImport } from 'vite';
import {
  cppToBlocks,
  getToolbox,
  jsonToCpp,
  jsonToSim,
  setBoard,
  xmlBlockTypes,
  xmlToCpp,
} from './hardware.mjs';
import { prepareForWandbox } from '../../../api/src/lib/arduino-shim.ts';

const root = new URL('../..', import.meta.url).pathname;
const { lostNames } = (
  await runnerImport(`${root}src/lib/lost-code.ts`, { root, configFile: false, logLevel: 'error' })
).module;

const UNO = 'arduino:avr:uno';
const BOARDS = [UNO, 'arduino:avr:nano', 'esp32:esp32:esp32', 'esp8266:esp8266:nodemcuv2'];
const n = (v) => ({ shadow: { type: 'math_number', fields: { NUM: v } } });
const b = (type, fields = {}, inputs = {}) => ({ type, fields, inputs });
const chain = ([head, ...rest]) =>
  head && { block: rest.length ? { ...head, next: chain(rest) } : head };
const sketch = (setup, loop) => ({
  blocks: {
    languageVersion: 0,
    blocks: [
      {
        type: 'arduino_program',
        inputs: Object.fromEntries(
          Object.entries({ SETUP: chain(setup), LOOP: chain(loop) }).filter(([, v]) => v),
        ),
      },
    ],
  },
  variables: [{ name: 'button', id: 'button' }],
});
const variable = { block: b('variables_get', { VAR: { id: 'button' } }) };
const print = (block) => b('arduino_serial_print', {}, { VALUE: { block } });

const DHT = sketch(
  [b('arduino_serial_begin', { BAUD: '9600' })],
  [
    b('arduino_delay', {}, { DELAY_TIME: n(2100) }),
    print(b('arduino_dht_read', { WHAT: 'C', MODEL: 'DHT22', PIN: '2' })),
    print(b('arduino_dht_read', { WHAT: 'F', MODEL: 'DHT22', PIN: '2' })),
    print(b('arduino_dht_read', { WHAT: 'H', MODEL: 'DHT11', PIN: '4' })),
  ],
);
const IR = sketch(
  [b('arduino_serial_begin', { BAUD: '9600' }), b('arduino_ir_setup', { PIN: '7' })],
  [
    b('variables_set', { VAR: { id: 'button' } }, { VALUE: { block: b('arduino_ir_button') } }),
    {
      ...b('controls_if'),
      inputs: {
        IF0: { block: b('logic_compare', { OP: 'GTE' }, { A: variable, B: n(0) }) },
        DO0: chain([print(variable.block)]),
      },
    },
    {
      ...b('controls_if'),
      inputs: {
        IF0: {
          block: b(
            'logic_compare',
            { OP: 'EQ' },
            { A: variable, B: { block: b('arduino_ir_key', { KEY: '69' }) } },
          ),
        },
        DO0: chain([b('arduino_tone_for', { PIN: '8' }, { FREQ: n(880), MS: n(200) })]),
      },
    },
  ],
);
const NEO = sketch(
  [
    b('arduino_neo_setup', { PIN: '6', COUNT: 16 }),
    b('arduino_neo_brightness', { PIN: '6' }, { LEVEL: n(255) }),
  ],
  [
    b(
      'arduino_neo_fill',
      { PIN: '6', SHOW: false },
      { COLOUR: { block: b('arduino_colour', { RGB: '0, 0, 255' }) } },
    ),
    b(
      'arduino_neo_set',
      { PIN: '6', SHOW: false },
      {
        INDEX: n(3),
        COLOUR: { block: b('arduino_colour_rgb', {}, { R: n(10), G: n(200), B: n(30) }) },
      },
    ),
    b(
      'arduino_neo_set',
      { PIN: '6', SHOW: true },
      { INDEX: n(4), COLOUR: { block: b('arduino_colour_hue', { UNIT: 'DEG' }, { HUE: n(120) }) } },
    ),
    b('arduino_delay', {}, { DELAY_TIME: n(300) }),
    b('arduino_neo_clear', { PIN: '6', SHOW: true }),
    b('arduino_delay', {}, { DELAY_TIME: n(300) }),
  ],
);
const CLOCK = sketch(
  [
    b('arduino_serial_begin', { BAUD: '9600' }),
    b('arduino_clock_setup', { CHIP: 'DS3231' }),
    b('arduino_clock_set', { YEAR: 2028, MONTH: 2, DAY: 28, HOUR: 23, MINUTE: 59 }),
  ],
  [
    b('arduino_delay', {}, { DELAY_TIME: n(1000) }),
    print(b('arduino_clock_text', { WHAT: 'false' })),
    print(b('arduino_clock_text', { WHAT: 'true' })),
    print(b('arduino_clock_read', { PART: 'dayOfTheWeek' })),
  ],
);
const SD = sketch(
  [b('arduino_serial_begin', { BAUD: '9600' }), b('arduino_sd_setup', { PIN: '4' })],
  [
    b('arduino_sd_write', { FILE: 'LOG.TXT' }, { VALUE: n(42) }),
    print(b('arduino_sd_read', { FILE: 'LOG.TXT' })),
    b('arduino_delay', {}, { DELAY_TIME: n(500) }),
    b('arduino_sd_delete', { FILE: 'OLD.TXT' }),
  ],
);
const SKETCHES = { dht: DHT, ir: IR, neo: NEO, clock: CLOCK, sd: SD };

test('C++ of the new blocks matches the compiled fixtures', () => {
  setBoard(UNO);
  for (const [name, json] of Object.entries(SKETCHES)) {
    const file = new URL(`../circuit/fixtures/blocks-${name}.ino`, import.meta.url);
    const code = jsonToCpp(json);
    if (process.env.UPDATE) fs.writeFileSync(file, code);
    assert.equal(code, fs.readFileSync(file, 'utf8'), name);
  }
});

// The order of the declarations at the top may differ.
const lines = (code) => code.split('\n').filter(Boolean).sort();

test('code → blocks → code gives the same program, on every board', () => {
  for (const board of BOARDS) {
    setBoard(board);
    for (const [name, uno] of Object.entries(SKETCHES)) {
      const pins = board.includes('esp8266')
        ? ['D1', 'D2', 'D5', 'D6', 'D7']
        : board.includes('esp32')
          ? ['4', '13', '14', '18', '19']
          : ['2', '4', '6', '7', '8'];
      const json = JSON.parse(
        JSON.stringify(uno).replace(
          /"PIN":"(\d)"/g,
          (_, p) => `"PIN":"${pins[['2', '4', '6', '7', '8'].indexOf(p)]}"`,
        ),
      );
      const code = jsonToCpp(json);
      const again = xmlToCpp(cppToBlocks(code));
      assert.deepEqual(lines(again), lines(code), `${name} on ${board}`);
      assert.deepEqual(lostNames(code, again), []);
    }
  }
  setBoard(UNO);
});

test('parts set themselves up when no setup block is used', () => {
  const code = jsonToCpp(
    sketch(
      [],
      [
        b(
          'arduino_neo_fill',
          { PIN: '6', SHOW: true },
          { COLOUR: { block: b('arduino_colour', { RGB: '255, 0, 0' }) } },
        ),
        print(b('arduino_ir_button')),
        print(b('arduino_dht_read', { WHAT: 'C', MODEL: 'DHT11', PIN: '2' })),
      ],
    ),
  );
  const setup = code.slice(code.indexOf('void setup'), code.indexOf('void loop'));
  for (const line of ['pixels_6.begin();', 'IrReceiver.begin(11);', 'dht_2.begin();']) {
    assert.equal(setup.split(line).length, 2, `${line}\n${code}`);
  }
});

test('the IR library leaves tone() its timer on an Uno, and servos theirs', () => {
  const uses = (json) => jsonToCpp(json).includes('#define IR_USE_AVR_TIMER1');
  assert.equal(uses(IR), true);
  assert.equal(uses(sketch([], [print(b('arduino_ir_button'))])), false);
  setBoard('esp32:esp32:esp32');
  assert.equal(uses(sketch([], [print(b('arduino_ir_button')), b('arduino_no_tone')])), false);
  assert.match(jsonToCpp(sketch([], [print(b('arduino_ir_button'))])), /IrReceiver\.begin\(15\)/);
  setBoard(UNO);
});

test('usual example code from the internet becomes blocks', () => {
  const code = `#include <DHT.h>
#include <Adafruit_NeoPixel.h>
#define DHTPIN 2
#define DHTTYPE DHT22
#define LEDS 8
DHT dht(DHTPIN, DHTTYPE);
Adafruit_NeoPixel strip = Adafruit_NeoPixel(LEDS, 6, NEO_GRB + NEO_KHZ800);
float t = 0;
void setup() { dht.begin(); strip.begin(); strip.show(); }
void loop() {
  t = dht.readTemperature();
  strip.setPixelColor(1, 0, 0, 255);
  strip.setPixelColor(2, strip.Color(1, 2, 3));
  strip.show();
  tone(8, 440); delay(100); noTone(8);
}`;
  const xml = cppToBlocks(code);
  const types = xmlBlockTypes(xml);
  for (const type of ['dht_read', 'neo_setup', 'neo_set', 'colour', 'tone', 'no_tone']) {
    assert.ok(types.includes(`arduino_${type}`), type);
  }
  const back = xmlToCpp(xml);
  assert.deepEqual(lostNames(code, back), []);
  assert.match(back, /DHT dht_2\(2, DHT22\);/);
  assert.match(back, /pixels_6\(8, 6,/);
});

test('calls without a block stay as C++ and are never replaced by an empty function', () => {
  const code = `int v = 0;
void beep(int n) { digitalWrite(4, HIGH); }
void setup() { randomSeed(analogRead(A0)); }
void loop() {
  v = map(analogRead(A0), 0, 1023, -5, 255);
  v = max(v, 2) + random(1, 7);
  shiftOut(2, 3, MSBFIRST, v);
  beep(3);
}`;
  const back = xmlToCpp(cppToBlocks(code));
  assert.deepEqual(lostNames(code, back), []);
  assert.doesNotMatch(back, /void (map|max|random|randomSeed|shiftOut)\(/);
  assert.match(back, /map\(analogRead\(A0\), 0, 1023, -\s?5, 255\)/);
  assert.match(back, /shiftOut\(2, 3, MSBFIRST, v\);/);
  assert.equal(back.match(/void beep\(/g).length, 1);
});

test('lost code is noticed', () => {
  const lost = (code) => lostNames(code, xmlToCpp(cppToBlocks(code)));
  assert.notDeepEqual(
    lost('#include <Keypad.h>\nKeypad pad(1);\nvoid setup(){}\nvoid loop(){ pad.getKey(); }'),
    [],
  );
  assert.notDeepEqual(
    lost(
      'Adafruit_NeoPixel s(8, 6, NEO_RGBW + NEO_KHZ800);\nvoid setup(){s.begin();}\nvoid loop(){s.show();}',
    ),
    [],
  );
});

test('every block in the C++ toolbox makes code on every board, and a preview', () => {
  const blocks = (items) =>
    items.flatMap((i) => (i.kind === 'block' ? [i] : i.contents ? blocks(i.contents) : []));
  for (const board of BOARDS) {
    setBoard(board);
    const mine = blocks(getToolbox('hardware', board).contents).filter((x) =>
      /arduino_(tone|no_tone|dht|ir_|neo|colour|statement|clock|sd_)/.test(x.type),
    );
    assert.equal(mine.length, 25, board);
    for (const item of mine) {
      const block = { ...item };
      delete block.kind;
      const isValue = /dht_read|ir_button|ir_key|colour|clock_text|clock_read|sd_read/.test(
        block.type,
      );
      const json = sketch([], [isValue ? print(block) : block]);
      assert.doesNotMatch(jsonToCpp(json), /undefined|null/, block.type);
      assert.doesNotMatch(jsonToSim(json), /undefined|null/, block.type);
    }
  }
  setBoard(UNO);
});

test("the editor's Run compiles and runs the new blocks", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'parts-blocks-'));
  try {
    for (const [name, json] of Object.entries(SKETCHES)) {
      fs.writeFileSync(`${dir}/${name}.cpp`, prepareForWandbox(jsonToCpp(json)).code);
      execFileSync('g++', ['-std=c++17', '-w', '-o', `${dir}/${name}`, `${dir}/${name}.cpp`]);
      const out = execFileSync(`${dir}/${name}`, { encoding: 'utf8', timeout: 20_000 });
      if (name === 'dht') assert.match(out, /25[\s\S]*77[\s\S]*50/);
      if (name === 'neo') assert.match(out, /NeoPixel\.show\(pin 6\)/);
    }
  } finally {
    fs.rmSync(dir, { recursive: true });
  }
});

test('remote codes come back as named buttons, other numbers stay numbers', () => {
  const code = `int k = 0;
int n = 0;
int irButton() { return -1; }
void loop() { k = irButton(); if (k == 12) { n = 1; } if (n == 12) { n = 2; } }
void setup() {}`;
  const xml = cppToBlocks(code);
  assert.equal(xml.match(/<block type="arduino_ir_key"/g)?.length, 1);
  assert.match(xmlToCpp(xml), /k == 12[\s\S]*n == 12/);
});

test('new blocks start on a usual pin, not on the Serial pins', () => {
  for (const board of BOARDS) {
    const all = JSON.stringify(getToolbox('hardware', board));
    for (const type of [
      'arduino_neo_set',
      'arduino_dht_read',
      'arduino_ir_setup',
      'arduino_tone',
    ]) {
      assert.match(all, new RegExp(`"type":"${type}","fields":\\{"PIN":`), `${type} ${board}`);
    }
  }
});
