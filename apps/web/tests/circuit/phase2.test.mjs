// Capacitors, oscilloscope, IR remote, and the sketches the new blocks make,
// compiled for a real Uno (tests/hardware/parts-blocks.test.mjs keeps them in step).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { doc, load, simulate } from './circuit.mjs';

const { STARTERS } = await load('starters.ts');
const near = (a, b, by, what) =>
  assert.ok(Math.abs(a - b) <= by, `${what}: ${a}, expected ${b} ± ${by}`);
const POWER = ['ir.VCC u.5V', 'ir.GND u.GND.1'];
const RC = (uf, ohms) => [
  { b: 'battery-9v', r: ['resistor', { ohms }], c: ['capacitor-polar', { uf }] },
  ['b.+ r.1', 'r.2 c.+', 'c.- b.-'],
];
const volts = (line, x) => {
  let v = line[1];
  for (let i = 0; i < line.length && line[i] <= x; i += 2) v = line[i + 1];
  return v;
};

/** Milliseconds of work, compared with the plain blink example at the same moment. */
const cost = (make, ms) => {
  const time = (run) => {
    const t = performance.now();
    run.ms(ms);
    return performance.now() - t;
  };
  const blink = () => simulate(STARTERS.find((s) => s.id === 'blink').doc, 'starter-blink');
  const pairs = [1, 2, 3].map(() => time(make()) / time(blink()));
  return Math.min(...pairs);
};

test('a capacitor charges at the speed the formula says', () => {
  const run = simulate(doc(...RC(100, 1000)));
  const full = () => run.states.c.volts;
  run.ms(100); // one time constant
  near(full(), 9 * (1 - Math.exp(-1)), 0.25, 'after 1 RC');
  run.ms(100);
  near(full(), 9 * (1 - Math.exp(-2)), 0.25, 'after 2 RC');
  run.ms(900);
  near(full(), 9, 0.08, 'full');
  assert.deepEqual(run.warnings, []);
});

test('capacitors across the supply, in series and in parallel', () => {
  const run = simulate(
    doc(
      {
        u: 'uno',
        a: ['capacitor', { uf: 0.1 }],
        p: ['capacitor-polar', { uf: 100 }],
        x: ['capacitor-polar', { uf: 10 }],
        y: ['capacitor-polar', { uf: 10 }],
        r: ['resistor', { ohms: 1000 }],
      },
      [
        'a.1 u.5V',
        'a.2 u.GND.1',
        'p.+ u.5V',
        'p.- u.GND.1',
        'u.5V r.1',
        'r.2 x.+',
        'x.- y.+',
        'y.- u.GND.1',
      ],
    ),
    'basics',
  ).ms(400);
  near(run.states.x.volts, 2.5, 0.2, 'series half');
  near(run.states.y.volts, 2.5, 0.2, 'series half');
  assert.deepEqual(run.warnings, []);
});

test('a backwards electrolytic capacitor warns', () => {
  const [parts] = RC(10, 1000);
  const run = simulate(doc(parts, ['b.+ r.1', 'r.2 c.-', 'c.+ b.-'])).ms(300);
  assert.ok(run.warnings.some((w) => /backwards/.test(w.message)));
});

test('example: capacitor on the oscilloscope', () => {
  const run = simulate(STARTERS.find((s) => s.id === 'capacitor').doc, 'starter-capacitor');
  run.ms(3000);
  const { ch1, ch2, hz, min, max } = run.states.scope;
  near(hz, 1.25, 0.1, 'frequency');
  near(max, 5, 0.3, 'max');
  near(min, 0, 0.1, 'min');
  // At this slow speed the picture rolls; find where the pin goes high.
  let up = 0;
  while (volts(ch1, up) > 1) up += 0.005;
  while (volts(ch1, up) < 1) up += 0.005;
  assert.ok(up < 0.95 && ch1.length < 100, `${up} ${ch1.length}`);
  if (up < 0.85) near(volts(ch2, up + 0.1), 5 * (1 - Math.exp(-1)), 0.4, 'capacitor after 1 RC');
  if (up < 0.55) near(volts(ch2, up + 0.39), 5, 0.3, 'capacitor full');
  assert.deepEqual(run.warnings, []);
  const again = () => simulate(STARTERS.find((s) => s.id === 'capacitor').doc, 'starter-capacitor');
  assert.ok(cost(again, 500) < 1.6, 'as fast as a plain sketch');
});

test('an oscilloscope without GND says so', () => {
  const run = simulate(doc({ u: 'uno', s: 'oscilloscope' }, ['s.CH1 u.13']), 'basics').ms(700);
  assert.ok(run.warnings.some((w) => /GND/.test(w.message)));
});

test('IR blocks: each key gives its number once, holding does not repeat it', () => {
  const run = simulate(
    doc({ u: 'uno', ir: 'ir-receiver', rc: 'ir-remote', z: 'buzzer' }, [
      ...POWER,
      'ir.DAT u.7',
      'z.1 u.GND.2',
      'z.2 u.8',
    ]),
    'blocks-ir',
  ).ms(200);
  const press = (key, hold = 80) => {
    run.serial = '';
    run.sim.input('rc', key, 1);
    run.ms(hold);
    run.sim.input('rc', key, 0);
    run.ms(350);
    return run.serial;
  };
  const codes = { 0: 22, 1: 12, 2: 24, 9: 74, plus: 64, play: 21, c: 13 };
  for (const [key, code] of Object.entries(codes)) assert.equal(press(key), String(code), key);
  assert.equal(press('3', 600), '94', 'held');
  assert.equal(press('power'), '69');
  assert.deepEqual(run.warnings, []);
});

test('example: remote control lamp', () => {
  const run = simulate(STARTERS.find((s) => s.id === 'remote').doc, 'starter-remote').ms(200);
  const lit = (key) => {
    run.sim.input('remote', key, 1);
    run.ms(80);
    run.sim.input('remote', key, 0);
    return run.ms(300).states.led.brightness;
  };
  assert.ok(lit('1') > 0.4);
  assert.equal(lit('0'), 0);
  assert.deepEqual(run.warnings, []);
});

test('DHT blocks read the sliders', () => {
  const run = simulate(
    doc({ u: 'uno', a: ['dht22', { temperature: 30, humidity: 40 }], b: 'dht11' }, [
      'a.VCC u.5V',
      'a.GND u.GND.1',
      'a.SDA u.2',
      'b.VCC u.5V',
      'b.GND u.GND.1',
      'b.SDA u.4',
    ]),
    'blocks-dht',
  ).ms(2600);
  const seen = run.serial.match(/\d+\.\d\d/g).map(Number);
  assert.equal(seen.length, 3, run.serial);
  near(seen[1], (seen[0] * 9) / 5 + 32, 0.1, 'Fahrenheit');
});

test('NeoPixel blocks light the ring', () => {
  const run = simulate(
    doc({ u: 'uno', n: 'neopixel-ring' }, ['n.VCC u.5V', 'n.GND u.GND.1', 'n.DIN u.6']),
    'blocks-neo',
  ).ms(150);
  const state = JSON.stringify(run.states.n);
  assert.match(state, /255/);
  run.ms(300);
  assert.notEqual(JSON.stringify(run.states.n), state);
  assert.deepEqual(run.warnings, []);
});

test('capacitors with an LED, a button and a real short circuit', () => {
  // The LED stays lit for a moment after the switch opens.
  const fade = simulate(
    doc(
      {
        b: 'battery-9v',
        s: ['slide-switch', { on: true }],
        c: ['capacitor-polar', { uf: 470 }],
        r: ['resistor', { ohms: 1000 }],
        led: 'led',
      },
      ['b.+ s.2', 's.1 c.+', 's.3 c.+', 'c.- b.-', 'c.+ r.1', 'r.2 led.A', 'led.C b.-'],
    ),
  ).ms(500);
  assert.ok(fade.states.led.brightness > 0.2);
  near(fade.states.c.volts, 9, 0.6, 'full');
  assert.deepEqual(fade.warnings, []);

  const parts = {
    b: 'battery-9v',
    s: ['slide-switch', { on: false }],
    c: ['capacitor', { uf: 0.1 }],
    r: ['resistor', { ohms: 1000 }],
  };
  const short = simulate(
    doc(parts, ['b.+ s.2', 's.3 b.-', 's.1 b.-', 'b.+ r.1', 'r.2 c.1', 'c.2 b.-']),
  );
  short.ms(200);
  assert.ok(short.warnings.length > 0);
});

test('a filter turns PWM into a steady voltage, quickly', () => {
  // 'dimmer' writes PWM on pin 9 from the knob on A0.
  const d = structuredClone(STARTERS.find((s) => s.id === 'dimmer').doc);
  d.parts.push(
    { id: 'fr', type: 'resistor', x: 5000, y: 0, rotation: 0, props: { ohms: 10000 } },
    { id: 'fc', type: 'capacitor-polar', x: 6000, y: 0, rotation: 0, props: { uf: 10 } },
  );
  const wire = (id, a, b, c, e) =>
    d.wires.push({
      id,
      from: { part: a, pin: b },
      to: { part: c, pin: e },
      color: 'red',
      points: [],
    });
  wire('f1', 'uno', '9', 'fr', '1');
  wire('f2', 'fr', '2', 'fc', '+');
  wire('f3', 'fc', '-', 'uno', 'GND.1');
  const run = simulate(d, 'starter-dimmer').ms(1000);
  const knob = d.parts.find((p) => p.type === 'potentiometer').props.value ?? 50;
  near(run.states.fc.volts, (5 * knob) / 100, 0.35, 'average');
  assert.ok(cost(() => simulate(d, 'starter-dimmer'), 400) < 2.5, 'fast enough');
});
