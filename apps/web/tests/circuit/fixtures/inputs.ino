// Rotary encoder on an interrupt, joystick, and a raw MPU6050 read.
#include <Wire.h>
volatile int turns = 0;
void turned() { turns += digitalRead(3) ? 1 : -1; }
int word16() { int hi = Wire.read(); return (hi << 8) | Wire.read(); }
void setup() {
  Serial.begin(115200); Wire.begin();
  pinMode(2, INPUT); pinMode(3, INPUT); pinMode(4, INPUT_PULLUP);
  attachInterrupt(digitalPinToInterrupt(2), turned, FALLING);
  Wire.beginTransmission(0x68); Wire.write(0x6B); Wire.write(0); Wire.endTransmission();
}
void loop() {
  Wire.beginTransmission(0x68); Wire.write(0x3B); Wire.endTransmission(false); Wire.requestFrom(0x68, 6);
  int x = word16(); int y = word16(); int z = word16();
  Serial.print("turns="); Serial.print(turns); Serial.print(" x="); Serial.print(analogRead(A0));
  Serial.print(" y="); Serial.print(analogRead(A1)); Serial.print(" sw="); Serial.print(digitalRead(4));
  Serial.print(" acc="); Serial.print(x); Serial.print(","); Serial.print(y); Serial.print(","); Serial.println(z);
  delay(50);
}
