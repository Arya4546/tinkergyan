/** starters.ts — ready-made circuits with code, to learn from and change. */
import { findPin, toWorld } from './netlist';
import { partDef } from './parts/catalog';
import { WIRE_COLOURS } from './store';
import type { CircuitDoc, CircuitPart, PropValue } from './types';

export interface Starter {
  id: string;
  title: string;
  about: string;
  doc: CircuitDoc;
  code: string;
}

const [RED, BLACK, YELLOW, GREEN, BLUE, PURPLE] = WIRE_COLOURS as [
  string,
  string,
  string,
  string,
  string,
  string,
];

/** Lays out a circuit: free parts by position, others by breadboard hole. */
class Sketch {
  private readonly parts: CircuitPart[] = [];
  private readonly wires: CircuitDoc['wires'] = [];

  at(
    id: string,
    type: string,
    x: number,
    y: number,
    props: Record<string, PropValue> = {},
    rotation = 0,
  ) {
    this.parts.push({ id, type, x, y, rotation, props: { ...partDef(type)!.defaults, ...props } });
    return this;
  }

  /** Put `pin` of a new part into a breadboard hole. */
  plug(
    id: string,
    type: string,
    pin: string,
    hole: string,
    props: Record<string, PropValue> = {},
    rotation = 0,
  ) {
    const board = this.parts.find((p) => p.type.startsWith('breadboard'))!;
    const h = findPin(partDef(board.type)!, hole)!;
    const def = partDef(type)!;
    const leg = toWorld({ id, type, x: 0, y: 0, rotation, props }, def, findPin(def, pin)!);
    return this.at(id, type, board.x + h.x - leg.x, board.y + h.y - leg.y, props, rotation);
  }

  wire(from: string, to: string, color: string) {
    const ref = (s: string) => {
      const dot = s.indexOf('.');
      return { part: s.slice(0, dot), pin: s.slice(dot + 1) };
    };
    this.wires.push({
      id: `w${this.wires.length}`,
      from: ref(from),
      to: ref(to),
      color,
      points: [],
    });
    return this;
  }

  done(): CircuitDoc {
    return { version: 1, parts: this.parts, wires: this.wires };
  }
}

/** Uno beside a breadboard, with 5V and GND on the top power lines. */
const bench = (power = true) => {
  const s = new Sketch().at('uno', 'uno', 0, 40).at('bb', 'breadboard', 330, 40);
  if (power) s.wire('uno.5V', 'bb.t+1', RED);
  return s.wire('uno.GND.2', 'bb.t-1', BLACK);
};

export const STARTERS: Starter[] = [
  {
    id: 'blink',
    title: 'Blinking LED',
    about: 'The first Arduino project: an LED that turns on and off.',
    doc: bench(false)
      .plug('r', 'resistor', '1', 'c6')
      .plug('led', 'led', 'C', 'e13', { color: 'red' })
      .wire('uno.13', 'bb.a6', GREEN)
      .wire('bb.d12', 'bb.d14', GREEN)
      .wire('bb.a13', 'bb.t-13', BLACK)
      .done(),
    code: `void setup() {
  pinMode(13, OUTPUT);
}

void loop() {
  digitalWrite(13, HIGH);
  delay(500);
  digitalWrite(13, LOW);
  delay(500);
}
`,
  },
  {
    id: 'traffic',
    title: 'Traffic light',
    about: 'Three LEDs that take turns, like a real signal.',
    doc: ['red', 'yellow', 'green']
      .reduce((s, color, i) => {
        const col = 5 + i * 9;
        return s
          .plug(`r${i}`, 'resistor', '1', `g${col}`)
          .plug(`led${i}`, 'led', 'C', `c${col + 5}`, { color })
          .wire(`uno.${10 - i}`, `bb.j${col}`, [RED, YELLOW, GREEN][i]!)
          .wire(`bb.f${col + 6}`, `bb.e${col + 6}`, [RED, YELLOW, GREEN][i]!)
          .wire(`bb.a${col + 5}`, `bb.t-${col + 5 === 12 ? 13 : col + 5}`, BLACK);
      }, bench(false))
      .done(),
    code: `void setup() {
  pinMode(10, OUTPUT);
  pinMode(9, OUTPUT);
  pinMode(8, OUTPUT);
}

void loop() {
  digitalWrite(10, HIGH);
  delay(3000);
  digitalWrite(10, LOW);
  digitalWrite(8, HIGH);
  delay(3000);
  digitalWrite(8, LOW);
  digitalWrite(9, HIGH);
  delay(1000);
  digitalWrite(9, LOW);
}
`,
  },
  {
    id: 'button',
    title: 'Button and LED',
    about: 'Hold the button to light the LED. Uses the built-in pull-up.',
    doc: bench(false)
      .plug('btn', 'pushbutton', '2.l', 'd4', {}, 90)
      .plug('r', 'resistor', '1', 'c17')
      .plug('led', 'led', 'C', 'e24', { color: 'green' })
      .wire('uno.2', 'bb.a6', BLUE)
      .wire('bb.j4', 'bb.b-4', BLACK)
      .wire('uno.GND.3', 'bb.b-1', BLACK)
      .wire('uno.13', 'bb.a17', GREEN)
      .wire('bb.d23', 'bb.d25', GREEN)
      .wire('bb.a24', 'bb.t-25', BLACK)
      .done(),
    code: `void setup() {
  pinMode(2, INPUT_PULLUP);
  pinMode(13, OUTPUT);
}

void loop() {
  if (digitalRead(2) == LOW) {
    digitalWrite(13, HIGH);
  } else {
    digitalWrite(13, LOW);
  }
}
`,
  },
  {
    id: 'dimmer',
    title: 'Dim an LED with a knob',
    about: 'Turn the knob to change the brightness and watch the numbers.',
    doc: bench()
      .plug('pot', 'potentiometer', 'GND', 'h4')
      .plug('r', 'resistor', '1', 'c14')
      .plug('led', 'led', 'C', 'e21', { color: 'blue' })
      .wire('bb.f4', 'bb.t-4', BLACK)
      .wire('uno.A0', 'bb.g5', YELLOW)
      .wire('bb.f6', 'bb.t+7', RED)
      .wire('uno.9', 'bb.a14', BLUE)
      .wire('bb.d20', 'bb.d22', BLUE)
      .wire('bb.a21', 'bb.t-21', BLACK)
      .done(),
    code: `int knob = 0;

void setup() {
  Serial.begin(9600);
  pinMode(9, OUTPUT);
}

void loop() {
  knob = analogRead(A0);
  analogWrite(9, knob / 4);
  Serial.println(knob);
  delay(50);
}
`,
  },
  {
    id: 'nightlight',
    title: 'Night light',
    about: 'An LED that switches on by itself when it gets dark.',
    doc: bench()
      .plug('ldr', 'photoresistor', '1', 'b5', { light: 80 })
      .plug('r2', 'resistor', '1', 'd6', { ohms: 10000 })
      .plug('r', 'resistor', '1', 'g15')
      .plug('led', 'led', 'C', 'c22', { color: 'white' })
      .wire('bb.a5', 'bb.t+5', RED)
      .wire('uno.A0', 'bb.e6', YELLOW)
      .wire('bb.a12', 'bb.t-13', BLACK)
      .wire('uno.9', 'bb.j15', BLUE)
      .wire('bb.f21', 'bb.e23', BLUE)
      .wire('bb.a22', 'bb.t-22', BLACK)
      .done(),
    code: `int light = 0;

void setup() {
  Serial.begin(9600);
  pinMode(9, OUTPUT);
}

void loop() {
  light = analogRead(A0);
  Serial.println(light);
  if (light < 500) {
    digitalWrite(9, HIGH);
  } else {
    digitalWrite(9, LOW);
  }
  delay(100);
}
`,
  },
  {
    id: 'parking',
    title: 'Parking sensor',
    about: 'Beeps when something comes closer than 30 cm.',
    doc: bench()
      .at('sonar', 'ultrasonic', 330, -110)
      .plug('buzz', 'buzzer', '1', 'g22')
      .wire('sonar.VCC', 'bb.t+7', RED)
      .wire('sonar.GND', 'bb.t-10', BLACK)
      .wire('sonar.TRIG', 'uno.7', YELLOW)
      .wire('sonar.ECHO', 'uno.8', GREEN)
      .wire('bb.i22', 'bb.b-22', BLACK)
      .wire('uno.GND.3', 'bb.b-1', BLACK)
      .wire('uno.4', 'bb.i23', PURPLE)
      .done(),
    code: `long duration = 0;
int distance = 0;

void setup() {
  Serial.begin(9600);
  pinMode(7, OUTPUT);
  pinMode(8, INPUT);
  pinMode(4, OUTPUT);
}

void loop() {
  digitalWrite(7, LOW);
  delayMicroseconds(2);
  digitalWrite(7, HIGH);
  delayMicroseconds(10);
  digitalWrite(7, LOW);
  duration = pulseIn(8, HIGH, 30000);
  distance = duration / 58;
  Serial.println(distance);
  if (distance > 0 && distance < 30) {
    tone(4, 880);
  } else {
    noTone(4);
  }
  delay(100);
}
`,
  },
  {
    id: 'servo',
    title: 'Servo and knob',
    about: 'The servo arm follows the knob.',
    doc: bench()
      .plug('pot', 'potentiometer', 'GND', 'h8')
      .at('servo', 'servo', 420, 270)
      .wire('bb.f8', 'bb.t-8', BLACK)
      .wire('uno.A0', 'bb.g9', YELLOW)
      .wire('bb.f10', 'bb.t+11', RED)
      .wire('servo.GND', 'uno.GND.3', BLACK)
      .wire('servo.V+', 'bb.b+4', RED)
      .wire('bb.t+29', 'bb.b+29', RED)
      .wire('servo.PWM', 'uno.9', GREEN)
      .done(),
    code: `#include <Servo.h>

Servo myservo;
int angle = 0;

void setup() {
  myservo.attach(9);
}

void loop() {
  angle = map(analogRead(A0), 0, 1023, 0, 180);
  myservo.write(angle);
  delay(20);
}
`,
  },
  {
    id: 'weather',
    title: 'Weather station',
    about: 'Shows temperature and humidity on an LCD screen.',
    doc: bench()
      .plug('dht', 'dht11', 'VCC', 'e6')
      .at('lcd', 'lcd1602-i2c', 380, 270)
      .wire('bb.a6', 'bb.t+7', RED)
      .wire('bb.a9', 'bb.t-9', BLACK)
      .wire('uno.2', 'bb.a7', YELLOW)
      .wire('lcd.GND', 'uno.GND.3', BLACK)
      .wire('lcd.VCC', 'bb.b+4', RED)
      .wire('bb.t+29', 'bb.b+29', RED)
      .wire('lcd.SDA', 'uno.A4', GREEN)
      .wire('lcd.SCL', 'uno.A5', BLUE)
      .done(),
    code: `#include <Wire.h>
#include <LiquidCrystal_I2C.h>
#include <DHT.h>

LiquidCrystal_I2C lcd(0x27, 16, 2);
DHT dht(2, DHT11);

void setup() {
  lcd.init();
  lcd.backlight();
  dht.begin();
}

void loop() {
  delay(2000);
  lcd.setCursor(0, 0);
  lcd.print("Temp: ");
  lcd.print(dht.readTemperature());
  lcd.print(" C ");
  lcd.setCursor(0, 1);
  lcd.print("Humidity: ");
  lcd.print(dht.readHumidity());
}
`,
  },
  {
    id: 'rainbow',
    title: 'Rainbow lights',
    about: 'Colours that chase each other around a NeoPixel ring.',
    doc: new Sketch()
      .at('uno', 'uno', 0, 0)
      .at('ring', 'neopixel-ring', 330, -10)
      .wire('ring.GND', 'uno.GND.3', BLACK)
      .wire('ring.VCC', 'uno.5V', RED)
      .wire('ring.DIN', 'uno.6', GREEN)
      .done(),
    code: `#include <Adafruit_NeoPixel.h>

Adafruit_NeoPixel ring(16, 6, NEO_GRB + NEO_KHZ800);
int start = 0;

void setup() {
  ring.begin();
  ring.setBrightness(120);
}

void loop() {
  for (int i = 0; i < 16; i++) {
    ring.setPixelColor(i, ring.ColorHSV(start + i * 4096));
  }
  ring.show();
  start = start + 1024;
  delay(40);
}
`,
  },
  {
    id: 'remote',
    title: 'Remote control lamp',
    about: 'Press 1 on the remote for light and 0 for dark.',
    doc: bench()
      .at('remote', 'ir-remote', -190, 20)
      .plug('ir', 'ir-receiver', 'GND', 'e5')
      .plug('r', 'resistor', '1', 'd15')
      .plug('led', 'led', 'A', 'b21', { color: 'yellow' })
      .wire('bb.a5', 'bb.t-5', BLACK)
      .wire('bb.a6', 'bb.t+7', RED)
      .wire('uno.11', 'bb.a7', PURPLE)
      .wire('uno.8', 'bb.a15', GREEN)
      .wire('bb.a20', 'bb.t-20', BLACK)
      .done(),
    code: `#include <IRremote.hpp>

int button = 0;

// The code of the remote button just pressed, or -1 when there is none.
int irButton() {
  if (!IrReceiver.decode()) return -1;
  int code = IrReceiver.decodedIRData.command;
  bool stillHeld = IrReceiver.decodedIRData.flags & IRDATA_FLAGS_IS_REPEAT;
  IrReceiver.resume();
  return stillHeld ? -1 : code;
}

void setup() {
  Serial.begin(9600);
  pinMode(8, OUTPUT);
  IrReceiver.begin(11);
}

void loop() {
  button = irButton();
  if (button >= 0) {
    Serial.println(button);
  }
  if (button == 12) {
    digitalWrite(8, HIGH);
  }
  if (button == 22) {
    digitalWrite(8, LOW);
  }
}
`,
  },
  {
    id: 'capacitor',
    title: 'Watch a capacitor charge',
    about: 'An oscilloscope shows how a capacitor fills up and empties.',
    doc: bench(false)
      .plug('r', 'resistor', '1', 'd8', { ohms: 10000 })
      .plug('cap', 'capacitor-polar', '+', 'c14', { uf: 10 })
      .at('scope', 'oscilloscope', 400, 280, { time: 100, volts: 1 })
      .wire('uno.8', 'bb.a8', GREEN)
      .wire('bb.a15', 'bb.t-15', BLACK)
      .wire('scope.CH1', 'bb.b8', YELLOW)
      .wire('scope.CH2', 'bb.a14', BLUE)
      .wire('scope.GND', 'bb.b15', BLACK)
      .done(),
    code: `void setup() {
  pinMode(8, OUTPUT);
}

void loop() {
  digitalWrite(8, HIGH);
  delay(400);
  digitalWrite(8, LOW);
  delay(400);
}
`,
  },
  {
    id: 'clock',
    title: 'Digital clock',
    about: 'A clock module keeps the time and a screen shows it.',
    doc: bench()
      .at('lcd', 'lcd1602-i2c', 380, 270)
      .at('rtc', 'rtc', 150, 300)
      .wire('lcd.GND', 'uno.GND.3', BLACK)
      .wire('lcd.VCC', 'bb.b+4', RED)
      .wire('bb.t+29', 'bb.b+29', RED)
      .wire('bb.t-29', 'bb.b-29', BLACK)
      .wire('lcd.SDA', 'uno.A4', GREEN)
      .wire('lcd.SCL', 'uno.A5', BLUE)
      .wire('rtc.5V', 'bb.b+2', RED)
      .wire('rtc.GND', 'bb.b-2', BLACK)
      .wire('rtc.SDA', 'uno.A4', GREEN)
      .wire('rtc.SCL', 'uno.A5', BLUE)
      .done(),
    code: `#include <Wire.h>
#include <LiquidCrystal_I2C.h>
#include <RTClib.h>

LiquidCrystal_I2C lcd(0x27, 16, 2);
RTC_DS1307 rtc;

// Starts the clock. If it has lost its time, sets it to when this code was built.
void clockSetup() {
  rtc.begin();
  if (!rtc.isrunning()) rtc.adjust(DateTime(F(__DATE__), F(__TIME__)));
}

// The time as 09:05:30, or the date as 31/12/2026.
String clockText(bool date) {
  char text[] = "hh:mm:ss";
  char day[] = "DD/MM/YYYY";
  return String(rtc.now().toString(date ? day : text));
}

void setup() {
  lcd.init();
  lcd.backlight();
  clockSetup();
}

void loop() {
  lcd.setCursor(0, 0);
  lcd.print(clockText(false));
  lcd.setCursor(0, 1);
  lcd.print(clockText(true));
  delay(200);
}
`,
  },
  {
    id: 'logger',
    title: 'Data logger',
    about: 'Saves the knob position on an SD card. Click the card to see its file.',
    doc: bench()
      .at('sd', 'sd-card', 90, -110)
      .plug('pot', 'potentiometer', 'GND', 'e8', { value: 50 })
      .wire('sd.VCC', 'bb.t+3', RED)
      .wire('sd.GND', 'bb.t-3', BLACK)
      .wire('sd.CS', 'uno.10', YELLOW)
      .wire('sd.DI', 'uno.11', PURPLE)
      .wire('sd.DO', 'uno.12', GREEN)
      .wire('sd.SCK', 'uno.13', BLUE)
      .wire('bb.a8', 'bb.t-8', BLACK)
      .wire('bb.a10', 'bb.t+10', RED)
      .wire('uno.A0', 'bb.a9', GREEN)
      .done(),
    code: `#include <SPI.h>
#include <SD.h>

// Adds one line at the end of a file on the SD card.
void sdWriteLine(const char *name, String text) {
  File file = SD.open(name, FILE_WRITE);
  if (!file) return;
  file.println(text);
  file.close();
}

void setup() {
  Serial.begin(9600);
  SD.begin(10);
}

void loop() {
  sdWriteLine("LOG.TXT", String(analogRead(A0)));
  Serial.println("Saved");
  delay(1000);
}
`,
  },
  {
    id: 'gate',
    title: 'AND gate',
    about: 'The light is on only when both switches are on. No code needed.',
    doc: new Sketch()
      .at('bb', 'breadboard', 130, 0)
      .at('bat', 'battery-aa', 520, 20)
      .plug('chip', '74hc08', '1A', 'f5')
      .plug('r', 'resistor', '1', 'c13', { ohms: 330 })
      .plug('led', 'led', 'C', 'e20', { color: 'green' })
      .plug('sw1', 'slide-switch', '1', 'c23')
      .plug('sw2', 'slide-switch', '1', 'c27')
      .wire('bat.+', 'bb.t+28', RED)
      .wire('bat.-', 'bb.t-28', BLACK)
      .wire('bb.a5', 'bb.t+5', RED)
      .wire('bb.j11', 'bb.b-11', BLACK)
      .wire('bb.t-29', 'bb.b-29', BLACK)
      .wire('bb.h7', 'bb.d13', GREEN)
      .wire('bb.d19', 'bb.d21', GREEN)
      .wire('bb.a20', 'bb.t-20', BLACK)
      .wire('bb.a23', 'bb.t-23', BLACK)
      .wire('bb.a25', 'bb.t+25', RED)
      .wire('bb.e24', 'bb.g5', YELLOW)
      .wire('bb.a27', 'bb.t-27', BLACK)
      .wire('bb.a29', 'bb.t+29', RED)
      .wire('bb.e28', 'bb.g6', BLUE)
      .done(),
    code: '',
  },
  {
    id: 'battery',
    title: 'Battery and switch',
    about: 'A simple circuit with no Arduino and no code.',
    doc: new Sketch()
      .at('bb', 'breadboard-mini', 130, 0)
      .at('bat', 'battery-9v', 0, 20)
      .plug('sw', 'slide-switch', '1', 'c4')
      .plug('r', 'resistor', '1', 'd5', { ohms: 470 })
      .plug('led', 'led', 'C', 'b12', { color: 'yellow' })
      .wire('bat.+', 'bb.a6', RED)
      .wire('bb.c11', 'bb.d13', YELLOW)
      .wire('bat.-', 'bb.e12', BLACK)
      .done(),
    code: '',
  },
];
