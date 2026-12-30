// Everything an Arduino Mega does differently from an Uno.
#include <EEPROM.h>
#include <SPI.h>
#include <Wire.h>
#include <LiquidCrystal_I2C.h>
#include <avr/pgmspace.h>
// At the end of memory: above 64 KB they would push out the tables pinMode needs.
#define LATE __attribute__((section(".fini7")))
const char a1[30000] LATE = {1}; const char a2[30000] LATE = {2}; const char a3[30000] LATE = {3};
const char a4[30000] LATE = {4}; const char a5[30000] LATE = {5};
LiquidCrystal_I2C lcd(0x27, 16, 2);
volatile int hits[6];
void h0() { hits[0]++; } void h1() { hits[1]++; } void h2() { hits[2]++; }
void h3() { hits[3]++; } void h4() { hits[4]++; } void h5() { hits[5]++; }
const byte pwm[] = {2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 44, 45, 46};
void setup() {
  Serial.begin(115200);
  Serial1.begin(9600); Serial2.begin(9600); Serial3.begin(9600);
  Serial.print("big="); Serial.println(pgm_read_byte_far(pgm_get_far_address(a1)) + pgm_read_byte_far(pgm_get_far_address(a2)) + pgm_read_byte_far(pgm_get_far_address(a3)) + pgm_read_byte_far(pgm_get_far_address(a4)) + pgm_read_byte_far(pgm_get_far_address(a5)));
  EEPROM.write(4000, 77); Serial.print("ee="); Serial.println(EEPROM.read(4000));
  Serial1.print("hello"); delay(30);
  Serial.print("s2="); while (Serial2.available()) Serial.write(Serial2.read()); Serial.println();
  Serial.print("an="); for (int i = 0; i < 16; i++) { Serial.print(analogRead(A0 + i)); Serial.print(','); } Serial.println();
  attachInterrupt(digitalPinToInterrupt(19), h0, FALLING);
  pinMode(18, OUTPUT); Serial1.end(); pinMode(18, OUTPUT); pinMode(19, INPUT_PULLUP);
  for (int i = 0; i < 5; i++) { digitalWrite(18, LOW); delayMicroseconds(50); digitalWrite(18, HIGH); delayMicroseconds(50); }
  Serial.print("int="); Serial.println(hits[0]);
  detachInterrupt(digitalPinToInterrupt(19));
  attachInterrupt(digitalPinToInterrupt(2), h4, RISING); attachInterrupt(digitalPinToInterrupt(3), h5, RISING);
  for (int p = 22; p < 54; p++) { if (p < 44 || p > 46) { pinMode(p, INPUT_PULLUP); } }
  int low = 0; for (int p = 22; p < 54; p++) if (p < 44 || p > 46) if (!digitalRead(p)) low = p; Serial.print("low="); Serial.println(low);
  tone(A8, 440); delay(100); noTone(A8);
  for (byte i = 0; i < sizeof(pwm); i++) analogWrite(pwm[i], 16 * (i + 1));
  lcd.init(); lcd.backlight(); lcd.print("Mega");
  delay(50); Serial.print("i45="); Serial.print(hits[4] > 10); Serial.println(hits[5] > 10);
  Serial.println("done");
}
void loop() {}
