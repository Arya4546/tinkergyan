// LCD Display blocks and LiquidCrystal / LiquidCrystal_I2C C++ support.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { cppToBlocks, getToolbox, setBoard, jsonToCpp, xmlToCpp, jsonToSim } from './hardware.mjs';
import { isArduinoSketch, prepareForWandbox } from '../../../api/src/lib/arduino-shim.ts';

const n = (v) => ({ shadow: { type: 'math_number', fields: { NUM: v } } });
const txt = (v) => ({ shadow: { type: 'text', fields: { TEXT: v } } });
function chain(list) {
  if (!list.length) return undefined;
  const [head, ...rest] = list;
  return { block: rest.length ? { ...head, next: chain(rest) } : head };
}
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
          ].filter(([, v]) => v),
        ),
      },
    ],
  },
});

const hasGpp = (() => {
  try {
    execFileSync('g++', ['--version'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
})();
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'tg-lcd-'));
process.on('exit', () => fs.rmSync(tmp, { recursive: true, force: true }));
let compiled = 0;

function runCpp(cpp) {
  const file = path.join(tmp, `l${++compiled}.cpp`);
  fs.writeFileSync(file, prepareForWandbox(cpp).code);
  execFileSync('g++', ['-std=c++17', '-w', '-o', `${file}.out`, file], { stdio: 'pipe' });
  return execFileSync(`${file}.out`, { encoding: 'utf8' });
}

test('LCD toolbox category exists and emits C++ for every board', () => {
  const tb = getToolbox('hardware', 'arduino:avr:uno');
  const lcdCat = tb.contents.find((c) => c.name === '📺 Display');
  assert.ok(lcdCat, 'Display category missing from hardware toolbox');
  assert.equal(lcdCat.categorystyle, 'lcd_category');

  const types = lcdCat.contents.map((b) => b.type).filter((t) => t?.startsWith('arduino_lcd_'));
  assert.deepEqual(types, [
    'arduino_lcd_init',
    'arduino_lcd_print_at',
    'arduino_lcd_set_cursor',
    'arduino_lcd_print',
    'arduino_lcd_clear',
    'arduino_lcd_backlight',
  ]);

  for (const board of ['arduino:avr:uno', 'esp8266:esp8266:nodemcuv2', 'esp32:esp32:esp32']) {
    setBoard(board);
    const cpp = jsonToCpp(
      sketch([
        { type: 'arduino_lcd_init', fields: { ADDR: '0x3F', SIZE: '20x4' } },
        {
          type: 'arduino_lcd_print_at',
          inputs: { TEXT: txt('Hello'), COL: n(2), ROW: n(1) },
        },
        { type: 'arduino_lcd_backlight', fields: { STATE: 'OFF' } },
      ]),
    );
    assert.match(cpp, /#include <Wire\.h>/);
    assert.match(cpp, /#include <LiquidCrystal_I2C\.h>/);
    assert.match(cpp, /LiquidCrystal_I2C lcd\(0x3F, 20, 4\);/);
    assert.match(cpp, /lcd\.init\(\);/);
    assert.match(cpp, /lcd\.setCursor\(2, 1\);/);
    assert.match(cpp, /lcd\.print\(String\("Hello"\)\);/);
    assert.match(cpp, /lcd\.noBacklight\(\);/);
  }
});

test('LCD blocks auto-init in setup() when setup block is omitted', () => {
  setBoard('arduino:avr:uno');
  const cpp = jsonToCpp(
    sketch(
      [],
      [{ type: 'arduino_lcd_print_at', inputs: { TEXT: txt('Hi'), COL: n(0), ROW: n(0) } }],
    ),
  );
  assert.match(cpp, /LiquidCrystal_I2C lcd\(0x27, 16, 2\);/);
  assert.match(cpp, /void setup\(\) \{\s*lcd\.init\(\);\s*lcd\.backlight\(\);\s*\}/);
});

test('LCD C++ sketches compile and run under arduino-shim', { skip: !hasGpp }, () => {
  setBoard('arduino:avr:uno');
  const generated = jsonToCpp(
    sketch(
      [
        { type: 'arduino_lcd_init', fields: { ADDR: '0x27', SIZE: '16x2' } },
        { type: 'arduino_lcd_print_at', inputs: { TEXT: txt('Temp:'), COL: n(0), ROW: n(0) } },
      ],
      [
        { type: 'arduino_lcd_clear' },
        { type: 'arduino_lcd_set_cursor', inputs: { COL: n(0), ROW: n(1) } },
        { type: 'arduino_lcd_print', inputs: { TEXT: n(42) } },
      ],
    ),
  );
  assert.equal(isArduinoSketch(generated), true);
  const out = runCpp(generated);
  assert.match(out, /\[SIM\] LCD_I2C\.init\(0x27, 16x2\)/);
  assert.match(out, /\[SIM\] LCD\(0,0\): Temp:/);
  assert.match(out, /\[SIM\] LCD\(0,1\): 42/);

  const handWrittenParallel = `
#include <LiquidCrystal.h>
LiquidCrystal lcd(12, 11, 5, 4, 3, 2);
void setup() {
  lcd.begin(16, 2);
  lcd.print("Parallel OK");
}
void loop() {}
`;
  assert.equal(isArduinoSketch(handWrittenParallel), true);
  const out2 = runCpp(handWrittenParallel);
  assert.match(out2, /\[SIM\] LCD\.begin\(16, 2\)/);
  assert.match(out2, /\[SIM\] LCD\(0,0\): Parallel OK/);
});

test('LCD simulator JS executes against a fake api', async () => {
  setBoard('arduino:avr:uno');
  const js = jsonToSim(
    sketch(
      [
        { type: 'arduino_lcd_init', fields: { ADDR: '0x27', SIZE: '20x4' } },
        { type: 'arduino_lcd_print_at', inputs: { TEXT: txt('Ready'), COL: n(1), ROW: n(2) } },
      ],
      [{ type: 'arduino_lcd_clear' }, { type: 'arduino_lcd_backlight', fields: { STATE: 'OFF' } }],
    ),
  );
  const events = [];
  let onSetup;
  let onLoop;
  const api = {
    onSetup: (cb) => (onSetup = cb),
    onLoop: (cb) => (onLoop = cb),
    tick: async () => {},
    lcdInit: async (c, r) => events.push(['init', c, r]),
    lcdSetCursor: async (c, r) => events.push(['cursor', c, r]),
    lcdPrint: async (t) => events.push(['print', t]),
    lcdClear: async () => events.push(['clear']),
    lcdBacklight: async (on) => events.push(['backlight', on]),
  };
  new Function('api', js)(api);
  await onSetup();
  await onLoop();
  assert.deepEqual(events, [
    ['init', 20, 4],
    ['cursor', 1, 2],
    ['print', 'Ready'],
    ['clear'],
    ['backlight', false],
  ]);
});

test('LCD blocks round-trip through cppToBlocks cleanly', () => {
  setBoard('arduino:avr:uno');
  const originalCpp = jsonToCpp(
    sketch(
      [
        { type: 'arduino_lcd_init', fields: { ADDR: '0x3F', SIZE: '20x4' } },
        { type: 'arduino_lcd_print_at', inputs: { TEXT: txt('Hello'), COL: n(0), ROW: n(0) } },
      ],
      [{ type: 'arduino_lcd_clear' }, { type: 'arduino_lcd_backlight', fields: { STATE: 'OFF' } }],
    ),
  );
  const xml = cppToBlocks(originalCpp);
  assert.match(xml, /type="arduino_lcd_init"/);
  assert.match(xml, /type="arduino_lcd_print_at"/);
  assert.match(xml, /type="arduino_lcd_clear"/);
  assert.match(xml, /type="arduino_lcd_backlight"/);
  assert.doesNotMatch(xml, /<variable>lcd<\/variable>/);

  const reconvertedCpp = xmlToCpp(xml);
  assert.equal(reconvertedCpp, originalCpp);
});
