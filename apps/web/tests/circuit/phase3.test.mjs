// Arduino Mega, clock module, SD card and logic gates, each with real compiled
// sketches and libraries (fixtures/*.ino).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { doc, load, simulate } from './circuit.mjs';

const near = (a, b, by, what) =>
  assert.ok(Math.abs(a - b) <= by, `${what}: ${a}, expected ${b} ± ${by}`);
const said = (run, name) => new RegExp(`^${name}=(.*?)\\r?$`, 'm').exec(run.serial)?.[1];

test('Arduino Mega: all it does differently from an Uno', () => {
  const pwm = [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 44, 45, 46];
  const parts = {
    m: 'mega',
    lcd: 'lcd1602-i2c',
    pot: ['potentiometer', { value: 50 }],
    z: 'buzzer',
  };
  const wires = [
    'm.18 m.17',
    'm.18 m.19',
    'm.40 m.GND.4',
    'pot.VCC m.5V.1',
    'pot.GND m.GND.2',
    'pot.SIG m.A9',
    'z.2 m.A8',
    'z.1 m.GND.2',
    'lcd.VCC m.5V',
    'lcd.GND m.GND.3',
    'lcd.SDA m.20',
    'lcd.SCL m.SCL',
  ];
  for (const p of pwm) {
    parts[`r${p}`] = ['resistor', { ohms: 220 }];
    parts[`l${p}`] = 'led';
    wires.push(`m.${p} r${p}.1`, `r${p}.2 l${p}.A`, `l${p}.C m.GND.1`);
  }
  const run = simulate(doc(parts, wires), 'mega');
  let hz = 0;
  for (let i = 0; i < 110; i++) hz = Math.max(hz, run.ms(20).states.z.frequency ?? 0);
  assert.match(run.serial, /done/, run.serial);
  // Constants beyond 64 KB and 128 KB of program memory.
  assert.equal(said(run, 'big'), '15');
  assert.equal(said(run, 'ee'), '77');
  assert.equal(said(run, 's2'), 'hello');
  near(Number(said(run, 'an').split(',')[9]), 512, 6, 'A9');
  assert.equal(said(run, 'int'), '4');
  assert.equal(said(run, 'low'), '40');
  assert.equal(said(run, 'i45'), '11');
  near(hz, 440, 8, 'tone on A8');
  assert.match(String.fromCharCode(...run.states.lcd.chars), /^Mega /);
  const bright = pwm.map((p) => run.states[`l${p}`].brightness);
  bright.forEach((b, i) => assert.ok(b > (bright[i - 1] ?? 0), `PWM on pin ${pwm[i]}: ${bright}`));
});

test('clock module: starts at the given time, keeps time, can be set, gives a square wave', () => {
  const start = new Date(2026, 11, 31, 23, 59, 58).getTime();
  for (const chip of ['ds1307', 'ds3231']) {
    const run = simulate(
      doc({ u: 'uno', c: ['rtc', { chip, start }], r: ['resistor', { ohms: 10000 }] }, [
        'c.5V u.5V',
        'c.GND u.GND.1',
        'c.SDA u.A4',
        'c.SCL u.A5',
        'c.SQW u.3',
        'r.1 u.3',
        'r.2 u.5V',
      ]),
      'rtc',
    ).ms(chip === 'ds1307' ? 8600 : 5600);
    const lines = run.serial.split(/\r?\n/);
    assert.equal(lines[0], '1');
    assert.match(lines[2], /^2026-12-31 23:59:5[89] 4$/, chip);
    assert.match(lines[3], /^2027-01-01 00:00:0[01] 5$/, chip);
    // 2028 is a leap year.
    assert.match(lines[4], /^2028-02-29 00:00:01 2$/, chip);
    if (chip === 'ds1307') near(Number(said(run, 'sqw')), 6, 1, 'square wave');
    assert.match(run.states.c.text, /29\/02\/2028$/);
    assert.deepEqual(run.warnings, []);
  }
});

const SD = [
  'sd.VCC u.5V',
  'sd.GND u.GND.1',
  'sd.CS u.10',
  'sd.DI u.11',
  'sd.DO u.12',
  'sd.SCK u.13',
];

test('SD card: the ordinary SD library reads, writes, appends and deletes files', () => {
  const run = simulate(
    doc({ u: 'uno', sd: ['sd-card', { file: 'hello.txt', text: 'Hi!' }] }, SD),
    'sd',
  );
  for (let i = 0; i < 40 && !/done|no card/.test(run.serial); i++) run.ms(250);
  assert.match(run.serial, /hello\.txt\[Hi!\]/);
  assert.match(run.serial, /log\.txt\[line 0\r\nline 1\r\nline 2\r\n\]/);
  assert.equal(said(run, 'size'), '3600');
  assert.equal(said(run, 'end'), '8');
  assert.equal(said(run, 'exists'), '10');
  assert.equal(said(run, 'gone'), '0');
  run.ms(50);
  const files = JSON.parse(run.states.sd.files);
  assert.deepEqual(
    files.map((f) => [f.name, f.size]),
    [
      ['LOG.TXT', 24],
      ['BIG.TXT', 3600],
    ],
  );
  assert.equal(files[0].text, 'line 0\r\nline 1\r\nline 2\r\n');
});

test('SD card: a missing wire means no card', () => {
  const wires = SD.filter((w) => !w.startsWith('sd.CS'));
  const run = simulate(doc({ u: 'uno', sd: 'sd-card' }, wires), 'sd').ms(5200);
  assert.match(run.serial, /no card/);
  assert.ok(run.warnings.some((w) => /check the wires/.test(w.message)));
});

test('SD card disk: long files, odd names, empty files', async () => {
  const { Disk } = await load('engine/sdcard.ts');
  const text = 'é'.repeat(4000);
  const files = new Disk([
    { name: 'my long file name.text', text },
    { name: '???', text: '' },
  ]).files(100_000);
  assert.deepEqual(
    files.map((f) => [f.name, f.size]),
    [
      ['MYLONGFI.TEX', 8000],
      ['FILE', 0],
    ],
  );
  assert.equal(files[0].text, text);
});

test('logic gates follow their truth tables, on every gate of every chip', () => {
  const table = {
    '74hc08': '0001',
    '74hc32': '0111',
    '74hc00': '1110',
    '74hc02': '1000',
    '74hc86': '0110',
    '74hc04': '1010',
  };
  for (const [type, answers] of Object.entries(table)) {
    const one = type === '74hc04';
    for (let gate = 1; gate <= (one ? 6 : 4); gate++) {
      let seen = '';
      for (let i = 0; i < 4; i++) {
        const [a, b] = [i & 1, i >> 1];
        const level = (on) => (on ? 'b.+' : 'b.-');
        const wires = [
          'b.+ g.VCC',
          'b.- g.GND',
          `g.${gate}A ${level(a)}`,
          `g.${gate}Y m.+`,
          'm.- b.-',
        ];
        if (!one) wires.push(`g.${gate}B ${level(b)}`);
        const run = simulate(doc({ b: 'battery-aa', g: type, m: 'multimeter' }, wires)).ms(700);
        seen += parseFloat(run.states.m.text) > 3 ? '1' : '0';
        assert.deepEqual(run.warnings, [], type);
      }
      assert.equal(seen, answers, `${type} gate ${gate}`);
    }
  }
});

test('gates wired in a loop: a memory latch holds, an oscillator does not hang', () => {
  const latch = simulate(
    doc(
      {
        b: 'battery-aa',
        g: '74hc02',
        s: ['dip-switch', {}],
        r1: ['resistor', { ohms: 10000 }],
        r2: ['resistor', { ohms: 10000 }],
        m: 'multimeter',
      },
      [
        'b.+ g.VCC',
        'b.- g.GND',
        'g.1Y g.2A',
        'g.2Y g.1B',
        's.1a b.+',
        's.1b g.1A',
        's.2a b.+',
        's.2b g.2B',
        'g.1A r1.1',
        'r1.2 b.-',
        'g.2B r2.1',
        'r2.2 b.-',
        'g.2Y m.+',
        'm.- b.-',
      ],
    ),
  ).ms(100);
  const press = (n) => {
    latch.sim.input('s', String(n), true);
    latch.ms(100);
    latch.sim.input('s', String(n), false);
    return parseFloat(latch.ms(200).states.m.text) > 3;
  };
  assert.deepEqual([press(0), press(1), press(0)], [true, false, true]);

  const started = performance.now();
  simulate(doc({ b: 'battery-aa', g: '74hc04' }, ['b.+ g.VCC', 'b.- g.GND', 'g.1Y g.1A'])).ms(100);
  assert.ok(performance.now() - started < 5000);
});

test('a gate with a loose input says so', () => {
  const run = simulate(
    doc({ b: 'battery-aa', g: '74hc08', m: 'multimeter' }, [
      'b.+ g.VCC',
      'b.- g.GND',
      'g.1A b.+',
      'g.1Y m.+',
      'm.- b.-',
    ]),
  ).ms(700);
  assert.ok(run.warnings.some((w) => /1B is not connected/.test(w.message)));
});

test('the clock and SD card blocks, compiled for a real Uno', () => {
  const clock = simulate(
    doc({ u: 'uno', c: ['rtc', { chip: 'ds3231' }] }, [
      'c.5V u.5V',
      'c.GND u.GND.1',
      'c.SDA u.A4',
      'c.SCL u.A5',
    ]),
    'blocks-clock',
  ).ms(3300);
  assert.match(clock.serial, /23:59:0128\/02\/20281/);
  const wires = SD.map((w) => w.replace('u.10', 'u.4'));
  const card = simulate(doc({ u: 'uno', sd: 'sd-card' }, wires), 'blocks-sd').ms(1700);
  assert.match(card.serial, /42\r\n42\r\n42/);
});
