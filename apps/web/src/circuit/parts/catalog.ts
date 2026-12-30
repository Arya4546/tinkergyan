/** catalog.ts — every part students can place: name, pins, settings, controls. */
import type { PropValue } from '../types';
import { BOARDS, isArduino } from '../engine/chips';
import { GEOMETRY, type Geometry } from './geometry';

export const PITCH = 9.6;

export interface PinDef {
  name: string;
  x: number;
  y: number;
}

export type PropDef = { name: string; label: string; help?: string } & (
  | { kind: 'select'; options: { value: string | number; label: string }[] }
  | { kind: 'number'; min: number; max: number; unit?: string }
  | { kind: 'ohms' }
  | { kind: 'text' }
);

/** Something to change while the circuit runs. The part keeps the last value. */
export type ControlDef = { name: string; label: string; prop?: string } & (
  | { kind: 'slider'; min: number; max: number; step?: number; unit: string }
  | { kind: 'toggle' }
  | { kind: 'button' }
);

export type Category =
  | 'Boards'
  | 'Basics'
  | 'Lights'
  | 'Inputs'
  | 'Sensors'
  | 'Motion & Sound'
  | 'Displays'
  | 'Power'
  | 'Chips'
  | 'Tools';

export interface PartDef {
  type: string;
  name: string;
  category: Category;
  about: string;
  keywords?: string;
  w: number;
  h: number;
  pins: PinDef[];
  /** Pins joined inside the part; the first of each group stands for all. */
  ties: string[][];
  /** Drawn by this wokwi element; otherwise parts/drawings.tsx draws it. */
  tag?: string;
  props: PropDef[];
  defaults: Record<string, PropValue>;
  controls: ControlDef[];
  /** Rotation when first placed. */
  turn?: number;
  /** False for parts that cannot sit on a breadboard. */
  plugs: boolean;
}

type Extra = Partial<
  Pick<PartDef, 'turn' | 'keywords' | 'ties' | 'props' | 'defaults' | 'controls' | 'plugs'>
>;

const base = { ties: [], props: [], defaults: {}, controls: [], plugs: true };

const drawn = (
  type: keyof typeof GEOMETRY,
  name: string,
  category: Category,
  about: string,
  extra: Extra = {},
): PartDef => {
  const g: Geometry = GEOMETRY[type];
  return {
    ...base,
    type,
    name,
    category,
    about,
    tag: g.tag,
    w: g.w,
    h: g.h,
    pins: g.pins.map(([n, x, y]) => ({ name: n, x, y })),
    ...extra,
  };
};

const own = (
  type: string,
  name: string,
  category: Category,
  about: string,
  size: [number, number],
  pins: [string, number, number][],
  extra: Extra = {},
): PartDef => ({
  ...base,
  type,
  name,
  category,
  about,
  w: size[0],
  h: size[1],
  pins: pins.map(([n, x, y]) => ({ name: n, x, y })),
  ...extra,
});

/** Pins in a row, one breadboard hole apart. */
const row = (names: string[], x: number, y: number): [string, number, number][] =>
  names.map((n, i) => [n, Math.round((x + i * PITCH) * 10) / 10, y]);

const select = (name: string, label: string, options: [string | number, string][]): PropDef => ({
  name,
  label,
  kind: 'select',
  options: options.map(([value, l]) => ({ value, label: l })),
});

const LED_COLOURS = select('color', 'Colour', [
  ['red', 'Red'],
  ['orange', 'Orange'],
  ['yellow', 'Yellow'],
  ['green', 'Green'],
  ['blue', 'Blue'],
  ['white', 'White'],
  ['purple', 'Purple'],
]);
const COMMON = select('common', 'Shared leg', [
  ['cathode', 'Cathode (goes to GND)'],
  ['anode', 'Anode (goes to 5V)'],
]);
const THRESHOLD: PropDef = {
  name: 'threshold',
  label: 'Digital output turns on at',
  kind: 'number',
  min: 0,
  max: 100,
  unit: '%',
};
const slider = (
  label: string,
  prop: string,
  min: number,
  max: number,
  unit: string,
  step = 1,
): ControlDef => ({ name: prop, label, prop, kind: 'slider', min, max, unit, step });
const percent = (label: string) => slider(label, 'value', 0, 100, '%');
const moduleProps = { props: [THRESHOLD], defaults: { value: 30, threshold: 50 } };

// ── Breadboards ─────────────────────────────────────────────────────────────

export interface BoardShape {
  cols: number;
  rails: boolean;
  /** Centre of hole a1. */
  x0: number;
  y0: number;
}
const LETTERS = 'abcdefghij';
/** a–e, a gap of three holes for chips, f–j. */
const letterRow = (i: number) => (i < 5 ? i : i + 2);
const railRows = (s: BoardShape): [string, number][] =>
  s.rails
    ? [
        ['t+', -3],
        ['t-', -2],
        ['b+', 13],
        ['b-', 14],
      ]
    : [];

const shape = (cols: number, rails: boolean): BoardShape => ({
  cols,
  rails,
  x0: PITCH * 2,
  y0: PITCH * (rails ? 5 : 2),
});
export const BREADBOARDS: Record<string, BoardShape> = {
  'breadboard-mini': shape(17, false),
  breadboard: shape(30, true),
  'breadboard-full': shape(63, true),
};
export const isBreadboard = (type: string) => type in BREADBOARDS;

/** Rail holes come in groups of five. */
const hasRailHole = (col: number) => col % 6 !== 5;

function breadboardPins(s: BoardShape): [string, number, number][] {
  const pins: [string, number, number][] = [];
  for (let c = 0; c < s.cols; c++) {
    const x = s.x0 + c * PITCH;
    for (let r = 0; r < 10; r++) {
      pins.push([`${LETTERS[r]}${c + 1}`, x, s.y0 + letterRow(r) * PITCH]);
    }
    if (hasRailHole(c)) {
      for (const [name, r] of railRows(s)) pins.push([`${name}${c + 1}`, x, s.y0 + r * PITCH]);
    }
  }
  return pins;
}

/** Every hole of a strip is the same piece of metal: name that strip. */
export function stripOf(hole: string): string {
  if (hole[1] === '+' || hole[1] === '-') return hole.slice(0, 2);
  return (hole[0]! <= 'e' ? 'upper' : 'lower') + hole.slice(1);
}

const breadboard = (type: string, name: string, about: string) => {
  const s = BREADBOARDS[type]!;
  return own(
    type,
    name,
    'Boards',
    about,
    [(s.cols + 3) * PITCH, PITCH * (s.rails ? 21 : 15)],
    breadboardPins(s),
    { plugs: false, keywords: 'bread board prototype holes' },
  );
};

// ── Logic gate chips ────────────────────────────────────────────────────────

/** 14 legs: 1–7 along the bottom, 8–14 back along the top, as on the real chips. */
const gateChip = (type: string, gate: string, about: string, legs: string) => {
  const names = legs.split(' ');
  return own(
    type,
    `${gate} gate (${type.toUpperCase()})`,
    'Chips',
    about,
    [76.8, 38],
    [...row(names.slice(0, 7), 9.6, 33.4), ...row(names.slice(7).reverse(), 9.6, 4.6)],
    { keywords: `logic gate ic ${gate} 7400 boolean` },
  );
};
const USUAL_LEGS = '1A 1B 1Y 2A 2B 2Y GND 3Y 3A 3B 4Y 4A 4B VCC';

// ── All parts ───────────────────────────────────────────────────────────────

const ARDUINO_KEYWORDS = 'microcontroller atmega328p board';

export const PARTS: PartDef[] = [
  drawn(
    'uno',
    'Arduino Uno',
    'Boards',
    'The brain. It runs your code and controls the other parts.',
    {
      keywords: ARDUINO_KEYWORDS,
      plugs: false,
      ties: [
        ['GND.1', 'GND.2', 'GND.3'],
        ['5V', 'IOREF'],
        ['A4', 'A4.2'],
        ['A5', 'A5.2'],
      ],
    },
  ),
  drawn('nano', 'Arduino Nano', 'Boards', 'A small Arduino that plugs into a breadboard.', {
    keywords: ARDUINO_KEYWORDS,
    ties: [
      ['GND.1', 'GND.2', 'GND.3'],
      ['5V', '5V.2'],
      ['RESET', 'RESET.2', 'RESET.3'],
      ['11', '11.2'],
      ['12', '12.2'],
      ['13', '13.2'],
    ],
  }),
  drawn(
    'mega',
    'Arduino Mega',
    'Boards',
    'A big Arduino with 54 pins and lots of memory, for projects that outgrow the Uno.',
    {
      keywords: 'microcontroller atmega2560 board',
      plugs: false,
      ties: [
        ['GND.1', 'GND.2', 'GND.3', 'GND.4', 'GND.5'],
        ['5V', '5V.1', '5V.2', 'IOREF'],
        ['20', 'SDA'],
        ['21', 'SCL'],
      ],
    },
  ),
  breadboard(
    'breadboard',
    'Breadboard',
    'Join parts without soldering. Five holes in a column are connected; the long + and − lines share power.',
  ),
  breadboard('breadboard-mini', 'Mini breadboard', 'A small breadboard without power lines.'),
  breadboard('breadboard-full', 'Large breadboard', 'A long breadboard for big projects.'),

  drawn(
    'led',
    'LED',
    'Basics',
    'Lights up when current flows from + (long leg) to −. Always use a resistor with it.',
    {
      keywords: 'light lamp bulb',
      props: [LED_COLOURS],
      defaults: { color: 'red' },
    },
  ),
  drawn(
    'resistor',
    'Resistor',
    'Basics',
    'Limits how much current can flow. Use 220 Ω with an LED.',
    {
      keywords: 'ohm',
      props: [{ name: 'ohms', label: 'Resistance', kind: 'ohms' }],
      defaults: { ohms: 220 },
    },
  ),
  own(
    'capacitor',
    'Capacitor',
    'Basics',
    'Stores a little charge. Smooths out noise; works either way round.',
    [32, 40],
    [
      ['1', 6.4, 37],
      ['2', 25.6, 37],
    ],
    {
      keywords: 'ceramic farad nf uf filter debounce',
      props: [
        select('uf', 'Capacitance', [
          [0.001, '1 nF'],
          [0.01, '10 nF'],
          [0.1, '100 nF'],
          [1, '1 µF'],
        ]),
      ],
      defaults: { uf: 0.1 },
    },
  ),
  own(
    'capacitor-polar',
    'Capacitor (large)',
    'Basics',
    'Stores more charge, like a tiny battery. The striped side goes to GND.',
    [34, 58],
    row(['+', '-'], 12.2, 55),
    {
      keywords: 'electrolytic farad uf polarised polarized filter smoothing',
      props: [
        select('uf', 'Capacitance', [
          [1, '1 µF'],
          [10, '10 µF'],
          [47, '47 µF'],
          [100, '100 µF'],
          [220, '220 µF'],
          [470, '470 µF'],
          [1000, '1000 µF'],
        ]),
      ],
      defaults: { uf: 100 },
    },
  ),
  drawn(
    'pushbutton',
    'Push button',
    'Basics',
    'Joins its two sides while you press it. Hold Ctrl and click to keep it pressed.',
    {
      keywords: 'switch key tactile',
      // Across the middle gap: the other way round both sides share a column.
      turn: 90,
      ties: [
        ['1.l', '1.r'],
        ['2.l', '2.r'],
      ],
      props: [
        select('color', 'Colour', [
          ['green', 'Green'],
          ['red', 'Red'],
          ['blue', 'Blue'],
          ['yellow', 'Yellow'],
          ['black', 'Black'],
          ['white', 'White'],
        ]),
      ],
      defaults: { color: 'green' },
    },
  ),
  drawn(
    'potentiometer',
    'Potentiometer',
    'Basics',
    'A knob. SIG gives a voltage between GND and VCC for analogRead.',
    {
      keywords: 'knob dial variable resistor pot',
      props: [{ name: 'ohms', label: 'Resistance', kind: 'ohms' }],
      defaults: { ohms: 10000, value: 50 },
      controls: [percent('Knob')],
    },
  ),
  drawn(
    'slide-switch',
    'Slide switch',
    'Basics',
    'Joins the middle pin to the left or the right pin.',
    {
      keywords: 'toggle on off spdt',
      defaults: { value: 0 },
    },
  ),
  own(
    'diode',
    'Diode',
    'Basics',
    'Lets current flow one way only, towards the stripe.',
    [48, 14],
    [
      ['A', 0, 7],
      ['C', 48, 7],
    ],
    {
      keywords: '1n4007 rectifier',
    },
  ),
  own(
    'npn',
    'NPN transistor',
    'Basics',
    'An electronic switch: a small current into B lets a big current flow from C to E.',
    [34, 44],
    row(['C', 'B', 'E'], 7.4, 41),
    {
      keywords: 'bc547 2n2222 amplifier',
    },
  ),

  drawn(
    'rgb-led',
    'RGB LED',
    'Lights',
    'Red, green and blue LEDs in one. Mix them with analogWrite to make any colour.',
    {
      keywords: 'colour color light',
      props: [COMMON],
      defaults: { common: 'cathode' },
    },
  ),
  drawn(
    'neopixel',
    'NeoPixel',
    'Lights',
    'One colour pixel controlled through a single data pin.',
    {
      keywords: 'ws2812 addressable rgb light',
    },
  ),
  own(
    'neopixel-strip',
    'NeoPixel strip (8)',
    'Lights',
    'Eight colour pixels on one data pin. Chain more from DOUT.',
    [200, 40],
    [
      ['VCC', 3, 10.4],
      ['DIN', 3, 20],
      ['GND', 3, 29.6],
      ['DOUT', 197, 20],
    ],
    {
      keywords: 'ws2812 addressable rgb light led stick',
    },
  ),
  drawn('neopixel-ring', 'NeoPixel ring (16)', 'Lights', 'Sixteen colour pixels in a circle.', {
    keywords: 'ws2812 addressable rgb light',
  }),
  drawn(
    'neopixel-matrix',
    'NeoPixel matrix (8×8)',
    'Lights',
    'Sixty-four colour pixels for pictures and games.',
    {
      keywords: 'ws2812 addressable rgb light grid',
    },
  ),
  drawn('led-bar', 'LED bar', 'Lights', 'Ten LEDs in a row, like a volume meter.', {
    keywords: 'graph level',
    props: [
      select('color', 'Colour', [
        ['red', 'Red'],
        ['green', 'Green'],
        ['blue', 'Blue'],
        ['GYR', 'Green–yellow–red'],
      ]),
    ],
    defaults: { color: 'red' },
  }),

  drawn('keypad', 'Keypad (4×4)', 'Inputs', 'Sixteen keys read through 4 row and 4 column pins.', {
    keywords: 'membrane number buttons matrix',
    defaults: { columns: 4 },
    plugs: false,
  }),
  drawn('joystick', 'Joystick', 'Inputs', 'Two knobs in one, plus a button when pressed down.', {
    keywords: 'analog thumb game',
    controls: [
      { name: 'x', label: 'Left ↔ right', kind: 'slider', min: -1, max: 1, step: 0.05, unit: '' },
      { name: 'y', label: 'Down ↕ up', kind: 'slider', min: -1, max: 1, step: 0.05, unit: '' },
    ],
  }),
  drawn(
    'slide-pot',
    'Slide potentiometer',
    'Inputs',
    'A slider that gives a voltage for analogRead.',
    {
      keywords: 'fader variable resistor',
      props: [{ name: 'ohms', label: 'Resistance', kind: 'ohms' }],
      defaults: { ohms: 10000, value: 50 },
      controls: [percent('Slider')],
    },
  ),
  drawn(
    'rotary-encoder',
    'Rotary encoder',
    'Inputs',
    'A knob that turns forever and reports each click.',
    {
      keywords: 'ky-040 knob dial',
    },
  ),
  drawn('dip-switch', 'DIP switch (8)', 'Inputs', 'Eight tiny on/off switches.', {
    keywords: 'toggle settings',
  }),
  own(
    'touch-sensor',
    'Touch sensor',
    'Inputs',
    'SIG goes HIGH while it is touched.',
    [58, 62],
    row(['GND', 'VCC', 'SIG'], 19.4, 59),
    {
      keywords: 'ttp223 capacitive',
      controls: [{ name: 'value', label: 'Touch', kind: 'toggle' }],
    },
  ),

  drawn(
    'ultrasonic',
    'Ultrasonic distance sensor',
    'Sensors',
    'Measures distance with sound, like a bat.',
    {
      keywords: 'hc-sr04 hcsr04 range sonar',
      defaults: { value: 100 },
      controls: [slider('Distance', 'value', 2, 420, 'cm')],
    },
  ),
  own(
    'photoresistor',
    'Light sensor (LDR)',
    'Sensors',
    'Its resistance drops as light gets brighter. Use it with a 10 kΩ resistor.',
    [28, 48],
    row(['1', '2'], 9.2, 45),
    {
      keywords: 'photoresistor ldr brightness',
      defaults: { light: 50 },
      controls: [slider('Light', 'light', 0, 100, '%')],
    },
  ),
  drawn(
    'light-module',
    'Light sensor module',
    'Sensors',
    'AO falls as it gets brighter. DO goes HIGH in the dark.',
    {
      keywords: 'photoresistor ldr brightness',
      ...moduleProps,
      controls: [percent('Light')],
    },
  ),
  own(
    'tmp36',
    'Temperature sensor (TMP36)',
    'Sensors',
    'OUT is 0.5 V at 0 °C and rises 0.01 V per degree.',
    [34, 44],
    row(['VCC', 'OUT', 'GND'], 7.4, 41),
    {
      keywords: 'heat thermometer analog',
      defaults: { value: 25 },
      controls: [slider('Temperature', 'value', -40, 125, '°C')],
    },
  ),
  own(
    'lm35',
    'Temperature sensor (LM35)',
    'Sensors',
    'OUT rises 0.01 V per °C, so 25 °C is 0.25 V.',
    [34, 44],
    row(['VCC', 'OUT', 'GND'], 7.4, 41),
    {
      keywords: 'heat thermometer analog',
      defaults: { value: 25 },
      controls: [slider('Temperature', 'value', 2, 150, '°C')],
    },
  ),
  drawn(
    'ir-receiver',
    'IR receiver',
    'Sensors',
    'Sees the infrared light of the IR remote. Works from anywhere in the circuit.',
    { keywords: 'infrared remote control vs1838 tsop hx1838' },
  ),
  drawn(
    'ir-remote',
    'IR remote',
    'Sensors',
    'Press its keys while the circuit runs. It needs no wires, only an IR receiver.',
    { keywords: 'infrared remote control tv nec', plugs: false },
  ),
  {
    ...drawn(
      'dht22',
      'Temperature & humidity (DHT11)',
      'Sensors',
      'Sends temperature and humidity over one data pin.',
      {
        keywords: 'heat weather thermometer',
        defaults: { temperature: 25, humidity: 50 },
        controls: [
          slider('Temperature', 'temperature', 0, 50, '°C'),
          slider('Humidity', 'humidity', 20, 90, '%'),
        ],
      },
    ),
    type: 'dht11',
  },
  drawn(
    'dht22',
    'Temperature & humidity (DHT22)',
    'Sensors',
    'Like the DHT11, but more exact and with a wider range.',
    {
      keywords: 'heat weather thermometer am2302',
      defaults: { temperature: 25, humidity: 50 },
      controls: [
        slider('Temperature', 'temperature', -40, 80, '°C', 0.1),
        slider('Humidity', 'humidity', 0, 100, '%', 0.1),
      ],
    },
  ),
  drawn('ntc-sensor', 'Thermistor module', 'Sensors', 'A resistor that changes with temperature.', {
    keywords: 'ntc heat analog',
    defaults: { value: 25 },
    controls: [slider('Temperature', 'value', -24, 80, '°C')],
  }),
  drawn(
    'pir',
    'Motion sensor (PIR)',
    'Sensors',
    'OUT goes HIGH for a few seconds when something moves.',
    {
      keywords: 'movement person alarm',
      props: [
        { name: 'hold', label: 'Stays HIGH for', kind: 'number', min: 1, max: 60, unit: 's' },
      ],
      defaults: { hold: 3 },
      controls: [{ name: 'motion', label: 'Something moves', kind: 'button' }],
    },
  ),
  own(
    'ir-sensor',
    'IR obstacle / line sensor',
    'Sensors',
    'OUT goes LOW when something is in front of it. Used in line followers.',
    [86, 38],
    [
      ['OUT', 3, 9.4],
      ['GND', 3, 19],
      ['VCC', 3, 28.6],
    ],
    {
      keywords: 'infrared robot proximity',
      controls: [{ name: 'value', label: 'Obstacle in front', kind: 'toggle' }],
    },
  ),
  own(
    'soil-moisture',
    'Soil moisture sensor',
    'Sensors',
    'AO falls as the soil gets wetter.',
    [58, 130],
    row(['VCC', 'GND', 'DO', 'AO'], 14.6, 3),
    {
      keywords: 'plant water garden',
      ...moduleProps,
      controls: [percent('Wetness')],
    },
  ),
  own(
    'water-level',
    'Water level sensor',
    'Sensors',
    'S rises as the water gets higher.',
    [58, 130],
    row(['S', 'VCC', 'GND'], 19.4, 3),
    {
      keywords: 'rain tank flood',
      defaults: { value: 30 },
      controls: [percent('Water level')],
    },
  ),
  drawn(
    'gas-sensor',
    'Gas sensor (MQ-2)',
    'Sensors',
    'AOUT rises with smoke or gas. DOUT goes LOW as an alarm.',
    {
      keywords: 'smoke fire mq2 mq135 air',
      ...moduleProps,
      controls: [percent('Gas')],
    },
  ),
  drawn(
    'flame-sensor',
    'Flame sensor',
    'Sensors',
    'AOUT falls near a flame. DOUT goes HIGH when it sees one.',
    {
      keywords: 'fire',
      ...moduleProps,
      controls: [percent('Flame')],
    },
  ),
  drawn(
    'sound-sensor',
    'Sound sensor',
    'Sensors',
    'AOUT rises with noise. DOUT goes HIGH on a loud sound, like a clap.',
    {
      keywords: 'microphone clap noise',
      ...moduleProps,
      controls: [percent('Loudness')],
    },
  ),
  drawn('tilt-switch', 'Tilt sensor', 'Sensors', 'OUT goes HIGH when it is tipped over.', {
    keywords: 'ball angle',
    controls: [{ name: 'value', label: 'Tilted', kind: 'toggle' }],
  }),
  drawn(
    'mpu6050',
    'Motion & tilt (MPU6050)',
    'Sensors',
    'Measures acceleration and turning over I2C.',
    {
      keywords: 'gyroscope accelerometer imu',
      controls: [
        { name: 'ax', label: 'Accel X', kind: 'slider', min: -2, max: 2, step: 0.05, unit: 'g' },
        { name: 'ay', label: 'Accel Y', kind: 'slider', min: -2, max: 2, step: 0.05, unit: 'g' },
        {
          name: 'az',
          label: 'Accel Z',
          kind: 'slider',
          min: -2,
          max: 2,
          step: 0.05,
          unit: 'g',
          prop: 'az',
        },
        { name: 'gx', label: 'Turn X', kind: 'slider', min: -250, max: 250, unit: '°/s' },
        { name: 'gy', label: 'Turn Y', kind: 'slider', min: -250, max: 250, unit: '°/s' },
        { name: 'gz', label: 'Turn Z', kind: 'slider', min: -250, max: 250, unit: '°/s' },
      ],
      defaults: { az: 1 },
    },
  ),

  drawn('servo', 'Servo motor', 'Motion & Sound', 'Turns to the exact angle you ask for.', {
    keywords: 'sg90 arm angle',
    props: [
      select('kind', 'Type', [
        ['standard', 'Normal (0–180°)'],
        ['continuous', 'Continuous rotation'],
      ]),
    ],
    defaults: { kind: 'standard' },
    plugs: false,
  }),
  own(
    'dc-motor',
    'DC motor',
    'Motion & Sound',
    'Spins when powered. Swap the wires to spin the other way. Needs a transistor or motor driver.',
    [110, 64],
    [
      ['1', 3, 27.2],
      ['2', 3, 36.8],
    ],
    {
      keywords: 'wheel fan robot',
      plugs: false,
    },
  ),
  own(
    'stepper',
    'Stepper motor + driver',
    'Motion & Sound',
    'Turns in tiny exact steps. 2048 steps make one full turn.',
    [190, 104],
    [
      ['IN1', 3, 27.6],
      ['IN2', 3, 37.2],
      ['IN3', 3, 46.8],
      ['IN4', 3, 56.4],
      ['VCC', 3, 66],
      ['GND', 3, 75.6],
    ],
    {
      keywords: '28byj-48 uln2003',
      plugs: false,
    },
  ),
  drawn('buzzer', 'Buzzer', 'Motion & Sound', 'Plays notes with tone(). Connect pin 1 to GND.', {
    keywords: 'speaker piezo sound music beep',
    props: [
      select('kind', 'Type', [
        ['passive', 'Passive (plays notes with tone)'],
        ['active', 'Active (beeps when HIGH)'],
      ]),
    ],
    defaults: { kind: 'passive' },
  }),
  own(
    'relay',
    'Relay module',
    'Motion & Sound',
    'An Arduino-controlled switch for bigger circuits. COM joins NO when it is on.',
    [126, 64],
    [
      ['VCC', 3, 22.4],
      ['GND', 3, 32],
      ['IN', 3, 41.6],
      ['NC', 123, 22.4],
      ['COM', 123, 32],
      ['NO', 123, 41.6],
    ],
    {
      keywords: 'switch mains lamp',
      props: [
        select('trigger', 'Turns on when IN is', [
          ['high', 'HIGH'],
          ['low', 'LOW'],
        ]),
      ],
      defaults: { trigger: 'high' },
      plugs: false,
    },
  ),

  drawn(
    'lcd1602-i2c',
    'LCD 16×2 (I2C, 4 wires)',
    'Displays',
    'Shows two lines of text using only SDA and SCL.',
    {
      keywords: 'screen text liquidcrystal',
      props: [
        select('address', 'I2C address', [
          ['0x27', '0x27'],
          ['0x3F', '0x3F'],
        ]),
      ],
      defaults: { address: '0x27' },
      plugs: false,
    },
  ),
  drawn('lcd1602', 'LCD 16×2', 'Displays', 'Shows two lines of text, wired pin by pin.', {
    keywords: 'screen text liquidcrystal',
  }),
  drawn(
    'lcd2004-i2c',
    'LCD 20×4 (I2C, 4 wires)',
    'Displays',
    'Shows four lines of text using only SDA and SCL.',
    {
      keywords: 'screen text liquidcrystal',
      props: [
        select('address', 'I2C address', [
          ['0x27', '0x27'],
          ['0x3F', '0x3F'],
        ]),
      ],
      defaults: { address: '0x27' },
      plugs: false,
    },
  ),
  drawn('lcd2004', 'LCD 20×4', 'Displays', 'Shows four lines of text, wired pin by pin.', {
    keywords: 'screen text liquidcrystal',
  }),
  own(
    'oled',
    'OLED screen (128×64)',
    'Displays',
    'A tiny graphics screen over I2C.',
    [144, 112],
    row(['GND', 'VCC', 'SCL', 'SDA'], 57.6, 5),
    {
      keywords: 'ssd1306 graphics pixels',
      props: [
        select('address', 'I2C address', [
          ['0x3C', '0x3C'],
          ['0x3D', '0x3D'],
        ]),
      ],
      defaults: { address: '0x3C' },
    },
  ),
  drawn('7segment', '7-segment digit', 'Displays', 'Shows one digit with seven LED bars.', {
    keywords: 'number counter',
    ties: [['COM.1', 'COM.2']],
    props: [COMMON],
    defaults: { common: 'cathode' },
  }),
  drawn(
    '7segment-4',
    '7-segment (4 digits)',
    'Displays',
    'Four digits for clocks and scores, switched on in turn.',
    {
      keywords: 'number counter clock',
      props: [COMMON],
      defaults: { common: 'cathode' },
    },
  ),

  own(
    'battery-9v',
    '9V battery',
    'Power',
    'Powers motors and circuits without an Arduino.',
    [64, 104],
    [
      ['-', 22.4, 5],
      ['+', 41.6, 5],
    ],
    { plugs: false, keywords: 'cell supply' },
  ),
  own(
    'battery-aa',
    'AA batteries',
    'Power',
    'A holder with 1 to 4 cells of 1.5 V each.',
    [150, 84],
    [
      ['-', 3, 37.2],
      ['+', 3, 46.8],
    ],
    {
      keywords: 'cell supply 6v pack',
      props: [
        select('cells', 'Number of cells', [
          [1, '1 (1.5 V)'],
          [2, '2 (3 V)'],
          [3, '3 (4.5 V)'],
          [4, '4 (6 V)'],
        ]),
      ],
      defaults: { cells: 4 },
      plugs: false,
    },
  ),
  own(
    'battery-coin',
    'Coin battery (3V)',
    'Power',
    'A small flat battery, enough for one LED.',
    [62, 72],
    row(['-', '+'], 26.2, 69),
    { keywords: 'cr2032 cell supply' },
  ),

  own(
    '74hc595',
    'Shift register (74HC595)',
    'Chips',
    'Turns 3 Arduino pins into 8 outputs.',
    [86.4, 38],
    [
      ...row(['Q1', 'Q2', 'Q3', 'Q4', 'Q5', 'Q6', 'Q7', 'GND'], 9.6, 33.4),
      ...row(['VCC', 'Q0', 'DS', 'OE', 'STCP', 'SHCP', 'MR', 'Q7S'], 9.6, 4.6),
    ],
    { keywords: 'ic outputs shiftout' },
  ),
  gateChip('74hc08', 'AND', 'Four AND gates. Y is on only when A and B are both on.', USUAL_LEGS),
  gateChip('74hc32', 'OR', 'Four OR gates. Y is on when A or B is on.', USUAL_LEGS),
  gateChip(
    '74hc04',
    'NOT',
    'Six NOT gates. Y is the opposite of A.',
    '1A 1Y 2A 2Y 3A 3Y GND 4Y 4A 5Y 5A 6Y 6A VCC',
  ),
  gateChip(
    '74hc00',
    'NAND',
    'Four NAND gates. Y is off only when A and B are both on.',
    USUAL_LEGS,
  ),
  gateChip(
    '74hc02',
    'NOR',
    'Four NOR gates. Y is on only when A and B are both off.',
    '1Y 1A 1B 2Y 2A 2B GND 3A 3B 3Y 4A 4B 4Y VCC',
  ),
  gateChip('74hc86', 'XOR', 'Four XOR gates. Y is on when A and B are different.', USUAL_LEGS),
  drawn(
    'rtc',
    'Clock module (RTC)',
    'Chips',
    'Keeps the date and time. It starts at the time of your computer.',
    {
      keywords: 'ds1307 ds3231 real time clock date i2c',
      props: [
        select('chip', 'Chip', [
          ['ds1307', 'DS1307'],
          ['ds3231', 'DS3231'],
        ]),
      ],
      defaults: { chip: 'ds1307' },
    },
  ),
  drawn(
    'sd-card',
    'SD card',
    'Chips',
    'Saves files. The card starts fresh on every run, with this one file on it.',
    {
      keywords: 'micro sd memory card file storage log spi',
      props: [
        { name: 'file', label: 'File name', kind: 'text' },
        { name: 'text', label: 'What is in it', kind: 'text' },
      ],
      defaults: { file: 'HELLO.TXT', text: 'Hello from the SD card!' },
    },
  ),
  own(
    'motor-driver',
    'Motor driver (L298N)',
    'Chips',
    'Runs two DC motors forwards and backwards from a battery.',
    [140, 130],
    [
      ...row(['12V', 'GND'], 20, 127),
      ...row(['ENA', 'IN1', 'IN2', 'IN3', 'IN4', 'ENB'], 62, 127),
      ['OUT1', 3, 50],
      ['OUT2', 3, 59.6],
      ['OUT3', 137, 50],
      ['OUT4', 137, 59.6],
    ],
    { keywords: 'h-bridge l293d robot', plugs: false },
  ),

  own(
    'multimeter',
    'Multimeter',
    'Tools',
    'Measures voltage (connect across a part) or current (connect in line).',
    [96, 78],
    [
      ['-', 38.4, 75],
      ['+', 57.6, 75],
    ],
    {
      keywords: 'volt amp ammeter voltmeter measure',
      props: [
        select('mode', 'Measure', [
          ['voltage', 'Voltage (V)'],
          ['current', 'Current (mA)'],
        ]),
      ],
      defaults: { mode: 'voltage' },
      plugs: false,
    },
  ),
  own(
    'oscilloscope',
    'Oscilloscope',
    'Tools',
    'Draws how a voltage changes over time. Connect GND to GND and CH1 to what you want to see.',
    [250, 190],
    [
      ['CH1', 86.4, 3],
      ['CH2', 124.8, 3],
      ['GND', 163.2, 3],
    ],
    {
      keywords: 'scope graph wave signal pwm measure',
      props: [
        select('time', 'Time per square', [
          [0.1, '0.1 ms'],
          [0.5, '0.5 ms'],
          [1, '1 ms'],
          [2, '2 ms'],
          [5, '5 ms'],
          [20, '20 ms'],
          [100, '0.1 s'],
          [500, '0.5 s'],
        ]),
        select('volts', 'Volts per square', [
          [0.5, '0.5 V'],
          [1, '1 V'],
          [2, '2 V'],
        ]),
      ],
      defaults: { time: 2, volts: 1 },
      plugs: false,
    },
  ),
  own('note', 'Text note', 'Tools', 'A label for explaining your circuit.', [140, 44], [], {
    keywords: 'label comment text',
    props: [{ name: 'text', label: 'Text', kind: 'text' }],
    defaults: { text: 'My note' },
    plugs: false,
  }),
];

const BY_TYPE = new Map(PARTS.map((p) => [p.type, p]));
export const partDef = (type: string) => BY_TYPE.get(type);

/** Friendlier names for pins whose code name is not self-explanatory. */
const PIN_LABELS: Record<string, Record<string, string>> = {
  led: { A: '+ (long leg)', C: '− (short leg)' },
  diode: { A: '+ side', C: '− side (stripe)' },
  'rgb-led': { R: 'Red', G: 'Green', B: 'Blue', COM: 'Shared leg' },
  npn: { C: 'C (collector)', B: 'B (base)', E: 'E (emitter)' },
  buzzer: { '1': '1 (−)', '2': '2 (+)' },
  servo: { 'V+': 'V+ (5V)', PWM: 'Signal' },
  'capacitor-polar': { '+': '+ side', '-': '− side (stripe)' },
  'ir-receiver': { DAT: 'Signal' },
  'sd-card': { DO: 'DO (MISO)', DI: 'DI (MOSI)', CD: 'CD (not needed)' },
  dht11: { SDA: 'DATA' },
  dht22: { SDA: 'DATA' },
};
export function pinLabel(type: string, pin: string): string {
  if (isBreadboard(type)) {
    if (pin[1] === '+') return '+ power line';
    if (pin[1] === '-') return '− power line';
    return pin;
  }
  const label = PIN_LABELS[type]?.[pin];
  if (label) return label;
  const clean = pin.replace(/\.(\d|l|r)$/, '');
  if (isArduino(type) && /^\d+$/.test(clean)) {
    return BOARDS[type]!.pwm.includes(clean) ? `Pin ${clean} (PWM ~)` : `Pin ${clean}`;
  }
  return clean;
}
