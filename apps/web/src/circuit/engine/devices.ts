/**
 * devices.ts — how each part behaves electrically.
 *
 * A device connects itself to the circuit once (resistors, diodes, drivers,
 * pin listeners) and then only reacts. `state()` is read once per screen frame.
 */
import type { PartState, PropValue, SimWarning } from '../types';
import type { I2CDevice } from './avr';
import { Disk, SdCard } from './sdcard';
import type { Capacitor, Diode, Driver, Resistor } from './solver';

export const US = 16; // cycles per microsecond at 16 MHz
export const MS = 16_000;

export interface Ctx {
  props: Record<string, PropValue>;
  /** Present voltage of a pin. */
  v(pin: string): number;
  /** True when anything else touches this pin. */
  connected(pin: string): boolean;
  resistor(a: string, b: string, ohms: number): Resistor;
  /** A contact: a resistor that is normally open. */
  contact(a: string, b: string): Resistor;
  setOhms(r: Resistor, ohms: number): void;
  diode(a: string, k: string, vf: number, ohms: number): Diode;
  link(d: Diode, r: Resistor, onOhms: number): void;
  current(d: Diode): number;
  capacitor(a: string, b: string, farads: number): Capacitor;
  /** Infrared light from a remote, seen by every receiver in the circuit. */
  sendLight(on: boolean): void;
  onLight(fn: (on: boolean) => void): void;
  battery(plus: string, minus: string, volts: number, ohms: number): void;
  driver(pin: string): Driver;
  drive(d: Driver, volts: number, ohms?: number): void;
  release(d: Driver): void;
  onVoltage(pin: string, fn: (v: number) => void): void;
  /** Calls back on each logic change; returns a reader for the present level. */
  onLevel(pin: string, fn: (high: boolean) => void): () => boolean;
  /** Tracks supply power; `fn` runs whenever it comes or goes. */
  power(vcc: string, gnd: string, fn?: (on: boolean) => void): () => boolean;
  now: () => number;
  after(cycles: number, fn: () => void): void;
  /** Join the Arduino's I2C bus when wired to its SDA and SCL. */
  i2c(sda: string, scl: string, device: I2CDevice): void;
  warn(w: Omit<SimWarning, 'part'>): void;
}

export interface Device {
  /** A control on the part was used (button, slider...). */
  input?(name: string, value: number | string | boolean): void;
  /** What to draw. `dt` = cycles since the last call. */
  state?(dt: number): PartState;
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const round2 = (v: number) => Math.round(v * 100) / 100;
const num = (v: unknown, fallback: number) => {
  const n = typeof v === 'number' ? v : parseFloat(String(v));
  return Number.isFinite(n) ? n : fallback;
};
const CLOSED = 0.1;

/** Averages a value over time, so PWM shows as a steady brightness. */
class Average {
  private value = 0;
  private sum = 0;
  private at: number;
  private start: number;
  private readonly now: () => number;
  constructor(now: () => number) {
    this.now = now;
    this.at = this.start = now();
  }
  set(v: number) {
    const t = this.now();
    this.sum += this.value * (t - this.at);
    this.at = t;
    this.value = v;
  }
  take() {
    this.set(this.value);
    const span = this.at - this.start;
    const result = span > 0 ? this.sum / span : this.value;
    this.sum = 0;
    this.start = this.at;
    return result;
  }
}

// ── LEDs ────────────────────────────────────────────────────────────────────

const LED_VF: Record<string, number> = {
  red: 1.9,
  orange: 2.0,
  yellow: 2.0,
  green: 2.1,
  blue: 3.0,
  white: 3.0,
  purple: 3.0,
};
const LED_OHMS = 10;
/** Eye-like brightness: 2 mA is already clearly lit. */
const glow = (amps: number) => (amps < 5e-5 ? 0 : round2(Math.sqrt(clamp(amps / 0.015, 0, 1))));

function meteredLed(c: Ctx, a: string, k: string, vf: number) {
  const d = c.diode(a, k, vf, LED_OHMS);
  const avg = new Average(c.now);
  const update = () => avg.set(c.current(d));
  c.onVoltage(a, update);
  c.onVoltage(k, update);
  c.after(0, update);
  return { d, avg };
}

function led(c: Ctx): Device {
  const { avg } = meteredLed(c, 'A', 'C', LED_VF[String(c.props.color)] ?? 2);
  let burnt = false;
  let lit = false;
  c.after(1500 * MS, () => {
    if (!lit && c.v('A') - c.v('C') < -1.5) {
      c.warn({
        key: 'reversed',
        level: 'info',
        message:
          'This LED looks like it is the wrong way round. The longer leg (+) goes towards the Arduino pin or 5V.',
      });
    }
  });
  return {
    state() {
      const amps = avg.take();
      if (amps > 1e-4) lit = true;
      if (amps > 0.15) burnt = true;
      if (burnt) {
        c.warn({
          key: 'burnt',
          level: 'danger',
          message:
            'This LED burnt out: far too much current went through it. Add a 220 Ω resistor in series, then start again.',
        });
      } else if (amps > 0.03) {
        c.warn({
          key: 'hot',
          level: 'warning',
          message: `This LED is getting ${Math.round(amps * 1000)} mA. More than 20 mA can damage it. Add a 220 Ω resistor in series.`,
        });
      }
      return { brightness: burnt ? 0 : glow(amps), burnt, mA: Math.round(amps * 10000) / 10 };
    },
  };
}

/** Several LEDs sharing one leg: RGB LED, 7-segment digits. */
function sharedLeds(
  c: Ctx,
  pairs: { pin: string; common: string; vf: number }[],
  commonAnode: boolean,
) {
  const leds = pairs.map(({ pin, common, vf }) =>
    commonAnode ? meteredLed(c, common, pin, vf) : meteredLed(c, pin, common, vf),
  );
  return () => {
    const amps = leds.map((l) => l.avg.take());
    if (amps.some((a) => a > 0.035)) {
      c.warn({
        key: 'hot',
        level: 'warning',
        message:
          'This part is getting too much current. Put a 220 Ω resistor on each colour or segment pin.',
      });
    }
    return amps.map(glow);
  };
}

function rgbLed(c: Ctx): Device {
  const read = sharedLeds(
    c,
    [
      { pin: 'R', common: 'COM', vf: 1.9 },
      { pin: 'G', common: 'COM', vf: 3 },
      { pin: 'B', common: 'COM', vf: 3 },
    ],
    c.props.common === 'anode',
  );
  return {
    state() {
      const [r = 0, g = 0, b = 0] = read();
      return { r, g, b };
    },
  };
}

const SEGMENTS = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'DP'];

function sevenSegment(digits: string[]): (c: Ctx) => Device {
  return (c) => {
    const read = sharedLeds(
      c,
      digits.flatMap((common) => SEGMENTS.map((pin) => ({ pin, common, vf: 2 }))),
      c.props.common === 'anode',
    );
    return { state: () => ({ values: read().map((g) => (g > 0.12 ? 1 : 0)) }) };
  };
}

function ledBar(c: Ctx): Device {
  const leds = Array.from({ length: 10 }, (_, i) => meteredLed(c, `A${i + 1}`, `C${i + 1}`, 2));
  return { state: () => ({ values: leds.map((l) => (glow(l.avg.take()) > 0.12 ? 1 : 0)) }) };
}

// ── Passive parts ───────────────────────────────────────────────────────────

const resistor = (c: Ctx): Device => {
  c.resistor('1', '2', Math.max(0.1, num(c.props.ohms, 220)));
  return {};
};

const diode = (c: Ctx): Device => {
  c.diode('A', 'C', 0.7, 0.5);
  return {};
};

/** NPN transistor used as a switch: current into the base joins C and E. */
const capacitor = (c: Ctx): Device => {
  c.capacitor('1', '2', num(c.props.uf, 0.1) * 1e-6);
  return {};
};

const polarCapacitor = (c: Ctx): Device => {
  const cap = c.capacitor('+', '-', num(c.props.uf, 100) * 1e-6);
  return {
    state() {
      if (cap.v < -1) {
        c.warn({
          key: 'backwards',
          level: 'danger',
          message:
            'This capacitor is connected backwards! A real one can burst. The side with the stripe (−) goes towards GND.',
        });
      }
      return { volts: round2(cap.v) };
    },
  };
};

const npn = (c: Ctx): Device => {
  const base = c.diode('B', 'E', 0.7, 10);
  c.link(base, c.contact('C', 'E'), 1);
  return {};
};

const battery =
  (volts: number, ohms: number) =>
  (c: Ctx): Device => {
    c.battery('+', '-', volts, ohms);
    return {};
  };

// ── Switches and knobs ──────────────────────────────────────────────────────

function pushbutton(c: Ctx): Device {
  const r = c.contact('1.l', '2.l');
  return { input: (_n, on) => c.setOhms(r, on ? CLOSED : Infinity) };
}

function slideSwitch(c: Ctx): Device {
  const left = c.contact('1', '2');
  const right = c.contact('2', '3');
  const set = (v: number) => {
    // Break before make, like the real switch, so the two sides never touch.
    c.setOhms(v ? left : right, Infinity);
    c.setOhms(v ? right : left, CLOSED);
  };
  set(num(c.props.value, 0));
  return { input: (_n, v) => set(Number(v)) };
}

function dipSwitch(c: Ctx): Device {
  const contacts = Array.from({ length: 8 }, (_, i) => c.contact(`${i + 1}a`, `${i + 1}b`));
  return {
    input(name, on) {
      const r = contacts[Number(name)];
      if (r) c.setOhms(r, on ? CLOSED : Infinity);
    },
  };
}

function potentiometer(c: Ctx): Device {
  const total = Math.max(100, num(c.props.ohms, 10_000));
  const low = c.resistor('GND', 'SIG', total / 2);
  const high = c.resistor('SIG', 'VCC', total / 2);
  const set = (percent: number) => {
    const p = clamp(percent, 0, 100) / 100;
    c.setOhms(low, Math.max(1, total * p));
    c.setOhms(high, Math.max(1, total * (1 - p)));
  };
  set(num(c.props.value, 50));
  return { input: (_n, v) => set(num(v, 50)) };
}

function photoresistor(c: Ctx): Device {
  // 200 kΩ in the dark down to 500 Ω in bright light.
  const ohms = (light: number) => 200_000 * Math.pow(0.0025, clamp(light, 0, 100) / 100);
  const r = c.resistor('1', '2', ohms(num(c.props.light, 50)));
  return { input: (_n, v) => c.setOhms(r, ohms(num(v, 50))) };
}

function keypad(c: Ctx): Device {
  const columns = num(c.props.columns, 4);
  const keys = ['123A', '456B', '789C', '*0#D'];
  const contacts = new Map<string, Resistor>();
  keys.forEach((row, r) =>
    [...row.slice(0, columns)].forEach((key, col) =>
      contacts.set(key, c.contact(`R${r + 1}`, `C${col + 1}`)),
    ),
  );
  return {
    input(name, on) {
      const r = contacts.get(name);
      if (r) c.setOhms(r, on ? CLOSED : Infinity);
    },
  };
}

function joystick(c: Ctx): Device {
  const vert = c.driver('VERT');
  const horz = c.driver('HORZ');
  const sel = c.contact('SEL', 'GND');
  let x = 0;
  let y = 0;
  const on = c.power('VCC', 'GND', () => update());
  function update() {
    for (const [d, value] of [
      [vert, y],
      [horz, x],
    ] as const) {
      if (on())
        c.drive(d, c.v('GND') + ((c.v('VCC') - c.v('GND')) * (clamp(value, -1, 1) + 1)) / 2, 5000);
      else c.release(d);
    }
  }
  update();
  return {
    input(name, value) {
      if (name === 'press') return c.setOhms(sel, value ? CLOSED : Infinity);
      if (name === 'x') x = num(value, 0);
      if (name === 'y') y = num(value, 0);
      update();
    },
  };
}

function rotaryEncoder(c: Ctx): Device {
  for (const pin of ['CLK', 'DT', 'SW']) c.resistor('VCC', pin, 10_000);
  const clk = c.contact('CLK', 'GND');
  const dt = c.contact('DT', 'GND');
  const sw = c.contact('SW', 'GND');
  let queue = 0;
  let busy = false;
  // One click is four edges: first pin, second pin, first back, second back.
  const step = () => {
    if (queue === 0) return void (busy = false);
    busy = true;
    const [first, second] = queue > 0 ? [clk, dt] : [dt, clk];
    queue -= Math.sign(queue);
    c.setOhms(first, CLOSED);
    c.after(2 * MS, () => c.setOhms(second, CLOSED));
    c.after(4 * MS, () => c.setOhms(first, Infinity));
    c.after(6 * MS, () => c.setOhms(second, Infinity));
    c.after(9 * MS, step);
  };
  return {
    input(name, value) {
      if (name === 'press') return c.setOhms(sw, value ? CLOSED : Infinity);
      queue = clamp(queue + (Number(value) > 0 ? 1 : -1), -20, 20);
      if (!busy) step();
    },
  };
}

// ── Sensors ─────────────────────────────────────────────────────────────────

/**
 * Sensor board with an analog and/or digital output.
 * `analog` maps the slider to volts-per-supply-volt (0–1).
 */
function sensorModule(o: {
  analog?: { pin: string; from: (value: number) => number };
  digital?: { pin: string; active: (value: number, c: Ctx) => boolean; low?: boolean };
  start: (c: Ctx) => number;
}): (c: Ctx) => Device {
  return (c) => {
    const a = o.analog && c.driver(o.analog.pin);
    const d = o.digital && c.driver(o.digital.pin);
    let value = o.start(c);
    const on = c.power('VCC', 'GND', () => update());
    function update() {
      const gnd = c.v('GND');
      const supply = c.v('VCC') - gnd;
      if (a) {
        if (on()) c.drive(a, gnd + supply * clamp(o.analog!.from(value), 0, 1), 1000);
        else c.release(a);
      }
      if (d) {
        const active = o.digital!.active(value, c);
        if (on()) c.drive(d, active !== !!o.digital!.low ? gnd + supply : gnd, 200);
        else c.release(d);
      }
    }
    update();
    return {
      input(_name, v) {
        value = Number(v);
        update();
      },
      state: () => ({ power: on(), active: on() && !!o.digital?.active(value, c) }),
    };
  };
}

const level = (c: Ctx) => num(c.props.value, 30);
const overThreshold = (value: number, c: Ctx) => value > num(c.props.threshold, 50);
const analogModule = (aPin: string, dPin: string, low = false) =>
  sensorModule({
    analog: { pin: aPin, from: (v) => v / 100 },
    digital: { pin: dPin, active: overThreshold, low },
    start: level,
  });

/** Three-pin temperature chips give a real voltage, whatever the supply is. */
const temperatureChip =
  (volts: (celsius: number) => number) =>
  (c: Ctx): Device => {
    const out = c.driver('OUT');
    let t = num(c.props.value, 25);
    const on = c.power('VCC', 'GND', () => update());
    function update() {
      if (on()) c.drive(out, c.v('GND') + clamp(volts(t), 0, c.v('VCC') - c.v('GND')), 100);
      else c.release(out);
    }
    update();
    return {
      input(_n, v) {
        t = num(v, 25);
        update();
      },
    };
  };

function pir(c: Ctx): Device {
  const out = c.driver('OUT');
  let until = -1;
  const on = c.power('VCC', 'GND', () => update());
  const active = () => c.now() < until;
  const update = () => {
    if (on()) c.drive(out, active() ? c.v('GND') + 3.3 : c.v('GND'), 200);
    else c.release(out);
  };
  update();
  return {
    input(_n, moving) {
      if (!moving) return;
      const hold = Math.max(0.1, num(c.props.hold, 3)) * 1000 * MS;
      until = c.now() + hold;
      update();
      c.after(hold + 1, update);
    },
    state: () => ({ active: on() && active() }),
  };
}

function ultrasonic(c: Ctx): Device {
  const echo = c.driver('ECHO');
  let cm = num(c.props.value, 100);
  let rose = 0;
  let busy = false;
  const on = c.power('VCC', 'GND', (ok) => (ok ? c.drive(echo, c.v('GND'), 100) : c.release(echo)));
  if (on()) c.drive(echo, c.v('GND'), 100);
  c.onLevel('TRIG', (high) => {
    if (high) return void (rose = c.now());
    if (busy || !on() || c.now() - rose < 8 * US) return;
    busy = true;
    // Out of range: the real sensor gives up after about 38 ms.
    const echoUs = cm > 400 ? 38_000 : Math.max(cm, 2) * 58.3;
    c.after(450 * US, () => {
      if (on()) c.drive(echo, c.v('VCC'), 100);
      c.after(Math.round(echoUs * US), () => {
        busy = false;
        if (on()) c.drive(echo, c.v('GND'), 100);
      });
    });
  });
  return { input: (_n, v) => void (cm = num(v, 100)) };
}

function dht(model: 11 | 22): (c: Ctx) => Device {
  return (c) => {
    const line = c.driver('SDA');
    c.resistor('VCC', 'SDA', 10_000);
    const on = c.power('VCC', 'GND');
    let temperature = num(c.props.temperature, 25);
    let humidity = num(c.props.humidity, 50);
    let busy = false;
    let fell = -1;

    const reply = () => {
      let bytes: number[];
      if (model === 11) {
        const t = Math.round(clamp(temperature, 0, 50));
        bytes = [Math.round(clamp(humidity, 20, 90)), 0, t, 0];
      } else {
        const t = Math.round(clamp(temperature, -40, 80) * 10);
        const h = Math.round(clamp(humidity, 0, 100) * 10);
        const raw = t < 0 ? 0x8000 | -t : t;
        bytes = [h >> 8, h & 255, raw >> 8, raw & 255];
      }
      bytes.push(bytes.reduce((a, b) => a + b, 0) & 255);

      let at = 30;
      const low = (us: number) => {
        c.after(at * US, () => c.drive(line, c.v('GND'), 50));
        at += us;
        c.after(at * US, () => c.release(line));
      };
      busy = true;
      low(80);
      at += 80;
      for (const byte of bytes) {
        for (let bit = 7; bit >= 0; bit--) {
          low(50);
          at += (byte >> bit) & 1 ? 70 : 26;
        }
      }
      low(50);
      c.after((at + 5) * US, () => (busy = false));
    };

    c.onLevel('SDA', (high) => {
      if (busy || !on()) return;
      if (!high) fell = c.now();
      else if (fell >= 0 && c.now() - fell > 0.8 * MS) {
        fell = -1;
        reply();
      }
    });
    return {
      input(name, v) {
        if (name === 'temperature') temperature = num(v, 25);
        if (name === 'humidity') humidity = num(v, 50);
      },
    };
  };
}

/** MPU6050 motion sensor: the registers student sketches read over Wire. */
function mpu6050(c: Ctx): Device {
  const on = c.power('VCC', 'GND');
  const regs = new Uint8Array(128);
  regs[0x75] = 0x68;
  regs[0x6b] = 0x40;
  const put = (reg: number, value: number) => {
    const v = clamp(Math.round(value), -32768, 32767) & 0xffff;
    regs[reg] = v >> 8;
    regs[reg + 1] = v & 255;
  };
  const values: Record<string, number> = { ax: 0, ay: 0, az: 1, gx: 0, gy: 0, gz: 0 };
  const update = () => {
    const accel = 16384 >> ((regs[0x1c]! >> 3) & 3);
    const gyro = 131 / (1 << ((regs[0x1b]! >> 3) & 3));
    put(0x3b, values.ax! * accel);
    put(0x3d, values.ay! * accel);
    put(0x3f, values.az! * accel);
    put(0x41, (25 - 36.53) * 340);
    put(0x43, values.gx! * gyro);
    put(0x45, values.gy! * gyro);
    put(0x47, values.gz! * gyro);
  };
  update();
  let pointer = 0;
  let first = false;
  const ad0 = c.onLevel('AD0', () => {});
  c.i2c('SDA', 'SCL', {
    get address() {
      return ad0() ? 0x69 : 0x68;
    },
    begin(write) {
      first = write;
      return on();
    },
    write(value) {
      if (first) pointer = value & 127;
      else {
        if (pointer !== 0x75) regs[pointer] = value;
        pointer = (pointer + 1) & 127;
        update();
      }
      first = false;
      return true;
    },
    read() {
      const value = regs[pointer]!;
      pointer = (pointer + 1) & 127;
      return value;
    },
    end() {},
  });
  return {
    input(name, v) {
      values[name] = num(v, 0);
      update();
    },
  };
}

// ── Things that move or make noise ──────────────────────────────────────────

function servo(c: Ctx): Device {
  const on = c.power('V+', 'GND');
  const continuous = c.props.kind === 'continuous';
  let rose = -1;
  let pulse = 0;
  let pulseAt = -Infinity;
  let angle = 90;
  c.onLevel('PWM', (high) => {
    if (high) return void (rose = c.now());
    if (rose < 0) return;
    const width = (c.now() - rose) / US;
    if (width > 300 && width < 3000) {
      pulse = width;
      pulseAt = c.now();
    }
  });
  return {
    state(dt) {
      const seconds = dt / 16e6;
      const driven = on() && c.now() - pulseAt < 100 * MS;
      if (driven && continuous) {
        const speed = clamp((pulse - 1472) / 500, -1, 1);
        if (Math.abs(speed) > 0.03) angle = (angle + speed * 360 * seconds + 360) % 360;
      } else if (driven) {
        // Servo.h: 544 µs is 0° and 2400 µs is 180°.
        const target = clamp(((pulse - 544) / (2400 - 544)) * 180, 0, 180);
        const step = 500 * seconds;
        angle =
          Math.abs(target - angle) <= step ? target : angle + Math.sign(target - angle) * step;
      }
      return { angle: Math.round(angle * 10) / 10 };
    },
  };
}

function dcMotor(c: Ctx): Device {
  c.resistor('1', '2', 50);
  const avg = new Average(c.now);
  const update = () => avg.set(c.v('1') - c.v('2'));
  c.onVoltage('1', update);
  c.onVoltage('2', update);
  c.after(0, update);
  let angle = 0;
  let speed = 0;
  return {
    state(dt) {
      const seconds = dt / 16e6;
      const volts = avg.take();
      // Below about 0.7 V a small motor cannot overcome friction.
      const target = Math.abs(volts) < 0.7 ? 0 : clamp(volts / 6, -2, 2);
      speed += (target - speed) * Math.min(1, seconds * 8);
      if (Math.abs(speed) < 0.005) speed = 0;
      angle = (((angle + speed * 720 * seconds) % 360) + 360) % 360;
      return { angle: Math.round(angle), rpm: Math.round(speed * 6000) };
    },
  };
}

function buzzer(c: Ctx): Device {
  // High enough that a pin can drive it directly, as with a real piezo.
  c.resistor('1', '2', 1000);
  const active = c.props.kind === 'active';
  let on = false;
  let rises = 0;
  let firstRise = 0;
  let lastRise = 0;
  let lastFrequency = 0;
  const update = () => {
    const high = Math.abs(c.v('2') - c.v('1')) > 1.5;
    if (high && !on) {
      if (rises++ === 0) firstRise = c.now();
      lastRise = c.now();
    }
    on = high;
  };
  c.onVoltage('1', update);
  c.onVoltage('2', update);
  c.after(0, update);
  return {
    state() {
      let frequency = 0;
      if (active) frequency = on || rises > 0 ? 2300 : 0;
      else if (rises > 1) frequency = ((rises - 1) * 16e6) / (lastRise - firstRise);
      // Low notes may not fit two waves in one frame: keep the last pitch.
      else if (c.now() - lastRise < 50 * MS && lastRise > 0) frequency = lastFrequency;
      rises = 0;
      lastFrequency = frequency;
      const audible = frequency >= 30 && frequency <= 18_000;
      return { frequency: audible ? Math.round(frequency) : 0 };
    },
  };
}

function relay(c: Ctx): Device {
  const nc = c.contact('COM', 'NC');
  const no = c.contact('COM', 'NO');
  c.setOhms(nc, CLOSED);
  const activeLow = c.props.trigger === 'low';
  // The board holds its input at "off" while nothing drives it.
  c.resistor(activeLow ? 'VCC' : 'GND', 'IN', 10_000);
  let closed = false;
  const on = c.power('VCC', 'GND', () => update());
  const input = c.onLevel('IN', () => update());
  function update() {
    // The arm takes a few milliseconds. That also keeps a relay wired to
    // switch itself off from looping forever inside one instant.
    c.after(5 * MS, () => {
      const want = on() && c.connected('IN') && input() !== activeLow;
      if (want === closed) return;
      closed = want;
      c.setOhms(closed ? nc : no, Infinity);
      c.setOhms(closed ? no : nc, CLOSED);
    });
  }
  update();
  return { state: () => ({ closed, power: on() }) };
}

/** L298N board: two H-bridges for DC motors. */
function motorDriver(c: Ctx): Device {
  const on = c.power('12V', 'GND', () => update());
  const halves = [
    { en: 'ENA', input: 'IN1', out: 'OUT1' },
    { en: 'ENA', input: 'IN2', out: 'OUT2' },
    { en: 'ENB', input: 'IN3', out: 'OUT3' },
    { en: 'ENB', input: 'IN4', out: 'OUT4' },
  ].map((h) => ({
    d: c.driver(h.out),
    // Boards come with a jumper on EN, so an unwired EN means "on".
    enabled: c.connected(h.en) ? c.onLevel(h.en, () => update()) : () => true,
    input: c.onLevel(h.input, () => update()),
  }));
  function update() {
    for (const h of halves) {
      if (on() && h.enabled()) {
        c.drive(h.d, h.input() ? Math.max(0, c.v('12V') - 1.4) : c.v('GND'), 1);
      } else c.release(h.d);
    }
  }
  update();
  return { state: () => ({ power: on() }) };
}

/** 28BYJ-48 geared stepper motor with its ULN2003 driver board. */
function stepper(c: Ctx): Device {
  const on = c.power('VCC', 'GND');
  const levels = [false, false, false, false];
  let electrical: number | null = null;
  let angle = 0;
  const update = () => {
    if (!on()) return;
    const x = Number(levels[0]) - Number(levels[2]);
    const y = Number(levels[1]) - Number(levels[3]);
    if (x === 0 && y === 0) return;
    const now = (Math.atan2(y, x) * 180) / Math.PI;
    if (electrical !== null) {
      const turn = ((now - electrical + 540) % 360) - 180;
      // Exactly half a turn away: the rotor is not pulled either way.
      if (Math.abs(turn) > 179) return;
      angle += turn / 512;
    }
    electrical = now;
  };
  levels.forEach((_, i) => {
    const read = c.onLevel(`IN${i + 1}`, (high) => {
      levels[i] = high;
      update();
    });
    levels[i] = read();
  });
  return {
    state: () => ({
      angle: Math.round((((angle % 360) + 360) % 360) * 10) / 10,
      coils: levels.map(Number),
    }),
  };
}

// ── Chips ───────────────────────────────────────────────────────────────────

function shiftRegister(c: Ctx): Device {
  const outputs = Array.from({ length: 8 }, (_, i) => c.driver(`Q${i}`));
  const serialOut = c.driver('Q7S');
  let shift = 0;
  let latched = 0;
  const on = c.power('VCC', 'GND', () => update());
  const data = c.onLevel('DS', () => {});
  const oe = c.onLevel('OE', () => update());
  const update = () => {
    const high = c.v('VCC');
    const low = c.v('GND');
    outputs.forEach((d, i) => {
      if (on() && !oe()) c.drive(d, (latched >> i) & 1 ? high : low, 50);
      else c.release(d);
    });
    if (on()) c.drive(serialOut, (shift >> 7) & 1 ? high : low, 50);
    else c.release(serialOut);
  };
  const clear = c.connected('MR')
    ? c.onLevel('MR', (high) => {
        if (!high) shift = 0;
        update();
      })
    : () => true;
  c.onLevel('SHCP', (high) => {
    if (!high || !on() || !clear()) return;
    shift = ((shift << 1) | Number(data())) & 255;
    update();
  });
  c.onLevel('STCP', (high) => {
    if (!high || !on()) return;
    latched = shift;
    update();
  });
  update();
  return {};
}

// ── Clock ───────────────────────────────────────────────────────────────────

const toBcd = (n: number) => ((Math.floor(n / 10) % 10) << 4) | (n % 10);
const fromBcd = (b: number) => (b >> 4) * 10 + (b & 15);

/** DS1307 or DS3231 clock. It starts at the computer's own time. */
function clock(c: Ctx): Device {
  const better = c.props.chip === 'ds3231';
  const local = new Date(num(c.props.start, Date.now()));
  // Local wall-clock time, kept as if it were UTC so no time zone gets in.
  let base = Date.UTC(
    local.getFullYear(),
    local.getMonth(),
    local.getDate(),
    local.getHours(),
    local.getMinutes(),
    local.getSeconds(),
  );
  let since = c.now();
  let stopped = false;
  /** The day of the week counts by itself; a sketch may number it freely. */
  let dayShift = 0;
  const regs = new Uint8Array(better ? 0x13 : 0x40);
  if (better) {
    regs[0x0e] = 0x1c;
    regs[0x11] = 25;
  } else regs[7] = 3;
  let twelve = false;

  const time = () =>
    new Date(base + (stopped ? 0 : Math.floor((c.now() - since) / (1000 * MS)) * 1000));
  const show = () => {
    const t = time();
    regs[0] = toBcd(t.getUTCSeconds()) | (stopped && !better ? 0x80 : 0);
    regs[1] = toBcd(t.getUTCMinutes());
    const h = t.getUTCHours();
    regs[2] = twelve ? 0x40 | (h >= 12 ? 0x20 : 0) | toBcd(h % 12 || 12) : toBcd(h);
    regs[3] = ((t.getUTCDay() + dayShift) % 7) + 1;
    regs[4] = toBcd(t.getUTCDate());
    regs[5] = toBcd(t.getUTCMonth() + 1);
    regs[6] = toBcd(t.getUTCFullYear() % 100);
  };
  const keep = () => {
    const hour = regs[2]!;
    twelve = (hour & 0x40) > 0;
    const h = twelve ? (fromBcd(hour & 31) % 12) + (hour & 0x20 ? 12 : 0) : fromBcd(hour & 63);
    stopped = !better && (regs[0]! & 0x80) > 0;
    base = Date.UTC(
      2000 + fromBcd(regs[6]!),
      Math.max(0, fromBcd(regs[5]! & 31) - 1),
      Math.max(1, fromBcd(regs[4]! & 63)),
      h,
      fromBcd(regs[1]! & 127),
      fromBcd(regs[0]! & 127),
    );
    since = c.now();
    dayShift = ((((regs[3]! & 7) - 1 - new Date(base).getUTCDay()) % 7) + 7) % 7;
  };

  // ── Square wave output ──
  const out = c.driver('SQW');
  let turn = 0;
  const wave = () => {
    const mine = ++turn;
    const control = regs[better ? 0x0e : 7]!;
    const running = better ? !(control & 4) : (control & 0x10) > 0;
    if (!on() || !running) {
      if (on() && !better && !(control & 0x80)) c.drive(out, c.v('GND'), 50);
      else c.release(out);
      return;
    }
    const speeds = better ? [1, 1024, 4096, 8192] : [1, 4096, 8192, 32768];
    const half = Math.round(8e6 / speeds[better ? (control >> 3) & 3 : control & 3]!);
    let low = false;
    const flip = () => {
      if (mine !== turn) return;
      low = !low;
      // It can only pull down; the wire needs a pull-up resistor.
      if (low) c.drive(out, c.v('GND'), 50);
      else c.release(out);
      c.after(half, flip);
    };
    flip();
  };

  const on = c.power('5V', 'GND', () => wave());
  let pointer = 0;
  let first = false;
  let changed = false;
  let waveChanged = false;
  const next = () => (pointer = (pointer + 1) % regs.length);
  c.i2c('SDA', 'SCL', {
    address: 0x68,
    begin(write) {
      first = write;
      show();
      return on();
    },
    write(value) {
      if (first) pointer = value % regs.length;
      else {
        if (!better || pointer < 0x11) regs[pointer] = value;
        if (pointer < 7) changed = true;
        if (pointer === (better ? 0x0e : 7)) waveChanged = true;
        next();
      }
      first = false;
      return true;
    },
    read() {
      const value = regs[pointer]!;
      next();
      return value;
    },
    end() {
      if (changed) keep();
      if (waveChanged) wave();
      changed = waveChanged = false;
    },
  });
  return {
    state() {
      const t = time();
      const two = (n: number) => String(n).padStart(2, '0');
      return {
        text: on()
          ? `${two(t.getUTCHours())}:${two(t.getUTCMinutes())}:${two(t.getUTCSeconds())}  ${two(t.getUTCDate())}/${two(t.getUTCMonth() + 1)}/${t.getUTCFullYear()}`
          : '',
      };
    },
  };
}

// ── SD card ─────────────────────────────────────────────────────────────────

function sdCard(c: Ctx): Device {
  const name = String(c.props.file ?? '').trim();
  const disk = new Disk(name ? [{ name, text: String(c.props.text ?? '') }] : []);
  const card = new SdCard(disk);
  // Like the real module: with CS not connected the card is not chosen.
  c.resistor('CS', 'VCC', 47_000);
  const out = c.driver('DO');
  const data = c.onLevel('DI', () => {});
  let bits = 0;
  let count = 0;
  let sending = 0xff;
  let used = false;
  const put = (bit: number) => {
    if (on()) c.drive(out, bit ? c.v('VCC') : c.v('GND'), 50);
  };
  const on = c.power('VCC', 'GND', (up) => {
    if (!up) {
      card.reset();
      c.release(out);
    }
  });
  const selected = c.onLevel('CS', (high) => {
    bits = count = 0;
    if (high) {
      card.deselect();
      c.release(out);
    } else {
      sending = card.next();
      put(sending >> 7);
    }
  });
  // Bits are read when SCK rises and changed when it falls (SPI mode 0).
  c.onLevel('SCK', (high) => {
    if (selected() || !on()) return;
    if (high) {
      bits = ((bits << 1) | Number(data())) & 255;
      if (++count === 8) {
        used = true;
        card.receive(bits);
      }
    } else {
      if (count === 8) {
        count = 0;
        sending = card.next();
      }
      put((sending >> (7 - count)) & 1);
    }
  });
  c.after(5000 * MS, () => {
    if (!on() || used) return;
    c.warn({
      key: 'silent',
      level: 'info',
      message:
        'The SD card has not been used yet. If your code should use it, check the wires. Uno and Nano: DI to 11, DO to 12, SCK to 13. Mega: DI to 51, DO to 50, SCK to 52. CS goes to the pin in your code.',
    });
  });
  let seen = -1;
  let files = '';
  return {
    state() {
      if (disk.version !== seen) {
        seen = disk.version;
        files = JSON.stringify(disk.files());
      }
      return { files };
    },
  };
}

// ── Logic gates ─────────────────────────────────────────────────────────────

type Gate = (a: boolean, b: boolean) => boolean;
const TWO_INPUT = ['1A 1B 1Y', '2A 2B 2Y', '3A 3B 3Y', '4A 4B 4Y'];
const ONE_INPUT = [1, 2, 3, 4, 5, 6].map((n) => `${n}A ${n}Y`);

const gates =
  (logic: Gate, groups = TWO_INPUT) =>
  (c: Ctx): Device => {
    const updates = groups.map((group) => {
      const pins = group.split(' ');
      const y = pins.at(-1)!;
      const inputs = pins.slice(0, -1);
      const out = c.driver(y);
      let waiting = false;
      const update = () => {
        waiting = false;
        if (!on()) return c.release(out);
        c.drive(out, logic(levels[0]!(), levels[1]?.() ?? false) ? c.v('VCC') : c.v('GND'), 50);
      };
      // A gate takes a moment to answer; that also lets gates be wired in a loop.
      const later = () => {
        if (waiting) return;
        waiting = true;
        c.after(4, update);
      };
      const levels = inputs.map((pin) => c.onLevel(pin, later));
      c.after(500 * MS, () => {
        const open = inputs.filter((pin) => !c.connected(pin));
        if (!c.connected(y) || open.length === 0) return;
        c.warn({
          key: `open${y}`,
          level: 'info',
          message: `${open.join(' and ')} ${open.length > 1 ? 'are' : 'is'} not connected. A real chip would read random values there: connect it to 5V or GND.`,
        });
      });
      return later;
    });
    const on = c.power('VCC', 'GND', () => updates.forEach((fn) => fn()));
    c.after(1, () => updates.forEach((fn) => fn()));
    return {};
  };

// ── Screens ─────────────────────────────────────────────────────────────────

/** The HD44780 controller inside every character LCD. */
class Hd44780 {
  readonly ram = new Uint8Array(128).fill(32);
  readonly cg = new Uint8Array(64);
  private address = 0;
  private toCg = false;
  private step = 1;
  private autoShift = false;
  private shift = 0;
  private fourBit = false;
  private high: number | null = null;
  on = false;
  cursor = false;
  blink = false;
  private readonly cols: number;
  private readonly rows: number;
  constructor(cols: number, rows: number) {
    this.cols = cols;
    this.rows = rows;
  }

  /** One pulse on E, with whatever is on the data pins (D7 = bit 7). */
  strobe(rs: boolean, data: number) {
    if (!this.fourBit) return this.accept(rs, data);
    if (this.high === null) {
      this.high = data & 0xf0;
      return;
    }
    const value = this.high | (data >> 4);
    this.high = null;
    this.accept(rs, value);
  }

  private accept(rs: boolean, value: number) {
    if (rs) {
      if (this.toCg) {
        this.cg[this.address & 63] = value & 31;
        this.address = (this.address + this.step) & 63;
      } else {
        this.ram[this.address] = value;
        this.move(this.step);
        if (this.autoShift) this.shift = (this.shift + this.step + 40) % 40;
      }
    } else if (value & 0x80) {
      this.toCg = false;
      this.address = value & 127;
    } else if (value & 0x40) {
      this.toCg = true;
      this.address = value & 63;
    } else if (value & 0x20) {
      this.fourBit = !(value & 0x10);
      this.high = null;
    } else if (value & 0x10) {
      const by = value & 4 ? 1 : -1;
      if (value & 8) this.shift = (this.shift - by + 40) % 40;
      else this.move(by);
    } else if (value & 8) {
      this.on = !!(value & 4);
      this.cursor = !!(value & 2);
      this.blink = !!(value & 1);
    } else if (value & 4) {
      this.step = value & 2 ? 1 : -1;
      this.autoShift = !!(value & 1);
    } else if (value) {
      if (value === 1) {
        this.ram.fill(32);
        this.step = 1;
      }
      this.toCg = false;
      this.address = 0;
      this.shift = 0;
    }
  }

  /** Two lines of 40, at addresses 0–39 and 64–103. */
  private move(by: number) {
    let a = this.address + by;
    if (a === 40) a = 64;
    else if (a === 104 || a === 128) a = 0;
    else if (a === 63) a = 39;
    else if (a < 0) a = 103;
    this.address = a;
  }

  private cell(row: number, col: number) {
    const line = row % 2 === 0 ? 0 : 64;
    const offset = row > 1 ? this.cols : 0;
    return line + ((offset + col + this.shift) % 40);
  }

  state(): PartState {
    const chars = new Uint8Array(this.cols * this.rows).fill(32);
    let cursorX = -1;
    let cursorY = -1;
    if (this.on) {
      for (let r = 0; r < this.rows; r++) {
        for (let col = 0; col < this.cols; col++) {
          const at = this.cell(r, col);
          chars[r * this.cols + col] = this.ram[at]!;
          if (at === this.address && !this.toCg) [cursorX, cursorY] = [col, r];
        }
      }
    }
    const seen = this.on && cursorX >= 0;
    return {
      chars,
      cg: this.cg.slice(),
      cursor: seen && this.cursor,
      blink: seen && this.blink,
      cursorX,
      cursorY,
    };
  }
}

const lcdParallel =
  (cols: number, rows: number) =>
  (c: Ctx): Device => {
    let chip = new Hd44780(cols, rows);
    const on = c.power('VDD', 'VSS', (ok) => {
      if (!ok) chip = new Hd44780(cols, rows);
    });
    const rs = c.onLevel('RS', () => {});
    const rw = c.onLevel('RW', () => {});
    const data = Array.from({ length: 8 }, (_, i) => c.onLevel(`D${i}`, () => {}));
    c.onLevel('E', (high) => {
      if (high || !on() || rw()) return;
      chip.strobe(
        rs(),
        data.reduce((sum, read, i) => sum | (Number(read()) << i), 0),
      );
    });
    return {
      state() {
        // V0 sets the contrast: near 5 V the characters fade out completely.
        const visible = on() && c.v('V0') - c.v('VSS') < 2;
        if (on() && !visible) {
          c.warn({
            key: 'contrast',
            level: 'info',
            message:
              'The LCD contrast pin (V0) is too high, so the text is invisible. Connect V0 to GND or turn its potentiometer.',
          });
        }
        const state = chip.state();
        if (!visible) (state.chars as Uint8Array).fill(32);
        return { ...state, backlight: c.v('A') - c.v('K') > 2.5 };
      },
    };
  };

const parseAddress = (value: PropValue | undefined, fallback: number) => {
  const n = Number(value);
  return Number.isInteger(n) && n > 0 && n < 128 ? n : fallback;
};

const lcdI2c =
  (cols: number, rows: number) =>
  (c: Ctx): Device => {
    let chip = new Hd44780(cols, rows);
    let port = 0;
    const on = c.power('VCC', 'GND', (ok) => {
      if (!ok) {
        chip = new Hd44780(cols, rows);
        port = 0;
      }
    });
    c.i2c('SDA', 'SCL', {
      address: parseAddress(c.props.address, 0x27),
      begin: () => on(),
      // The backpack's 8 pins: RS, RW, E, backlight, D4–D7.
      write(value) {
        if (port & 4 && !(value & 4) && !(port & 2)) chip.strobe(!!(port & 1), port & 0xf0);
        port = value;
        return true;
      },
      read: () => port,
      end() {},
    });
    return { state: () => ({ ...chip.state(), backlight: on() && !!(port & 8) }) };
  };

/** SSD1306 128×64 OLED over I2C. */
function oled(c: Ctx): Device {
  const ram = new Uint8Array(1024);
  let mode = 2;
  let [colStart, colEnd, pageStart, pageEnd] = [0, 127, 0, 7];
  let col = 0;
  let page = 0;
  let lit = false;
  let invert = false;
  let allOn = false;
  let startLine = 0;
  let flipX = true;
  let flipY = true;
  let command: number[] = [];
  let control = -1;
  const on = c.power('VCC', 'GND', (ok) => {
    if (!ok) lit = false;
  });

  const ARGS: Record<number, number> = {
    0x20: 1, 0x21: 2, 0x22: 2, 0x81: 1, 0xa8: 1, 0xd3: 1, 0xd5: 1, 0xd9: 1, 0xda: 1, 0xdb: 1, 0x8d: 1,
    0x26: 6, 0x27: 6, 0x29: 5, 0x2a: 5, 0xa3: 2,
  }; // prettier-ignore

  const run = ([op = 0, a = 0, b = 0]: number[]) => {
    if (op < 0x10) col = (col & 0xf0) | op;
    else if (op < 0x20) col = (col & 0x0f) | ((op & 7) << 4);
    else if (op === 0x20) mode = a & 3;
    else if (op === 0x21) [colStart, colEnd, col] = [a & 127, b & 127, a & 127];
    else if (op === 0x22) [pageStart, pageEnd, page] = [a & 7, b & 7, a & 7];
    else if (op >= 0x40 && op < 0x80) startLine = op & 63;
    else if (op === 0xa0 || op === 0xa1) flipX = op === 0xa1;
    else if (op === 0xa4 || op === 0xa5) allOn = op === 0xa5;
    else if (op === 0xa6 || op === 0xa7) invert = op === 0xa7;
    else if (op === 0xae || op === 0xaf) lit = op === 0xaf;
    else if (op >= 0xb0 && op < 0xb8) page = op & 7;
    else if (op === 0xc0 || op === 0xc8) flipY = op === 0xc8;
  };

  const store = (value: number) => {
    ram[page * 128 + col] = value;
    if (mode === 1) {
      page = page === pageEnd ? pageStart : (page + 1) & 7;
      if (page === pageStart) col = col === colEnd ? colStart : (col + 1) & 127;
    } else if (mode === 0) {
      const last = col === colEnd;
      col = last ? colStart : (col + 1) & 127;
      if (last) page = page === pageEnd ? pageStart : (page + 1) & 7;
    } else col = (col + 1) & 127;
  };

  c.i2c('SDA', 'SCL', {
    address: parseAddress(c.props.address, 0x3c),
    begin() {
      control = -1;
      return on();
    },
    write(value) {
      if (control < 0) control = value;
      else {
        if (control & 0x40) store(value);
        else {
          command.push(value);
          if (command.length > (ARGS[command[0]!] ?? 0)) {
            run(command);
            command = [];
          }
        }
        // Bit 7: only one byte follows, then another control byte.
        if (control & 0x80) control = -1;
      }
      return true;
    },
    read: () => (lit ? 0 : 0x40),
    end() {},
  });

  return {
    state() {
      const show = lit && on();
      const pixels = new Uint8Array(1024);
      if (show) {
        if (allOn) pixels.fill(255);
        else if (flipX && flipY && startLine === 0) pixels.set(ram);
        else {
          for (let y = 0; y < 64; y++) {
            const from = ((flipY ? y : 63 - y) + startLine) & 63;
            for (let x = 0; x < 128; x++) {
              const bit = (ram[(from >> 3) * 128 + (flipX ? x : 127 - x)]! >> (from & 7)) & 1;
              if (bit) pixels[(y >> 3) * 128 + x]! |= 1 << (y & 7);
            }
          }
        }
        if (invert) for (let i = 0; i < 1024; i++) pixels[i]! ^= 255;
      }
      return { pixels, on: show };
    },
  };
}

/** WS2812B pixels: one wire, bits told apart by how long it stays high. */
const neopixels =
  (count: (c: Ctx) => number) =>
  (c: Ctx): Device => {
    const n = count(c);
    const colours = new Uint8Array(n * 3);
    const out = c.driver('DOUT');
    let bits = 0;
    let value = 0;
    let rose = 0;
    let fell = -Infinity;
    let passing = false;
    const on = c.power('VCC', 'GND', (ok) => {
      if (!ok) colours.fill(0);
    });
    c.onLevel('DIN', (high) => {
      if (!on()) return;
      const now = c.now();
      if (high) {
        rose = now;
        if (now - fell > 50 * US) [bits, value, passing] = [0, 0, false];
        // Own pixels are full: hand the rest on, so strips can be chained.
        if (bits >= n * 24) {
          passing = true;
          c.drive(out, c.v('VCC'), 100);
        }
        return;
      }
      fell = now;
      if (passing) return c.drive(out, c.v('GND'), 100);
      if (bits >= n * 24) return;
      value = (value << 1) | (now - rose >= 9 ? 1 : 0);
      if (++bits % 8 === 0) {
        const byte = bits / 8 - 1;
        const pixel = Math.floor(byte / 3) * 3;
        // Sent as green, red, blue.
        colours[pixel + ([1, 0, 2][byte % 3] ?? 0)] = value & 255;
        value = 0;
      }
    });
    return { state: () => ({ colours: colours.slice() }) };
  };

// ── Measuring ───────────────────────────────────────────────────────────────

function multimeter(c: Ctx): Device {
  const amps = c.props.mode === 'current';
  c.resistor('+', '-', amps ? 0.05 : 10_000_000);
  const avg = new Average(c.now);
  const update = () => avg.set(c.v('+') - c.v('-'));
  c.onVoltage('+', update);
  c.onVoltage('-', update);
  c.after(0, update);
  return {
    state() {
      const v = avg.take();
      if (amps) return { text: `${((v / 0.05) * 1000).toFixed(1)} mA`.replace('-0.0', '0.0') };
      return { text: `${v.toFixed(2)} V`.replace('-0.00', '0.00') };
    },
  };
}

/** Remembers how the voltage on one channel moved. */
class Trace {
  private static readonly SIZE = 32_768;
  private readonly t = new Float64Array(Trace.SIZE);
  private readonly v = new Float32Array(Trace.SIZE);
  private n = 0;

  add(t: number, v: number) {
    const last = (this.n - 1) % Trace.SIZE;
    // Changes too small to see would only fill the memory.
    if (this.n > 0 && Math.abs(this.v[last]! - v) < 0.02) return;
    // Two changes in one instant: only the final one counts.
    if (this.n > 0 && this.t[last] === t) this.v[last] = v;
    else {
      this.t[this.n % Trace.SIZE] = t;
      this.v[this.n % Trace.SIZE] = v;
      this.n++;
    }
  }

  /** Index of the last change at or before a time. */
  private before(t: number) {
    let lo = Math.max(0, this.n - Trace.SIZE);
    let hi = this.n - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (this.t[mid % Trace.SIZE]! <= t) lo = mid;
      else hi = mid - 1;
    }
    return lo;
  }

  range(from: number, to: number) {
    let min = Infinity;
    let max = -Infinity;
    if (this.n === 0) return { min: 0, max: 0 };
    for (let i = this.before(from); i < this.n && this.t[i % Trace.SIZE]! <= to; i++) {
      const v = this.v[i % Trace.SIZE]!;
      if (v < min) min = v;
      if (v > max) max = v;
    }
    return min <= max ? { min, max } : { min: 0, max: 0 };
  }

  /** Times at which the voltage rose through the middle of its range. */
  rises(from: number, to: number) {
    const { min, max } = this.range(from, to);
    const times: number[] = [];
    if (max - min < 0.2 || this.n === 0) return times;
    const [low, high] = [min + (max - min) * 0.4, min + (max - min) * 0.6];
    let up: boolean | null = null;
    for (let i = this.before(from); i < this.n && this.t[i % Trace.SIZE]! <= to; i++) {
      const v = this.v[i % Trace.SIZE]!;
      if (v > high) {
        if (up === false) times.push(this.t[i % Trace.SIZE]!);
        up = true;
      } else if (v < low) up = false;
    }
    return times;
  }

  /** The line to draw: x from 0 to 1 and volts, one after the other. */
  line(from: number, to: number): number[] {
    if (this.n === 0) return [0, 0, 1, 0];
    const out: number[] = [];
    const point = (x: number, v: number) => out.push(Math.round(x * 1000) / 1000, round2(v));
    const span = to - from;
    let i = this.before(from);
    let v = this.v[i % Trace.SIZE]!;
    point(0, v);
    let end = i;
    while (end + 1 < this.n && this.t[(end + 1) % Trace.SIZE]! < to) end++;
    if (end - i <= 400) {
      for (i++; i <= end; i++) {
        const x = Math.max(0, (this.t[i % Trace.SIZE]! - from) / span);
        point(x, v);
        v = this.v[i % Trace.SIZE]!;
        point(x, v);
      }
    } else {
      // Too fast to show each change: fill between lowest and highest.
      let column = 0;
      let [min, max] = [v, v];
      for (i++; i <= end; i++) {
        const at = Math.floor(((this.t[i % Trace.SIZE]! - from) / span) * 200);
        v = this.v[i % Trace.SIZE]!;
        if (at !== column) {
          point(column / 200, min);
          point(column / 200, max);
          column = at;
          [min, max] = [v, v];
        }
        min = Math.min(min, v);
        max = Math.max(max, v);
      }
    }
    point(1, v);
    return out;
  }
}

function oscilloscope(c: Ctx): Device {
  const channels = ['CH1', 'CH2'].map((pin) => {
    const trace = new Trace();
    c.resistor(pin, 'GND', 1_000_000);
    const update = () => trace.add(c.now(), Math.round((c.v(pin) - c.v('GND')) * 1000) / 1000);
    c.onVoltage(pin, update);
    c.onVoltage('GND', update);
    c.after(0, update);
    return { pin, trace, used: c.connected(pin) };
  });
  c.after(500 * MS, () => {
    if (c.connected('GND') || !channels.some((ch) => ch.used)) return;
    c.warn({
      key: 'scope-gnd',
      level: 'warning',
      message:
        "Connect the oscilloscope's GND to the circuit's GND, or it has nothing to measure from.",
    });
  });
  /** Ten squares across. */
  const span = Math.max(0.05, num(c.props.time, 2)) * 10 * MS;
  return {
    state() {
      const now = c.now();
      const lead = channels.find((ch) => ch.used) ?? channels[0]!;
      // Start each picture at the same point of the wave, so it stands still.
      let from = Math.max(0, now - span);
      if (span <= 500 * MS) {
        const start = lead.trace.rises(Math.max(0, now - 3 * span), now - span * 0.9).at(-1);
        if (start !== undefined) from = Math.max(0, start - span * 0.1);
      }
      const recent = Math.max(0, now - Math.max(span, 100 * MS));
      // Slow waves need a longer look than one screen to be timed.
      const rises = lead.trace.rises(Math.max(0, now - Math.max(3 * span, 100 * MS)), now);
      const { min, max } = lead.trace.range(recent, now);
      const hz = rises.length > 1 ? ((rises.length - 1) * 16e6) / (rises.at(-1)! - rises[0]!) : 0;
      return {
        ch1: channels[0]!.used ? channels[0]!.trace.line(from, from + span) : [],
        ch2: channels[1]!.used ? channels[1]!.trace.line(from, from + span) : [],
        min: round2(min),
        max: round2(max),
        hz: hz >= 100 ? Math.round(hz) : Math.round(hz * 10) / 10,
      };
    },
  };
}

// ── Infrared ────────────────────────────────────────────────────────────────

/** The second half of the code on common 20-key kit remotes (0xFFA25D → A2). */
export const IR_KEYS: Record<string, number> = {
  power: 0xa2,
  menu: 0xe2,
  test: 0x22,
  plus: 0x02,
  back: 0xc2,
  prev: 0xe0,
  play: 0xa8,
  next: 0x90,
  '0': 0x68,
  minus: 0x98,
  c: 0xb0,
  '1': 0x30,
  '2': 0x18,
  '3': 0x7a,
  '4': 0x10,
  '5': 0x38,
  '6': 0x5a,
  '7': 0x42,
  '8': 0x4a,
  '9': 0x52,
};
const reverseByte = (b: number) => {
  let out = 0;
  for (let i = 0; i < 8; i++) out |= ((b >> i) & 1) << (7 - i);
  return out;
};

function irRemote(c: Ctx): Device {
  let held: string | null = null;
  let shown = '';
  let busy = false;
  /** Light on, off, on... for these many microseconds each. */
  const flash = (times: number[], done: () => void) => {
    let i = 0;
    const next = () => {
      c.sendLight(i < times.length && i % 2 === 0);
      if (i === times.length) return done();
      c.after(times[i++]! * US, next);
    };
    next();
  };
  const send = (key: string) => {
    const code = IR_KEYS[key];
    if (code === undefined || busy) return;
    busy = true;
    shown = `${key.toUpperCase()} = ${reverseByte(code)}`;
    const start = c.now();
    const times = [9000, 4500];
    for (const byte of [0x00, 0xff, code, code ^ 0xff]) {
      for (let bit = 7; bit >= 0; bit--) times.push(562, (byte >> bit) & 1 ? 1687 : 562);
    }
    times.push(562);
    const again = (n: number) => {
      // Holding a key sends short "still pressed" signals.
      c.after(Math.max(1, start + n * 108 * MS - c.now()), () => {
        if (held === key) return flash([9000, 2250, 562], () => again(n + 1));
        busy = false;
        if (held !== null) send(held);
      });
    };
    flash(times, () => again(1));
  };
  return {
    input(key, on) {
      if (on) {
        held = key;
        send(key);
      } else if (held === key) held = null;
    },
    state: () => ({ text: shown }),
  };
}

function irReceiver(c: Ctx): Device {
  const out = c.driver('DAT');
  let light = false;
  const on = c.power('VCC', 'GND', () => update());
  const update = () => {
    if (on()) c.drive(out, light ? c.v('GND') : c.v('VCC'), 200);
    else c.release(out);
  };
  c.onLight((l) => {
    light = l;
    update();
  });
  update();
  return { state: () => ({ active: on() && light }) };
}

export const DEVICES: Record<string, (c: Ctx) => Device> = {
  led,
  'rgb-led': rgbLed,
  '7segment': sevenSegment(['COM.1']),
  '7segment-4': sevenSegment(['DIG1', 'DIG2', 'DIG3', 'DIG4']),
  'led-bar': ledBar,
  resistor,
  capacitor,
  'capacitor-polar': polarCapacitor,
  oscilloscope,
  'ir-remote': irRemote,
  'ir-receiver': irReceiver,
  diode,
  npn,
  'battery-9v': battery(9, 1.5),
  'battery-aa': (c) => battery(1.5 * num(c.props.cells, 4), 0.2 * num(c.props.cells, 4))(c),
  'battery-coin': battery(3, 15),
  pushbutton,
  'slide-switch': slideSwitch,
  'dip-switch': dipSwitch,
  potentiometer,
  'slide-pot': potentiometer,
  photoresistor,
  keypad,
  joystick,
  'rotary-encoder': rotaryEncoder,
  'light-module': sensorModule({
    analog: { pin: 'AO', from: (v) => 1 - v / 100 },
    digital: { pin: 'DO', active: (v, c) => v < num(c.props.threshold, 50) },
    start: level,
  }),
  'gas-sensor': analogModule('AOUT', 'DOUT', true),
  'flame-sensor': sensorModule({
    analog: { pin: 'AOUT', from: (v) => 1 - v / 100 },
    digital: { pin: 'DOUT', active: overThreshold },
    start: level,
  }),
  'sound-sensor': analogModule('AOUT', 'DOUT'),
  'soil-moisture': sensorModule({
    analog: { pin: 'AO', from: (v) => 1 - (v / 100) * 0.7 },
    digital: { pin: 'DO', active: overThreshold, low: true },
    start: level,
  }),
  'water-level': sensorModule({
    analog: { pin: 'S', from: (v) => (v / 100) * 0.65 },
    start: level,
  }),
  'ir-sensor': sensorModule({
    digital: { pin: 'OUT', active: (v) => v > 0, low: true },
    start: () => 0,
  }),
  'touch-sensor': sensorModule({
    digital: { pin: 'SIG', active: (v) => v > 0 },
    start: () => 0,
  }),
  'tilt-switch': sensorModule({
    digital: { pin: 'OUT', active: (v) => v > 0 },
    start: () => 0,
  }),
  'ntc-sensor': sensorModule({
    analog: {
      pin: 'OUT',
      from: (t) => {
        const x = Math.exp(3950 * (1 / (t + 273.15) - 1 / 298.15));
        return x / (1 + x);
      },
    },
    start: (c) => num(c.props.value, 25),
  }),
  tmp36: temperatureChip((t) => 0.5 + t / 100),
  lm35: temperatureChip((t) => t / 100),
  pir,
  ultrasonic,
  dht11: dht(11),
  dht22: dht(22),
  mpu6050,
  servo,
  'dc-motor': dcMotor,
  buzzer,
  relay,
  'motor-driver': motorDriver,
  stepper,
  '74hc595': shiftRegister,
  '74hc08': gates((a, b) => a && b),
  '74hc32': gates((a, b) => a || b),
  '74hc04': gates((a) => !a, ONE_INPUT),
  '74hc00': gates((a, b) => !(a && b)),
  '74hc02': gates((a, b) => !(a || b)),
  '74hc86': gates((a, b) => a !== b),
  rtc: clock,
  'sd-card': sdCard,
  lcd1602: lcdParallel(16, 2),
  'lcd1602-i2c': lcdI2c(16, 2),
  lcd2004: lcdParallel(20, 4),
  'lcd2004-i2c': lcdI2c(20, 4),
  oled,
  neopixel: neopixels(() => 1),
  'neopixel-strip': neopixels(() => 8),
  'neopixel-ring': neopixels(() => 16),
  'neopixel-matrix': neopixels(() => 64),
  multimeter,
};
