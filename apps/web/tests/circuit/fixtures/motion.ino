// PWM, servo, tone and the ultrasonic sensor.
#include <Servo.h>
Servo s;
void setup() {
  Serial.begin(9600); s.attach(9); s.write(45); analogWrite(5, 64);
  pinMode(7, OUTPUT); pinMode(8, INPUT); tone(4, 440);
}
void loop() {
  digitalWrite(7, LOW); delayMicroseconds(2);
  digitalWrite(7, HIGH); delayMicroseconds(10); digitalWrite(7, LOW);
  long us = pulseIn(8, HIGH, 30000);
  Serial.print("cm="); Serial.println(us / 58);
  delay(100);
}
