/**
 * arduino-generator.ts
 *
 * A Blockly CodeGenerator that emits valid Arduino C++ (a subset of C++11).
 * Handles both custom Arduino blocks and the standard Blockly library blocks
 * exposed in the toolbox (logic, loops, math, variables, procedures).
 *
 * Usage:
 *   import { arduinoGenerator } from './arduino-generator';
 *   const code = arduinoGenerator.workspaceToCode(workspace);
 */
import { CodeGenerator, Names } from 'blockly/core';
import type { Block, Workspace } from 'blockly/core';
import { useEditorStore } from '../../stores/editor.store';
import { ARDUINO_CONSTANTS } from '../../lib/cpp-to-blocks';
import { getBoardDefinition } from '../../lib/boards';

// ─── Operator precedence for C++ ─────────────────────────────────────────────
export enum Order {
  ATOMIC = 0, // Literals, identifiers, function calls
  UNARY = 3, // ! ~ - + (prefix)
  MULTIPLY = 5, // * / %
  ADD = 6, // + -
  RELATIONAL = 9, // < <= > >=
  EQUALITY = 10, // == !=
  LOGICAL_AND = 14, // &&
  LOGICAL_OR = 15, // ||
  ASSIGNMENT = 17, // = += -= etc.
  NONE = 99, // No parentheses needed
}

// ─────────────────────────────────────────────────────────────────────────────
// Generator instance
// ─────────────────────────────────────────────────────────────────────────────
export const arduinoGenerator = new CodeGenerator('Arduino');
arduinoGenerator.INDENT = '  ';

const RESERVED_WORDS =
  'alignas,alignof,and,and_eq,asm,auto,bitand,bitor,bool,break,case,catch,char,char8_t,char16_t,char32_t,class,compl,concept,const,consteval,constexpr,constinit,const_cast,continue,co_await,co_return,co_yield,decltype,default,delete,do,double,dynamic_cast,else,enum,explicit,export,extern,false,float,for,friend,goto,if,inline,int,long,mutable,namespace,new,noexcept,not,not_eq,nullptr,operator,or,or_eq,private,protected,public,register,reinterpret_cast,requires,return,short,signed,sizeof,static,static_assert,static_cast,struct,switch,template,this,thread_local,throw,true,try,typedef,typeid,typename,union,unsigned,using,virtual,void,volatile,wchar_t,while,xor,xor_eq,' +
  'setup,loop,pinMode,digitalWrite,digitalRead,analogRead,analogWrite,delay,delayMicroseconds,millis,micros,Serial,Wire,lcd,oled,tone,noTone,IrReceiver,irButton,DHT,rtc,clockSetup,clockText,SD,sdWriteLine,sdReadFile,sdDelete,HIGH,LOW,INPUT,OUTPUT,INPUT_PULLUP,LED_BUILTIN';

arduinoGenerator.addReservedWords(RESERVED_WORDS);

(arduinoGenerator as any).init = function (workspace: Workspace) {
  this.definitions_ = Object.create(null);
  this.functionNames_ = Object.create(null);
  this.lcdUsed_ = false;
  this.lcdInitialized_ = false;
  this.oledUsed_ = false;
  this.oledInitialized_ = false;
  this.camUsed_ = false;
  this.camInitialized_ = false;
  // Lines setup() must start with, for parts no setup block was placed for.
  this.autoSetup_ = Object.create(null);
  // Types chosen on "int/long/float… variable = value" blocks; finish() makes
  // the declarations use them, whatever order the blocks were generated in.
  this.declaredTypes_ = Object.create(null);

  if (!this.nameDB_) {
    this.nameDB_ = new Names(this.RESERVED_WORDS_ || '');
  } else {
    this.nameDB_.reset();
  }

  this.nameDB_.setVariableMap(workspace.getVariableMap());
  this.nameDB_.populateVariables(workspace);
  this.nameDB_.populateProcedures(workspace);
};

/**
 * Detects Servo instance names referenced in the generated code or definitions.
 * Filters out standard non-servo Arduino objects.
 */
export function detectServoObjects(code: string, definitions?: Record<string, string>): string[] {
  const NON_SERVO = new Set([
    'Serial',
    'Serial1',
    'Serial2',
    'Serial3',
    'SerialUSB',
    'Wire',
    'SPI',
    'WiFi',
    'Server',
    'Client',
    'EEPROM',
    'SD',
    'File',
    'lcd',
    'oled',
    'api',
    'console',
    'Math',
  ]);

  const servos = new Set<string>();

  // 1. Any object with .attach(...) call: <obj>.attach(...)
  const attachMatches = code.matchAll(/\b([a-zA-Z_][a-zA-Z0-9_]*)\.attach\s*\(/g);
  for (const match of attachMatches) {
    const name = match[1];
    if (name && !NON_SERVO.has(name)) {
      servos.add(name);
    }
  }

  // 2. Any object with .write(...), .writeMicroseconds(...), .read(), .attached(), .detach()
  const methodMatches = code.matchAll(
    /\b([a-zA-Z_][a-zA-Z0-9_]*)\.(write|writeMicroseconds|read|attached|detach)\s*\(/g,
  );
  for (const match of methodMatches) {
    const name = match[1];
    if (name && !NON_SERVO.has(name)) {
      if (/servo/i.test(name) || servos.has(name)) {
        servos.add(name);
      }
    }
  }

  // 3. Definitions or variable declarations containing Servo
  if (definitions) {
    for (const val of Object.values(definitions)) {
      if (typeof val === 'string' && /\bServo\s+([a-zA-Z_][a-zA-Z0-9_]*)/.test(val)) {
        const match = val.match(/\bServo\s+([a-zA-Z_][a-zA-Z0-9_]*)/);
        if (match && match[1]) servos.add(match[1]);
      }
    }
  }

  return Array.from(servos);
}

/**
 * Called after all blocks are processed. Prepends global variable declarations
 * collected during generation, then wraps with the Arduino boilerplate header.
 */
(arduinoGenerator as any).finish = function (code: string): string {
  // Ensure auto-injected helper definitions exist before collecting varDecls
  if (this.camUsed_ && !this.camInitialized_ && !this.definitions_['cam_init_helper']) {
    this.definitions_['cam_init_helper'] = CAM_INIT_HELPER;
  }

  // A type the student picked on a declare block beats any guess.
  for (const [name, type] of Object.entries(this.declaredTypes_ as Record<string, string>)) {
    this.definitions_[`var_${name}`] = `${type} ${name} = ${defaultValueFor(type)};`;
  }

  // Collect variable declarations stored by variables_set blocks
  const varDecls = Object.values(this.definitions_).join('\n');

  // Inject AI hat block calls into the loop
  let processedCode = code;
  if (this.definitions_['ai_serial_reader']) {
    const aiHatCalls = Object.keys(this.definitions_)
      .filter((key) => key.startsWith('ai_hat_'))
      .map((key) => `  ${key.replace('ai_hat_', '')}();`)
      .join('\n');

    if (processedCode.includes('void loop() {')) {
      const loopInjection = `void loop() {\n  updateAISerial();\n${aiHatCalls}`;
      processedCode = processedCode.replace('void loop() {', loopInjection);
    } else {
      processedCode += `\nvoid loop() {\n  updateAISerial();\n${aiHatCalls}\n}\n`;
    }

    if (processedCode.includes('void setup() {')) {
      processedCode = processedCode.replace(
        'void setup() {',
        'void setup() {\n  Serial.begin(9600);',
      );
    } else {
      processedCode += `\nvoid setup() {\n  Serial.begin(9600);\n}\n`;
    }
  }

  // Auto-init LCD in setup() when LCD blocks were used without a setup block
  if (this.lcdUsed_ && !this.lcdInitialized_) {
    if (processedCode.includes('void setup() {\n  // empty\n')) {
      processedCode = processedCode.replace(
        'void setup() {\n  // empty\n',
        'void setup() {\n  lcd.init();\n  lcd.backlight();\n',
      );
    } else if (processedCode.includes('void setup() {')) {
      processedCode = processedCode.replace(
        'void setup() {',
        'void setup() {\n  lcd.init();\n  lcd.backlight();',
      );
    } else {
      processedCode = `void setup() {\n  lcd.init();\n  lcd.backlight();\n}\n\n${processedCode}`;
    }
  }

  // Auto-init OLED in setup() when OLED blocks were used without a setup block
  if (this.oledUsed_ && !this.oledInitialized_) {
    const oledInitSnippet =
      '  oled.begin(SSD1306_SWITCHCAPVCC, 0x3C);\n  oled.clearDisplay();\n  oled.setTextColor(SSD1306_WHITE);\n  oled.display();\n';
    if (processedCode.includes('void setup() {\n  // empty\n')) {
      processedCode = processedCode.replace(
        'void setup() {\n  // empty\n',
        `void setup() {\n${oledInitSnippet}`,
      );
    } else if (processedCode.includes('void setup() {')) {
      processedCode = processedCode.replace(
        'void setup() {',
        `void setup() {\n${oledInitSnippet.trimEnd()}`,
      );
    } else {
      processedCode = `void setup() {\n${oledInitSnippet}}\n\n${processedCode}`;
    }
  }

  // Auto-init ESP32-CAM in setup() when capture/flash/stop blocks are used without a setup block
  if (this.camUsed_ && !this.camInitialized_) {
    const camInitSnippet = '  camInit(FRAMESIZE_QVGA, 12);\n';
    if (processedCode.includes('void setup() {\n  // empty\n')) {
      processedCode = processedCode.replace(
        'void setup() {\n  // empty\n',
        `void setup() {\n${camInitSnippet}`,
      );
    } else if (processedCode.includes('void setup() {')) {
      processedCode = processedCode.replace(
        'void setup() {',
        `void setup() {\n${camInitSnippet.trimEnd()}`,
      );
    } else {
      processedCode = `void setup() {\n${camInitSnippet}}\n\n${processedCode}`;
    }
  }

  const autoSetup = Object.values(this.autoSetup_ as Record<string, string>)
    .filter(Boolean)
    .map((line) => `  ${line}\n`)
    .join('');
  if (autoSetup) {
    processedCode = processedCode.includes('void setup() {')
      ? processedCode.replace(
          /void setup\(\) \{\n(?: {2}\/\/ empty\n)?/,
          () => `void setup() {\n${autoSetup}`,
        )
      : `void setup() {\n${autoSetup}}\n\n${processedCode}`;
  }

  // Board-aware header: use the correct include for the selected board
  const board = useEditorStore.getState().board;
  let include = '#include <Arduino.h>';
  if (board === 'esp8266:esp8266:nodemcuv2') {
    include = '#include <ESP8266WiFi.h>';
  }
  let header = `// Generated by Tinkergyan Block Editor\n${include}\n`;
  const needsWire =
    this.lcdUsed_ ||
    this.oledUsed_ ||
    processedCode.includes('LiquidCrystal_I2C') ||
    processedCode.includes('Adafruit_SSD1306');
  if (needsWire && !processedCode.includes('<Wire.h>')) {
    header += '#include <Wire.h>\n';
  }
  if (
    (this.lcdUsed_ || processedCode.includes('LiquidCrystal_I2C')) &&
    !processedCode.includes('<LiquidCrystal_I2C.h>')
  ) {
    header += '#include <LiquidCrystal_I2C.h>\n';
  }
  if (this.oledUsed_ || processedCode.includes('Adafruit_SSD1306')) {
    if (!processedCode.includes('<Adafruit_GFX.h>')) header += '#include <Adafruit_GFX.h>\n';
    if (!processedCode.includes('<Adafruit_SSD1306.h>'))
      header += '#include <Adafruit_SSD1306.h>\n';
  }
  if (
    this.camUsed_ ||
    processedCode.includes('esp_camera_') ||
    processedCode.includes('camInit(') ||
    processedCode.includes('camCaptureBytes(')
  ) {
    if (!processedCode.includes('esp_camera.h')) {
      header += '#include "esp_camera.h"\n';
    }
  }
  if (processedCode.includes('LED_BUILTIN') || (varDecls && varDecls.includes('LED_BUILTIN'))) {
    // Only kicks in when the installed board package doesn't already define
    // LED_BUILTIN itself (#ifndef guard). Was hardcoded to pin 2 for every
    // board — wrong, and actively dangerous, for ESP32-C3, where GPIO2 is a
    // strapping/boot pin. getBoardDefinition's builtinLed is the single
    // source of truth shared with hardware-binding.ts and ArduinoSimEngine.ts.
    const builtinLed = getBoardDefinition(board).builtinLed;
    header += `\n#ifndef LED_BUILTIN\n#define LED_BUILTIN ${builtinLed}\n#endif\n`;
  }

  const all = `${varDecls}\n${processedCode}`;
  if (/\bDHT\s+\w+\(/.test(all)) header += '#include <DHT.h>\n';
  if (/\bRTC_DS(1307|3231)\b/.test(all)) header += '#include <RTClib.h>\n';
  if (/\bSD\./.test(all)) header += '#include <SPI.h>\n#include <SD.h>\n';
  if (/\bAdafruit_NeoPixel\b/.test(all)) header += '#include <Adafruit_NeoPixel.h>\n';
  if (/\bIrReceiver\b/.test(all)) {
    // tone() and the IR library both want Timer2 on Uno/Nano; servos need Timer1.
    if (board.startsWith('arduino:avr:') && /\btone\(/.test(all) && !/\bServo\b/.test(all)) {
      header += '#define IR_USE_AVR_TIMER1\n';
    }
    header += '#include <IRremote.hpp>\n';
  }

  // Detect any Servo objects referenced in the sketch
  const servoObjects = detectServoObjects(processedCode, this.definitions_);
  const servoDeclarations: string[] = [];
  if (servoObjects.length > 0) {
    // ESP32Servo is ESP32-only; ESP8266 and AVR use the classic Servo.h.
    const isEsp32Board = board.startsWith('esp32:');
    const servoInclude = isEsp32Board ? '<ESP32Servo.h>' : '<Servo.h>';
    if (
      !header.includes(servoInclude) &&
      !processedCode.includes(servoInclude) &&
      !header.includes('<Servo.h>') &&
      !processedCode.includes('<Servo.h>')
    ) {
      header += `#include ${servoInclude}\n`;
    }
    for (const servo of servoObjects) {
      delete this.definitions_[`var_${servo}`];
      const declPattern = new RegExp(`\\bServo\\s+${servo}\\b`);
      if (!declPattern.test(varDecls) && !declPattern.test(processedCode)) {
        servoDeclarations.push(`Servo ${servo};`);
      }
    }
  }

  // Hardware objects first, then variables, then helper functions (blank line before each).
  const isHwObject = (k: string) =>
    k.startsWith('servo_object_') ||
    k.startsWith('dht_object_') ||
    k.startsWith('neo_object_') ||
    k === 'rtc_object' ||
    k === 'lcd_object' ||
    k === 'oled_object';
  const defs = Object.entries(this.definitions_ as Record<string, string>);
  const cleanVarDecls = [
    ...defs.filter(([k]) => isHwObject(k)),
    ...defs.filter(([k]) => !isHwObject(k)),
  ]
    .map(([, v]) => (v.includes('\n') ? `\n${v}` : v))
    .join('\n');
  const allDecls = [...servoDeclarations, cleanVarDecls].filter(Boolean).join('\n');

  return [header, allDecls ? allDecls + '\n' : '', processedCode].filter(Boolean).join('\n');
};

/** Handle statement blocks that generate naked values (e.g. millis() as statement). */
(arduinoGenerator as any).scrubNakedValue = function (line: string): string {
  return `${line};\n`;
};

/**
 * Concatenate this block's code with the next connected statement block.
 * Mirrors the pattern used in Blockly's built-in generators.
 */
(arduinoGenerator as any).scrub_ = function (block: Block, code: string, thisOnly = false): string {
  const next = block.nextConnection?.targetBlock();
  const nextCode = !thisOnly && next ? (this as CodeGenerator).blockToCode(next) : '';
  return code + (Array.isArray(nextCode) ? nextCode[0] : nextCode);
};

// ─────────────────────────────────────────────────────────────────────────────
// ARDUINO STRUCTURE BLOCKS
// ─────────────────────────────────────────────────────────────────────────────

arduinoGenerator.forBlock['arduino_program'] = function (block, generator) {
  const setup = generator.statementToCode(block, 'SETUP');
  const loop = generator.statementToCode(block, 'LOOP');

  return [
    'void setup() {',
    setup || `${generator.INDENT}// empty`,
    '}',
    '',
    'void loop() {',
    loop || `${generator.INDENT}// empty`,
    '}',
    '',
  ].join('\n');
};

// ─────────────────────────────────────────────────────────────────────────────
// DIGITAL I/O
// ─────────────────────────────────────────────────────────────────────────────

arduinoGenerator.forBlock['arduino_pin_mode'] = function (block) {
  const pin = block.getFieldValue('PIN') as string;
  const mode = block.getFieldValue('MODE') as string;
  return `pinMode(${pin}, ${mode});\n`;
};

arduinoGenerator.forBlock['arduino_digital_write'] = function (block) {
  const pin = block.getFieldValue('PIN') as string;
  const value = block.getFieldValue('VALUE') as string;
  return `digitalWrite(${pin}, ${value});\n`;
};

arduinoGenerator.forBlock['arduino_digital_read'] = function (block) {
  const pin = block.getFieldValue('PIN') as string;
  return [`digitalRead(${pin})`, Order.ATOMIC] as [string, Order];
};

arduinoGenerator.forBlock['arduino_pulse_in'] = function (block, generator) {
  const pin = generator.valueToCode(block, 'PIN', Order.NONE) || '0';
  const state = block.getFieldValue('STATE') as string;
  return [`pulseIn(${pin}, ${state})`, Order.ATOMIC] as [string, Order];
};

arduinoGenerator.forBlock['arduino_digital_write_value'] = function (block, generator) {
  const pin = block.getFieldValue('PIN') as string;
  const value = generator.valueToCode(block, 'VALUE', Order.NONE) || 'LOW';
  return `digitalWrite(${pin}, ${value});\n`;
};

arduinoGenerator.forBlock['arduino_high_low'] = function (block) {
  return [block.getFieldValue('VALUE') === 'LOW' ? 'LOW' : 'HIGH', Order.ATOMIC] as [string, Order];
};

/**
 * HC-SR04 distance without the NewPing library: a 10 µs trigger pulse, then
 * the echo time. Sound travels 0.0343 cm/µs and goes there and back, so
 * cm = µs * 0.0343 / 2. The 30 ms timeout (about 5 m) keeps loop() from
 * stalling for a whole second when nothing echoes; that reads 0, like NewPing.
 */
const ULTRASONIC_HELPER = `long readUltrasonicCM(int trigPin, int echoPin) {
  pinMode(trigPin, OUTPUT);
  pinMode(echoPin, INPUT);
  digitalWrite(trigPin, LOW);
  delayMicroseconds(2);
  digitalWrite(trigPin, HIGH);
  delayMicroseconds(10);
  digitalWrite(trigPin, LOW);
  unsigned long duration = pulseIn(echoPin, HIGH, 30000UL);
  return (long)(duration * 0.0343 / 2 + 0.5); // nearest cm
}`;

arduinoGenerator.forBlock['arduino_ultrasonic_cm'] = function (block, generator) {
  (generator as any).definitions_['ultrasonic_helper'] = ULTRASONIC_HELPER;
  const trig = block.getFieldValue('TRIG') as string;
  const echo = block.getFieldValue('ECHO') as string;
  return [`readUltrasonicCM(${trig}, ${echo})`, Order.ATOMIC] as [string, Order];
};

// ─────────────────────────────────────────────────────────────────────────────
// ANALOG I/O
// ─────────────────────────────────────────────────────────────────────────────

arduinoGenerator.forBlock['arduino_analog_read'] = function (block) {
  const pin = block.getFieldValue('PIN') as string;
  return [`analogRead(${pin})`, Order.ATOMIC] as [string, Order];
};

arduinoGenerator.forBlock['arduino_analog_write'] = function (block, generator) {
  const pin = block.getFieldValue('PIN') as string;
  const value = generator.valueToCode(block, 'VALUE', Order.NONE) || '0';
  setBlockWarning(block, servoTimerWarning(block, pin));
  return `analogWrite(${pin}, ${value});\n`;
};

// ─────────────────────────────────────────────────────────────────────────────
// SERVO MOTOR
// One `Servo` object per pin, declared at the top; finish() adds the right
// #include (<Servo.h>, or <ESP32Servo.h> on ESP32). The helpers attach on
// first use, so a servo block works anywhere: setup, loop, a function, after
// "release". cpp-to-blocks.ts reads this code back into the same blocks.
// ─────────────────────────────────────────────────────────────────────────────

type ArduinoGen = CodeGenerator & {
  definitions_: Record<string, string>;
  nameDB_: Names;
  FUNCTION_NAME_PLACEHOLDER_: string;
  lcdUsed_?: boolean;
  lcdInitialized_?: boolean;
  oledUsed_?: boolean;
  oledInitialized_?: boolean;
  autoSetup_: Record<string, string>;
};

/** The Servo object for a pin (servo_9, servo_D1…), declared once per sketch. */
function servoObject(generator: CodeGenerator, pin: string): string {
  const g = generator as ArduinoGen;
  const key = `servo_object_${pin}`;
  if (!g.definitions_[key]) {
    const name = g.nameDB_.getDistinctName(
      `servo_${pin.replace(/\W/g, '_')}`,
      Names.NameType.VARIABLE,
    );
    g.definitions_[key] = `Servo ${name};`;
  }
  return g.definitions_[key].slice('Servo '.length, -1);
}

function servoWriteFn(generator: CodeGenerator): string {
  const g = generator as ArduinoGen;
  return g.provideFunction_(
    'servoWrite',
    `// Turns a servo to 0-180 degrees, attaching it first if needed.
void ${g.FUNCTION_NAME_PLACEHOLDER_}(Servo &servo, int pin, int angle) {
  if (!servo.attached()) servo.attach(pin);
  servo.write(constrain(angle, 0, 180));
}`,
  );
}

arduinoGenerator.forBlock['arduino_servo_write'] = function (block, generator) {
  const pin = block.getFieldValue('PIN') as string;
  const angle = generator.valueToCode(block, 'ANGLE', Order.NONE) || '90';
  return `${servoWriteFn(generator)}(${servoObject(generator, pin)}, ${pin}, ${angle});\n`;
};

arduinoGenerator.forBlock['arduino_servo_sweep'] = function (block, generator) {
  const g = generator as ArduinoGen;
  const pin = block.getFieldValue('PIN') as string;
  const from = generator.valueToCode(block, 'FROM', Order.NONE) || '0';
  const to = generator.valueToCode(block, 'TO', Order.NONE) || '180';
  const seconds = generator.valueToCode(block, 'SECONDS', Order.NONE) || '1';
  const write = servoWriteFn(generator);
  // Each degree is timed from the start with millis(), so the sweep takes the
  // time asked for; delay() (not a busy wait) keeps ESP boards' WiFi alive.
  const fn = g.provideFunction_(
    'servoSweep',
    `// Moves a servo one degree at a time, taking the given number of seconds.
void ${g.FUNCTION_NAME_PLACEHOLDER_}(Servo &servo, int pin, int from, int to, float seconds) {
  from = constrain(from, 0, 180);
  to = constrain(to, 0, 180);
  int steps = abs(to - from);
  float total = seconds > 0 ? seconds * 1000.0 : 0;
  unsigned long start = millis();
  ${write}(servo, pin, from);
  for (int i = 1; i <= steps; i++) {
    unsigned long due = (unsigned long)(total * i / steps);
    unsigned long done = millis() - start;
    if (due > done) delay(due - done);
    ${write}(servo, pin, to > from ? from + i : from - i);
  }
  if (steps == 0) delay((unsigned long)total);
}`,
  );
  return `${fn}(${servoObject(generator, pin)}, ${pin}, ${from}, ${to}, ${seconds});\n`;
};

arduinoGenerator.forBlock['arduino_servo_spin'] = function (block, generator) {
  const g = generator as ArduinoGen;
  const pin = block.getFieldValue('PIN') as string;
  const speed = generator.valueToCode(block, 'SPEED', Order.NONE) || '0';
  const write = servoWriteFn(generator);
  const fn = g.provideFunction_(
    'servoSpin',
    `// 360-degree servo: speed -100 to 100 (0 stops; 90 degrees is "stop").
void ${g.FUNCTION_NAME_PLACEHOLDER_}(Servo &servo, int pin, int speed) {
  speed = constrain(speed, -100, 100);
  ${write}(servo, pin, 90 + speed * 9 / 10);
}`,
  );
  return `${fn}(${servoObject(generator, pin)}, ${pin}, ${speed});\n`;
};

arduinoGenerator.forBlock['arduino_servo_release'] = function (block, generator) {
  const pin = block.getFieldValue('PIN') as string;
  return `${servoObject(generator, pin)}.detach();\n`;
};

/**
 * On Uno/Nano the Servo library takes Timer1, so analogWrite stops working on
 * pins 9 and 10 once a servo is used (Mega: Timer5, pins 44-46). Real boards
 * give no error, the LED just won't dim, so the block says why.
 */
export function servoTimerWarning(block: Block, pin: string): string | null {
  const fqbn = getBoardDefinition(useEditorStore.getState().board).fqbn;
  const pins = fqbn.startsWith('arduino:avr:mega')
    ? ['44', '45', '46']
    : fqbn.startsWith('arduino:avr:')
      ? ['9', '10']
      : [];
  if (!pins.includes(pin)) return null;
  const usesServo = block.workspace
    .getAllBlocks(false)
    .some((b) => b.type.startsWith('arduino_servo_') && b.isEnabled());
  if (!usesServo) return null;
  const instead = pins[0] === '9' ? 'pin 3, 5, 6 or 11' : 'pins 2 to 13';
  return `With a servo in the program, this board can't dim pin ${pin}: the servo library uses its timer. Use ${instead} for analogWrite instead.`;
}

function setBlockWarning(block: Block, text: string | null, id = 'servo-timer'): void {
  // Not on a block in the toolbox flyout, or in headless tests.
  if (block.isInFlyout || !('setWarningText' in block)) return;
  (block as Block & { setWarningText: (t: string | null, id?: string) => void }).setWarningText(
    text,
    id,
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// BUZZER, SENSORS AND LIGHTS
// ─────────────────────────────────────────────────────────────────────────────

arduinoGenerator.forBlock['arduino_statement'] = function (block) {
  const code = String(block.getFieldValue('CODE') ?? '')
    .replace(/[\r\n]+/g, ' ')
    .replace(/[;\s]+$/, '')
    .trim();
  return code ? `${code};\n` : '';
};

arduinoGenerator.forBlock['arduino_tone'] = function (block, generator) {
  const freq = generator.valueToCode(block, 'FREQ', Order.NONE) || '440';
  return `tone(${block.getFieldValue('PIN')}, ${freq});\n`;
};

arduinoGenerator.forBlock['arduino_tone_for'] = function (block, generator) {
  const freq = generator.valueToCode(block, 'FREQ', Order.NONE) || '440';
  const ms = generator.valueToCode(block, 'MS', Order.NONE) || '500';
  return `tone(${block.getFieldValue('PIN')}, ${freq}, ${ms});\n`;
};

arduinoGenerator.forBlock['arduino_no_tone'] = function (block) {
  return `noTone(${block.getFieldValue('PIN')});\n`;
};

arduinoGenerator.forBlock['arduino_dht_read'] = function (block, generator) {
  const g = generator as ArduinoGen;
  const pin = block.getFieldValue('PIN') as string;
  const name = `dht_${pin.replace(/\W/g, '_')}`;
  g.definitions_[`dht_object_${pin}`] = `DHT ${name}(${pin}, ${block.getFieldValue('MODEL')});`;
  g.autoSetup_[name] = `${name}.begin();`;
  const what = block.getFieldValue('WHAT') as string;
  const call =
    what === 'H' ? 'readHumidity()' : what === 'F' ? 'readTemperature(true)' : 'readTemperature()';
  return [`${name}.${call}`, Order.ATOMIC] as [string, Order];
};

arduinoGenerator.forBlock['arduino_ir_setup'] = function (block, generator) {
  // Marks it as done, so finish() does not add another.
  (generator as ArduinoGen).autoSetup_['ir'] = '';
  return `IrReceiver.begin(${block.getFieldValue('PIN')});\n`;
};

const IR_HELPER = `// The code of the remote button just pressed, or -1 when there is none.
int irButton() {
  if (!IrReceiver.decode()) return -1;
  int code = IrReceiver.decodedIRData.command;
  bool stillHeld = IrReceiver.decodedIRData.flags & IRDATA_FLAGS_IS_REPEAT;
  IrReceiver.resume();
  return stillHeld ? -1 : code;
}`;

/** Used until a "set up IR receiver" block is placed: a free pin on each board. */
function defaultIrPin(): string {
  const pins = getBoardDefinition(useEditorStore.getState().board).digitalPins;
  return ['11', '15', 'D5', '4'].find((p) => pins.includes(p)) ?? pins[0] ?? '11';
}

arduinoGenerator.forBlock['arduino_ir_button'] = function (block, generator) {
  const g = generator as ArduinoGen;
  g.definitions_['ir_helper'] = IR_HELPER;
  const pin = defaultIrPin();
  g.autoSetup_['ir'] ??= `IrReceiver.begin(${pin});`;
  setBlockWarning(
    block,
    block.workspace.getBlocksByType('arduino_ir_setup').length > 0
      ? null
      : `Add "set up IR receiver" to setup and choose its pin. Until then pin ${pin} is used.`,
    'ir-setup',
  );
  return ['irButton()', Order.ATOMIC] as [string, Order];
};

arduinoGenerator.forBlock['arduino_ir_key'] = function (block) {
  return [String(block.getFieldValue('KEY')), Order.ATOMIC] as [string, Order];
};

/** The NeoPixel object for a pin, set up by itself if no setup block does it. */
function neoObject(generator: CodeGenerator, pin: string, count?: string): string {
  const g = generator as ArduinoGen;
  const key = `neo_object_${pin}`;
  const name = `pixels_${pin.replace(/\W/g, '_')}`;
  if (count || !g.definitions_[key]) {
    g.definitions_[key] =
      `Adafruit_NeoPixel ${name}(${count ?? '16'}, ${pin}, NEO_GRB + NEO_KHZ800);`;
  }
  if (count) g.autoSetup_[name] = '';
  else g.autoSetup_[name] ??= `${name}.begin();`;
  return name;
}

const neoBlock =
  (code: (name: string, block: Block, generator: CodeGenerator) => string) =>
  (block: Block, generator: CodeGenerator) => {
    const name = neoObject(generator, block.getFieldValue('PIN') as string);
    const show = block.getField('SHOW') && block.getFieldValue('SHOW') === 'TRUE';
    return `${code(name, block, generator)}${show ? `${name}.show();\n` : ''}`;
  };
const colourOf = (block: Block, generator: CodeGenerator) =>
  generator.valueToCode(block, 'COLOUR', Order.NONE) || 'Adafruit_NeoPixel::Color(255, 0, 0)';

arduinoGenerator.forBlock['arduino_neo_setup'] = function (block, generator) {
  const count = String(block.getFieldValue('COUNT') ?? 16);
  return `${neoObject(generator, block.getFieldValue('PIN') as string, count)}.begin();\n`;
};
arduinoGenerator.forBlock['arduino_neo_set'] = neoBlock((name, block, generator) => {
  const index = generator.valueToCode(block, 'INDEX', Order.NONE) || '0';
  return `${name}.setPixelColor(${index}, ${colourOf(block, generator)});\n`;
});
arduinoGenerator.forBlock['arduino_neo_fill'] = neoBlock(
  (name, block, generator) => `${name}.fill(${colourOf(block, generator)});\n`,
);
arduinoGenerator.forBlock['arduino_neo_clear'] = neoBlock((name) => `${name}.clear();\n`);
arduinoGenerator.forBlock['arduino_neo_show'] = neoBlock((name) => `${name}.show();\n`);
arduinoGenerator.forBlock['arduino_neo_brightness'] = neoBlock(
  (name, block, generator) =>
    `${name}.setBrightness(${generator.valueToCode(block, 'LEVEL', Order.NONE) || '50'});\n`,
);

arduinoGenerator.forBlock['arduino_colour'] = function (block) {
  return [`Adafruit_NeoPixel::Color(${block.getFieldValue('RGB')})`, Order.ATOMIC] as [
    string,
    Order,
  ];
};
arduinoGenerator.forBlock['arduino_colour_rgb'] = function (block, generator) {
  const [r, g, b] = ['R', 'G', 'B'].map((n) => generator.valueToCode(block, n, Order.NONE) || '0');
  return [`Adafruit_NeoPixel::Color(${r}, ${g}, ${b})`, Order.ATOMIC] as [string, Order];
};
arduinoGenerator.forBlock['arduino_colour_hue'] = function (block, generator) {
  const raw = block.getFieldValue('UNIT') === 'RAW';
  const hue = generator.valueToCode(block, 'HUE', raw ? Order.NONE : Order.MULTIPLY) || '0';
  // The library counts a full circle as 65536; 182 of those make one degree.
  return [`Adafruit_NeoPixel::ColorHSV(${raw ? hue : `${hue} * 182L`})`, Order.ATOMIC] as [
    string,
    Order,
  ];
};

// ─────────────────────────────────────────────────────────────────────────────
// CLOCK MODULE AND SD CARD
// ─────────────────────────────────────────────────────────────────────────────

const clockSetup = (
  chip: string,
) => `// Starts the clock. If it has lost its time, sets it to when this code was built.
void clockSetup() {
  rtc.begin();
  if (${chip === 'DS3231' ? 'rtc.lostPower()' : '!rtc.isrunning()'}) rtc.adjust(DateTime(F(__DATE__), F(__TIME__)));
}`;

function needClock(generator: CodeGenerator, chip?: string) {
  const g = generator as ArduinoGen;
  if (chip || !g.definitions_['rtc_object']) {
    g.definitions_['rtc_object'] = `RTC_${chip ?? 'DS1307'} rtc;`;
    g.definitions_['rtc_setup'] = clockSetup(chip ?? 'DS1307');
  }
  if (chip) g.autoSetup_['rtc'] = '';
  else g.autoSetup_['rtc'] ??= 'clockSetup();';
}

arduinoGenerator.forBlock['arduino_clock_setup'] = function (block, generator) {
  needClock(generator, block.getFieldValue('CHIP') as string);
  return 'clockSetup();\n';
};

arduinoGenerator.forBlock['arduino_clock_read'] = function (block, generator) {
  needClock(generator);
  return [`rtc.now().${block.getFieldValue('PART')}()`, Order.ATOMIC] as [string, Order];
};

arduinoGenerator.forBlock['arduino_clock_text'] = function (block, generator) {
  needClock(generator);
  (generator as ArduinoGen).definitions_['rtc_text'] =
    `// The time as 09:05:30, or the date as 31/12/2026.
String clockText(bool date) {
  char text[] = "hh:mm:ss";
  char day[] = "DD/MM/YYYY";
  return String(rtc.now().toString(date ? day : text));
}`;
  return [`clockText(${block.getFieldValue('WHAT')})`, Order.ATOMIC] as [string, Order];
};

arduinoGenerator.forBlock['arduino_clock_set'] = function (block, generator) {
  needClock(generator);
  const v = ['YEAR', 'MONTH', 'DAY', 'HOUR', 'MINUTE'].map((n) => Number(block.getFieldValue(n)));
  return `rtc.adjust(DateTime(${v.join(', ')}, 0));\n`;
};

function defaultSdPin(): string {
  const pins = getBoardDefinition(useEditorStore.getState().board).digitalPins;
  const board = useEditorStore.getState().board;
  const usual = board.startsWith('arduino:avr:mega') ? ['53'] : ['10', '5', 'D8', '15'];
  return usual.find((p) => pins.includes(p)) ?? pins[0] ?? '10';
}

function needSd(generator: CodeGenerator) {
  const pin = defaultSdPin();
  (generator as ArduinoGen).autoSetup_['sd'] ??= `SD.begin(${pin});`;
}
const fileName = (block: Block) =>
  `"${String(block.getFieldValue('FILE') ?? '').replace(/["\\/\s]/g, '') || 'LOG.TXT'}"`;

arduinoGenerator.forBlock['arduino_sd_setup'] = function (block, generator) {
  (generator as ArduinoGen).autoSetup_['sd'] = '';
  return `SD.begin(${block.getFieldValue('PIN')});\n`;
};

arduinoGenerator.forBlock['arduino_sd_write'] = function (block, generator) {
  needSd(generator);
  (generator as ArduinoGen).definitions_['sd_write'] =
    `// Adds one line at the end of a file on the SD card.
void sdWriteLine(const char *name, String text) {
#if defined(ESP32)
  File file = SD.open(String("/") + name, FILE_APPEND);
#else
  File file = SD.open(name, FILE_WRITE);
#endif
  if (!file) return;
  file.println(text);
  file.close();
}`;
  const value = generator.valueToCode(block, 'VALUE', Order.NONE) || '""';
  return `sdWriteLine(${fileName(block)}, String(${value}));\n`;
};

arduinoGenerator.forBlock['arduino_sd_read'] = function (block, generator) {
  needSd(generator);
  (generator as ArduinoGen).definitions_['sd_read'] =
    `// The first 500 letters of a file on the SD card.
String sdReadFile(const char *name) {
  String text = "";
  File file = SD.open(String("/") + name);
  while (file && file.available() && text.length() < 500) text += (char)file.read();
  file.close();
  return text;
}`;
  return [`sdReadFile(${fileName(block)})`, Order.ATOMIC] as [string, Order];
};

arduinoGenerator.forBlock['arduino_sd_delete'] = function (block, generator) {
  needSd(generator);
  (generator as ArduinoGen).definitions_['sd_delete'] = `// Removes a file from the SD card.
void sdDelete(const char *name) {
  SD.remove(String("/") + name);
}`;
  return `sdDelete(${fileName(block)});\n`;
};

// ─────────────────────────────────────────────────────────────────────────────
// LCD DISPLAY (I2C — LiquidCrystal_I2C)
// ─────────────────────────────────────────────────────────────────────────────

function ensureLcdObject(generator: CodeGenerator): void {
  const g = generator as ArduinoGen;
  g.lcdUsed_ = true;
  if (!g.definitions_['lcd_object']) {
    g.definitions_['lcd_object'] = 'LiquidCrystal_I2C lcd(0x27, 16, 2);';
  }
}

arduinoGenerator.forBlock['arduino_lcd_init'] = function (block, generator) {
  const g = generator as ArduinoGen;
  const addr = (block.getFieldValue('ADDR') as string) || '0x27';
  const size = (block.getFieldValue('SIZE') as string) || '16x2';
  const [cols, rows] = size === '20x4' ? ['20', '4'] : ['16', '2'];
  g.lcdUsed_ = true;
  g.lcdInitialized_ = true;
  g.definitions_['lcd_object'] = `LiquidCrystal_I2C lcd(${addr}, ${cols}, ${rows});`;
  return 'lcd.init();\nlcd.backlight();\n';
};

arduinoGenerator.forBlock['arduino_lcd_print_at'] = function (block, generator) {
  ensureLcdObject(generator);
  const text = generator.valueToCode(block, 'TEXT', Order.NONE) || '""';
  const col = generator.valueToCode(block, 'COL', Order.NONE) || '0';
  const row = generator.valueToCode(block, 'ROW', Order.NONE) || '0';
  return `lcd.setCursor(${col}, ${row});\nlcd.print(${text});\n`;
};

arduinoGenerator.forBlock['arduino_lcd_set_cursor'] = function (block, generator) {
  ensureLcdObject(generator);
  const col = generator.valueToCode(block, 'COL', Order.NONE) || '0';
  const row = generator.valueToCode(block, 'ROW', Order.NONE) || '0';
  return `lcd.setCursor(${col}, ${row});\n`;
};

arduinoGenerator.forBlock['arduino_lcd_print'] = function (block, generator) {
  ensureLcdObject(generator);
  const text = generator.valueToCode(block, 'TEXT', Order.NONE) || '""';
  return `lcd.print(${text});\n`;
};

arduinoGenerator.forBlock['arduino_lcd_clear'] = function (_block, generator) {
  ensureLcdObject(generator);
  return 'lcd.clear();\n';
};

arduinoGenerator.forBlock['arduino_lcd_backlight'] = function (block, generator) {
  ensureLcdObject(generator);
  const state = block.getFieldValue('STATE') as string;
  return state === 'OFF' ? 'lcd.noBacklight();\n' : 'lcd.backlight();\n';
};

// ─────────────────────────────────────────────────────────────────────────────
// OLED DISPLAY (I2C — Adafruit SSD1306)
// ─────────────────────────────────────────────────────────────────────────────

function ensureOledObject(generator: CodeGenerator): void {
  const g = generator as ArduinoGen;
  g.oledUsed_ = true;
  if (!g.definitions_['oled_object']) {
    g.definitions_['oled_object'] = 'Adafruit_SSD1306 oled(128, 64, &Wire, -1);';
  }
}

arduinoGenerator.forBlock['arduino_oled_init'] = function (block, generator) {
  const g = generator as ArduinoGen;
  const addr = (block.getFieldValue('ADDR') as string) || '0x3C';
  const size = (block.getFieldValue('SIZE') as string) || '128x64';
  const [w, h] = size === '128x32' ? ['128', '32'] : ['128', '64'];
  g.oledUsed_ = true;
  g.oledInitialized_ = true;
  g.definitions_['oled_object'] = `Adafruit_SSD1306 oled(${w}, ${h}, &Wire, -1);`;
  return `oled.begin(SSD1306_SWITCHCAPVCC, ${addr});\noled.clearDisplay();\noled.setTextColor(SSD1306_WHITE);\noled.display();\n`;
};

arduinoGenerator.forBlock['arduino_oled_print_at'] = function (block, generator) {
  ensureOledObject(generator);
  const text = generator.valueToCode(block, 'TEXT', Order.NONE) || '""';
  const x = generator.valueToCode(block, 'X', Order.NONE) || '0';
  const y = generator.valueToCode(block, 'Y', Order.NONE) || '0';
  const size = (block.getFieldValue('SIZE') as string) || '1';
  return `oled.setTextSize(${size});\noled.setCursor(${x}, ${y});\noled.println(${text});\noled.display();\n`;
};

arduinoGenerator.forBlock['arduino_oled_draw_rect'] = function (block, generator) {
  ensureOledObject(generator);
  const mode = block.getFieldValue('MODE') as string;
  const x = generator.valueToCode(block, 'X', Order.NONE) || '0';
  const y = generator.valueToCode(block, 'Y', Order.NONE) || '0';
  const w = generator.valueToCode(block, 'W', Order.NONE) || '10';
  const h = generator.valueToCode(block, 'H', Order.NONE) || '10';
  const fn = mode === 'FILL' ? 'fillRect' : 'drawRect';
  return `oled.${fn}(${x}, ${y}, ${w}, ${h}, SSD1306_WHITE);\noled.display();\n`;
};

arduinoGenerator.forBlock['arduino_oled_draw_circle'] = function (block, generator) {
  ensureOledObject(generator);
  const mode = block.getFieldValue('MODE') as string;
  const x = generator.valueToCode(block, 'X', Order.NONE) || '64';
  const y = generator.valueToCode(block, 'Y', Order.NONE) || '32';
  const r = generator.valueToCode(block, 'R', Order.NONE) || '10';
  const fn = mode === 'FILL' ? 'fillCircle' : 'drawCircle';
  return `oled.${fn}(${x}, ${y}, ${r}, SSD1306_WHITE);\noled.display();\n`;
};

arduinoGenerator.forBlock['arduino_oled_clear'] = function (_block, generator) {
  ensureOledObject(generator);
  return 'oled.clearDisplay();\noled.display();\n';
};

arduinoGenerator.forBlock['arduino_oled_invert'] = function (block, generator) {
  ensureOledObject(generator);
  const state = block.getFieldValue('STATE') as string;
  return state === 'ON' ? 'oled.invertDisplay(true);\n' : 'oled.invertDisplay(false);\n';
};

// ─────────────────────────────────────────────────────────────────────────────
// ESP32-CAM (AI-Thinker esp_camera.h)
// ─────────────────────────────────────────────────────────────────────────────

const CAM_INIT_HELPER = `void camInit(framesize_t size, int quality) {
  camera_config_t config;
  config.ledc_channel = LEDC_CHANNEL_0;
  config.ledc_timer = LEDC_TIMER_0;
  config.pin_d0 = 5;
  config.pin_d1 = 18;
  config.pin_d2 = 19;
  config.pin_d3 = 21;
  config.pin_d4 = 36;
  config.pin_d5 = 39;
  config.pin_d6 = 34;
  config.pin_d7 = 35;
  config.pin_xclk = 0;
  config.pin_pclk = 22;
  config.pin_vsync = 25;
  config.pin_href = 23;
  config.pin_sccb_sda = 26;
  config.pin_sccb_scl = 27;
  config.pin_pwdn = 32;
  config.pin_reset = -1;
  config.xclk_freq_hz = 20000000;
  config.pixel_format = PIXFORMAT_JPEG;
  config.frame_size = size;
  config.jpeg_quality = quality;
  config.fb_count = psramFound() ? 2 : 1;
  config.grab_mode = CAMERA_GRAB_WHEN_EMPTY;
  esp_camera_init(&config);
}`;

const CAM_CAPTURE_HELPER = `int camCaptureBytes() {
  camera_fb_t* fb = esp_camera_fb_get();
  if (!fb) return 0;
  int len = (int)fb->len;
  esp_camera_fb_return(fb);
  return len;
}`;

const CAM_FLASH_HELPER = `void camFlash(int state) {
  pinMode(4, OUTPUT);
  digitalWrite(4, state);
}`;

arduinoGenerator.forBlock['arduino_cam_init'] = function (block, generator) {
  const gen = generator as any;
  gen.camUsed_ = true;
  gen.camInitialized_ = true;
  gen.definitions_['cam_init_helper'] = CAM_INIT_HELPER;
  const size = (block.getFieldValue('SIZE') as string) || 'FRAMESIZE_QVGA';
  const quality = Number(block.getFieldValue('QUALITY') ?? 12);
  return `camInit(${size}, ${quality});\n`;
};

arduinoGenerator.forBlock['arduino_cam_capture'] = function (_block, generator) {
  const gen = generator as any;
  gen.camUsed_ = true;
  gen.definitions_['cam_capture_helper'] = CAM_CAPTURE_HELPER;
  return ['camCaptureBytes()', Order.ATOMIC] as [string, Order];
};

arduinoGenerator.forBlock['arduino_cam_flash'] = function (block, generator) {
  const gen = generator as any;
  gen.definitions_['cam_flash_helper'] = CAM_FLASH_HELPER;
  const state = (block.getFieldValue('STATE') as string) || 'HIGH';
  return `camFlash(${state});\n`;
};

arduinoGenerator.forBlock['arduino_cam_deinit'] = function (_block, generator) {
  (generator as any).camUsed_ = true;
  return 'esp_camera_deinit();\n';
};

// ─────────────────────────────────────────────────────────────────────────────
// CONTROL / TIMING
// ─────────────────────────────────────────────────────────────────────────────

arduinoGenerator.forBlock['arduino_delay'] = function (block, generator) {
  const time = generator.valueToCode(block, 'DELAY_TIME', Order.ATOMIC) || '0';
  const unit = block.getFieldValue('TIME_UNIT');
  if (unit === 'sec') {
    return `delay(${time} * 1000UL);\n`;
  } else if (unit === 'micro') {
    return `delayMicroseconds(${time});\n`;
  }
  return `delay(${time});\n`;
};

arduinoGenerator.forBlock['arduino_millis'] = function () {
  return ['millis()', Order.ATOMIC] as [string, Order];
};

// ─────────────────────────────────────────────────────────────────────────────
// SERIAL
// ─────────────────────────────────────────────────────────────────────────────

arduinoGenerator.forBlock['arduino_serial_begin'] = function (block) {
  const baud = block.getFieldValue('BAUD') as string;
  return `Serial.begin(${baud});\n`;
};

arduinoGenerator.forBlock['arduino_serial_print'] = function (block, generator) {
  const value = generator.valueToCode(block, 'VALUE', Order.NONE) || '""';
  return `Serial.print(${value});\n`;
};

arduinoGenerator.forBlock['arduino_serial_println'] = function (block, generator) {
  const value = generator.valueToCode(block, 'VALUE', Order.NONE) || '""';
  return `Serial.println(${value});\n`;
};

arduinoGenerator.forBlock['arduino_serial_available'] = function () {
  return [`Serial.available()`, Order.ATOMIC] as [string, Order];
};

arduinoGenerator.forBlock['arduino_serial_read'] = function () {
  return [`Serial.read()`, Order.ATOMIC] as [string, Order];
};

// ─────────────────────────────────────────────────────────────────────────────
// STANDARD BLOCKLY — LOGIC
// ─────────────────────────────────────────────────────────────────────────────

arduinoGenerator.forBlock['controls_if'] = function (block, generator) {
  let code = '';
  let n = 0;
  do {
    const condition = generator.valueToCode(block, `IF${n}`, Order.NONE) || 'false';
    const branch = generator.statementToCode(block, `DO${n}`);
    code += `${n > 0 ? ' else ' : ''}if (${condition}) {\n${branch}}`;
    n++;
  } while (block.getInput(`IF${n}`));

  if (block.getInput('ELSE')) {
    const branch = generator.statementToCode(block, 'ELSE');
    code += ` else {\n${branch}}`;
  }
  return `${code}\n`;
};

arduinoGenerator.forBlock['logic_compare'] = function (block, generator) {
  const OPS: Record<string, string> = {
    EQ: '==',
    NEQ: '!=',
    LT: '<',
    LTE: '<=',
    GT: '>',
    GTE: '>=',
  };
  const op = OPS[block.getFieldValue('OP') as string];
  const lhs = generator.valueToCode(block, 'A', Order.RELATIONAL) || '0';
  const rhs = generator.valueToCode(block, 'B', Order.RELATIONAL) || '0';
  return [`${lhs} ${op} ${rhs}`, Order.EQUALITY] as [string, Order];
};

arduinoGenerator.forBlock['logic_operation'] = function (block, generator) {
  const isAnd = block.getFieldValue('OP') === 'AND';
  const op = isAnd ? '&&' : '||';
  const order = isAnd ? Order.LOGICAL_AND : Order.LOGICAL_OR;
  const lhs = generator.valueToCode(block, 'A', order) || 'false';
  const rhs = generator.valueToCode(block, 'B', order) || 'false';
  return [`${lhs} ${op} ${rhs}`, order] as [string, Order];
};

arduinoGenerator.forBlock['logic_negate'] = function (block, generator) {
  const val = generator.valueToCode(block, 'BOOL', Order.UNARY) || 'false';
  return [`!${val}`, Order.UNARY] as [string, Order];
};

arduinoGenerator.forBlock['logic_boolean'] = function (block) {
  return [block.getFieldValue('BOOL') === 'TRUE' ? 'true' : 'false', Order.ATOMIC] as [
    string,
    Order,
  ];
};

// ─────────────────────────────────────────────────────────────────────────────
// STANDARD BLOCKLY — LOOPS
// ─────────────────────────────────────────────────────────────────────────────

arduinoGenerator.forBlock['controls_repeat_ext'] = function (block, generator) {
  const count = generator.valueToCode(block, 'TIMES', Order.NONE) || '0';
  const branch = generator.statementToCode(block, 'DO');
  return `for (int _i = 0; _i < ${count}; _i++) {\n${branch}}\n`;
};

arduinoGenerator.forBlock['controls_whileUntil'] = function (block, generator) {
  const isUntil = block.getFieldValue('MODE') === 'UNTIL';
  const condition = generator.valueToCode(block, 'BOOL', Order.NONE) || 'false';
  const branch = generator.statementToCode(block, 'DO');
  const cond = isUntil ? `!(${condition})` : condition;
  return `while (${cond}) {\n${branch}}\n`;
};

arduinoGenerator.forBlock['controls_for'] = function (block, generator) {
  const varName = generator.getVariableName(block.getFieldValue('VAR'));
  const from = generator.valueToCode(block, 'FROM', Order.NONE) || '0';
  const to = generator.valueToCode(block, 'TO', Order.NONE) || '0';
  const by = generator.valueToCode(block, 'BY', Order.NONE) || '1';
  const branch = generator.statementToCode(block, 'DO');

  // Determine loop direction at code-gen time if literals are known
  const fromNum = parseFloat(from);
  const toNum = parseFloat(to);
  const byNum = parseFloat(by);
  const ascending = isNaN(fromNum) || isNaN(toNum) || isNaN(byNum) || fromNum <= toNum;
  const cmp = ascending ? '<=' : '>=';

  return `for (int ${varName} = ${from}; ${varName} ${cmp} ${to}; ${varName} += ${by}) {\n${branch}}\n`;
};

arduinoGenerator.forBlock['controls_flow_statements'] = function (block) {
  return block.getFieldValue('FLOW') === 'BREAK' ? 'break;\n' : 'continue;\n';
};

// ─────────────────────────────────────────────────────────────────────────────
// STANDARD BLOCKLY — TEXT
// ─────────────────────────────────────────────────────────────────────────────

arduinoGenerator.forBlock['text'] = function (block) {
  const textValue = block.getFieldValue('TEXT') as string;
  // Escape strings properly for C++
  const escaped = textValue.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
  return [`String("${escaped}")`, Order.ATOMIC] as [string, Order];
};

arduinoGenerator.forBlock['text_join'] = function (block, generator) {
  const itemCount = (block as any).itemCount_;
  if (itemCount === 0) return ['""', Order.ATOMIC] as [string, Order];
  if (itemCount === 1) {
    const element = generator.valueToCode(block, 'ADD0', Order.NONE) || '""';
    return [`String(${element})`, Order.ATOMIC] as [string, Order];
  }
  let code = `String(${generator.valueToCode(block, 'ADD0', Order.NONE) || '""'})`;
  for (let i = 1; i < itemCount; i++) {
    const element = generator.valueToCode(block, `ADD${i}`, Order.NONE) || '""';
    code += ` + String(${element})`;
  }
  return [code, Order.ADD] as [string, Order];
};

arduinoGenerator.forBlock['text_append'] = function (block, generator) {
  const varName = generator.getVariableName(block.getFieldValue('VAR'));
  const value = generator.valueToCode(block, 'TEXT', Order.NONE) || '""';

  // Need to declare it as String instead of int if it's text,
  // but for now we fallback to int, so append is tricky.
  // We'll declare it as String to allow appending
  (generator as any).definitions_[`var_${varName}`] = `String ${varName} = "";`;

  return `${varName} += String(${value});\n`;
};

arduinoGenerator.forBlock['text_length'] = function (block, generator) {
  const text = generator.valueToCode(block, 'VALUE', Order.NONE) || '""';
  return [`String(${text}).length()`, Order.ATOMIC] as [string, Order];
};

arduinoGenerator.forBlock['text_isEmpty'] = function (block, generator) {
  const text = generator.valueToCode(block, 'VALUE', Order.NONE) || '""';
  return [`String(${text}).length() == 0`, Order.EQUALITY] as [string, Order];
};

// ─────────────────────────────────────────────────────────────────────────────
// STANDARD BLOCKLY — MATH
// ─────────────────────────────────────────────────────────────────────────────

arduinoGenerator.forBlock['math_number'] = function (block) {
  const num = parseFloat(block.getFieldValue('NUM') as string);
  return [String(isNaN(num) ? 0 : num), Order.ATOMIC] as [string, Order];
};

arduinoGenerator.forBlock['math_arithmetic'] = function (block, generator) {
  const OPS: Record<string, [string, Order]> = {
    ADD: ['+', Order.ADD],
    MINUS: ['-', Order.ADD],
    MULTIPLY: ['*', Order.MULTIPLY],
    DIVIDE: ['/', Order.MULTIPLY],
    POWER: ['', Order.NONE], // handled separately
  };
  const op = block.getFieldValue('OP') as string;
  if (op === 'POWER') {
    const base = generator.valueToCode(block, 'A', Order.NONE) || '0';
    const exp = generator.valueToCode(block, 'B', Order.NONE) || '0';
    return [`pow(${base}, ${exp})`, Order.ATOMIC] as [string, Order];
  }
  if (op === 'DIVIDE') {
    const lhs = generator.valueToCode(block, 'A', Order.MULTIPLY) || '0';
    const rhs = generator.valueToCode(block, 'B', Order.MULTIPLY) || '1';
    return [`((double)${lhs}) / (${rhs})`, Order.MULTIPLY] as [string, Order];
  }
  const entry = OPS[op];
  // Guard: unknown op (should never happen with valid Blockly blocks)
  if (!entry) return ['0', Order.ATOMIC] as [string, Order];
  const [symbol, order] = entry;
  const lhs = generator.valueToCode(block, 'A', order) || '0';
  const rhs = generator.valueToCode(block, 'B', order) || '0';
  return [`${lhs} ${symbol} ${rhs}`, order] as [string, Order];
};

arduinoGenerator.forBlock['math_constrain'] = function (block, generator) {
  const val = generator.valueToCode(block, 'VALUE', Order.NONE) || '0';
  const low = generator.valueToCode(block, 'LOW', Order.NONE) || '0';
  const high = generator.valueToCode(block, 'HIGH', Order.NONE) || '255';
  return [`constrain(${val}, ${low}, ${high})`, Order.ATOMIC] as [string, Order];
};

arduinoGenerator.forBlock['math_random_int'] = function (block, generator) {
  const from = generator.valueToCode(block, 'FROM', Order.NONE) || '0';
  const to = generator.valueToCode(block, 'TO', Order.NONE) || '100';
  // Arduino random(min, max) is exclusive of max, so add 1. Cast parameters to long to avoid float comparison issues.
  return [`random((long)(${from}), (long)(${to}) + 1)`, Order.ATOMIC] as [string, Order];
};

arduinoGenerator.forBlock['math_modulo'] = function (block, generator) {
  const lhs = generator.valueToCode(block, 'DIVIDEND', Order.NONE) || '0';
  const rhs = generator.valueToCode(block, 'DIVISOR', Order.NONE) || '1';
  // Use fmod() from <cmath> to support float inputs and avoid operator% compile errors.
  return [`fmod(${lhs}, ${rhs})`, Order.ATOMIC] as [string, Order];
};

arduinoGenerator.forBlock['math_round'] = function (block, generator) {
  const op = block.getFieldValue('OP') as string;
  const value = generator.valueToCode(block, 'NUM', Order.NONE) || '0';
  const fn = op === 'ROUNDUP' ? 'ceil' : op === 'ROUNDDOWN' ? 'floor' : 'round';
  return [`${fn}(${value})`, Order.ATOMIC] as [string, Order];
};

arduinoGenerator.forBlock['math_single'] = function (block, generator) {
  const op = block.getFieldValue('OP') as string;
  const value = generator.valueToCode(block, 'NUM', Order.NONE) || '0';
  const FUNCS: Record<string, string> = {
    ROOT: 'sqrt',
    ABS: 'abs',
    LN: 'log',
    LOG10: 'log10',
    EXP: 'exp',
    POW10: '', // handled separately
  };
  if (op === 'NEG') return [`-(${value})`, Order.UNARY] as [string, Order];
  if (op === 'POW10') return [`pow(10, ${value})`, Order.ATOMIC] as [string, Order];
  const fn = FUNCS[op] || 'abs';
  return [`${fn}(${value})`, Order.ATOMIC] as [string, Order];
};

// ─────────────────────────────────────────────────────────────────────────────
// STANDARD BLOCKLY — VARIABLES
// All variables are declared as `int` for beginner-friendliness on Arduino.
// ─────────────────────────────────────────────────────────────────────────────

const VAR_TYPES = new Set(['int', 'long', 'float', 'bool', 'String']);
/** How "wide" a guessed type is; a variable only ever widens. */
const TYPE_RANK: Record<string, number> = { int: 0, long: 1, float: 2, String: 3 };

function defaultValueFor(type: string): string {
  if (type === 'String') return '""';
  if (type === 'float') return '0.0';
  if (type === 'bool') return 'false';
  return '0';
}

/**
 * The type a value needs, so the student doesn't have to know C++ types:
 * - text → String
 * - a decimal number or a division anywhere inside → float
 *   (distance = duration * 0.0343 / 2 must keep its decimals)
 * - pulseIn / millis / ultrasonic anywhere inside → long: an Uno int stops at
 *   32767, and millis passes that after 33 seconds
 * - otherwise int
 */
function guessType(valueBlock: Block | null): string {
  if (!valueBlock) return 'int';
  if (['text', 'text_join', 'text_append'].includes(valueBlock.type)) return 'String';
  let type = 'int';
  const widen = (t: string) => {
    if ((TYPE_RANK[t] ?? 0) > (TYPE_RANK[type] ?? 0)) type = t;
  };
  for (const b of valueBlock.getDescendants(false)) {
    if (b.type === 'math_number' && String(b.getFieldValue('NUM') ?? '').includes('.')) {
      widen('float');
    } else if (
      b.type === 'math_arithmetic' &&
      ['DIVIDE', 'POWER'].includes(b.getFieldValue('OP'))
    ) {
      widen('float');
    } else if (b.type === 'arduino_dht_read') {
      widen('float');
    } else if (b.type === 'arduino_clock_text' || b.type === 'arduino_sd_read') {
      return 'String';
    } else if (b.type.startsWith('arduino_colour')) {
      widen('long');
    } else if (['arduino_pulse_in', 'arduino_millis', 'arduino_ultrasonic_cm'].includes(b.type)) {
      widen('long');
    } else if (b.type === 'arduino_expression') {
      const expr = String(b.getFieldValue('EXPR') ?? '');
      if (/\d\.\d|\//.test(expr)) widen('float');
      else if (/\b(pulseIn|millis|micros|readUltrasonicCM)\s*\(/.test(expr)) widen('long');
    }
  }
  return type;
}

/** "int / long / float … variable = value" */
arduinoGenerator.forBlock['arduino_declare_var'] = function (block, generator) {
  const name = generator.getVariableName(block.getFieldValue('VAR'));
  const picked = block.getFieldValue('TYPE') as string;
  const type = VAR_TYPES.has(picked) ? picked : 'int';
  (generator as any).declaredTypes_[name] = type;
  (generator as any).definitions_[`var_${name}`] = `${type} ${name} = ${defaultValueFor(type)};`;
  const value = generator.valueToCode(block, 'VALUE', Order.ASSIGNMENT);
  return value ? `${name} = ${value};\n` : '';
};

/**
 * A C++ expression the student typed. Used as code, not text, and wrapped in
 * brackets so "a + b" stays together inside a bigger expression.
 */
arduinoGenerator.forBlock['arduino_expression'] = function (block) {
  const expr = String(block.getFieldValue('EXPR') ?? '')
    .replace(/[;{}]/g, ' ')
    .trim();
  return [expr ? `(${expr})` : '0', Order.ATOMIC] as [string, Order];
};

arduinoGenerator.forBlock['variables_get'] = function (block, generator) {
  const rawName = block.getFieldValue('VAR');
  if (ARDUINO_CONSTANTS.has(rawName)) {
    return [rawName, Order.ATOMIC] as [string, Order];
  }
  const name = generator.getVariableName(rawName);

  // Ensure variable is declared globally even if only 'get' is used
  const currentDef = (generator as any).definitions_[`var_${name}`];
  if (!currentDef) {
    (generator as any).definitions_[`var_${name}`] = `int ${name} = 0;`;
  }

  return [name, Order.ATOMIC] as [string, Order];
};

arduinoGenerator.forBlock['variables_set'] = function (block, generator) {
  const rawName = block.getFieldValue('VAR');
  if (ARDUINO_CONSTANTS.has(rawName)) {
    return '';
  }
  const name = generator.getVariableName(rawName);

  const valueBlock = block.getInputTargetBlock('VALUE');
  const value = generator.valueToCode(block, 'VALUE', Order.ASSIGNMENT) || '0';

  // Smart type detection for variables
  let type = guessType(valueBlock);

  const isGlobalInit = (block as any).is_global_init === true;

  if (isGlobalInit) {
    (generator as any).definitions_[`var_${name}`] = `${type} ${name} = ${value};`;
    return '';
  }

  // If already declared, keep/upgrade it (int → long → float → String)
  const currentDef = (generator as any).definitions_[`var_${name}`] as string | undefined;
  const currentType = currentDef?.split(' ')[0];
  if (currentType && (TYPE_RANK[currentType] ?? -1) > (TYPE_RANK[type] ?? 0)) {
    type = currentType;
  }

  (generator as any).definitions_[`var_${name}`] = `${type} ${name} = ${defaultValueFor(type)};`;

  return `${name} = ${value};\n`;
};

arduinoGenerator.forBlock['math_change'] = function (block, generator) {
  const name = generator.getVariableName(block.getFieldValue('VAR'));
  const delta = generator.valueToCode(block, 'DELTA', Order.ADD) || '1';

  // Ensure variable is declared globally even if 'set' was never used
  const currentDef = (generator as any).definitions_[`var_${name}`];
  if (!currentDef) {
    (generator as any).definitions_[`var_${name}`] = `int ${name} = 0;`;
  }

  return `${name} += ${delta};\n`;
};

// ─────────────────────────────────────────────────────────────────────────────
// STANDARD BLOCKLY — PROCEDURES (functions)
// ─────────────────────────────────────────────────────────────────────────────

arduinoGenerator.forBlock['procedures_defnoreturn'] = function (block, generator) {
  const rawName = block.getFieldValue('NAME');
  if (rawName.includes('.')) {
    return '';
  }
  const name = generator.getProcedureName(rawName);
  const branch = generator.statementToCode(block, 'STACK');
  const args =
    (block as any).arguments_
      ?.map((a: string) => `int ${generator.getVariableName(a)}`)
      .join(', ') ?? '';

  const fn = `void ${name}(${args}) {\n${branch}}\n`;
  // Store as a definition so it appears before setup/loop
  (generator as any).definitions_[`proc_${name}`] = fn;
  return '';
};

arduinoGenerator.forBlock['procedures_defreturn'] = function (block, generator) {
  const rawName = block.getFieldValue('NAME');
  if (rawName.includes('.')) {
    return '';
  }
  const name = generator.getProcedureName(rawName);
  const branch = generator.statementToCode(block, 'STACK');
  const retVal = generator.valueToCode(block, 'RETURN', Order.NONE) || '0';
  const args =
    (block as any).arguments_
      ?.map((a: string) => `int ${generator.getVariableName(a)}`)
      .join(', ') ?? '';

  const fn = `int ${name}(${args}) {\n${branch}${generator.INDENT}return ${retVal};\n}\n`;
  (generator as any).definitions_[`proc_${name}`] = fn;
  return '';
};

arduinoGenerator.forBlock['procedures_callnoreturn'] = function (block, generator) {
  const rawName = block.getFieldValue('NAME');
  const name = rawName.includes('.') ? rawName : generator.getProcedureName(rawName);
  const args = (((block as any).arguments_ as string[]) ?? [])
    .map((_: string, i: number) => generator.valueToCode(block, `ARG${i}`, Order.NONE) || '0')
    .join(', ');
  return `${name}(${args});\n`;
};

arduinoGenerator.forBlock['procedures_callreturn'] = function (block, generator) {
  const rawName = block.getFieldValue('NAME');
  const name = rawName.includes('.') ? rawName : generator.getProcedureName(rawName);
  const args = (((block as any).arguments_ as string[]) ?? [])
    .map((_: string, i: number) => generator.valueToCode(block, `ARG${i}`, Order.NONE) || '0')
    .join(', ');
  return [`${name}(${args})`, Order.ATOMIC] as [string, Order];
};

/**
 * Block types that are valid C++ on their own at file scope: the program hat
 * (expands to #include + setup()/loop()) and named function definitions.
 * Every other registered block above — digitalWrite, delay, if/else, loops,
 * math, variables, AI blocks, everything — is only valid C++ *inside* a
 * function body.
 */
const VALID_TOP_LEVEL_BLOCK_TYPES = new Set([
  'arduino_program',
  'procedures_defnoreturn',
  'procedures_defreturn',
]);

/**
 * Generates Arduino C++ from a Blockly workspace.
 * Always prefixes the sketch with the correct header and variable declarations.
 *
 * Reimplements Blockly's own CodeGenerator.workspaceToCode (init -> per-top-
 * block blockToCode -> join -> finish) rather than calling it directly, to
 * add one filter: only the block types in VALID_TOP_LEVEL_BLOCK_TYPES are
 * generated as top-level code. The built-in version generates code for
 * *every* top-level block unconditionally — so a single block accidentally
 * left disconnected from the program (a stray drag, a duplicate-paste gone
 * wrong, an undo artifact) gets its statement emitted directly at file
 * scope, which is never valid C++ for anything other than those two types.
 * The resulting compiler error ("expected constructor, destructor, or type
 * conversion before '(' token") points at the compiler's confusion, not at
 * the actual stray block, so this was previously unfixable by a student
 * without being told to hunt the canvas for a disconnected block. Excluding
 * it here instead treats a disconnected block the way the visual editor
 * already implies it behaves: inert, since nothing ever calls it.
 */
export function workspaceToArduinoCode(workspace: Workspace): string {
  const generator = arduinoGenerator as unknown as {
    init: (ws: Workspace) => void;
    finish: (code: string) => string;
    blockToCode: (block: Block) => string | [string, Order];
    scrubNakedValue: (line: string) => string;
  };

  generator.init(workspace);

  const codeList: string[] = [];
  for (const block of workspace.getTopBlocks(true)) {
    if (!VALID_TOP_LEVEL_BLOCK_TYPES.has(block.type)) continue;

    let line = generator.blockToCode(block);
    if (Array.isArray(line)) line = line[0];
    if (line) {
      codeList.push(block.outputConnection ? generator.scrubNakedValue(line) : line);
    }
  }

  return generator.finish(codeList.join('\n'));
}
