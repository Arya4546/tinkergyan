// ESP32-CAM blocks, C++ shim, simulator, and Convert to Blocks.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  cppToBlocks,
  getToolbox,
  getBoardDefinition,
  setBoard,
  jsonToCpp,
  xmlToCpp,
  jsonToSim,
} from './hardware.mjs';
import { isArduinoSketch, prepareForWandbox } from '../../../api/src/lib/arduino-shim.ts';

const chain = (list) => {
  if (!list.length) return undefined;
  const [head, ...rest] = list;
  return { block: rest.length ? { ...head, next: chain(rest) } : head };
};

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
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'tg-cam-'));
process.on('exit', () => fs.rmSync(tmp, { recursive: true, force: true }));
let compiled = 0;

function runCpp(cpp) {
  const file = path.join(tmp, `c${++compiled}.cpp`);
  fs.writeFileSync(file, prepareForWandbox(cpp).code);
  execFileSync('g++', ['-std=c++17', '-w', '-o', `${file}.out`, file], { stdio: 'pipe' });
  return execFileSync(`${file}.out`, { encoding: 'utf8' });
}

test('ESP32-CAM board is registered with AI-Thinker GPIO 4 flash LED', () => {
  const def = getBoardDefinition('esp32:esp32:esp32cam');
  assert.equal(def.fqbn, 'esp32:esp32:esp32cam');
  assert.equal(def.label, 'ESP32-CAM');
  assert.equal(def.builtinLed, '4');
});

test('ESP32-CAM toolbox category exists in C++ hardware toolbox and emits AI-Thinker C++', () => {
  const tb = getToolbox('hardware', 'esp32:esp32:esp32cam');
  const camCat = tb.contents.find((c) => c.name === '📷 ESP32-CAM');
  assert.ok(camCat, 'ESP32-CAM category missing from hardware toolbox');
  assert.equal(camCat.categorystyle, 'cam_category');

  assert.deepEqual(
    camCat.contents.map((b) => b.type),
    ['arduino_cam_init', 'arduino_cam_capture', 'arduino_cam_flash', 'arduino_cam_deinit'],
  );

  setBoard('esp32:esp32:esp32cam');
  const cpp = jsonToCpp(
    sketch(
      [{ type: 'arduino_cam_init', fields: { SIZE: 'FRAMESIZE_VGA', QUALITY: 10 } }],
      [
        { type: 'arduino_cam_flash', fields: { STATE: 'HIGH' } },
        {
          type: 'arduino_serial_println',
          inputs: { VALUE: { block: { type: 'arduino_cam_capture' } } },
        },
        { type: 'arduino_cam_flash', fields: { STATE: 'LOW' } },
        { type: 'arduino_cam_deinit' },
      ],
    ),
  );
  assert.match(cpp, /#include "esp_camera\.h"/);
  assert.match(cpp, /config\.pin_pwdn = 32;/);
  assert.match(cpp, /camInit\(FRAMESIZE_VGA, 10\);/);
  assert.match(cpp, /camFlash\(HIGH\);/);
  assert.match(cpp, /Serial\.println\(camCaptureBytes\(\)\);/);
  assert.match(cpp, /camFlash\(LOW\);/);
  assert.match(cpp, /esp_camera_deinit\(\);/);
});

test('ESP32-CAM blocks auto-init in setup() when capture is used without setup block', () => {
  setBoard('esp32:esp32:esp32cam');
  const cpp = jsonToCpp(
    sketch(
      [],
      [
        {
          type: 'arduino_serial_println',
          inputs: { VALUE: { block: { type: 'arduino_cam_capture' } } },
        },
      ],
    ),
  );
  assert.match(cpp, /#include "esp_camera\.h"/);
  assert.match(cpp, /void setup\(\) \{\s*camInit\(FRAMESIZE_QVGA, 12\);/);
  assert.match(cpp, /void camInit\(/);
});

test('esp_camera.h C++ shim compiles and runs under g++', { skip: !hasGpp }, () => {
  setBoard('esp32:esp32:esp32cam');
  const cpp = jsonToCpp(
    sketch(
      [{ type: 'arduino_cam_init', fields: { SIZE: 'FRAMESIZE_SVGA', QUALITY: 14 } }],
      [
        { type: 'arduino_cam_flash', fields: { STATE: 'HIGH' } },
        {
          type: 'arduino_serial_println',
          inputs: { VALUE: { block: { type: 'arduino_cam_capture' } } },
        },
        { type: 'arduino_cam_deinit' },
      ],
    ),
  );
  assert.equal(isArduinoSketch('#include "esp_camera.h"\nvoid foo() {}'), true);
  const out = runCpp(cpp);
  assert.match(out, /\[SIM\] ESP32-CAM\.init\(frame_size=9, quality=14\)/);
  assert.match(out, /\[SIM\] digitalWrite\(4, HIGH\)/);
  assert.match(out, /\[SIM\] ESP32-CAM\.capture\(\) -> 1420 bytes/);
  assert.match(out, /^1420$/m);
  assert.match(out, /\[SIM\] ESP32-CAM\.deinit\(\)/);
});

test('ESP32-CAM simulator code calls api camera methods cleanly', async () => {
  setBoard('esp32:esp32:esp32cam');
  const js = jsonToSim(
    sketch(
      [{ type: 'arduino_cam_init', fields: { SIZE: 'FRAMESIZE_HD', QUALITY: 8 } }],
      [
        { type: 'arduino_cam_flash', fields: { STATE: 'HIGH' } },
        {
          type: 'arduino_serial_println',
          inputs: { VALUE: { block: { type: 'arduino_cam_capture' } } },
        },
        { type: 'arduino_cam_flash', fields: { STATE: 'LOW' } },
        { type: 'arduino_cam_deinit' },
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
    camInit: async (size, q) => events.push(['init', size, q]),
    camFlash: async (on) => events.push(['flash', on]),
    camCaptureBytes: async () => {
      events.push(['capture']);
      return 18400;
    },
    serialPrintln: async (v) => events.push(['println', v]),
    camDeinit: async () => events.push(['deinit']),
  };
  new Function('api', js)(api);
  await onSetup();
  await onLoop();
  assert.deepEqual(events, [
    ['init', '1280x720', 8],
    ['flash', true],
    ['capture'],
    ['println', 18400],
    ['flash', false],
    ['deinit'],
  ]);
});

test('ESP32-CAM blocks round-trip through cppToBlocks cleanly', () => {
  setBoard('esp32:esp32:esp32cam');
  const originalCpp = jsonToCpp(
    sketch(
      [{ type: 'arduino_cam_init', fields: { SIZE: 'FRAMESIZE_VGA', QUALITY: 10 } }],
      [
        { type: 'arduino_cam_flash', fields: { STATE: 'HIGH' } },
        {
          type: 'arduino_serial_println',
          inputs: { VALUE: { block: { type: 'arduino_cam_capture' } } },
        },
        { type: 'arduino_cam_flash', fields: { STATE: 'LOW' } },
        { type: 'arduino_cam_deinit' },
      ],
    ),
  );
  const xml = cppToBlocks(originalCpp);
  assert.match(xml, /type="arduino_cam_init"/);
  assert.match(xml, /type="arduino_cam_capture"/);
  assert.match(xml, /type="arduino_cam_flash"/);
  assert.match(xml, /type="arduino_cam_deinit"/);
  assert.doesNotMatch(xml, /type="procedures_defnoreturn"/);
  assert.doesNotMatch(xml, /type="procedures_defreturn"/);

  const reconvertedCpp = xmlToCpp(xml);
  assert.equal(reconvertedCpp, originalCpp);
});

test('only the ESP32-CAM board lists the camera blocks', () => {
  for (const board of ['arduino:avr:uno', 'esp8266:esp8266:nodemcuv2', 'esp32:esp32:esp32']) {
    const names = getToolbox('hardware', board).contents.map((c) => c.name);
    assert.ok(!names.includes('📷 ESP32-CAM'), board);
  }
  const cam = getToolbox('hardware', 'esp32:esp32:esp32cam').contents.map((c) => c.name);
  assert.ok(cam.includes('📷 ESP32-CAM'));
});
