#define USE_ARDUINO_INTERRUPTS true
#include <Wire.h>
#include <LiquidCrystal_I2C.h>
#include <PulseSensorPlayground.h>

const int PULSE_PIN = A0;
const int LED_PIN = 13;
const int BUZZER_PIN = 9;     // Optional active buzzer
const int THRESHOLD = 550;    // Tune if beats are missed or doubled

// Common I2C addresses are 0x27 or 0x3F
LiquidCrystal_I2C lcd(0x27, 16, 2);
PulseSensorPlayground pulseSensor;

const int WINDOW_SIZE = 8;
int bpmHistory[WINDOW_SIZE] = {0};
int historyIdx = 0;
int validSamples = 0;
unsigned long lastBeatMs = 0;

void setup() {
  Serial.begin(115200);
  pinMode(BUZZER_PIN, OUTPUT);

  lcd.init();
  lcd.backlight();
  lcd.setCursor(0, 0);
  lcd.print("Pulse Monitor");
  lcd.setCursor(0, 1);
  lcd.print("Place finger...");

  pulseSensor.analogInput(PULSE_PIN);
  pulseSensor.blinkOnPulse(LED_PIN);
  pulseSensor.setThreshold(THRESHOLD);

  if (!pulseSensor.begin()) {
    lcd.clear();
    lcd.setCursor(0, 0);
    lcd.print("Sensor Init Fail");
    while (true) {}
  }
}

int smoothBPM(int newBpm) {
  if (newBpm < 40 || newBpm > 220) {
    return (validSamples > 0) ? averageHistory() : 0;
  }
  bpmHistory[historyIdx] = newBpm;
  historyIdx = (historyIdx + 1) % WINDOW_SIZE;
  if (validSamples < WINDOW_SIZE) validSamples++;
  return averageHistory();
}

int averageHistory() {
  long sum = 0;
  for (int i = 0; i < validSamples; i++) sum += bpmHistory[i];
  return (validSamples > 0) ? (sum / validSamples) : 0;
}

void loop() {
  unsigned long now = millis();

  if (pulseSensor.sawStartOfBeat()) {
    int rawBpm = pulseSensor.getBeatsPerMinute();
    int avgBpm = smoothBPM(rawBpm);
    lastBeatMs = now;

    // Short non-blocking-style beep (keep brief to avoid timer jitter)
    digitalWrite(BUZZER_PIN, HIGH);
    delay(25);
    digitalWrite(BUZZER_PIN, LOW);

    lcd.setCursor(0, 0);
    lcd.print("Heart Rate:     ");
    lcd.setCursor(0, 1);
    lcd.print("BPM: ");
    lcd.print(avgBpm);
    lcd.print("   ");

    Serial.print("Raw BPM: ");
    Serial.print(rawBpm);
    Serial.print(" | Avg BPM: ");
    Serial.println(avgBpm);
  }

  // Clear stale reading if no beat for 4 seconds
  if (lastBeatMs > 0 && (now - lastBeatMs > 4000)) {
    validSamples = 0;
    historyIdx = 0;
    lastBeatMs = 0;
    lcd.setCursor(0, 1);
    lcd.print("No finger...    ");
  }

  delay(20);
}
