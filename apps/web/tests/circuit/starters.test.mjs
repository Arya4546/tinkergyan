// Every example circuit: wired correctly, runs its real compiled code, and its
// code opens as blocks. Also the drawing operations and the serial graph.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { catalog, doc, load, netlist, simulate } from './circuit.mjs';
import { cppToBlocks, xmlToCpp } from '../hardware/hardware.mjs';

const [{ STARTERS }, store, { readSeries }, { lostNames }] = await Promise.all(
  ['starters.ts', 'store.ts', 'plot.ts', '../lib/lost-code.ts'].map(load),
);
const byId = Object.fromEntries(STARTERS.map((s) => [s.id, s]));
const run = (id) => simulate(byId[id].doc, byId[id].code && `starter-${id}`);
const near = (a, b, by, what) =>
  assert.ok(Math.abs(a - b) <= by, `${what}: ${a}, expected ${b} ± ${by}`);

test('examples: saved form is stable and every wire reaches a real pin', () => {
  for (const s of STARTERS) {
    const read = store.readDoc(JSON.parse(JSON.stringify(s.doc)));
    assert.equal(read.wires.length, s.doc.wires.length, s.id);
    assert.equal(read.parts.length, s.doc.parts.length, s.id);
    for (const w of read.wires) {
      assert.ok(netlist.pinPosition(read, w.from) && netlist.pinPosition(read, w.to), s.id);
    }
  }
});

test('examples open as blocks, or stay C++ when a line has no block', () => {
  const lost = {};
  for (const s of STARTERS) {
    if (!s.code) continue;
    const names = lostNames(s.code, xmlToCpp(cppToBlocks(s.code)));
    if (names.length) lost[s.id] = names[0];
  }
  assert.deepEqual(lost, {});
});

test('text and comments do not count as lost code', () => {
  assert.deepEqual(
    lostNames('// blinkly\nint a; print("hello \\" you");', 'long a; print("");'),
    [],
  );
  assert.deepEqual(lostNames('int a[3]; void beep() {}', 'int a;'), ['beep']);
});

test('blink', () => {
  const r = run('blink').ms(100);
  assert.ok(r.states.led.brightness > 0.5);
  r.ms(600);
  assert.equal(r.states.led.brightness, 0);
  assert.deepEqual(r.warnings, []);
});

test('traffic light goes red, green, yellow', () => {
  const r = run('traffic');
  const seen = [];
  for (const wait of [100, 3000, 3000]) {
    r.ms(wait);
    seen.push([0, 1, 2].filter((i) => r.states[`led${i}`].brightness > 0.4).join());
  }
  assert.deepEqual(seen, ['0', '2', '1']);
  assert.deepEqual(r.warnings, []);
});

test('button', () => {
  const r = run('button').ms(50);
  assert.equal(r.states.led.brightness, 0);
  r.sim.input('btn', 'press', true);
  r.ms(50);
  assert.ok(r.states.led.brightness > 0.4);
  r.ms(1000);
  assert.deepEqual(r.warnings, []);
});

test('dimmer and night light', () => {
  const d = run('dimmer').ms(200);
  near(+d.serial.trim().split(/\s+/).at(-1), 511, 4, 'knob');
  const half = d.states.led.brightness;
  d.sim.input('pot', 'value', 100);
  d.ms(200);
  assert.ok(half > 0.1 && d.states.led.brightness > half);
  const n = run('nightlight').ms(300);
  assert.equal(n.states.led.brightness, 0, 'off in light');
  n.sim.input('ldr', 'light', 5);
  n.ms(300);
  assert.ok(n.states.led.brightness > 0.4, 'on in the dark');
  assert.deepEqual([...d.warnings, ...n.warnings], []);
});

test('parking sensor beeps when close', () => {
  const r = run('parking').ms(400);
  assert.equal(r.states.buzz.frequency, 0);
  r.sim.input('sonar', 'value', 20);
  r.ms(500);
  near(r.states.buzz.frequency, 880, 12, 'beep');
  assert.deepEqual(r.warnings, []);
});

test('servo follows the knob', () => {
  const r = run('servo').ms(800);
  near(r.states.servo.angle, 90, 2, 'middle');
  r.sim.input('pot', 'value', 100);
  r.ms(800);
  near(r.states.servo.angle, 180, 1, 'end');
  assert.deepEqual(r.warnings, []);
});

test('weather station, rainbow and battery circuit', () => {
  const w = run('weather').ms(4200);
  const text = String.fromCharCode(...w.states.lcd.chars);
  assert.match(text, /^Temp: 25\.00 C .*Humidity: 50\.00/);
  const n = run('rainbow').ms(200);
  assert.ok(n.states.ring.colours.some((v) => v > 50));
  const b = run('battery').ms(60);
  assert.equal(b.states.led.brightness, 0);
  b.sim.input('sw', 'value', 1);
  b.ms(60);
  assert.ok(b.states.led.brightness > 0.6 && !b.states.led.burnt);
  assert.deepEqual([...w.warnings, ...n.warnings, ...b.warnings], []);
});

test('drawing: one Arduino, delete takes wires along, copy, rotate, plugged parts move', () => {
  const d = byId.blink.doc;
  assert.ok('error' in store.addPart(d, 'nano', { x: 0, y: 0 }));
  const less = store.remove(d, { parts: ['uno'], wires: [] });
  assert.equal(less.wires.length, d.wires.length - 2);
  assert.ok(store.copy(d, ['uno', 'led']));
  const pasted = store.paste(d);
  assert.equal(pasted.ids.length, 1);
  assert.ok(pasted.skipped);
  assert.deepEqual(store.withPlugged(d, ['bb']).sort(), ['bb', 'led', 'r']);
  const moved = store.move(d, ['bb', 'led', 'r'], 30, 12);
  assert.equal(
    netlist.pluggedInto(
      moved,
      moved.parts.find((p) => p.id === 'led'),
    ).size,
    2,
  );
  let turned = d;
  for (let i = 0; i < 4; i++) turned = store.rotate(turned, ['uno']);
  assert.deepEqual(turned, d);
  assert.equal(store.addWire(d, d.wires[0].to, d.wires[0].from, []), null, 'no double wires');
});

test('a breadboard turns with everything plugged into it', () => {
  for (const { id, doc } of Object.values(byId)) {
    const board = doc.parts.find((p) => p.type.startsWith('breadboard'));
    if (!board) continue;
    const plugs = (d) =>
      d.parts.map((p) => [
        p.id,
        [...netlist.pluggedInto(d, p)].map(([pin, h]) => [pin, h.board.id, h.hole]),
      ]);
    const group = store.withPlugged(doc, [board.id]);
    const wire = doc.wires.find((w) => group.includes(w.from.part) && group.includes(w.to.part));
    let d = doc;
    if (wire) {
      const bent = doc.wires.map((w) => (w === wire ? { ...w, points: [[board.x, board.y]] } : w));
      d = { ...doc, wires: bent };
    }
    let turned = d;
    for (const angle of [90, 180, 270, 0]) {
      turned = store.rotate(turned, [board.id]);
      assert.equal(turned.parts.find((p) => p.id === board.id).rotation, angle, id);
      assert.deepEqual(plugs(turned), plugs(doc), `${id} at ${angle}`);
      const again = store.readDoc(JSON.parse(JSON.stringify(turned)));
      assert.deepEqual(plugs(again), plugs(doc), `${id} saved at ${angle}`);
    }
    for (const p of turned.parts) {
      const before = d.parts.find((q) => q.id === p.id);
      assert.ok(Math.hypot(p.x - before.x, p.y - before.y) < 1e-6, `${id} ${p.id} came back`);
    }
    if (wire) {
      const [[x, y]] = turned.wires.find((w) => w.id === wire.id).points;
      assert.ok(Math.hypot(x - board.x, y - board.y) < 1e-6, 'bends turn too');
    }
  }
});

test('bends line up with their neighbours and flat ones are dropped', () => {
  const ends = [
    { x: 0, y: 0 },
    { x: 100, y: 80 },
  ];
  assert.deepEqual(store.tidyCorner([4, 77], ends, 6), [0, 80]);
  assert.deepEqual(store.tidyCorner([40, 40], ends, 6), [40, 40]);
  const line = [
    { x: 0, y: 0 },
    { x: 50, y: 1 },
    { x: 100, y: 0 },
    { x: 100, y: 90 },
  ];
  assert.ok(store.isFlatCorner(line, 0, 4));
  assert.ok(!store.isFlatCorner(line, 1, 4));
  assert.ok(!store.isFlatCorner(line.slice(0, 3), 0, 4), 'the only bend keeps the wire straight');
});

test('undo and redo', () => {
  const s = () => store.useCircuit.getState();
  s().load(byId.blink.doc);
  s().setProp('led', 'color', 'blue');
  s().commit(store.remove(s().doc, { parts: ['r'], wires: [] }));
  s().undo();
  assert.equal(s().doc.parts.length, 4);
  s().undo();
  assert.equal(s().doc, byId.blink.doc);
  s().redo();
  assert.equal(s().doc.parts.find((p) => p.id === 'led').props.color, 'blue');
});

test('digital clock shows the time and date, and it moves on', () => {
  const d = structuredClone(byId.clock.doc);
  d.parts.find((p) => p.id === 'rtc').props.start = new Date(2026, 11, 31, 23, 59, 57).getTime();
  const r = simulate(d, 'starter-clock').ms(1600);
  const screen = () => String.fromCharCode(...r.states.lcd.chars);
  assert.match(screen(), /23:59:58[\s\S]*31\/12\/2026/);
  assert.match((r.ms(2000), screen()), /00:00:00[\s\S]*01\/01\/2027/);
  assert.deepEqual(r.warnings, []);
});

test('data logger saves a line every second', () => {
  const r = run('logger').ms(1500);
  r.sim.input('pot', 'value', 100);
  r.ms(1000);
  const log = JSON.parse(r.states.sd.files).find((f) => f.name === 'LOG.TXT');
  const values = log.text.trim().split(/\s+/).map(Number);
  near(values[0], 512, 6, 'first line');
  near(values.at(-1), 1023, 3, 'last line');
  assert.ok(values.length >= 2 && values.length <= 4);
  assert.deepEqual(r.warnings, []);
});

test('AND gate lights up only with both switches on', () => {
  const r = run('gate').ms(700);
  const seen = [];
  for (const [a, b] of [
    [false, false],
    [true, false],
    [false, true],
    [true, true],
  ]) {
    r.sim.input('sw1', 'on', a);
    r.sim.input('sw2', 'on', b);
    seen.push(r.ms(50).states.led.brightness > 0.3);
  }
  assert.deepEqual(seen, [false, false, false, true]);
  assert.deepEqual(r.warnings, []);
});

test('damaged or newer saved circuits still open', () => {
  assert.deepEqual(store.readDoc(null), store.EMPTY);
  assert.deepEqual(store.readDoc({ parts: 'x' }), store.EMPTY);
  const d = doc({ u: 'uno', n: 'nano', f: 'flux-capacitor', l: 'led' }, [
    'u.13 l.A',
    'f.1 l.C',
    'l.X u.1',
  ]);
  d.parts.push({ id: 'z', type: 'led', x: NaN, y: 0 }, null);
  const read = store.readDoc(d);
  assert.deepEqual(
    read.parts.map((p) => p.id),
    ['u', 'l'],
  );
  assert.equal(read.wires.length, 1);
});

test('serial graph reads the usual formats', () => {
  assert.deepEqual(readSeries('512\r\n300\r\n4'), [{ name: 'Value 1', values: [512, 300] }]);
  assert.deepEqual(readSeries('temp:21.5 hum:60\ntemp:-3 hum:61\n'), [
    { name: 'temp', values: [21.5, -3] },
    { name: 'hum', values: [60, 61] },
  ]);
  assert.deepEqual(
    readSeries('1,2\n3,4\n').map((s) => s.values),
    [
      [1, 3],
      [2, 4],
    ],
  );
  assert.deepEqual(readSeries('cm=50\nhello\n'), [{ name: 'cm', values: [50] }]);
});

test('every part names its pins and search words', () => {
  for (const p of catalog.PARTS)
    for (const pin of p.pins.slice(0, 30)) assert.ok(catalog.pinLabel(p.type, pin.name));
});
