// The Keypad and Stepper libraries.
#include <Keypad.h>
#include <Stepper.h>
char keys[4][4] = {{'1','2','3','A'},{'4','5','6','B'},{'7','8','9','C'},{'*','0','#','D'}};
byte rows[4] = {9, 8, 7, 6};
byte cols[4] = {5, 4, 3, 2};
Keypad pad = Keypad(makeKeymap(keys), rows, cols, 4, 4);
Stepper motor(2048, 10, 12, 11, 13);
void setup() { Serial.begin(9600); motor.setSpeed(15); motor.step(256); Serial.println("ready"); }
void loop() { char k = pad.getKey(); if (k) { Serial.print("key "); Serial.println(k); } }
