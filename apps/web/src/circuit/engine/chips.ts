/**
 * chips.ts — what is inside each Arduino's chip and which leg goes to which pin.
 * Register addresses and interrupt numbers are from the ATmega328P and
 * ATmega2560 datasheets; the pin tables are Arduino's own (pins_arduino.h).
 */
import {
  ADCMuxInputType,
  ADCReference,
  adcConfig,
  clockConfig,
  eepromConfig,
  portAConfig,
  portBConfig,
  portCConfig,
  portDConfig,
  portEConfig,
  portFConfig,
  portGConfig,
  portHConfig,
  portJConfig,
  portKConfig,
  portLConfig,
  spiConfig,
  timer0Config,
  timer1Config,
  timer2Config,
  twiConfig,
  usart0Config,
  watchdogConfig,
  type ADCConfig,
  type ADCMuxConfiguration,
  type AVRPortConfig,
  type AVRTimerConfig,
} from 'avr8js';

type USARTConfig = typeof usart0Config;

export interface Chip {
  flashBytes: number;
  /** Everything above the 32 working registers and 64 basic I/O registers. */
  dataBytes: number;
  /** Where ordinary memory begins, after the registers and the hardware. */
  ramStart: number;
  eepromBytes: number;
  ports: Record<string, AVRPortConfig>;
  /** Pin name → port letter and bit; null for pins that can only be read. */
  pins: [name: string, at: [port: string, bit: number] | null][];
  timers: AVRTimerConfig[];
  /** Serial, Serial1... with their receive and send pins. */
  serials: { config: USARTConfig; rx: string; tx: string }[];
  adc: ADCConfig;
  twi: typeof twiConfig;
  spi: typeof spiConfig;
  eeprom: typeof eepromConfig;
  watchdog: typeof watchdogConfig;
  clock: typeof clockConfig;
  sda: string;
  scl: string;
  mosi: string;
  miso: string;
  sck: string;
}

const range = (n: number) => Array.from({ length: n }, (_, i) => i);

const ATMEGA328P: Chip = {
  flashBytes: 0x8000,
  dataBytes: 0x800 + 0xa0,
  ramStart: 0x100,
  eepromBytes: 1024,
  ports: { B: portBConfig, C: portCConfig, D: portDConfig },
  pins: [
    ...range(14).map((i): Chip['pins'][number] => [String(i), i < 8 ? ['D', i] : ['B', i - 8]]),
    ...range(8).map((i): Chip['pins'][number] => [`A${i}`, i < 6 ? ['C', i] : null]),
  ],
  timers: [timer0Config, timer1Config, timer2Config],
  serials: [{ config: usart0Config, rx: '0', tx: '1' }],
  adc: adcConfig,
  twi: twiConfig,
  spi: spiConfig,
  eeprom: eepromConfig,
  watchdog: watchdogConfig,
  clock: clockConfig,
  sda: 'A4',
  scl: 'A5',
  mosi: '11',
  miso: '12',
  sck: '13',
};

// ── ATmega2560 ──────────────────────────────────────────────────────────────

/** Address of interrupt number n: each entry is two words long. */
const vector = (n: number) => n * 2;

/** Pins that can interrupt the program: attachInterrupt(). */
const external = (index: number) => ({
  EICR: index < 4 ? 0x69 : 0x6a,
  EIMSK: 0x3d,
  EIFR: 0x3c,
  index,
  iscOffset: (index % 4) * 2,
  interrupt: vector(1 + index),
});
const pinChange = (group: number, PCMSK: number) => ({
  PCIE: group,
  PCICR: 0x68,
  PCIFR: 0x3b,
  PCMSK,
  pinChangeInterrupt: vector(9 + group),
  mask: 0xff,
  offset: 0,
});

/** The same port, but its pins don't share the Uno's interrupts. */
const plain = ({ PIN, DDR, PORT }: AVRPortConfig): AVRPortConfig => ({
  PIN,
  DDR,
  PORT,
  externalInterrupts: [],
});

const PORTS: Record<string, AVRPortConfig> = {
  A: portAConfig,
  B: { ...portBConfig, pinChange: pinChange(0, 0x6b), externalInterrupts: [] },
  C: plain(portCConfig),
  D: { ...plain(portDConfig), externalInterrupts: range(4).map(external) },
  E: {
    ...portEConfig,
    externalInterrupts: [null, null, null, null, ...range(4).map((i) => external(4 + i))],
  },
  F: portFConfig,
  G: portGConfig,
  H: portHConfig,
  J: portJConfig,
  K: { ...portKConfig, pinChange: pinChange(2, 0x6d) },
  L: portLConfig,
};

/** The 16-bit timers 1, 3, 4 and 5 are the same at different addresses. */
const wideTimer = (
  n: number,
  base: number,
  firstVector: number,
  port: string,
  pins: [number, number, number],
  clockPin: [string, number],
): AVRTimerConfig => ({
  ...timer1Config,
  captureInterrupt: vector(firstVector),
  compAInterrupt: vector(firstVector + 1),
  compBInterrupt: vector(firstVector + 2),
  compCInterrupt: vector(firstVector + 3),
  ovfInterrupt: vector(firstVector + 4),
  TIFR: 0x35 + n,
  TIMSK: 0x6e + n,
  TCCRA: base,
  TCCRB: base + 1,
  TCCRC: base + 2,
  TCNT: base + 4,
  ICR: base + 6,
  OCRA: base + 8,
  OCRB: base + 10,
  OCRC: base + 12,
  OCFC: 8,
  OCIEC: 8,
  compPortA: PORTS[port]!.PORT,
  compPinA: pins[0],
  compPortB: PORTS[port]!.PORT,
  compPinB: pins[1],
  compPortC: PORTS[port]!.PORT,
  compPinC: pins[2],
  externalClockPort: PORTS[clockPin[0]]!.PORT,
  externalClockPin: clockPin[1],
});

const serial = (base: number, firstVector: number): USARTConfig => ({
  rxCompleteInterrupt: vector(firstVector),
  dataRegisterEmptyInterrupt: vector(firstVector + 1),
  txCompleteInterrupt: vector(firstVector + 2),
  UCSRA: base,
  UCSRB: base + 1,
  UCSRC: base + 2,
  UBRRL: base + 4,
  UBRRH: base + 5,
  UDR: base + 6,
});

const megaChannels: ADCMuxConfiguration = {
  0x1e: { type: ADCMuxInputType.Constant, voltage: 1.1 },
  0x1f: { type: ADCMuxInputType.Constant, voltage: 0 },
};
for (const i of range(16)) {
  megaChannels[i < 8 ? i : 0x20 + i - 8] = { type: ADCMuxInputType.SingleEnded, channel: i };
}

/** Digital pins 0–53, then A0–A15: port letter and bit. */
const MEGA_PINS =
  'E0 E1 E4 E5 G5 E3 H3 H4 H5 H6 B4 B5 B6 B7 J1 J0 H1 H0 D3 D2 D1 D0 A0 A1 A2 A3 A4 A5 A6 A7 C7 C6 C5 C4 C3 C2 C1 C0 D7 G2 G1 G0 L7 L6 L5 L4 L3 L2 L1 L0 B3 B2 B1 B0 F0 F1 F2 F3 F4 F5 F6 F7 K0 K1 K2 K3 K4 K5 K6 K7'.split(
    ' ',
  );

const ATMEGA2560: Chip = {
  flashBytes: 0x40000,
  dataBytes: 0x2000 + 0x100,
  ramStart: 0x200,
  eepromBytes: 4096,
  ports: PORTS,
  pins: MEGA_PINS.map((at, i) => [i < 54 ? String(i) : `A${i - 54}`, [at[0]!, Number(at[1])]]),
  timers: [
    {
      ...timer0Config,
      compAInterrupt: vector(21),
      compBInterrupt: vector(22),
      ovfInterrupt: vector(23),
      compPortA: portBConfig.PORT,
      compPinA: 7,
      compPortB: portGConfig.PORT,
      compPinB: 5,
      externalClockPin: 7,
    },
    wideTimer(1, 0x80, 16, 'B', [5, 6, 7], ['D', 6]),
    {
      ...timer2Config,
      compAInterrupt: vector(13),
      compBInterrupt: vector(14),
      ovfInterrupt: vector(15),
      compPortA: portBConfig.PORT,
      compPinA: 4,
      compPortB: portHConfig.PORT,
      compPinB: 6,
    },
    wideTimer(3, 0x90, 31, 'E', [3, 4, 5], ['E', 6]),
    wideTimer(4, 0xa0, 41, 'H', [3, 4, 5], ['H', 7]),
    wideTimer(5, 0x120, 46, 'L', [3, 4, 5], ['L', 2]),
  ],
  serials: [
    { config: serial(0xc0, 25), rx: '0', tx: '1' },
    { config: serial(0xc8, 36), rx: '19', tx: '18' },
    { config: serial(0xd0, 51), rx: '17', tx: '16' },
    { config: serial(0x130, 54), rx: '15', tx: '14' },
  ],
  adc: {
    ...adcConfig,
    adcInterrupt: vector(29),
    numChannels: 16,
    muxInputMask: 0x3f,
    muxChannels: megaChannels,
    adcReferences: [
      ADCReference.AREF,
      ADCReference.AVCC,
      ADCReference.Internal1V1,
      ADCReference.Internal2V56,
    ],
  },
  twi: { ...twiConfig, twiInterrupt: vector(39) },
  spi: { ...spiConfig, spiInterrupt: vector(24) },
  eeprom: { ...eepromConfig, eepromReadyInterrupt: vector(30) },
  watchdog: { ...watchdogConfig, watchdogInterrupt: vector(12) },
  clock: clockConfig,
  sda: '20',
  scl: '21',
  mosi: '51',
  miso: '50',
  sck: '52',
};

export interface Board {
  chip: Chip;
  /** The name arduino-cli knows it by. */
  fqbn: string;
  /** Pins that can do analogWrite(). */
  pwm: string[];
}

const SMALL_PWM = ['3', '5', '6', '9', '10', '11'];
export const BOARDS: Record<string, Board> = {
  uno: { chip: ATMEGA328P, fqbn: 'arduino:avr:uno', pwm: SMALL_PWM },
  nano: { chip: ATMEGA328P, fqbn: 'arduino:avr:nano', pwm: SMALL_PWM },
  mega: {
    chip: ATMEGA2560,
    fqbn: 'arduino:avr:mega',
    pwm: [...range(12).map((i) => String(i + 2)), '44', '45', '46'],
  },
};
export const isArduino = (type: string) => type in BOARDS;
