// The parts not covered by simulator.test.mjs, each read or driven by real
// compiled sketches (fixtures/*.ino).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { doc, simulate } from './circuit.mjs';

const near = (a, b, by, what) =>
  assert.ok(Math.abs(a - b) <= by, `${what}: ${a}, expected ${b} ± ${by}`);
const last = (run, name) =>
  Number([...run.serial.matchAll(new RegExp(`${name}=(-?\\d+)`, 'g'))].at(-1)?.[1]);
/** Run 'basics' (prints A0 and pin 2) with one part and these wires. */
const reading = (part, wires, input) => {
  const run = simulate(doc({ u: 'uno', p: part }, wires), 'basics').ms(250);
  if (input) {
    run.sim.input('p', ...input);
    run.ms(450);
  }
  return run;
};

test('sensors with analog and digital outputs', () => {
  for (const [type, ao, dout] of [
    ['soil-moisture', 'AO', 'DO'],
    ['gas-sensor', 'AOUT', 'DOUT'],
    ['flame-sensor', 'AOUT', 'DOUT'],
    ['sound-sensor', 'AOUT', 'DOUT'],
    ['light-module', 'AO', 'DO'],
  ]) {
    const wires = ['p.VCC u.5V', 'p.GND u.GND.1', `p.${ao} u.A0`, `p.${dout} u.2`];
    const low = reading(type, wires, ['value', 10]);
    const high = reading(type, wires, ['value', 90]);
    const span = Math.abs(last(high, 'a0') - last(low, 'a0'));
    near(span, type === 'soil-moisture' ? 573 : 818, 25, `${type} analog span`);
    assert.notEqual(last(high, 'btn'), last(low, 'btn'), `${type} digital`);
    assert.deepEqual([...low.warnings, ...high.warnings], [], type);
  }
  const water = reading('water-level', ['p.VCC u.5V', 'p.GND u.GND.1', 'p.S u.A0'], ['value', 100]);
  assert.ok(last(water, 'a0') > 500);
});

test('temperature chips give their datasheet voltages', () => {
  const power = ['p.VCC u.5V', 'p.GND u.GND.1', 'p.OUT u.A0'];
  near(last(reading('tmp36', power), 'a0'), (0.75 / 5) * 1023, 3, 'TMP36 at 25');
  near(last(reading('tmp36', power, ['value', -10]), 'a0'), (0.4 / 5) * 1023, 3, 'TMP36 at -10');
  near(last(reading('lm35', power, ['value', 40]), 'a0'), (0.4 / 5) * 1023, 3, 'LM35 at 40');
  const [cold, hot] = [0, 60].map((t) => last(reading('ntc-sensor', power, ['value', t]), 'a0'));
  assert.ok(Math.abs(cold - hot) > 250, `${cold} ${hot}`);
});

test('slide knob, tilt, touch, infrared and DIP switches', () => {
  const slide = reading('slide-pot', ['p.VCC u.5V', 'p.GND u.GND.1', 'p.SIG u.A0'], ['value', 25]);
  near(last(slide, 'a0'), 256, 5, 'slide');
  for (const type of ['tilt-switch', 'touch-sensor', 'ir-sensor']) {
    const out = type === 'touch-sensor' ? 'SIG' : 'OUT';
    const wires = ['p.VCC u.5V', 'p.GND u.GND.1', `p.${out} u.2`];
    const [a, b] = [0, 1].map((v) => last(reading(type, wires, ['value', v]), 'btn'));
    assert.notEqual(a, b, type);
  }
  const dip = ['p.3a u.2', 'p.3b u.GND.1'];
  assert.equal(last(reading('dip-switch', dip), 'btn'), 1);
  assert.equal(last(reading('dip-switch', dip, ['2', true]), 'btn'), 0);
});

test('PIR holds, then lets go', () => {
  const run = simulate(
    doc({ u: 'uno', p: ['pir', { hold: 1 }] }, ['p.VCC u.5V', 'p.GND u.GND.1', 'p.OUT u.2']),
    'basics',
  ).ms(250);
  assert.equal(last(run, 'btn'), 0);
  run.sim.input('p', 'motion', true);
  run.ms(500);
  assert.equal(last(run, 'btn'), 1);
  run.ms(1000);
  assert.equal(last(run, 'btn'), 0);
});

test('stepper, motor driver and 7-segment', () => {
  const run = simulate(
    doc(
      {
        u: 'uno',
        b: 'battery-9v',
        s: 'stepper',
        d: 'motor-driver',
        m: 'dc-motor',
        n: '7segment',
        r: 'resistor',
      },
      [
        's.VCC u.5V',
        's.GND u.GND.1',
        's.IN1 u.8',
        's.IN2 u.9',
        's.IN3 u.10',
        's.IN4 u.11',
        'd.12V b.+',
        'd.GND b.-',
        'd.GND u.GND.1',
        'd.ENA u.5',
        'd.IN1 u.6',
        'd.IN2 u.7',
        'd.OUT1 m.1',
        'd.OUT2 m.2',
        'n.COM.1 r.1',
        'r.2 u.GND.2',
        'n.A u.2',
        'n.B u.3',
        'n.C u.4',
        'n.D u.12',
        'n.E u.A0',
        'n.F u.A1',
        'n.G u.13',
      ],
    ),
    'drivers',
  ).ms(1700);
  near(run.states.s.angle, 90, 1, 'a quarter turn is 512 full steps');
  assert.ok(run.states.m.rpm > 3000, `rpm ${run.states.m.rpm}`);
  assert.deepEqual(run.states.n.values, [1, 1, 1, 1, 0, 0, 1, 0]);
});

test('relay switches a second circuit, both trigger types', () => {
  for (const trigger of ['high', 'low']) {
    const run = simulate(
      doc(
        {
          b: 'battery-9v',
          h: 'pushbutton',
          k: ['relay', { trigger }],
          r: ['resistor', { ohms: 470 }],
          l: 'led',
        },
        [
          'k.VCC b.+',
          'k.GND b.-',
          'h.1.l k.IN',
          trigger === 'high' ? 'h.2.l b.+' : 'h.2.l b.-',
          'k.COM b.+',
          'k.NO r.1',
          'r.2 l.A',
          'l.C b.-',
        ],
      ),
    ).ms(50);
    assert.equal(run.states.k.closed, false, trigger);
    run.sim.input('h', 'press', true);
    run.ms(50);
    assert.equal(run.states.k.closed, true, trigger);
    assert.ok(run.states.l.brightness > 0.5);
    run.sim.input('h', 'press', false);
    run.ms(50);
    assert.equal(run.states.l.brightness, 0);
  }
});

test('encoder on an interrupt, joystick and motion sensor', () => {
  const run = simulate(
    doc({ u: 'uno', e: 'rotary-encoder', j: 'joystick', m: 'mpu6050' }, [
      'e.VCC u.5V',
      'e.GND u.GND.1',
      'e.CLK u.2',
      'e.DT u.3',
      'e.SW u.4',
      'j.VCC u.5V',
      'j.GND u.GND.1',
      'j.HORZ u.A0',
      'j.VERT u.A1',
      'm.VCC u.5V',
      'm.GND u.GND.2',
      'm.SDA u.A4',
      'm.SCL u.A5',
    ]),
    'inputs',
  ).ms(200);
  near(last(run, 'x'), 511, 3, 'centre');
  assert.match(run.serial, /acc=0,0,16384/);
  for (let i = 0; i < 5; i++) run.sim.input('e', 'turn', 1);
  run.sim.input('j', 'x', 1);
  run.sim.input('m', 'ax', -0.5);
  run.sim.input('e', 'press', true);
  run.ms(300);
  assert.equal(last(run, 'turns'), 5);
  assert.ok(last(run, 'x') > 1015);
  assert.equal(last(run, 'sw'), 0);
  assert.match(run.serial, /acc=-8192,0,16384/);
  for (let i = 0; i < 7; i++) run.sim.input('e', 'turn', -1);
  run.ms(300);
  assert.equal(last(run, 'turns'), -2);
});

test('20×4 screens, both kinds', () => {
  const run = simulate(
    doc({ u: 'uno', a: 'lcd2004-i2c', b: 'lcd2004' }, [
      'a.VCC u.5V',
      'a.GND u.GND.1',
      'a.SDA u.A4',
      'a.SCL u.A5',
      'b.VSS u.GND.1',
      'b.VDD u.5V',
      'b.V0 u.GND.1',
      'b.RW u.GND.1',
      'b.RS u.12',
      'b.E u.11',
      'b.D4 u.5',
      'b.D5 u.4',
      'b.D6 u.3',
      'b.D7 u.2',
      'b.A u.5V',
      'b.K u.GND.1',
    ]),
    'lcd2004',
  ).ms(1800);
  const row = (id, n) =>
    String.fromCharCode(...run.states[id].chars.slice(n * 20, n * 20 + 20)).trim();
  assert.equal(row('a', 2), 'third row');
  assert.equal(row('b', 3), 'fourth row');
});

test('RGB LED, both kinds, and a diode', () => {
  for (const common of ['cathode', 'anode']) {
    const flip = common === 'anode';
    const run = simulate(
      doc({ b: 'battery-coin', l: ['rgb-led', { common }], r: ['resistor', { ohms: 100 }] }, [
        `l.COM b.${flip ? '+' : '-'}`,
        'l.R r.1',
        `r.2 b.${flip ? '-' : '+'}`,
      ]),
    ).ms(60);
    assert.ok(run.states.l.r > 0.4 && run.states.l.g === 0, common);
  }
  for (const [a, k, lit] of [
    ['A', 'C', true],
    ['C', 'A', false],
  ]) {
    const run = simulate(
      doc({ b: 'battery-9v', d: 'diode', r: ['resistor', { ohms: 470 }], l: 'led' }, [
        `b.+ d.${a}`,
        `d.${k} r.1`,
        'r.2 l.A',
        'l.C b.-',
      ]),
    ).ms(60);
    assert.equal(run.states.l.brightness > 0.4, lit);
  }
});

test('the Keypad and Stepper libraries', () => {
  const run = simulate(
    doc({ u: 'uno', k: 'keypad', s: 'stepper' }, [
      ...[1, 2, 3, 4].flatMap((n) => [`k.R${n} u.${10 - n}`, `k.C${n} u.${6 - n}`]),
      's.VCC u.5V',
      's.GND u.GND.1',
      ...[1, 2, 3, 4].map((n) => `s.IN${n} u.${9 + n}`),
    ]),
    'libs',
  ).ms(700);
  near(run.states.s.angle, 45, 1, 'an eighth of a turn');
  for (const key of ['5', '*']) {
    run.sim.input('k', key, true);
    run.ms(60);
    run.sim.input('k', key, false);
    run.ms(60);
  }
  assert.match(run.serial, /key 5\r\nkey \*/);
});
