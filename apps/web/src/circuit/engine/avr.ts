/**
 * avr.ts — the Arduino's chip, from the avr8js library (MIT), with its pins
 * connected to the circuit. chips.ts describes each chip.
 */
import {
  ADCMuxInputType,
  AVRADC,
  AVRClock,
  AVREEPROM,
  AVRIOPort,
  AVRSPI,
  AVRTWI,
  AVRTimer,
  AVRUSART,
  AVRWatchdog,
  CPU,
  EEPROMMemoryBackend,
  PinState,
  type TWIEventHandler,
} from 'avr8js';
import type { Chip } from './chips';
import { FastCore } from './fastcore';

export const CPU_HZ = 16_000_000;

/** Reads Intel HEX, the file format arduino-cli produces. */
export function parseHex(hex: string, size: number): Uint8Array {
  const out = new Uint8Array(size).fill(0xff);
  let records = 0;
  /** Added to every address: programs above 64 KB move it along. */
  let base = 0;
  for (const raw of hex.split('\n')) {
    const line = raw.trim();
    if (!line.startsWith(':')) continue;
    const bytes =
      line
        .slice(1)
        .match(/../g)
        ?.map((h) => parseInt(h, 16)) ?? [];
    const [length = 0, high = 0, low = 0, type = 1] = bytes;
    if (bytes.some(Number.isNaN) || bytes.length < length + 5)
      throw new Error('Broken program file');
    if (bytes.reduce((a, b) => a + b, 0) % 256 !== 0) throw new Error('Damaged program file');
    if (type === 0) {
      const start = base + high * 256 + low;
      if (start + length > size) throw new Error('Program is too big for this Arduino');
      out.set(bytes.slice(4, 4 + length), start);
      records++;
    } else if (type === 2) base = (bytes[4]! * 256 + bytes[5]!) * 16;
    else if (type === 4) base = (bytes[4]! * 256 + bytes[5]!) * 0x10000;
  }
  if (records === 0) throw new Error('The program file is empty');
  return out;
}

export interface I2CDevice {
  address: number;
  /** Start of a transfer; false = pretend not to be there. */
  begin(write: boolean): boolean;
  write(value: number): boolean;
  read(): number;
  end(): void;
}

export type PinDrive = 'low' | 'high' | 'pullup' | 'float';

export class Avr {
  cpu!: CPU;
  private core!: FastCore;
  private ports!: Record<string, AVRIOPort>;
  private serials!: AVRUSART[];
  /** Port letter → which pin each of its bits is. */
  private readonly pinAt: Record<string, number[]> = {};
  private readonly program: Uint8Array;
  /** Survives a reset, like the real chip. */
  private readonly eeprom: EEPROMMemoryBackend;
  private rx: number[][] = [];
  private readonly last: PinDrive[] = [];
  readonly i2c: I2CDevice[] = [];

  onPin: (pin: number, drive: PinDrive) => void = () => {};
  onSerial: (byte: number) => void = () => {};
  readAnalog: (channel: number) => number = () => 0;
  /** Shift one byte over SPI by moving the real pins; returns the byte read. */
  spiByte: (value: number, lsbFirst: boolean, mode: number) => number = () => 0xff;

  /** A byte left Serial1 (1), Serial2 (2)... */
  onOtherSerial: (port: number, byte: number) => void = () => {};

  readonly chip: Chip;

  constructor(hex: string, chip: Chip) {
    this.chip = chip;
    this.program = parseHex(hex, chip.flashBytes);
    this.eeprom = new EEPROMMemoryBackend(chip.eepromBytes);
    chip.pins.forEach(([, at], i) => {
      if (at) (this.pinAt[at[0]] ??= [])[at[1]] = i;
    });
  }

  reset() {
    const { chip } = this;
    const cycles = this.cpu?.cycles ?? 0;
    const flash = new Uint16Array(chip.flashBytes / 2);
    new Uint8Array(flash.buffer).set(this.program);
    const cpu = new CPU(flash, chip.dataBytes);
    // Time keeps running across a reset, or scheduled sensor events would jump.
    cpu.cycles = cycles;
    this.cpu = cpu;
    this.rx = chip.serials.map(() => []);
    this.ports = Object.fromEntries(
      Object.entries(chip.ports).map(([name, config]) => [name, new AVRIOPort(cpu, config)]),
    );
    for (const config of chip.timers) new AVRTimer(cpu, config);
    new AVREEPROM(cpu, this.eeprom, chip.eeprom);
    const clock = new AVRClock(cpu, CPU_HZ, chip.clock);
    new AVRWatchdog(cpu, chip.watchdog, clock);

    this.serials = chip.serials.map(({ config }, i) => {
      const port = new AVRUSART(cpu, config, CPU_HZ);
      port.onByteTransmit = (b) => (i === 0 ? this.onSerial(b) : this.onOtherSerial(i, b));
      port.onRxComplete = () => this.feedSerial(i);
      return port;
    });

    const adc = new AVRADC(cpu, chip.adc);
    adc.onADCRead = (input) => {
      const volts =
        input.type === ADCMuxInputType.SingleEnded
          ? this.readAnalog(input.channel)
          : input.type === ADCMuxInputType.Constant
            ? input.voltage
            : 0;
      const value = Math.min(1023, Math.max(0, Math.floor((volts / adc.referenceVoltage) * 1024)));
      cpu.addClockEvent(() => adc.completeADCRead(value), adc.sampleCycles);
    };

    const spi = new AVRSPI(cpu, chip.spi, CPU_HZ);
    spi.onByte = (value) => {
      const read = this.spiByte(value, spi.dataOrder === 'lsbFirst', spi.spiMode);
      cpu.addClockEvent(() => spi.completeTransfer(read), spi.transferCycles);
    };

    const twi = new AVRTWI(cpu, chip.twi, CPU_HZ);
    twi.eventHandler = this.i2cBus(twi);

    this.core = new FastCore(cpu, chip.ramStart);
    for (const [name, port] of Object.entries(this.ports)) {
      port.addListener(() => this.portChanged(name));
    }
    this.last.length = 0;
    for (const name in this.ports) this.portChanged(name);
  }

  private i2cBus(twi: AVRTWI): TWIEventHandler {
    let active: I2CDevice | undefined;
    return {
      start: () => {
        active?.end();
        active = undefined;
        twi.completeStart();
      },
      stop: () => {
        active?.end();
        active = undefined;
        twi.completeStop();
      },
      connectToSlave: (address, write) => {
        active = this.i2c.find((d) => d.address === address && d.begin(write));
        twi.completeConnect(!!active);
      },
      writeByte: (value) => twi.completeWrite(active?.write(value) ?? false),
      readByte: () => twi.completeRead(active?.read() ?? 0xff),
    };
  }

  private portChanged(name: string) {
    const port = this.ports[name]!;
    const pins = this.pinAt[name] ?? [];
    for (let i = 0; i < pins.length; i++) {
      const pin = pins[i];
      if (pin === undefined) continue;
      const state = port.pinState(i);
      const drive: PinDrive =
        state === PinState.High
          ? 'high'
          : state === PinState.Low
            ? 'low'
            : state === PinState.InputPullUp
              ? 'pullup'
              : 'float';
      if (this.last[pin] === drive) continue;
      this.last[pin] = drive;
      this.onPin(pin, drive);
    }
  }

  /** The level the circuit puts on a pin. */
  setInput(pin: number, high: boolean) {
    const at = this.chip.pins[pin]?.[1];
    if (at) this.ports[at[0]]!.setPin(at[1], high);
  }

  sendSerial(text: string) {
    this.receive(0, ...new TextEncoder().encode(text));
  }

  /** Bytes arriving at Serial (0), Serial1 (1)... */
  receive(port: number, ...bytes: number[]) {
    const waiting = this.rx[port];
    // A sketch that never reads must not fill the memory.
    if (!waiting || waiting.length > 10_000) return;
    waiting.push(...bytes);
    this.feedSerial(port);
  }

  private feedSerial(port: number) {
    const [waiting, serial] = [this.rx[port]!, this.serials[port]!];
    // Until Serial.begin() the chip isn't listening; feedSerial runs again per frame.
    while (waiting.length > 0 && serial.rxEnable && !serial.rxBusy) {
      if (!serial.writeByte(waiting[0]!)) return;
      waiting.shift();
    }
  }

  /** Retry serial input that arrived before Serial.begin(). */
  poll() {
    for (let i = 0; i < this.serials.length; i++) this.feedSerial(i);
  }

  /** Where `run` stops. Lowered from inside when an event is scheduled sooner. */
  limit = 0;

  run(untilCycle: number) {
    const cpu = this.cpu;
    this.limit = untilCycle;
    while (cpu.cycles < this.limit) {
      const event = cpu['nextClockEvent'] as { cycles: number } | null;
      // An interrupt that is waiting comes right after the next instruction.
      const waiting = cpu.nextInterrupt >= 0 && cpu.interruptsEnabled;
      this.core.step(waiting ? 0 : Math.min(this.limit, event?.cycles ?? Infinity));
      cpu.tick();
    }
  }
}
