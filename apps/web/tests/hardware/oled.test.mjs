// OLED Display (Adafruit_SSD1306) blocks, C++ shim, simulator, and Convert to Blocks.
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
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'tg-oled-'));
process.on('exit', () => fs.rmSync(tmp, { recursive: true, force: true }));
let compiled = 0;

function runCpp(cpp) {
  const file = path.join(tmp, `o${++compiled}.cpp`);
  fs.writeFileSync(file, prepareForWandbox(cpp).code);
  execFileSync('g++', ['-std=c++17', '-w', '-o', `${file}.out`, file], { stdio: 'pipe' });
  return execFileSync(`${file}.out`, { encoding: 'utf8' });
}

test('OLED toolbox category exists and emits C++ for every board', () => {
  const tb = getToolbox('hardware', 'arduino:avr:uno');
  const oledCat = tb.contents.find((c) => c.name === '📺 Display');
  assert.ok(oledCat, 'Display category missing from hardware toolbox');
  assert.equal(oledCat.categorystyle, 'lcd_category');

  const types = oledCat.contents.map((b) => b.type).filter((t) => t?.startsWith('arduino_oled_'));
  assert.deepEqual(types, [
    'arduino_oled_init',
    'arduino_oled_print_at',
    'arduino_oled_draw_rect',
    'arduino_oled_draw_circle',
    'arduino_oled_clear',
    'arduino_oled_invert',
  ]);

  for (const board of ['arduino:avr:uno', 'esp8266:esp8266:nodemcuv2', 'esp32:esp32:esp32']) {
    setBoard(board);
    const cpp = jsonToCpp(
      sketch([
        { type: 'arduino_oled_init', fields: { ADDR: '0x3D', SIZE: '128x32' } },
        {
          type: 'arduino_oled_print_at',
          fields: { SIZE: '2' },
          inputs: { TEXT: txt('OLED OK'), X: n(4), Y: n(8) },
        },
        {
          type: 'arduino_oled_draw_rect',
          fields: { MODE: 'FILL' },
          inputs: { X: n(10), Y: n(20), W: n(30), H: n(10) },
        },
        {
          type: 'arduino_oled_draw_circle',
          fields: { MODE: 'OUTLINE' },
          inputs: { X: n(64), Y: n(16), R: n(8) },
        },
        { type: 'arduino_oled_invert', fields: { STATE: 'ON' } },
      ]),
    );
    assert.match(cpp, /#include <Wire\.h>/);
    assert.match(cpp, /#include <Adafruit_GFX\.h>/);
    assert.match(cpp, /#include <Adafruit_SSD1306\.h>/);
    assert.match(cpp, /Adafruit_SSD1306 oled\(128, 32, &Wire, -1\);/);
    assert.match(cpp, /oled\.begin\(SSD1306_SWITCHCAPVCC, 0x3D\);/);
    assert.match(cpp, /oled\.setTextSize\(2\);/);
    assert.match(cpp, /oled\.println\(String\("OLED OK"\)\);/);
    assert.match(cpp, /oled\.fillRect\(10, 20, 30, 10, SSD1306_WHITE\);/);
    assert.match(cpp, /oled\.drawCircle\(64, 16, 8, SSD1306_WHITE\);/);
    assert.match(cpp, /oled\.invertDisplay\(true\);/);
  }
});

test('OLED blocks auto-init in setup() when setup block is omitted', () => {
  setBoard('arduino:avr:uno');
  const cpp = jsonToCpp(
    sketch(
      [],
      [
        {
          type: 'arduino_oled_print_at',
          fields: { SIZE: '1' },
          inputs: { TEXT: txt('Hi'), X: n(0), Y: n(0) },
        },
      ],
    ),
  );
  assert.match(cpp, /Adafruit_SSD1306 oled\(128, 64, &Wire, -1\);/);
  assert.match(cpp, /oled\.begin\(SSD1306_SWITCHCAPVCC, 0x3C\);/);
});

test('OLED C++ sketches compile and run under arduino-shim', { skip: !hasGpp }, () => {
  setBoard('arduino:avr:uno');
  const generated = jsonToCpp(
    sketch(
      [
        { type: 'arduino_oled_init', fields: { ADDR: '0x3C', SIZE: '128x64' } },
        {
          type: 'arduino_oled_print_at',
          fields: { SIZE: '2' },
          inputs: { TEXT: txt('Bot'), X: n(0), Y: n(0) },
        },
      ],
      [
        { type: 'arduino_oled_clear' },
        {
          type: 'arduino_oled_draw_rect',
          fields: { MODE: 'FILL' },
          inputs: { X: n(5), Y: n(5), W: n(20), H: n(10) },
        },
        {
          type: 'arduino_oled_draw_circle',
          fields: { MODE: 'OUTLINE' },
          inputs: { X: n(64), Y: n(32), R: n(12) },
        },
      ],
    ),
  );
  assert.equal(isArduinoSketch(generated), true);
  const out = runCpp(generated);
  assert.match(out, /\[SIM\] OLED\.begin\(128x64, 0x3c\)/);
  assert.match(out, /\[SIM\] OLED\(0,0 s2\): Bot/);
  assert.match(out, /\[SIM\] OLED\.fillRect\(5,5,20,10\)/);
  assert.match(out, /\[SIM\] OLED\.drawCircle\(64,32,12\)/);
});

test('OLED simulator JS executes against a fake api', async () => {
  setBoard('arduino:avr:uno');
  const js = jsonToSim(
    sketch(
      [
        { type: 'arduino_oled_init', fields: { ADDR: '0x3C', SIZE: '128x32' } },
        {
          type: 'arduino_oled_print_at',
          fields: { SIZE: '2' },
          inputs: { TEXT: txt('Hi'), X: n(2), Y: n(4) },
        },
      ],
      [
        { type: 'arduino_oled_clear' },
        {
          type: 'arduino_oled_draw_rect',
          fields: { MODE: 'FILL' },
          inputs: { X: n(1), Y: n(2), W: n(10), H: n(12) },
        },
        {
          type: 'arduino_oled_draw_circle',
          fields: { MODE: 'OUTLINE' },
          inputs: { X: n(50), Y: n(16), R: n(6) },
        },
        { type: 'arduino_oled_invert', fields: { STATE: 'ON' } },
      ],
    ),
  );
  const events = [];
  let onSetup;
  let onLoop;
  const api = {
    onSetup: (cb) => (onSetup = cb),
    onLoop: (cb) => (onLoop = cb),
    tick: async () => {},
    oledInit: async (w, h) => events.push(['init', w, h]),
    oledPrintAt: async (t, x, y, s) => events.push(['print', t, x, y, s]),
    oledRect: async (x, y, w, h, f) => events.push(['rect', x, y, w, h, f]),
    oledCircle: async (x, y, r, f) => events.push(['circle', x, y, r, f]),
    oledClear: async () => events.push(['clear']),
    oledInvert: async (v) => events.push(['invert', v]),
  };
  new Function('api', js)(api);
  await onSetup();
  await onLoop();
  assert.deepEqual(events, [
    ['init', 128, 32],
    ['print', 'Hi', 2, 4, 2],
    ['clear'],
    ['rect', 1, 2, 10, 12, true],
    ['circle', 50, 16, 6, false],
    ['invert', true],
  ]);
});

test('OLED blocks round-trip through cppToBlocks cleanly', () => {
  setBoard('arduino:avr:uno');
  const originalCpp = jsonToCpp(
    sketch(
      [
        { type: 'arduino_oled_init', fields: { ADDR: '0x3D', SIZE: '128x32' } },
        {
          type: 'arduino_oled_print_at',
          fields: { SIZE: '2' },
          inputs: { TEXT: txt('Hello'), X: n(4), Y: n(8) },
        },
      ],
      [
        { type: 'arduino_oled_clear' },
        {
          type: 'arduino_oled_draw_rect',
          fields: { MODE: 'FILL' },
          inputs: { X: n(5), Y: n(6), W: n(20), H: n(10) },
        },
        {
          type: 'arduino_oled_draw_circle',
          fields: { MODE: 'OUTLINE' },
          inputs: { X: n(64), Y: n(16), R: n(8) },
        },
        { type: 'arduino_oled_invert', fields: { STATE: 'ON' } },
      ],
    ),
  );
  const xml = cppToBlocks(originalCpp);
  assert.match(xml, /type="arduino_oled_init"/);
  assert.match(xml, /type="arduino_oled_print_at"/);
  assert.match(xml, /type="arduino_oled_draw_rect"/);
  assert.match(xml, /type="arduino_oled_draw_circle"/);
  assert.match(xml, /type="arduino_oled_clear"/);
  assert.match(xml, /type="arduino_oled_invert"/);
  assert.doesNotMatch(xml, /<variable>oled<\/variable>/);

  const reconvertedCpp = xmlToCpp(xml);
  assert.equal(reconvertedCpp, originalCpp);
});
