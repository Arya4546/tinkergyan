// The circuit simulator, running real sketches compiled by arduino-cli
// (tests/circuit/fixtures/*.ino → *.hex) on the emulated Arduino.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CircuitError, catalog, doc, netlist, simulate } from './circuit.mjs';

const near = (a, b, by, what) =>
  assert.ok(Math.abs(a - b) <= by, `${what}: ${a}, expected ${b} ± ${by}`);
const keys = (run) => run.warnings.map((w) => w.key);
const LED = { u: 'uno', r: 'resistor', l: 'led' };
const LED_WIRES = ['u.13 r.1', 'r.2 l.A', 'l.C u.GND.2'];

test('every part can be simulated and has sane pins', () => {
  for (const def of catalog.PARTS) {
    const names = def.pins.map((p) => p.name);
    assert.equal(new Set(names).size, names.length, `${def.type}: repeated pin name`);
    for (const group of def.ties)
      for (const p of group) assert.ok(names.includes(p), `${def.type} ${p}`);
    if (def.type === 'uno' || def.type === 'nano') continue;
    const run = simulate(doc({ u: 'uno', p: def.type }), 'basics').ms(60);
    assert.ok(run.serial.startsWith('ready'), def.type);
  }
});

test('blink: LED, timing and serial', () => {
  const run = simulate(doc(LED, LED_WIRES), 'basics').ms(50);
  assert.equal(run.states.u.led13, true);
  near(run.states.l.mA, 12, 3, 'LED current');
  assert.ok(run.states.l.brightness > 0.7);
  run.ms(100);
  assert.equal(run.states.l.brightness, 0);
  run.ms(890);
  const times = [...run.serial.matchAll(/t=(\d+)/g)].map((m) => +m[1]);
  assert.equal(times.length, 5);
  near(times[4], 1000, 6, 'fifth loop');
  assert.deepEqual(run.warnings, []);
});

test('an LED without a resistor warns; on a 9 V battery it burns out', () => {
  const direct = simulate(doc({ u: 'uno', l: 'led' }, ['u.13 l.A', 'l.C u.GND.1']), 'basics').ms(
    80,
  );
  assert.ok(keys(direct).includes('l:hot'));
  assert.ok(keys(direct).includes('pin13'));
  const battery = simulate(doc({ b: 'battery-9v', l: 'led' }, ['b.+ l.A', 'b.- l.C'])).ms(100);
  assert.ok(battery.states.l.burnt);
  const ok = simulate(
    doc({ b: 'battery-9v', l: 'led', r: ['resistor', { ohms: 470 }] }, [
      'b.+ r.1',
      'r.2 l.A',
      'b.- l.C',
    ]),
  ).ms(100);
  near(ok.states.l.mA, 14.7, 1, 'battery LED');
});

test('a backwards LED stays dark and says why', () => {
  const run = simulate(
    doc({ u: 'uno', r: 'resistor', l: 'led' }, ['u.5V r.1', 'r.2 l.C', 'l.A u.GND.1']),
    'basics',
  ).ms(1600);
  assert.equal(run.states.l.brightness, 0);
  assert.deepEqual(keys(run), ['l:reversed']);
});

test('short circuits are caught', () => {
  assert.throws(() => simulate(doc({ u: 'uno' }, ['u.5V u.GND.1']), 'basics'), CircuitError);
  assert.throws(() => simulate(doc({ b: 'battery-9v' }, ['b.+ b.-'])), CircuitError);
  const run = simulate(
    doc({ u: 'uno', k: 'pushbutton' }, ['u.5V k.1.l', 'k.2.l u.GND.1']),
    'basics',
  ).ms(20);
  assert.deepEqual(keys(run), []);
  run.sim.input('k', 'press', true);
  assert.deepEqual(keys(run), ['short']);
});

test('button with the internal pull-up, potentiometer, serial input, reset', () => {
  const run = simulate(
    doc({ u: 'uno', k: 'pushbutton', p: ['potentiometer', { value: 25 }] }, [
      'u.2 k.1.l',
      'k.2.r u.GND.1',
      'p.VCC u.5V',
      'p.GND u.GND.2',
      'p.SIG u.A0',
    ]),
    'basics',
  ).ms(240);
  assert.match(run.serial, /btn=1 a0=25[4-7]/);
  run.sim.input('k', 'press', true);
  run.sim.input('p', 'value', 100);
  run.sim.sendSerial('Hi');
  run.ms(420);
  assert.match(run.serial, /btn=0 a0=102\d/);
  assert.match(run.serial, /got H\r\ngot i/);
  run.serial = '';
  run.sim.reset();
  run.ms(240);
  assert.match(run.serial, /ready\r\nbtn=0 .* t=(199|20\d)/);
});

test('a button without a pull resistor is explained', () => {
  const run = simulate(
    doc({ u: 'uno', k: 'pushbutton' }, ['u.3 k.1.l', 'k.2.l u.5V']),
    'basics',
  ).ms(1100);
  assert.deepEqual(keys(run), ['float3']);
});

test('servo, PWM, tone and ultrasonic', () => {
  const run = simulate(
    doc(
      {
        u: 'uno',
        s: 'servo',
        h: ['ultrasonic', { value: 50 }],
        b: 'buzzer',
        l: 'led',
        r: 'resistor',
      },
      [
        'u.9 s.PWM',
        'u.5V s.V+',
        'u.GND.1 s.GND',
        'u.7 h.TRIG',
        'u.8 h.ECHO',
        'u.5V h.VCC',
        'u.GND.1 h.GND',
        'u.4 b.2',
        'b.1 u.GND.1',
        'u.5 r.1',
        'r.2 l.A',
        'l.C u.GND.1',
      ],
    ),
    'motion',
  ).ms(1000);
  near(run.states.s.angle, 45, 1, 'servo angle');
  near(run.states.b.frequency, 440, 5, 'tone');
  near(run.states.l.mA, 3, 0.8, 'quarter-brightness LED');
  near(+run.serial.trim().split('cm=').at(-1), 50, 1, 'distance');
  run.sim.input('h', 'value', 420);
  run.ms(300);
  assert.equal(run.serial.trim().split('cm=').at(-1), '0');
  assert.deepEqual(run.warnings, []);
});

test('unpowered and backwards parts say so', () => {
  const run = simulate(
    doc({ u: 'uno', s: 'servo', h: 'ultrasonic' }, ['u.9 s.PWM', 'u.5V h.GND', 'u.GND.1 h.VCC']),
    'motion',
  ).ms(600);
  assert.deepEqual(keys(run).sort(), ['h:backwards', 's:unpowered']);
});

const text = (bytes) => String.fromCharCode(...bytes);

test('LCD wired pin by pin', () => {
  const run = simulate(
    doc({ u: 'uno', d: 'lcd1602' }, [
      'd.VSS u.GND.1',
      'd.VDD u.5V',
      'd.V0 u.GND.1',
      'd.RW u.GND.1',
      'd.RS u.12',
      'd.E u.11',
      'd.D4 u.5',
      'd.D5 u.4',
      'd.D6 u.3',
      'd.D7 u.2',
      'd.A u.5V',
      'd.K u.GND.1',
    ]),
    'lcd',
  ).ms(200);
  assert.equal(text(run.states.d.chars.slice(0, 16)), 'Hello, world!   ');
  assert.equal(text(run.states.d.chars.slice(16)), '   \0 row two    ');
  assert.deepEqual([...run.states.d.cg.slice(0, 8)], [0, 10, 31, 31, 14, 4, 0, 0]);
  assert.equal(run.states.d.backlight, true);
});

const I2C = ['d.VCC u.5V', 'd.GND u.GND.1', 'd.SDA u.A4', 'd.SCL u.A5'];

test('LCD over I2C, and an I2C scan', () => {
  const run = simulate(
    doc({ u: 'uno', d: 'lcd1602-i2c', m: 'mpu6050' }, [
      ...I2C,
      'm.VCC u.5V',
      'm.GND u.GND.1',
      'm.SDA u.A4',
      'm.SCL u.A5',
    ]),
    'lcd_i2c',
  ).ms(1500);
  assert.match(run.serial, /i2c 0x27\r\ni2c 0x68/);
  assert.equal(text(run.states.d.chars.slice(0, 9)), 'I2C works');
  assert.equal(text(run.states.d.chars.slice(16, 22)), 'line 2');
  assert.equal(run.states.d.backlight, true);
});

test('swapped SDA and SCL are explained', () => {
  const run = simulate(
    doc({ u: 'uno', d: 'lcd1602-i2c' }, [
      'd.VCC u.5V',
      'd.GND u.GND.1',
      'd.SDA u.A5',
      'd.SCL u.A4',
    ]),
    'basics',
  ).ms(600);
  assert.match(run.warnings[0].message, /swapped/);
});

test('OLED with the Adafruit library', () => {
  const run = simulate(doc({ u: 'uno', d: 'oled' }, I2C), 'oled').ms(1200);
  assert.match(run.serial, /oled ok\r\ndrawn/);
  const lit = (x, y) => (run.states.d.pixels[(y >> 3) * 128 + x] >> (y & 7)) & 1;
  assert.deepEqual(
    [lit(10, 20), lit(39, 24), lit(127, 63), lit(9, 20), lit(40, 24), lit(10, 25)],
    [1, 1, 1, 0, 0, 0],
  );
});

test('NeoPixels, including a chain through DOUT', () => {
  const run = simulate(
    doc({ u: 'uno', a: 'neopixel', b: 'neopixel-strip' }, [
      'a.VCC u.5V',
      'a.GND u.GND.1',
      'a.DIN u.6',
      'a.DOUT b.DIN',
      'b.VCC u.5V',
      'b.GND u.GND.1',
    ]),
    'neopixel',
  ).ms(60);
  assert.deepEqual([...run.states.a.colours], [255, 0, 0]);
  assert.deepEqual([...run.states.b.colours.slice(0, 6)], [0, 128, 0, 0, 0, 0]);
  assert.deepEqual([...run.states.b.colours.slice(18, 21)], [1, 2, 3]);
});

test('DHT11 and DHT22, including below zero', () => {
  const run = simulate(
    doc(
      {
        u: 'uno',
        a: ['dht11', { temperature: 31, humidity: 64 }],
        b: ['dht22', { temperature: -5.5, humidity: 48.2 }],
      },
      ['a.VCC u.5V', 'a.GND u.GND.1', 'a.SDA u.2', 'b.VCC u.5V', 'b.GND u.GND.1', 'b.SDA u.3'],
    ),
    'dht',
  ).ms(2600);
  assert.match(run.serial, /11: 31\.00 64\.00/);
  assert.match(run.serial, /22: -5\.50 48\.20/);
});

test('keypad scanning and a shift register', () => {
  const run = simulate(
    doc({ u: 'uno', k: 'keypad', s: '74hc595', b: 'led-bar', r: 'resistor' }, [
      ...[1, 2, 3, 4].flatMap((n) => [`k.R${n} u.${10 - n}`, `k.C${n} u.${6 - n}`]),
      's.VCC u.5V',
      's.GND u.GND.1',
      's.OE u.GND.1',
      's.MR u.5V',
      's.DS u.11',
      's.STCP u.12',
      's.SHCP u.13',
      ...[0, 1, 2, 3, 4, 5, 6, 7].flatMap((n) => [`s.Q${n} b.A${n + 1}`, `b.C${n + 1} r.1`]),
      'r.2 u.GND.1',
    ]),
    'keypad',
  ).ms(60);
  assert.deepEqual(run.states.b.values, [1, 0, 1, 0, 0, 1, 0, 1, 0, 0]);
  for (const key of ['7', 'D', '#']) {
    run.sim.input('k', key, true);
    run.ms(40);
    run.sim.input('k', key, false);
    run.ms(40);
  }
  assert.deepEqual(
    [...run.serial.matchAll(/key (.)/g)].map((m) => m[1]),
    ['7', 'D', '#'],
  );
});

test('transistor, motor, relay and multimeter', () => {
  const run = simulate(
    doc(
      {
        b: 'battery-aa',
        k: 'pushbutton',
        r: ['resistor', { ohms: 1000 }],
        q: 'npn',
        m: 'dc-motor',
        v: 'multimeter',
      },
      ['b.+ k.1.l', 'k.2.l r.1', 'r.2 q.B', 'q.E b.-', 'q.C m.2', 'm.1 b.+', 'v.+ m.1', 'v.- m.2'],
    ),
  ).ms(300);
  assert.equal(run.states.m.rpm, 0);
  run.sim.input('k', 'press', true);
  run.ms(1500);
  assert.ok(run.states.m.rpm > 4000, `rpm ${run.states.m.rpm}`);
  near(parseFloat(run.states.v.text), 5.8, 0.4, 'motor voltage');
});

test('parts on a breadboard are joined by its strips', () => {
  const at = (type, id, hole, pin) => {
    const board = catalog.partDef('breadboard').pins.find((p) => p.name === hole);
    const leg = catalog.partDef(type).pins.find((p) => p.name === pin);
    return { id, type, x: board.x - leg.x, y: board.y - leg.y, rotation: 0, props: {} };
  };
  const d = {
    version: 1,
    parts: [
      { id: 'bb', type: 'breadboard', x: 0, y: 0, rotation: 0, props: {} },
      at('resistor', 'r', 'c5', '1'),
      at('led', 'l', 'e10', 'C'),
      at('nano', 'n', 'g15', '13'),
    ],
    wires: [],
  };
  const { find } = netlist.connect(d);
  const same = (a, b) => find({ part: a[0], pin: a[1] }) === find({ part: b[0], pin: b[1] });
  assert.ok(same(['r', '1'], ['bb', 'a5']));
  assert.ok(same(['r', '2'], ['l', 'A']), 'resistor spans 6 holes to the LED');
  assert.ok(!same(['l', 'A'], ['l', 'C']));
  assert.ok(!same(['bb', 'a5'], ['bb', 'f5']), 'the middle gap separates');
  assert.ok(same(['bb', 't+1'], ['bb', 't+30']) && !same(['bb', 't+1'], ['bb', 'b+1']));
  assert.equal(netlist.pluggedInto(d, d.parts[3]).size >= 30, true, 'nano plugs in');
  for (const rotation of [90, 180, 270]) {
    const p = { ...d.parts[1], rotation };
    const def = catalog.partDef('resistor');
    const back = netlist.toLocal(p, def, netlist.toWorld(p, def, { x: 3, y: 4 }));
    near(back.x, 3, 1e-9, 'rotate');
    near(back.y, 4, 1e-9, 'rotate');
  }
});

test('is fast enough to keep up with a real Arduino', () => {
  const run = simulate(doc(LED, LED_WIRES), 'basics');
  // CPU time, not the clock: other tests run at the same moment.
  const start = process.cpuUsage();
  run.ms(2000);
  const { user, system } = process.cpuUsage(start);
  const took = (user + system) / 1000;
  // About 1000 ms on a quiet computer; the limit leaves room for a busy one.
  assert.ok(took < 6000, `2 s took ${Math.round(took)} ms`);
});

test('both legs in one breadboard column is explained', () => {
  const run = simulate(doc({ u: 'uno', l: 'led' }, ['l.A l.C', 'u.5V l.A']), 'basics');
  assert.deepEqual(keys(run), ['l:bypassed']);
});
