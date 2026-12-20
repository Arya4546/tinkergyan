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
