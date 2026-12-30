/**
 * solver.ts — works out the voltage on every net.
 *
 * Nodal analysis with three kinds of element: resistors (also switches and
 * pots), diodes (also LEDs and transistor bases) and drivers (an Arduino pin,
 * or a sensor's output, pulling a net towards a voltage through a resistance).
 *
 * Speed matters: a PWM pin changes ~1000 times a second and a NeoPixel data pin
 * 1.6 million times. So the circuit is cut into islands at the power rails
 * (whose voltage never changes), only the island that was touched is solved
 * again, and answers are remembered per combination of driver values. Pins
 * wired straight to a module skip the matrix completely.
 *
 * Capacitors make voltages depend on time. An island with one is stepped
 * forward: in small steps while it charges, not at all once it is steady.
 */

/** Tiny leak to ground on each net, so a net connected to nothing reads 0 V. */
const LEAK = 1e-9;
const OPEN = 1e-10;
const CACHE_LIMIT = 256;
const SHORT_AMPS = 2;

export interface Resistor {
  a: number;
  b: number;
  /** Conductance, 1/ohms. */
  g: number;
  island: number;
}

export interface Diode {
  a: number;
  k: number;
  vf: number;
  /** Conductance once conducting. */
  g: number;
  on: boolean;
  island: number;
}

export interface Driver {
  node: number;
  v: number;
  /** 0 = not driving (high impedance). */
  g: number;
}

/** A battery: a voltage between two nets with some internal resistance. */
export interface Battery {
  plus: number;
  minus: number;
  v: number;
  g: number;
  island: number;
}

/** A capacitor: for one moment it acts as a battery of `v` volts. */
export interface Capacitor {
  a: number;
  b: number;
  farads: number;
  /** Voltage stored, a above b. */
  v: number;
  g: number;
  island: number;
}

/** A capacitor's own small resistance. */
const CAP_OHMS = 0.5;
/** Largest voltage change in one step while charging. */
const STEP_VOLTS = 0.04;
const MIN_STEP = 5e-6;
const MAX_STEP = 0.02;
/** Slower than this (volts per second) counts as finished. */
const STEADY = 1e-3;

interface Island {
  nodes: number[];
  resistors: Resistor[];
  diodes: Diode[];
  batteries: Battery[];
  drivers: Driver[];
  capacitors: Capacitor[];
  /** When the capacitors were last brought up to date, and are due again (s). */
  at: number;
  due: number;
  /** Switches that close when a diode conducts (transistors). */
  followers: { diode: Diode; resistor: Resistor; onG: number }[];
  cache: Map<string, { v: Float64Array; on: boolean[] }>;
}

export class Solver {
  readonly voltage: Float64Array;
  private readonly fixed: (number | null)[];
  private readonly resistors: Resistor[] = [];
  private readonly diodes: Diode[] = [];
  private readonly batteries: Battery[] = [];
  private readonly drivers: Driver[] = [];
  private readonly capacitors: Capacitor[] = [];
  private readonly followers: Island['followers'] = [];
  private islands: Island[] = [];
  private islandOf: Int32Array;
  private readonly nodeCount: number;
  /** Called for each net whose voltage changed. */
  onChange: (node: number) => void = () => {};
  /** Called after a new operating point was calculated (not on cached ones). */
  onSolved: (drivers: Driver[], batteries: Battery[]) => void = () => {};

  /** Called when far too much current flows between two power rails. */
  onShort: () => void = () => {};

  /** Simulated time in seconds, and a way to be called at a later one. */
  now: () => number = () => 0;
  schedule: (seconds: number, fn: () => void) => void = () => {};

  constructor(nodeCount: number) {
    this.nodeCount = nodeCount;
    this.voltage = new Float64Array(nodeCount);
    this.fixed = new Array<number | null>(nodeCount).fill(null);
    this.islandOf = new Int32Array(nodeCount).fill(-1);
  }

  fix(node: number, v: number) {
    this.fixed[node] = v;
    this.voltage[node] = v;
  }

  isFixed(node: number) {
    return this.fixed[node] !== null;
  }

  addResistor(a: number, b: number, ohms: number): Resistor {
    const r = { a, b, g: 1 / ohms, island: -1 };
    this.resistors.push(r);
    return r;
  }

  addDiode(a: number, k: number, vf: number, ohms: number): Diode {
    const d = { a, k, vf, g: 1 / ohms, on: false, island: -1 };
    this.diodes.push(d);
    return d;
  }

  addBattery(plus: number, minus: number, v: number, ohms: number): Battery {
    const b = { plus, minus, v, g: 1 / ohms, island: -1 };
    this.batteries.push(b);
    return b;
  }

  addCapacitor(a: number, b: number, farads: number): Capacitor {
    const c = { a, b, farads, v: 0, g: 1 / CAP_OHMS, island: -1 };
    this.capacitors.push(c);
    return c;
  }

  addDriver(node: number): Driver {
    const d: Driver = { node, v: 0, g: 0 };
    this.drivers.push(d);
    return d;
  }

  /** Add a driver after build(). */
  addLateDriver(node: number): Driver {
    const d = this.addDriver(node);
    this.islands[this.islandOf[node]!]?.drivers.push(d);
    return d;
  }

  /** Elements between two rails are in no island; check them for shorts. */
  checkFixed() {
    const amps = (e: { a: number; b: number; g: number }) =>
      Math.abs(this.voltage[e.a]! - this.voltage[e.b]!) * e.g;
    for (const r of this.resistors) if (r.island < 0 && amps(r) > SHORT_AMPS) this.onShort();
    for (const b of this.batteries) {
      const gap = b.v - this.voltage[b.plus]! + this.voltage[b.minus]!;
      if (b.island < 0 && Math.abs(gap) * b.g > SHORT_AMPS) this.onShort();
    }
  }

  /** `resistor` becomes `onOhms` whenever `diode` conducts. */
  link(diode: Diode, resistor: Resistor, onOhms: number) {
    this.followers.push({ diode, resistor, onG: 1 / onOhms });
  }

  /** Call once, after every element was added. */
  build() {
    const parent = Array.from({ length: this.nodeCount }, (_, i) => i);
    const find = (i: number): number => {
      while (parent[i] !== i) {
        parent[i] = parent[parent[i]!]!;
        i = parent[i]!;
      }
      return i;
    };
    const join = (a: number, b: number) => {
      if (!this.isFixed(a) && !this.isFixed(b)) parent[find(a)] = find(b);
    };
    for (const r of this.resistors) join(r.a, r.b);
    for (const d of this.diodes) join(d.a, d.k);
    for (const b of this.batteries) join(b.plus, b.minus);
    for (const c of this.capacitors) join(c.a, c.b);
    // A transistor's collector depends on its base even with the emitter grounded.
    for (const f of this.followers) {
      const free = [f.diode.a, f.diode.k, f.resistor.a, f.resistor.b].filter(
        (n) => !this.isFixed(n),
      );
      for (let i = 1; i < free.length; i++) join(free[0]!, free[i]!);
    }

    const byRoot = new Map<number, number>();
    this.islands = [];
    for (let n = 0; n < this.nodeCount; n++) {
      if (this.isFixed(n)) continue;
      const root = find(n);
      let index = byRoot.get(root);
      if (index === undefined) {
        index = this.islands.length;
        byRoot.set(root, index);
        this.islands.push({
          nodes: [],
          resistors: [],
          diodes: [],
          batteries: [],
          drivers: [],
          capacitors: [],
          at: this.now(),
          due: Infinity,
          followers: [],
          cache: new Map(),
        });
      }
      this.islandOf[n] = index;
      this.islands[index]!.nodes.push(n);
    }
    const pick = (a: number, b: number) => Math.max(this.islandOf[a]!, this.islandOf[b]!);
    for (const r of this.resistors) {
      r.island = pick(r.a, r.b);
      this.islands[r.island]?.resistors.push(r);
    }
    for (const d of this.diodes) {
      d.island = pick(d.a, d.k);
      this.islands[d.island]?.diodes.push(d);
    }
    for (const b of this.batteries) {
      b.island = pick(b.plus, b.minus);
      this.islands[b.island]?.batteries.push(b);
    }
    for (const c of this.capacitors) {
      c.island = pick(c.a, c.b);
      this.islands[c.island]?.capacitors.push(c);
    }
    for (const f of this.followers) {
      const island = Math.max(f.resistor.island, f.diode.island);
      this.islands[island]?.followers.push(f);
    }
    for (const d of this.drivers) this.islands[this.islandOf[d.node]!]?.drivers.push(d);
    this.solveAll();
  }

  solveAll() {
    for (let i = 0; i < this.islands.length; i++) this.solve(i);
  }

  drive(d: Driver, v: number, ohms: number) {
    const g = ohms === Infinity ? 0 : 1 / ohms;
    if (d.v === v && d.g === g) return;
    const island = this.islandOf[d.node]!;
    // What happened up to now happened with the old value.
    this.settle(island);
    // While not driving, the voltage is irrelevant: keep the cache key steady.
    d.v = g === 0 ? 0 : v;
    d.g = g;
    if (island >= 0) this.solve(island);
    else if (g > 0 && Math.abs(this.voltage[d.node]! - v) * g > 0.04) this.onSolved([d], []);
  }

  setResistance(r: Resistor, ohms: number) {
    const g = ohms === Infinity ? OPEN : 1 / ohms;
    if (r.g === g) return;
    this.settle(r.island);
    r.g = g;
    const island = this.islands[r.island];
    if (!island) {
      // Before build() nothing is calculated yet, so everything looks shorted.
      if (this.islands.length > 0) this.checkFixed();
      return;
    }
    island.cache.clear();
    this.solve(r.island);
  }

  /** Current through a diode, in amps (never negative). */
  diodeCurrent(d: Diode): number {
    if (!d.on) return 0;
    return Math.max(0, (this.voltage[d.a]! - this.voltage[d.k]! - d.vf) * d.g);
  }

  /** Bring a net with a capacitor on it up to this very moment. */
  settleNode(node: number) {
    this.settle(this.islandOf[node]!);
  }

  private settle(index: number) {
    const island = this.islands[index];
    if (!island || island.capacitors.length === 0) return;
    const dt = this.now() - island.at;
    // Signals faster than this only average out in a capacitor.
    if (dt > 2e-6) this.step(index, dt);
  }

  /** Move an island's capacitors `dt` seconds on (backward Euler: never unstable). */
  private step(index: number, dt: number) {
    const island = this.islands[index]!;
    island.at = this.now();
    for (const c of island.capacitors) c.g = c.farads / dt;
    const point = this.calculate(island);
    const at = this.reader(island, point.v);
    let rate = 0;
    for (const c of island.capacitors) {
      const v = at(c.a) - at(c.b);
      rate = Math.max(rate, Math.abs(v - c.v) / dt);
      c.v = v;
    }
    this.apply(island, point);
    if (rate < 50) this.check(island);
    this.plan(index, rate);
  }

  /** A switch or pin changed: capacitors keep their voltage at that instant. */
  private jump(index: number) {
    const island = this.islands[index]!;
    for (const c of island.capacitors) c.g = 1 / CAP_OHMS;
    const point = this.calculate(island);
    const at = this.reader(island, point.v);
    let rate = 0;
    for (const c of island.capacitors) {
      rate = Math.max(rate, (Math.abs(at(c.a) - at(c.b) - c.v) * c.g) / c.farads);
    }
    this.apply(island, point);
    if (rate < STEADY) this.check(island);
    this.plan(index, rate);
  }

  private plan(index: number, rate: number) {
    if (rate < STEADY) return;
    const island = this.islands[index]!;
    const due = this.now() + Math.min(MAX_STEP, Math.max(MIN_STEP, STEP_VOLTS / rate));
    if (island.due <= due) return;
    island.due = due;
    this.schedule(due, () => {
      if (island.due !== due) return;
      island.due = Infinity;
      this.step(index, Math.max(1e-7, this.now() - island.at));
    });
  }

  private reader(island: Island, v: Float64Array) {
    return (node: number) => {
      const i = island.nodes.indexOf(node);
      return i < 0 ? this.fixed[node]! : v[i]!;
    };
  }

  private check(island: Island) {
    for (const r of island.resistors) {
      if (!this.isFixed(r.a) && !this.isFixed(r.b)) continue;
      const amps = Math.abs(this.voltage[r.a]! - this.voltage[r.b]!) * r.g;
      if (r.g > 0.5 && amps > SHORT_AMPS) this.onShort();
    }
    this.onSolved(island.drivers, island.batteries);
  }

  private solve(index: number) {
    const island = this.islands[index]!;
    if (island.capacitors.length > 0) return this.jump(index);
    if (
      island.resistors.length === 0 &&
      island.diodes.length === 0 &&
      island.batteries.length === 0
    ) {
      // One net with nothing but drivers on it: a weighted average.
      const node = island.nodes[0]!;
      let sumG = LEAK;
      let sumI = 0;
      for (const d of island.drivers) {
        sumG += d.g;
        sumI += d.g * d.v;
      }
      const v = sumI / sumG;
      if (Math.abs(v - this.voltage[node]!) > 1e-4) {
        this.voltage[node] = v;
        if (island.drivers.length > 1) this.onSolved(island.drivers, []);
        this.onChange(node);
      }
      return;
    }

    let key = '';
    for (const d of island.drivers) key += `${d.v}/${d.g};`;
    let hit = island.cache.get(key);
    if (!hit) {
      hit = this.calculate(island);
      if (island.cache.size >= CACHE_LIMIT) island.cache.clear();
      island.cache.set(key, hit);
      this.apply(island, hit);
      this.check(island);
    } else {
      this.apply(island, hit);
    }
  }

  private apply(island: Island, point: { v: Float64Array; on: boolean[] }) {
    island.diodes.forEach((d, i) => (d.on = point.on[i]!));
    const changed: number[] = [];
    island.nodes.forEach((n, i) => {
      if (Math.abs(this.voltage[n]! - point.v[i]!) > 1e-6) changed.push(n);
      this.voltage[n] = point.v[i]!;
    });
    // Only after every voltage is in place, so listeners never see a mix.
    for (const n of changed) this.onChange(n);
  }

  private calculate(island: Island): { v: Float64Array; on: boolean[] } {
    const n = island.nodes.length;
    const position = new Map(island.nodes.map((node, i) => [node, i]));
    const on = island.diodes.map(() => false);
    let v: Float64Array = new Float64Array(n);
    const at = (node: number) => {
      const p = position.get(node);
      return p === undefined ? this.fixed[node]! : v[p]!;
    };

    // Guess which diodes conduct, solve, correct the guess, repeat.
    for (let round = 0; round < 60; round++) {
      const m = Array.from({ length: n }, () => new Float64Array(n + 1));
      const stamp = (a: number, b: number, g: number, volts = 0) => {
        // Conductance g between a and b, in series with a source of `volts`
        // that raises a above b.
        const pa = position.get(a);
        const pb = position.get(b);
        if (pa !== undefined) {
          m[pa]![pa]! += g;
          m[pa]![n]! += g * volts;
          if (pb !== undefined) m[pa]![pb]! -= g;
          else m[pa]![n]! += g * this.fixed[b]!;
        }
        if (pb !== undefined) {
          m[pb]![pb]! += g;
          m[pb]![n]! -= g * volts;
          if (pa !== undefined) m[pb]![pa]! -= g;
          else m[pb]![n]! += g * this.fixed[a]!;
        }
      };
      for (let i = 0; i < n; i++) m[i]![i]! += LEAK;
      for (const r of island.resistors) {
        const follower = island.followers.find((f) => f.resistor === r);
        const g = follower
          ? on[island.diodes.indexOf(follower.diode)]
            ? follower.onG
            : OPEN
          : r.g;
        stamp(r.a, r.b, g);
      }
      for (const b of island.batteries) stamp(b.plus, b.minus, b.g, b.v);
      for (const c of island.capacitors) stamp(c.a, c.b, c.g, c.v);
      island.diodes.forEach((d, i) => (on[i] ? stamp(d.a, d.k, d.g, d.vf) : stamp(d.a, d.k, OPEN)));
      for (const d of island.drivers) {
        const p = position.get(d.node)!;
        m[p]![p]! += d.g;
        m[p]![n]! += d.g * d.v;
      }
      v = gauss(m, n);

      const wrong: number[] = [];
      island.diodes.forEach((d, i) => {
        const should = at(d.a) - at(d.k) > d.vf - (on[i] ? 1e-9 : -1e-9);
        if (should !== on[i]) wrong.push(i);
      });
      if (wrong.length === 0) break;
      // Fixing all at once is quick but can flip-flop; later on, one at a time.
      if (round < 12) for (const i of wrong) on[i] = !on[i];
      else on[wrong[round % wrong.length]!] = !on[wrong[round % wrong.length]!];
    }
    return { v, on };
  }
}

/** Gaussian elimination with pivoting on an n × (n+1) matrix. */
function gauss(m: Float64Array[], n: number): Float64Array {
  for (let c = 0; c < n; c++) {
    let best = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(m[r]![c]!) > Math.abs(m[best]![c]!)) best = r;
    [m[c], m[best]] = [m[best]!, m[c]!];
    const row = m[c]!;
    const pivot = row[c]! || 1e-12;
    for (let r = c + 1; r < n; r++) {
      const factor = m[r]![c]! / pivot;
      if (factor === 0) continue;
      const target = m[r]!;
      for (let k = c; k <= n; k++) target[k]! -= factor * row[k]!;
    }
  }
  const x = new Float64Array(n);
  for (let r = n - 1; r >= 0; r--) {
    let sum = m[r]![n]!;
    for (let k = r + 1; k < n; k++) sum -= m[r]![k]! * x[k]!;
    x[r] = sum / (m[r]![r]! || 1e-12);
  }
  return x;
}
