/**
 * simulator.ts — one running circuit: the solver, the Arduino and the parts,
 * sharing one clock. No browser APIs here, so tests can run it directly.
 */
import { pinKey, type PartState, type SimInput, type SimWarning } from '../types';
import { Avr, CPU_HZ } from './avr';
import { BOARDS, isArduino } from './chips';
import { DEVICES, MS, type Ctx, type Device } from './devices';
import { Solver, type Driver } from './solver';

const PIN_OHMS = 25;
const PULLUP_OHMS = 35_000;
const PIN_MAX_AMPS = 0.04;
const SHORT_AMPS = 2;

/** A problem with the circuit that makes running it pointless. */
export class CircuitError extends Error {}

export class Simulator {
  private readonly solver: Solver;
  readonly avr: Avr | null = null;
  private readonly devices = new Map<string, Device>();
  private readonly previous = new Map<string, PartState>();
  private readonly listeners: ((v: number) => void)[][];
  private readonly warned = new Set<string>();
  private queue: { at: number; fn: () => void }[] = [];
  private clock = 0;
  private frameAt = 0;
  private boardId = '';
  private txBytes = 0;
  private rxBytes = 0;
  private led13 = 0;
  private led13On = false;
  private led13At = 0;

  onSerial: (byte: number) => void = () => {};
  onWarning: (w: SimWarning) => void = () => {};

  constructor(input: SimInput) {
    const { nets, parts } = input;
    const nodeCount = Math.max(-1, ...Object.values(nets)) + 1;
    const pinsOnNet = new Uint16Array(nodeCount);
    for (const n of Object.values(nets)) pinsOnNet[n]!++;
    this.listeners = Array.from({ length: nodeCount }, () => []);
    const solver = new Solver(nodeCount);
    this.solver = solver;
    solver.onChange = (node) => {
      const list = this.listeners[node]!;
      const v = solver.voltage[node]!;
      for (let i = 0; i < list.length; i++) list[i]!(v);
    };

    // ── Power rails ──
    const board = parts.find((p) => isArduino(p.type));
    const chip = BOARDS[board?.type ?? 'uno']!;
    const { pins, sda: SDA, scl: SCL } = chip.chip;
    const net = (part: string, pin: string) => nets[pinKey(part, pin)];
    if (board) {
      this.boardId = board.id;
      const rails: [string, number][] = [
        ['GND.1', 0],
        ['5V', 5],
        ['3.3V', 3.3],
      ];
      for (const [pin, volts] of rails) {
        const node = net(board.id, pin);
        if (node === undefined) continue;
        if (solver.isFixed(node)) {
          throw new CircuitError(
            pin === '5V'
              ? 'Short circuit! 5V is connected straight to GND. Remove that wire before starting.'
              : 'Short circuit! The 3.3V pin is connected straight to GND or 5V. Remove that wire before starting.',
          );
        }
        solver.fix(node, volts);
      }
      // On USB power, VIN sits a little below 5 V.
      const [usb, vin] = [net(board.id, '5V'), net(board.id, 'VIN')];
      if (usb !== undefined && vin !== undefined && usb !== vin) solver.addDiode(usb, vin, 0.4, 1);
    } else {
      // Something has to be 0 V: use the first battery's minus side.
      const cell = parts.find((p) => p.type.startsWith('battery'));
      const node = cell && net(cell.id, '-');
      if (node !== undefined) solver.fix(node, 0);
    }

    solver.now = () => this.now() / CPU_HZ;
    solver.schedule = (at, fn) => this.after(Math.max(1, at * CPU_HZ - this.now()), fn);

    // ── Overload checks ──
    const nameOf = new Map<Driver, string>();
    solver.onShort = () =>
      this.warn({
        key: 'short',
        level: 'danger',
        message:
          'Short circuit! Power is flowing straight from + to − with nothing in between. On a real circuit this gets very hot.',
      });
    solver.onSolved = (drivers, batteries) => {
      for (const d of drivers) {
        const pin = nameOf.get(d);
        if (pin === undefined || d.g === 0) continue;
        const amps = Math.abs(d.v - solver.voltage[d.node]!) * d.g;
        if (amps > PIN_MAX_AMPS) {
          this.warn({
            key: `pin${pin}`,
            level: 'warning',
            part: this.boardId,
            message: `Pin ${pin} is carrying ${Math.round(amps * 1000)} mA. An Arduino pin can only handle 40 mA. Add a resistor, or use a transistor or driver for motors.`,
          });
        }
      }
      for (const b of batteries) {
        const amps = Math.abs(b.v - solver.voltage[b.plus]! + solver.voltage[b.minus]!) * b.g;
        if (amps > SHORT_AMPS) solver.onShort();
      }
    };

    // ── Arduino pins ──
    let pinDrivers: (Driver | null)[] = [];
    if (board && input.hex) {
      const avr = new Avr(input.hex, chip.chip);
      this.avr = avr;
      pinDrivers = pins.map(([name, at]) => {
        const node = net(board.id, name);
        if (node === undefined || !at) return null;
        const d = solver.addDriver(node);
        nameOf.set(d, name);
        return d;
      });
    }

    // ── Parts ──
    const contacts = new Map<number, number>();
    const elements = new Map<number, number>();
    const count = (map: Map<number, number>, node: number) =>
      map.set(node, (map.get(node) ?? 0) + 1);
    const later: (() => void)[] = [];
    for (const part of parts) {
      const make = DEVICES[part.type];
      if (!make) continue;
      const node = (pin: string) => {
        const n = net(part.id, pin);
        if (n === undefined) throw new Error(`${part.type} has no pin ${pin}`);
        return n;
      };
      /** The classic breadboard mistake: both legs in one column. */
      const sameStrip = (a: string, b: string) => {
        if (node(a) !== node(b)) return;
        ctx.warn({
          key: 'bypassed',
          level: 'warning',
          message:
            'Both legs of this part are joined together, so it does nothing. Put them in different breadboard columns, or turn the part.',
        });
      };
      const ctx: Ctx = {
        props: part.props,
        v: (pin) => solver.voltage[node(pin)]!,
        connected: (pin) => pinsOnNet[node(pin)]! > 1,
        resistor: (a, b, ohms) => {
          sameStrip(a, b);
          count(elements, node(a));
          count(elements, node(b));
          return solver.addResistor(node(a), node(b), ohms);
        },
        contact: (a, b) => {
          sameStrip(a, b);
          count(contacts, node(a));
          count(contacts, node(b));
          return solver.addResistor(node(a), node(b), 1e10);
        },
        setOhms: (r, ohms) => solver.setResistance(r, ohms),
        diode: (a, k, vf, ohms) => {
          sameStrip(a, k);
          count(elements, node(a));
          count(elements, node(k));
          return solver.addDiode(node(a), node(k), vf, ohms);
        },
        link: (d, r, ohms) => solver.link(d, r, ohms),
        current: (d) => solver.diodeCurrent(d),
        capacitor: (a, b, farads) => {
          sameStrip(a, b);
          count(elements, node(a));
          count(elements, node(b));
          return solver.addCapacitor(node(a), node(b), farads);
        },
        sendLight: (on) => {
          for (const fn of this.lightListeners) fn(on);
        },
        onLight: (fn) => void this.lightListeners.push(fn),
        battery: (plus, minus, volts, ohms) => {
          if (node(plus) === node(minus)) {
            throw new CircuitError(
              'Short circuit! The + and − of a battery are joined together. Remove that wire before starting.',
            );
          }
          solver.addBattery(node(plus), node(minus), volts, ohms);
        },
        driver: (pin) => {
          count(elements, node(pin));
          return solver.addDriver(node(pin));
        },
        drive: (d, volts, ohms = 50) => solver.drive(d, volts, ohms),
        release: (d) => solver.drive(d, 0, Infinity),
        onVoltage: (pin, fn) => void this.listeners[node(pin)]!.push(fn),
        onLevel: (pin, fn) => {
          const n = node(pin);
          let high = solver.voltage[n]! > 2;
          this.listeners[n]!.push((v) => {
            const next = v > 2.6 ? true : v < 1.5 ? false : high;
            if (next === high) return;
            high = next;
            fn(high);
          });
          return () => high;
        },
        power: (vcc, gnd, fn) => {
          const read = () => solver.voltage[node(vcc)]! - solver.voltage[node(gnd)]! > 2.7;
          let on = read();
          const check = () => {
            const next = read() && pinsOnNet[node(gnd)]! > 1;
            if (next === on) return;
            on = next;
            fn?.(on);
          };
          this.listeners[node(vcc)]!.push(check);
          this.listeners[node(gnd)]!.push(check);
          later.push(check);
          this.after(500 * MS, () => {
            const volts = solver.voltage[node(vcc)]! - solver.voltage[node(gnd)]!;
            if (volts < -2) {
              ctx.warn({
                key: 'backwards',
                level: 'danger',
                message: `Power is connected backwards! Swap the wires on ${vcc} and ${gnd}.`,
              });
            } else if (!on) {
              ctx.warn({
                key: 'unpowered',
                level: 'warning',
                message: `This part has no power, so it will not work. Connect ${vcc} to ${vcc === '12V' ? 'a battery +' : '5V'} and ${gnd} to GND.`,
              });
            }
          });
          return () => on;
        },
        now: () => this.now(),
        after: (cycles, fn) => this.after(cycles, fn),
        i2c: (sda, scl, device) => {
          count(elements, node(sda));
          count(elements, node(scl));
          if (!board || !this.avr) return;
          const [data, clock] = [net(board.id, SDA), net(board.id, SCL)];
          if (node(sda) === data && node(scl) === clock) this.avr.i2c.push(device);
          else {
            this.after(500 * MS, () =>
              ctx.warn({
                key: 'i2c',
                level: 'warning',
                message:
                  node(sda) === clock && node(scl) === data
                    ? `SDA and SCL are swapped. Connect SDA to ${SDA} and SCL to ${SCL}.`
                    : `This part talks over I2C. Connect SDA to ${SDA} and SCL to ${SCL}.`,
              }),
            );
          }
        },
        warn: (w) => this.warn({ ...w, key: `${part.id}:${w.key}`, part: part.id }),
      };
      this.devices.set(part.id, make(ctx));
    }

    solver.build();
    for (const fn of later) fn();

    // ── Start the Arduino ──
    const avr = this.avr;
    if (board && avr) {
      pins.forEach(([name, at], i) => {
        const node = net(board.id, name);
        if (node === undefined || !at) return;
        let high = solver.voltage[node]! > 2.5;
        this.listeners[node]!.push((v) => {
          const next = v > 3 ? true : v < 1.5 ? false : high;
          if (next === high) return;
          high = next;
          avr.setInput(i, high);
        });
      });
      const syncInputs = () =>
        pins.forEach(([name], i) => {
          const node = net(board.id, name);
          if (node !== undefined) avr.setInput(i, solver.voltage[node]! > 2.5);
        });

      const floating = new Set<number>();
      avr.onPin = (pin, drive) => {
        const d = pinDrivers[pin];
        if (pin === 13) this.setLed13(drive === 'high');
        if (!d) return;
        if (drive === 'high') solver.drive(d, 5, PIN_OHMS);
        else if (drive === 'low') solver.drive(d, 0, PIN_OHMS);
        else if (drive === 'pullup') solver.drive(d, 5, PULLUP_OHMS);
        else solver.drive(d, 0, Infinity);
        if (drive === 'float') floating.add(pin);
        else floating.delete(pin);
      };
      this.after(1000 * MS, () => {
        for (const pin of floating) {
          const node = net(board.id, pins[pin]![0]);
          if (node === undefined || solver.isFixed(node)) continue;
          if (contacts.has(node) && !elements.has(node)) {
            this.warn({
              key: `float${pin}`,
              level: 'info',
              part: board.id,
              message: `Pin ${pins[pin]![0]} is not held at 0 or 1 while the button is open, so a real Arduino would read random values. Use INPUT_PULLUP, or add a 10 kΩ resistor to GND.`,
            });
          }
        }
      });

      avr.readAnalog = (channel) => {
        const node = net(board.id, `A${channel}`);
        if (node === undefined) return 0;
        // An unconnected pin picks up noise; sketches use that for randomSeed().
        if (pinsOnNet[node]! <= 1 && solver.voltage[node]! < 1) {
          return 1 + Math.random();
        }
        solver.settleNode(node);
        return solver.voltage[node]!;
      };
      avr.onSerial = (byte) => {
        this.txBytes++;
        this.onSerial(byte);
        pass(0, byte);
      };
      const driverOf = (name: string) => pinDrivers[pins.findIndex((p) => p[0] === name)] ?? null;
      const spi = { mosi: driverOf(chip.chip.mosi), sck: driverOf(chip.chip.sck) };
      avr.spiByte = (value, lsbFirst, mode) =>
        this.spiByte(spi, net(board.id, chip.chip.miso), value, lsbFirst, mode);

      // Serial ports wired to each other (Serial1 to Serial2, or TX to its own RX).
      const { serials } = chip.chip;
      const pass = (from: number, byte: number) => {
        const node = net(board.id, serials[from]!.tx);
        serials.forEach((to, i) => {
          if (node !== undefined && net(board.id, to.rx) === node) avr.receive(i, byte);
        });
      };
      avr.onOtherSerial = pass;

      const reset = net(board.id, 'RESET');
      if (reset !== undefined && pinsOnNet[reset]! > 1) {
        const pull = solver.addLateDriver(reset);
        solver.drive(pull, 5, 10_000);
        let high = true;
        this.listeners[reset]!.push((v) => {
          const next = v > 3 ? true : v < 1.5 ? false : high;
          if (next === high) return;
          high = next;
          // Not while the chip is in the middle of an instruction.
          if (!high) this.after(1, () => this.reset());
        });
      }
      avr.reset();
      syncInputs();
      this.afterReset = syncInputs;
    }
    solver.solveAll();
    solver.checkFixed();
  }

  /** Infrared receivers, told when a remote's light goes on and off. */
  private readonly lightListeners: ((on: boolean) => void)[] = [];
  private afterReset: () => void = () => {};

  reset() {
    if (!this.avr) return;
    this.avr.reset();
    this.afterReset();
  }

  now() {
    return this.avr?.cpu ? this.avr.cpu.cycles : this.clock;
  }

  after(cycles: number, fn: () => void) {
    const at = this.now() + cycles;
    let i = this.queue.length;
    while (i > 0 && this.queue[i - 1]!.at > at) i--;
    this.queue.splice(i, 0, { at, fn });
    if (this.avr && at < this.avr.limit) this.avr.limit = at;
  }

  /** Run up to a point in time, doing scheduled events exactly when due. */
  advance(to: number) {
    for (;;) {
      const next = this.queue[0];
      if (next && next.at <= this.now()) {
        this.queue.shift();
        next.fn();
        continue;
      }
      if (this.now() >= to) return;
      const stop = Math.min(to, next?.at ?? Infinity);
      if (this.avr) this.avr.run(stop);
      else this.clock = stop;
    }
  }

  input(part: string, name: string, value: number | string | boolean) {
    if (part === this.boardId && name === 'reset') {
      if (value) this.reset();
      return;
    }
    this.devices.get(part)?.input?.(name, value);
  }

  sendSerial(text: string) {
    this.rxBytes += text.length;
    this.avr?.sendSerial(text);
  }

  private setLed13(on: boolean) {
    const now = this.now();
    if (this.led13On) this.led13 += now - this.led13At;
    this.led13At = now;
    this.led13On = on;
  }

  /** The states that changed since the last call. */
  frame(): Record<string, PartState> {
    const now = this.now();
    const dt = now - this.frameAt;
    this.frameAt = now;
    this.avr?.poll();
    const out: Record<string, PartState> = {};
    const add = (id: string, state: PartState) => {
      const before = this.previous.get(id);
      if (before && sameState(before, state)) return;
      this.previous.set(id, state);
      out[id] = state;
    };
    for (const [id, device] of this.devices) if (device.state) add(id, device.state(dt));
    if (this.boardId) {
      this.setLed13(this.led13On);
      add(this.boardId, {
        led13: this.avr !== null && dt > 0 && this.led13 / dt > 0.04,
        tx: this.txBytes > 0,
        rx: this.rxBytes > 0,
      });
      this.led13 = this.txBytes = this.rxBytes = 0;
    }
    return out;
  }

  /** Voltage on a net, for the hover read-out. */
  volts(net: number): number | undefined {
    return this.solver.voltage[net];
  }

  get timeMs() {
    return (this.now() / CPU_HZ) * 1000;
  }

  private warn(w: SimWarning) {
    if (this.warned.has(w.key)) return;
    this.warned.add(w.key);
    if (this.early) this.early.push(w);
    else this.onWarning(w);
  }

  /** Warnings found while building, before anyone could listen. */
  private early: SimWarning[] | null = [];
  replayWarnings() {
    const list = this.early ?? [];
    this.early = null;
    for (const w of list) this.onWarning(w);
  }

  /** SPI hardware bypasses the port registers, so move the pins ourselves. */
  private spiByte(
    { mosi, sck }: { mosi: Driver | null; sck: Driver | null },
    miso: number | undefined,
    value: number,
    lsbFirst: boolean,
    mode: number,
  ): number {
    if (!mosi || !sck) return 0xff;
    const idle = mode >= 2 ? 5 : 0;
    const lateData = mode % 2 === 1;
    let read = 0;
    for (let i = 0; i < 8; i++) {
      const bit = lsbFirst ? i : 7 - i;
      const level = (value >> bit) & 1 ? 5 : 0;
      if (lateData) this.solver.drive(sck, 5 - idle, PIN_OHMS);
      this.solver.drive(mosi, level, PIN_OHMS);
      this.solver.drive(sck, lateData ? idle : 5 - idle, PIN_OHMS);
      if (miso !== undefined && this.solver.voltage[miso]! > 2.5) read |= 1 << bit;
      if (!lateData) this.solver.drive(sck, idle, PIN_OHMS);
    }
    return read;
  }
}

function sameState(a: PartState, b: PartState): boolean {
  for (const key in b) {
    const x = a[key];
    const y = b[key];
    if (typeof y === 'object' && typeof x === 'object') {
      if (x.length !== y.length) return false;
      for (let i = 0; i < y.length; i++) if (x[i] !== y[i]) return false;
    } else if (x !== y) return false;
  }
  return true;
}
