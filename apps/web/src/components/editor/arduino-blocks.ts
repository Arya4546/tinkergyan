/**
 * arduino-blocks.ts
 *
 * Registers all custom Arduino block definitions for Blockly.
 * Block shapes, colors, inputs, and fields are defined here.
 * Code generation lives in arduino-generator.ts.
 */
import * as Blockly from 'blockly/core';
import { useEditorStore } from '../../stores/editor.store';
import { getBoardDefinition } from '../../lib/boards';

// ─── Color palette (consistent with toolbox categories) ──────────────────────
const COLOR_STRUCTURE = '#1565C0'; // Dark blue  — program structure
const COLOR_DIGITAL = '#2E7D32'; // Dark green — digital I/O
const COLOR_ANALOG = '#E65100'; // Deep orange — analog I/O
const COLOR_LCD = '#00838F'; // Deep cyan — I2C LCD display
const COLOR_OLED = '#0277BD'; // Ocean blue — I2C OLED display
const COLOR_CAM = '#4527A0'; // Deep indigo — ESP32-CAM camera module
const COLOR_CONTROL = '#6A1B9A'; // Purple — timing & control
const COLOR_SOUND = '#AD1457'; // Raspberry — buzzer
const COLOR_SENSOR = '#4E6B1F'; // Olive — DHT and IR sensors
const COLOR_NEO = '#7B3FA0'; // Violet — NeoPixel lights
const COLOR_CLOCK = '#1F6F78'; // Teal — clock module
const COLOR_SD = '#8A5A19'; // Brown — SD card
const COLOR_SERIAL = '#B71C1C'; // Dark red — serial comms

// ─── Helpers ─────────────────────────────────────────────────────────────────
// Pin dropdowns resolve lazily from the board registry so switching boards in
// the editor immediately re-populates every dropdown with that board's pins.

const toOptions = (pins: readonly string[]): [string, string][] => pins.map((p) => [p, p]);

const getDigitalPins = function (this: Blockly.FieldDropdown): [string, string][] {
  return toOptions(getBoardDefinition(useEditorStore.getState().board).digitalPins);
};

const getPwmPins = function (this: Blockly.FieldDropdown): [string, string][] {
  return toOptions(getBoardDefinition(useEditorStore.getState().board).pwmPins);
};

const getAnalogPins = function (this: Blockly.FieldDropdown): [string, string][] {
  return toOptions(getBoardDefinition(useEditorStore.getState().board).analogPins);
};

const BAUD_RATES = [
  ['9600', '9600'],
  ['19200', '19200'],
  ['38400', '38400'],
  ['57600', '57600'],
  ['115200', '115200'],
] as [string, string][];

// ─────────────────────────────────────────────────────────────────────────────
// STRUCTURE BLOCKS
// ─────────────────────────────────────────────────────────────────────────────

/** The root block of every sketch — provides setup() and loop() statements. */
Blockly.Blocks['arduino_program'] = {
  init(this: Blockly.Block): void {
    this.appendDummyInput().appendField(new Blockly.FieldLabel('Arduino Program'), 'TITLE');
    // Labels live on their own rows so nested blocks indent BELOW them in a
    // clean C-shape instead of attaching to the right of the label text.
    this.appendDummyInput().appendField('setup ()  — runs once');
    this.appendStatementInput('SETUP');
    this.appendDummyInput().appendField('loop ()  — runs forever');
    this.appendStatementInput('LOOP');
    this.setInputsInline(false);
    this.setColour(COLOR_STRUCTURE);
    this.setTooltip('Root block. setup() runs once on boot, loop() runs repeatedly.');
  },
};

// ─────────────────────────────────────────────────────────────────────────────
// DIGITAL I/O BLOCKS
// ─────────────────────────────────────────────────────────────────────────────

/** pinMode(pin, mode) */
Blockly.Blocks['arduino_pin_mode'] = {
  init(this: Blockly.Block): void {
    this.appendDummyInput()
      .appendField('pinMode(')
      .appendField(new Blockly.FieldDropdown(getDigitalPins), 'PIN')
      .appendField(',')
      .appendField(
        new Blockly.FieldDropdown([
          ['OUTPUT', 'OUTPUT'],
          ['INPUT', 'INPUT'],
          ['INPUT_PULLUP', 'INPUT_PULLUP'],
        ]),
        'MODE',
      )
      .appendField(')');
    this.setPreviousStatement(true, null);
    this.setNextStatement(true, null);
    this.setColour(COLOR_DIGITAL);
    this.setTooltip('Configure a digital pin as INPUT or OUTPUT.');
  },
};

/** digitalWrite(pin, value) */
Blockly.Blocks['arduino_digital_write'] = {
  init(this: Blockly.Block): void {
    this.appendDummyInput()
      .appendField('digitalWrite(')
      .appendField(new Blockly.FieldDropdown(getDigitalPins), 'PIN')
      .appendField(',')
      .appendField(
        new Blockly.FieldDropdown([
          ['HIGH', 'HIGH'],
          ['LOW', 'LOW'],
        ]),
        'VALUE',
      )
      .appendField(')');
    this.setPreviousStatement(true, null);
    this.setNextStatement(true, null);
    this.setColour(COLOR_DIGITAL);
    this.setTooltip('Write HIGH or LOW to a digital pin.');
  },
};

/** digitalRead(pin) — value block */
Blockly.Blocks['arduino_digital_read'] = {
  init(this: Blockly.Block): void {
    this.appendDummyInput()
      .appendField('digitalRead(')
      .appendField(new Blockly.FieldDropdown(getDigitalPins), 'PIN')
      .appendField(')');
    this.setOutput(true, ['Number', 'String']);
    this.setColour(COLOR_DIGITAL);
    this.setTooltip('Read the digital value (HIGH=1 or LOW=0) from a pin.');
  },
};

/** pulseIn(pin, HIGH|LOW) — value block, returns the pulse length in µs */
Blockly.Blocks['arduino_pulse_in'] = {
  init(this: Blockly.Block): void {
    this.setInputsInline(true);
    this.appendValueInput('PIN').appendField('pulseIn(');
    this.appendDummyInput()
      .appendField(
        new Blockly.FieldDropdown([
          ['HIGH', 'HIGH'],
          ['LOW', 'LOW'],
        ]),
        'STATE',
      )
      .appendField(')');
    this.setOutput(true, ['Number', 'String']);
    this.setColour(COLOR_DIGITAL);
    this.setTooltip(
      'Measure how long a pin stays HIGH or LOW, in microseconds. Put the pin NUMBER in the slot (e.g. 2), not a digitalRead block.',
    );
  },
};

/**
 * digitalWrite(pin, <value>) — the plug-in version of digitalWrite: takes a
 * digitalRead, a variable, HIGH/LOW or any number (0 = LOW, anything else =
 * HIGH), e.g. "LED on pin 13 = digitalRead(button on pin 8)".
 */
Blockly.Blocks['arduino_digital_write_value'] = {
  init(this: Blockly.Block): void {
    this.appendValueInput('VALUE')
      .appendField('digitalWrite pin')
      .appendField(new Blockly.FieldDropdown(getDigitalPins), 'PIN')
      .appendField('value:');
    this.setInputsInline(true);
    this.setPreviousStatement(true, null);
    this.setNextStatement(true, null);
    this.setColour(COLOR_DIGITAL);
    this.setTooltip(
      'Write a value to a digital pin. Plug in digitalRead, a variable, HIGH/LOW, or a number (0 = LOW, anything else = HIGH).',
    );
  },
};

/** HIGH / LOW as a value, to plug into sockets. */
Blockly.Blocks['arduino_high_low'] = {
  init(this: Blockly.Block): void {
    this.appendDummyInput().appendField(
      new Blockly.FieldDropdown([
        ['HIGH', 'HIGH'],
        ['LOW', 'LOW'],
      ]),
      'VALUE',
    );
    this.setOutput(true, ['Number', 'Boolean']);
    this.setColour(COLOR_DIGITAL);
    this.setTooltip('HIGH (1, on) or LOW (0, off).');
  },
};

/**
 * Distance from an HC-SR04 ultrasonic sensor in centimetres. Needs no library:
 * the generator adds a small helper (trigger pulse + pulseIn) to the sketch.
 */
Blockly.Blocks['arduino_ultrasonic_cm'] = {
  init(this: Blockly.Block): void {
    this.appendDummyInput()
      .appendField('📏 distance (cm)  trig')
      .appendField(new Blockly.FieldDropdown(getDigitalPins), 'TRIG')
      .appendField('echo')
      .appendField(new Blockly.FieldDropdown(getDigitalPins), 'ECHO');
    this.setOutput(true, 'Number');
    this.setColour(COLOR_DIGITAL);
    this.setTooltip(
      'Distance in cm measured by an HC-SR04 ultrasonic sensor (about 2–400 cm). Reads 0 when nothing is in range.',
    );
  },
};

// ─────────────────────────────────────────────────────────────────────────────
// VARIABLES & CODE
// ─────────────────────────────────────────────────────────────────────────────

/** C++ types students pick from, with a plain-words hint. */
export const ARDUINO_VAR_TYPES: [string, string][] = [
  ['int (whole number)', 'int'],
  ['long (big whole number)', 'long'],
  ['float (decimal number)', 'float'],
  ['bool (true / false)', 'bool'],
  ['String (text)', 'String'],
];

/**
 * "int distance = <value>": a variable with a type the student chooses. The
 * variable is declared once at the top of the sketch (so setup and loop both
 * see it) and set to the value where the block sits. The ordinary Variables
 * blocks (set / change / get) work on it too.
 */
Blockly.Blocks['arduino_declare_var'] = {
  init(this: Blockly.Block): void {
    this.appendValueInput('VALUE')
      .appendField(new Blockly.FieldDropdown(ARDUINO_VAR_TYPES), 'TYPE')
      .appendField(new Blockly.FieldVariable('value'), 'VAR')
      .appendField('=');
    this.setInputsInline(true);
    this.setPreviousStatement(true, null);
    this.setNextStatement(true, null);
    this.setStyle('variable_blocks');
    this.setTooltip(
      'Make a variable of this type and store a value in it. int: whole numbers up to 32767 on Uno. long: bigger whole numbers (use for pulseIn and millis). float: decimals like 17.5.',
    );
  },
};

/**
 * A C++ expression typed as text, used as a value: variables, maths and
 * comparisons, e.g. "duration * 0.0343 / 2" or "distance < 10 && distance > 0".
 * Unlike a Text block it is NOT put in quotes.
 */
Blockly.Blocks['arduino_expression'] = {
  init(this: Blockly.Block): void {
    this.appendDummyInput()
      .appendField('ƒ')
      .appendField(new Blockly.FieldTextInput('distance < 10'), 'EXPR');
    this.setOutput(true, null);
    this.setStyle('logic_blocks');
    this.setTooltip(
      'Type a C++ expression with your variables, maths and comparisons, e.g. duration * 0.0343 / 2 or distance < 10. It is used as code, not as text.',
    );
  },
};

// ─────────────────────────────────────────────────────────────────────────────
// ANALOG I/O BLOCKS
// ─────────────────────────────────────────────────────────────────────────────

/** analogRead(pin) — value block, returns 0–1023 */
Blockly.Blocks['arduino_analog_read'] = {
  init(this: Blockly.Block): void {
    this.appendDummyInput()
      .appendField('analogRead(')
      .appendField(new Blockly.FieldDropdown(getAnalogPins), 'PIN')
      .appendField(')');
    this.setOutput(true, ['Number', 'String']);
    this.setColour(COLOR_ANALOG);
    this.setTooltip('Read an analog value from a pin (0–1023).');
  },
};

/** analogWrite(pin, value 0–255) — PWM output */
Blockly.Blocks['arduino_analog_write'] = {
  init(this: Blockly.Block): void {
    this.appendValueInput('VALUE')

      .appendField('analogWrite pin')
      .appendField(new Blockly.FieldDropdown(getPwmPins), 'PIN')
      .appendField('value:');
    this.setInputsInline(false);
    this.setPreviousStatement(true, null);
    this.setNextStatement(true, null);
    this.setColour(COLOR_ANALOG);
    this.setTooltip('Write a PWM value (0–255) to a PWM-capable pin.');
  },
};

/** One line of C++, for things that have no block of their own. */
Blockly.Blocks['arduino_statement'] = {
  init(this: Blockly.Block): void {
    this.appendDummyInput()
      .appendField('C++')
      .appendField(new Blockly.FieldTextInput('randomSeed(analogRead(A0))'), 'CODE');
    this.setPreviousStatement(true, null);
    this.setNextStatement(true, null);
    this.setColour(COLOR_STRUCTURE);
    this.setTooltip('Runs one line of C++ exactly as typed. For things that have no block yet.');
  },
};

// ─────────────────────────────────────────────────────────────────────────────
// BUZZER, SENSORS AND LIGHTS
// Each block sets its part up by itself where it can. Code: arduino-generator.ts;
// cpp-to-blocks.ts turns that code back into the same blocks.
// ─────────────────────────────────────────────────────────────────────────────

const statement = (block: Blockly.Block, colour: string, tooltip: string) => {
  block.setInputsInline(true);
  block.setPreviousStatement(true, null);
  block.setNextStatement(true, null);
  block.setColour(colour);
  block.setTooltip(tooltip);
};
const pinField = () => new Blockly.FieldDropdown(getDigitalPins);

Blockly.Blocks['arduino_tone'] = {
  init(this: Blockly.Block): void {
    this.appendValueInput('FREQ')
      .setCheck('Number')
      .appendField('🔔 play tone on pin')
      .appendField(pinField(), 'PIN')
      .appendField('at');
    this.appendDummyInput().appendField('Hz');
    statement(
      this,
      COLOR_SOUND,
      'Plays a note on a buzzer until "stop tone". 262 is C, 294 D, 330 E, 349 F, 392 G, 440 A.',
    );
  },
};

Blockly.Blocks['arduino_tone_for'] = {
  init(this: Blockly.Block): void {
    this.appendValueInput('FREQ')
      .setCheck('Number')
      .appendField('🔔 play tone on pin')
      .appendField(pinField(), 'PIN')
      .appendField('at');
    this.appendValueInput('MS').setCheck('Number').appendField('Hz for');
    this.appendDummyInput().appendField('ms');
    statement(
      this,
      COLOR_SOUND,
      'Starts a note that stops by itself. The program goes on at once: add a delay before the next note.',
    );
  },
};

Blockly.Blocks['arduino_no_tone'] = {
  init(this: Blockly.Block): void {
    this.appendDummyInput().appendField('🔕 stop tone on pin').appendField(pinField(), 'PIN');
    statement(this, COLOR_SOUND, 'Stops the buzzer.');
  },
};

Blockly.Blocks['arduino_dht_read'] = {
  init(this: Blockly.Block): void {
    this.appendDummyInput()
      .appendField('🌡')
      .appendField(
        new Blockly.FieldDropdown([
          ['temperature °C', 'C'],
          ['temperature °F', 'F'],
          ['humidity %', 'H'],
        ]),
        'WHAT',
      )
      .appendField('from')
      .appendField(
        new Blockly.FieldDropdown([
          ['DHT11', 'DHT11'],
          ['DHT22', 'DHT22'],
        ]),
        'MODEL',
      )
      .appendField('on pin')
      .appendField(pinField(), 'PIN');
    this.setOutput(true, 'Number');
    this.setColour(COLOR_SENSOR);
    this.setTooltip(
      'Reads a DHT11 or DHT22 sensor. It measures about every 2 seconds, so wait 2 seconds between readings. "nan" means the sensor did not answer.',
    );
  },
};

Blockly.Blocks['arduino_ir_setup'] = {
  init(this: Blockly.Block): void {
    this.appendDummyInput()
      .appendField('📡 set up IR receiver on pin')
      .appendField(pinField(), 'PIN');
    statement(this, COLOR_SENSOR, 'Put this in setup, before reading the remote.');
  },
};

Blockly.Blocks['arduino_ir_button'] = {
  init(this: Blockly.Block): void {
    this.appendDummyInput().appendField('📡 IR remote button pressed');
    this.setOutput(true, 'Number');
    this.setColour(COLOR_SENSOR);
    this.setTooltip(
      'The code of the button that was just pressed, or -1 if none. Each press is given only once, so store it in a variable first.',
    );
  },
};

/** Codes as the IRremote library reports them, for the common 20-key kit remote. */
export const IR_BUTTONS: [string, string][] = [
  ['0', '22'],
  ['1', '12'],
  ['2', '24'],
  ['3', '94'],
  ['4', '8'],
  ['5', '28'],
  ['6', '90'],
  ['7', '66'],
  ['8', '82'],
  ['9', '74'],
  ['POWER', '69'],
  ['MENU', '71'],
  ['TEST', '68'],
  ['+', '64'],
  ['−', '25'],
  ['BACK', '67'],
  ['⏮', '7'],
  ['▶', '21'],
  ['⏭', '9'],
  ['C', '13'],
];

Blockly.Blocks['arduino_ir_key'] = {
  init(this: Blockly.Block): void {
    this.appendDummyInput()
      .appendField('IR button')
      .appendField(new Blockly.FieldDropdown(IR_BUTTONS), 'KEY');
    this.setOutput(true, 'Number');
    this.setColour(COLOR_SENSOR);
    this.setTooltip('The code of one button on the remote, to compare with the button pressed.');
  },
};

const showNow = () => new Blockly.FieldCheckbox(true);

Blockly.Blocks['arduino_neo_setup'] = {
  init(this: Blockly.Block): void {
    this.appendDummyInput()
      .appendField('🌈 set up NeoPixels on pin')
      .appendField(pinField(), 'PIN')
      .appendField('with')
      .appendField(new Blockly.FieldNumber(16, 1, 300, 1), 'COUNT')
      .appendField('lights');
    statement(this, COLOR_NEO, 'Put this in setup. Say how many lights your strip or ring has.');
  },
};

Blockly.Blocks['arduino_neo_set'] = {
  init(this: Blockly.Block): void {
    this.appendValueInput('INDEX').setCheck('Number').appendField('🌈 light');
    this.appendValueInput('COLOUR').setCheck('Colour').appendField('to');
    this.appendDummyInput()
      .appendField('on pin')
      .appendField(pinField(), 'PIN')
      .appendField('show now')
      .appendField(showNow(), 'SHOW');
    statement(
      this,
      COLOR_NEO,
      'Colours one light. The first light is number 0. Untick "show now" to change many lights and then show them together.',
    );
  },
};

Blockly.Blocks['arduino_neo_fill'] = {
  init(this: Blockly.Block): void {
    this.appendValueInput('COLOUR').setCheck('Colour').appendField('🌈 all lights to');
    this.appendDummyInput()
      .appendField('on pin')
      .appendField(pinField(), 'PIN')
      .appendField('show now')
      .appendField(showNow(), 'SHOW');
    statement(this, COLOR_NEO, 'Gives every light the same colour.');
  },
};

Blockly.Blocks['arduino_neo_clear'] = {
  init(this: Blockly.Block): void {
    this.appendDummyInput()
      .appendField('🌈 lights off on pin')
      .appendField(pinField(), 'PIN')
      .appendField('show now')
      .appendField(showNow(), 'SHOW');
    statement(this, COLOR_NEO, 'Turns every light off.');
  },
};

Blockly.Blocks['arduino_neo_brightness'] = {
  init(this: Blockly.Block): void {
    this.appendValueInput('LEVEL').setCheck('Number').appendField('🌈 brightness');
    this.appendDummyInput().appendField('(0–255) on pin').appendField(pinField(), 'PIN');
    statement(this, COLOR_NEO, 'How bright all lights are. Set it once, before choosing colours.');
  },
};

Blockly.Blocks['arduino_neo_show'] = {
  init(this: Blockly.Block): void {
    this.appendDummyInput().appendField('🌈 show lights on pin').appendField(pinField(), 'PIN');
    statement(this, COLOR_NEO, 'Sends the new colours to the lights.');
  },
};

/** Colour names and their red, green and blue. */
export const NEO_COLOURS: [string, string][] = [
  ['🔴 red', '255, 0, 0'],
  ['🟠 orange', '255, 80, 0'],
  ['🟡 yellow', '255, 180, 0'],
  ['🟢 green', '0, 255, 0'],
  ['🩵 cyan', '0, 255, 255'],
  ['🔵 blue', '0, 0, 255'],
  ['🟣 purple', '150, 0, 255'],
  ['🩷 pink', '255, 0, 100'],
  ['⚪ white', '255, 255, 255'],
  ['⚫ off', '0, 0, 0'],
];

const colourValue = (block: Blockly.Block, tooltip: string) => {
  block.setInputsInline(true);
  block.setOutput(true, 'Colour');
  block.setColour(COLOR_NEO);
  block.setTooltip(tooltip);
};

Blockly.Blocks['arduino_colour'] = {
  init(this: Blockly.Block): void {
    this.appendDummyInput().appendField(new Blockly.FieldDropdown(NEO_COLOURS), 'RGB');
    colourValue(this, 'A colour for a NeoPixel light.');
  },
};

Blockly.Blocks['arduino_colour_rgb'] = {
  init(this: Blockly.Block): void {
    this.appendValueInput('R').setCheck('Number').appendField('red');
    this.appendValueInput('G').setCheck('Number').appendField('green');
    this.appendValueInput('B').setCheck('Number').appendField('blue');
    colourValue(this, 'Mix your own colour. Each number goes from 0 to 255.');
  },
};

Blockly.Blocks['arduino_colour_hue'] = {
  init(this: Blockly.Block): void {
    this.appendValueInput('HUE').setCheck('Number').appendField('rainbow colour');
    this.appendDummyInput().appendField(
      new Blockly.FieldDropdown([
        ['(0–360)', 'DEG'],
        ['(0–65535)', 'RAW'],
      ]),
      'UNIT',
    );
    colourValue(this, 'Goes round the rainbow: 0 is red, 120 green, 240 blue, 360 red again.');
  },
};

const CLOCK_CHIPS: [string, string][] = [
  ['DS1307', 'DS1307'],
  ['DS3231', 'DS3231'],
];

Blockly.Blocks['arduino_clock_setup'] = {
  init(this: Blockly.Block): void {
    this.appendDummyInput()
      .appendField('🕒 set up clock module')
      .appendField(new Blockly.FieldDropdown(CLOCK_CHIPS), 'CHIP');
    statement(
      this,
      COLOR_CLOCK,
      'Put this in setup. If the clock has lost its time, it is set to the moment your code was built.',
    );
  },
};

Blockly.Blocks['arduino_clock_read'] = {
  init(this: Blockly.Block): void {
    this.appendDummyInput()
      .appendField('🕒')
      .appendField(
        new Blockly.FieldDropdown([
          ['hour', 'hour'],
          ['minute', 'minute'],
          ['second', 'second'],
          ['day', 'day'],
          ['month', 'month'],
          ['year', 'year'],
          ['day of the week', 'dayOfTheWeek'],
        ]),
        'PART',
      )
      .appendField('now');
    this.setOutput(true, 'Number');
    this.setColour(COLOR_CLOCK);
    this.setTooltip(
      'A number from the clock. Hours go from 0 to 23. Day of the week: 0 is Sunday.',
    );
  },
};

Blockly.Blocks['arduino_clock_text'] = {
  init(this: Blockly.Block): void {
    this.appendDummyInput()
      .appendField('🕒')
      .appendField(
        new Blockly.FieldDropdown([
          ['time', 'false'],
          ['date', 'true'],
        ]),
        'WHAT',
      )
      .appendField('as text');
    this.setOutput(true, 'String');
    this.setColour(COLOR_CLOCK);
    this.setTooltip('Ready to print: 09:05:30, or 31/12/2026 for the date.');
  },
};

Blockly.Blocks['arduino_clock_set'] = {
  init(this: Blockly.Block): void {
    const n = (value: number, min: number, max: number) =>
      new Blockly.FieldNumber(value, min, max, 1);
    this.appendDummyInput()
      .appendField('🕒 set clock to')
      .appendField(n(12, 0, 23), 'HOUR')
      .appendField(':')
      .appendField(n(0, 0, 59), 'MINUTE')
      .appendField(' day')
      .appendField(n(1, 1, 31), 'DAY')
      .appendField('month')
      .appendField(n(1, 1, 12), 'MONTH')
      .appendField('year')
      .appendField(n(2027, 2000, 2099), 'YEAR');
    statement(this, COLOR_CLOCK, 'Use it once to set the clock. In loop it would stop the time.');
  },
};

const fileField = () => new Blockly.FieldTextInput('LOG.TXT');

Blockly.Blocks['arduino_sd_setup'] = {
  init(this: Blockly.Block): void {
    this.appendDummyInput()
      .appendField('💾 set up SD card, CS on pin')
      .appendField(pinField(), 'PIN');
    statement(
      this,
      COLOR_SD,
      'Put this in setup. On an Uno the other wires go to 11 (DI), 12 (DO) and 13 (SCK).',
    );
  },
};

Blockly.Blocks['arduino_sd_write'] = {
  init(this: Blockly.Block): void {
    this.appendValueInput('VALUE').appendField('💾 add line');
    this.appendDummyInput().appendField('to file').appendField(fileField(), 'FILE');
    statement(
      this,
      COLOR_SD,
      'Adds a line at the end of the file. The file is made if it is not there. Names: up to 8 letters, a dot and 3 letters.',
    );
  },
};

Blockly.Blocks['arduino_sd_read'] = {
  init(this: Blockly.Block): void {
    this.appendDummyInput().appendField('💾 text in file').appendField(fileField(), 'FILE');
    this.setOutput(true, 'String');
    this.setColour(COLOR_SD);
    this.setTooltip(
      'Everything in the file (the first 500 letters, because an Uno has little memory). Empty if there is no such file.',
    );
  },
};

Blockly.Blocks['arduino_sd_delete'] = {
  init(this: Blockly.Block): void {
    this.appendDummyInput().appendField('💾 delete file').appendField(fileField(), 'FILE');
    statement(this, COLOR_SD, 'Removes the file from the card.');
  },
};

// ─────────────────────────────────────────────────────────────────────────────
// SERVO MOTOR BLOCKS
// Each block attaches its servo by itself (and again after "release"), so
// there is no setup block to forget. Code: arduino-generator.ts.
// ─────────────────────────────────────────────────────────────────────────────

/** Turn a hobby servo (SG90, MG996R…) to an angle. */
Blockly.Blocks['arduino_servo_write'] = {
  init(this: Blockly.Block): void {
    this.appendValueInput('ANGLE')
      .setCheck('Number')
      .appendField('turn servo on pin')
      .appendField(new Blockly.FieldDropdown(getPwmPins), 'PIN')
      .appendField('to');
    this.appendDummyInput().appendField('degrees');
    this.setInputsInline(true);
    this.setPreviousStatement(true, null);
    this.setNextStatement(true, null);
    this.setColour(COLOR_ANALOG);
    this.setTooltip(
      'Moves a servo to an angle from 0 to 180 degrees and holds it there. ' +
        'Wires: brown/black to GND, red to 5V, orange/yellow to this pin.',
    );
  },
};

/** Move a servo smoothly from one angle to another. */
Blockly.Blocks['arduino_servo_sweep'] = {
  init(this: Blockly.Block): void {
    this.appendDummyInput()
      .appendField('sweep servo on pin')
      .appendField(new Blockly.FieldDropdown(getPwmPins), 'PIN');
    this.appendValueInput('FROM').setCheck('Number').appendField('from');
    this.appendValueInput('TO').setCheck('Number').appendField('to');
    this.appendValueInput('SECONDS').setCheck('Number').appendField('degrees in');
    this.appendDummyInput().appendField('seconds');
    this.setInputsInline(true);
    this.setPreviousStatement(true, null);
    this.setNextStatement(true, null);
    this.setColour(COLOR_ANALOG);
    this.setTooltip('Moves a servo smoothly, one degree at a time, and waits until it gets there.');
  },
};

/** Continuous-rotation ("360°") servo speed. */
Blockly.Blocks['arduino_servo_spin'] = {
  init(this: Blockly.Block): void {
    this.appendValueInput('SPEED')
      .setCheck('Number')
      .appendField('spin 360° servo on pin')
      .appendField(new Blockly.FieldDropdown(getPwmPins), 'PIN')
      .appendField('at speed');
    this.appendDummyInput().appendField('%');
    this.setInputsInline(true);
    this.setPreviousStatement(true, null);
    this.setNextStatement(true, null);
    this.setColour(COLOR_ANALOG);
    this.setTooltip(
      'For continuous-rotation servos (wheels): 100 is full speed one way, ' +
        '-100 full speed the other way, 0 stops.',
    );
  },
};

/** Stop sending pulses: the servo goes limp (quiet, saves battery). */
Blockly.Blocks['arduino_servo_release'] = {
  init(this: Blockly.Block): void {
    this.appendDummyInput()
      .appendField('release servo on pin')
      .appendField(new Blockly.FieldDropdown(getPwmPins), 'PIN');
    this.setPreviousStatement(true, null);
    this.setNextStatement(true, null);
    this.setColour(COLOR_ANALOG);
    this.setTooltip(
      'Lets the servo go loose: it stops holding its angle and stops buzzing. ' +
        'Turning it again picks it back up.',
    );
  },
};

// ─────────────────────────────────────────────────────────────────────────────
// LCD DISPLAY BLOCKS (I2C — LiquidCrystal_I2C)
// ─────────────────────────────────────────────────────────────────────────────

/** Configure I2C address and dimensions for an I2C LCD display. */
Blockly.Blocks['arduino_lcd_init'] = {
  init(this: Blockly.Block): void {
    this.appendDummyInput()
      .appendField('setup I2C LCD at')
      .appendField(
        new Blockly.FieldDropdown([
          ['0x27', '0x27'],
          ['0x3F', '0x3F'],
        ]),
        'ADDR',
      )
      .appendField('size')
      .appendField(
        new Blockly.FieldDropdown([
          ['16x2', '16x2'],
          ['20x4', '20x4'],
        ]),
        'SIZE',
      );
    this.setPreviousStatement(true, null);
    this.setNextStatement(true, null);
    this.setColour(COLOR_LCD);
    this.setTooltip(
      'Initializes the I2C LCD and turns on its backlight. Place in setup() ' +
        '(wires: GND→GND, VCC→5V, SDA→A4/21, SCL→A5/22).',
    );
  },
};

/** Set cursor position and print text/number onto the LCD in one block. */
Blockly.Blocks['arduino_lcd_print_at'] = {
  init(this: Blockly.Block): void {
    this.appendValueInput('TEXT').setCheck(null).appendField('LCD print');
    this.appendValueInput('COL').setCheck('Number').appendField('at col');
    this.appendValueInput('ROW').setCheck('Number').appendField('row');
    this.setInputsInline(true);
    this.setPreviousStatement(true, null);
    this.setNextStatement(true, null);
    this.setColour(COLOR_LCD);
    this.setTooltip('Moves the LCD cursor to (col, row) and prints text or numbers.');
  },
};

/** Move the LCD cursor to (col, row). */
Blockly.Blocks['arduino_lcd_set_cursor'] = {
  init(this: Blockly.Block): void {
    this.appendValueInput('COL').setCheck('Number').appendField('LCD set cursor col');
    this.appendValueInput('ROW').setCheck('Number').appendField('row');
    this.setInputsInline(true);
    this.setPreviousStatement(true, null);
    this.setNextStatement(true, null);
    this.setColour(COLOR_LCD);
    this.setTooltip('Moves the LCD cursor to column (0–15) and row (0–1).');
  },
};

/** Print text or a number at the current LCD cursor position. */
Blockly.Blocks['arduino_lcd_print'] = {
  init(this: Blockly.Block): void {
    this.appendValueInput('TEXT').setCheck(null).appendField('LCD print');
    this.setInputsInline(true);
    this.setPreviousStatement(true, null);
    this.setNextStatement(true, null);
    this.setColour(COLOR_LCD);
    this.setTooltip('Prints text or a number at the current LCD cursor position.');
  },
};

/** Clear everything currently shown on the LCD. */
Blockly.Blocks['arduino_lcd_clear'] = {
  init(this: Blockly.Block): void {
    this.appendDummyInput().appendField('LCD clear');
    this.setPreviousStatement(true, null);
    this.setNextStatement(true, null);
    this.setColour(COLOR_LCD);
    this.setTooltip('Clears all text from the LCD screen and resets the cursor to (0, 0).');
  },
};

/** Turn the LCD backlight on or off. */
Blockly.Blocks['arduino_lcd_backlight'] = {
  init(this: Blockly.Block): void {
    this.appendDummyInput()
      .appendField('LCD backlight')
      .appendField(
        new Blockly.FieldDropdown([
          ['ON', 'ON'],
          ['OFF', 'OFF'],
        ]),
        'STATE',
      );
    this.setPreviousStatement(true, null);
    this.setNextStatement(true, null);
    this.setColour(COLOR_LCD);
    this.setTooltip('Turns the LCD backlight on or off.');
  },
};

// ─────────────────────────────────────────────────────────────────────────────
// OLED DISPLAY BLOCKS (I2C — Adafruit SSD1306)
// ─────────────────────────────────────────────────────────────────────────────

/** Configure I2C address and pixel size for an SSD1306 OLED display. */
Blockly.Blocks['arduino_oled_init'] = {
  init(this: Blockly.Block): void {
    this.appendDummyInput()
      .appendField('setup I2C OLED at')
      .appendField(
        new Blockly.FieldDropdown([
          ['0x3C', '0x3C'],
          ['0x3D', '0x3D'],
        ]),
        'ADDR',
      )
      .appendField('size')
      .appendField(
        new Blockly.FieldDropdown([
          ['128x64', '128x64'],
          ['128x32', '128x32'],
        ]),
        'SIZE',
      );
    this.setPreviousStatement(true, null);
    this.setNextStatement(true, null);
    this.setColour(COLOR_OLED);
    this.setTooltip(
      'Initializes the SSD1306 I2C OLED screen. Place in setup() ' +
        '(wires: GND→GND, VCC→3.3V/5V, SDA→A4/21, SCL→A5/22).',
    );
  },
};

/** Print text or a number at (x, y) on the OLED and update the screen. */
Blockly.Blocks['arduino_oled_print_at'] = {
  init(this: Blockly.Block): void {
    this.appendValueInput('TEXT').setCheck(null).appendField('OLED print');
    this.appendValueInput('X').setCheck('Number').appendField('at x');
    this.appendValueInput('Y').setCheck('Number').appendField('y');
    this.appendDummyInput()
      .appendField('size')
      .appendField(
        new Blockly.FieldDropdown([
          ['1', '1'],
          ['2', '2'],
          ['3', '3'],
        ]),
        'SIZE',
      );
    this.setInputsInline(true);
    this.setPreviousStatement(true, null);
    this.setNextStatement(true, null);
    this.setColour(COLOR_OLED);
    this.setTooltip('Prints text or a number at pixel (x, y) and refreshes the OLED.');
  },
};

/** Draw an outlined or filled rectangle on the OLED and update the screen. */
Blockly.Blocks['arduino_oled_draw_rect'] = {
  init(this: Blockly.Block): void {
    this.appendDummyInput()
      .appendField('OLED')
      .appendField(
        new Blockly.FieldDropdown([
          ['outline', 'OUTLINE'],
          ['fill', 'FILL'],
        ]),
        'MODE',
      )
      .appendField('rect');
    this.appendValueInput('X').setCheck('Number').appendField('x');
    this.appendValueInput('Y').setCheck('Number').appendField('y');
    this.appendValueInput('W').setCheck('Number').appendField('w');
    this.appendValueInput('H').setCheck('Number').appendField('h');
    this.setInputsInline(true);
    this.setPreviousStatement(true, null);
    this.setNextStatement(true, null);
    this.setColour(COLOR_OLED);
    this.setTooltip('Draws a rectangle on the OLED screen and refreshes it.');
  },
};

/** Draw an outlined or filled circle on the OLED and update the screen. */
Blockly.Blocks['arduino_oled_draw_circle'] = {
  init(this: Blockly.Block): void {
    this.appendDummyInput()
      .appendField('OLED')
      .appendField(
        new Blockly.FieldDropdown([
          ['outline', 'OUTLINE'],
          ['fill', 'FILL'],
        ]),
        'MODE',
      )
      .appendField('circle');
    this.appendValueInput('X').setCheck('Number').appendField('x');
    this.appendValueInput('Y').setCheck('Number').appendField('y');
    this.appendValueInput('R').setCheck('Number').appendField('r');
    this.setInputsInline(true);
    this.setPreviousStatement(true, null);
    this.setNextStatement(true, null);
    this.setColour(COLOR_OLED);
    this.setTooltip('Draws a circle on the OLED screen and refreshes it.');
  },
};

/** Clear the OLED screen. */
Blockly.Blocks['arduino_oled_clear'] = {
  init(this: Blockly.Block): void {
    this.appendDummyInput().appendField('OLED clear');
    this.setPreviousStatement(true, null);
    this.setNextStatement(true, null);
    this.setColour(COLOR_OLED);
    this.setTooltip('Clears all pixels from the OLED screen.');
  },
};

/** Invert OLED colors (black-on-white vs white-on-black). */
Blockly.Blocks['arduino_oled_invert'] = {
  init(this: Blockly.Block): void {
    this.appendDummyInput()
      .appendField('OLED invert')
      .appendField(
        new Blockly.FieldDropdown([
          ['ON', 'ON'],
          ['OFF', 'OFF'],
        ]),
        'STATE',
      );
    this.setPreviousStatement(true, null);
    this.setNextStatement(true, null);
    this.setColour(COLOR_OLED);
    this.setTooltip('Inverts the OLED display colors (white background vs black background).');
  },
};

// ─────────────────────────────────────────────────────────────────────────────
// ESP32-CAM BLOCKS (AI-Thinker esp_camera.h)
// ─────────────────────────────────────────────────────────────────────────────

/** Initialize ESP32-CAM with AI-Thinker pinout, frame size, and JPEG quality. */
Blockly.Blocks['arduino_cam_init'] = {
  init(this: Blockly.Block): void {
    this.appendDummyInput()
      .appendField('setup ESP32-CAM size')
      .appendField(
        new Blockly.FieldDropdown([
          ['QVGA (320×240)', 'FRAMESIZE_QVGA'],
          ['VGA (640×480)', 'FRAMESIZE_VGA'],
          ['SVGA (800×600)', 'FRAMESIZE_SVGA'],
          ['HD (1280×720)', 'FRAMESIZE_HD'],
        ]),
        'SIZE',
      )
      .appendField('quality')
      .appendField(new Blockly.FieldNumber(12, 4, 63, 1), 'QUALITY');
    this.setPreviousStatement(true, null);
    this.setNextStatement(true, null);
    this.setColour(COLOR_CAM);
    this.setTooltip('Initializes the AI-Thinker ESP32-CAM camera sensor (place in setup()).');
  },
};

/** Capture a JPEG photo frame and return its byte size (0 on failure). */
Blockly.Blocks['arduino_cam_capture'] = {
  init(this: Blockly.Block): void {
    this.appendDummyInput().appendField('camera capture photo size (bytes)');
    this.setOutput(true, 'Number');
    this.setColour(COLOR_CAM);
    this.setTooltip(
      'Captures a JPEG frame from ESP32-CAM, returns the buffer size in bytes, and releases the buffer.',
    );
  },
};

/** Control the onboard ESP32-CAM flash LED (GPIO 4). */
Blockly.Blocks['arduino_cam_flash'] = {
  init(this: Blockly.Block): void {
    this.appendDummyInput()
      .appendField('camera flash LED')
      .appendField(
        new Blockly.FieldDropdown([
          ['ON', 'HIGH'],
          ['OFF', 'LOW'],
        ]),
        'STATE',
      );
    this.setPreviousStatement(true, null);
    this.setNextStatement(true, null);
    this.setColour(COLOR_CAM);
    this.setTooltip('Turns the ESP32-CAM onboard white flash LED (GPIO 4) ON or OFF.');
  },
};

/** Deinitialize ESP32-CAM camera to save power. */
Blockly.Blocks['arduino_cam_deinit'] = {
  init(this: Blockly.Block): void {
    this.appendDummyInput().appendField('camera stop');
    this.setPreviousStatement(true, null);
    this.setNextStatement(true, null);
    this.setColour(COLOR_CAM);
    this.setTooltip('Stops the ESP32-CAM camera driver to save power or re-configure.');
  },
};

// ─────────────────────────────────────────────────────────────────────────────
// CONTROL / TIMING BLOCKS
// ─────────────────────────────────────────────────────────────────────────────

/** delay */
Blockly.Blocks['arduino_delay'] = {
  init(this: Blockly.Block): void {
    this.appendValueInput('DELAY_TIME')

      .appendField('delay')
      .appendField(
        new Blockly.FieldDropdown([
          ['ms', 'milli'],
          ['μs', 'micro'],
          ['s', 'sec'],
        ]),
        'TIME_UNIT',
      );
    this.setInputsInline(false);
    this.setPreviousStatement(true, null);
    this.setNextStatement(true, null);
    this.setColour(COLOR_CONTROL);
    this.setTooltip('Pause execution for the given amount of time.');
  },
};

/** millis() — value block, returns elapsed ms */
Blockly.Blocks['arduino_millis'] = {
  init(this: Blockly.Block): void {
    this.appendDummyInput().appendField('millis()');
    this.setOutput(true, ['Number', 'String']);
    this.setColour(COLOR_CONTROL);
    this.setTooltip('Returns the number of milliseconds since the board started.');
  },
};

// ─────────────────────────────────────────────────────────────────────────────
// SERIAL BLOCKS
// ─────────────────────────────────────────────────────────────────────────────

/** Serial.begin(baud) */
Blockly.Blocks['arduino_serial_begin'] = {
  init(this: Blockly.Block): void {
    this.appendDummyInput()
      .appendField('Serial.begin(')
      .appendField(new Blockly.FieldDropdown(BAUD_RATES), 'BAUD')
      .appendField(')');
    this.setPreviousStatement(true, null);
    this.setNextStatement(true, null);
    this.setColour(COLOR_SERIAL);
    this.setTooltip('Initialize serial communication at the given baud rate. Call in setup().');
  },
};

/** Serial.print(value) */
Blockly.Blocks['arduino_serial_print'] = {
  init(this: Blockly.Block): void {
    this.appendValueInput('VALUE').setCheck(null).appendField('Serial.print:');
    this.setInputsInline(false);
    this.setPreviousStatement(true, null);
    this.setNextStatement(true, null);
    this.setColour(COLOR_SERIAL);
    this.setTooltip('Print data to the serial port (no newline).');
  },
};

/** Serial.println(value) */
Blockly.Blocks['arduino_serial_println'] = {
  init(this: Blockly.Block): void {
    this.appendValueInput('VALUE').setCheck(null).appendField('Serial.println:');
    this.setInputsInline(false);
    this.setPreviousStatement(true, null);
    this.setNextStatement(true, null);
    this.setColour(COLOR_SERIAL);
    this.setTooltip('Print data to the serial port, followed by a newline.');
  },
};

/** Serial.available() — bytes waiting in the serial buffer */
Blockly.Blocks['arduino_serial_available'] = {
  init(this: Blockly.Block): void {
    this.appendDummyInput().appendField('Serial.available');
    this.setOutput(true, 'Number');
    this.setColour(COLOR_SERIAL);
    this.setTooltip('Number of bytes available to read from the serial port.');
  },
};

/** Serial.read() — next byte (or -1 if none) */
Blockly.Blocks['arduino_serial_read'] = {
  init(this: Blockly.Block): void {
    this.appendDummyInput().appendField('Serial.read');
    this.setOutput(true, 'Number');
    this.setColour(COLOR_SERIAL);
    this.setTooltip('Read the next byte from the serial port (returns -1 if none).');
  },
};

// Enable is_global_init mutation support on variables_set block
const varSetBlock = Blockly.Blocks['variables_set'] as Record<string, unknown> | undefined;
if (varSetBlock) {
  varSetBlock.domToMutation = function (
    this: Blockly.Block & { is_global_init?: boolean },
    xmlElement: Element,
  ) {
    this.is_global_init = xmlElement.getAttribute('is_global_init') === 'true';
  };
  varSetBlock.mutationToDom = function (this: Blockly.Block & { is_global_init?: boolean }) {
    if (this.is_global_init) {
      const container = Blockly.utils.xml.createElement('mutation');
      container.setAttribute('is_global_init', 'true');
      return container;
    }
    return null;
  };
}
