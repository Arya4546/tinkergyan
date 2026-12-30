// Stepper through ULN2003, a DC motor through L298N, and a 7-segment "3".
const int SEG[] = {2, 3, 4, 12, A0, A1, 13};
const byte THREE[] = {1, 1, 1, 1, 0, 0, 1};
void setup() {
  for (int i = 0; i < 7; i++) { pinMode(SEG[i], OUTPUT); digitalWrite(SEG[i], THREE[i]); }
  pinMode(6, OUTPUT); pinMode(7, OUTPUT); digitalWrite(6, HIGH); digitalWrite(7, LOW); analogWrite(5, 255);
  for (int p = 8; p < 12; p++) pinMode(p, OUTPUT);
  for (int s = 0; s < 512; s++) {
    for (int p = 0; p < 4; p++) digitalWrite(8 + p, s % 4 == p);
    delay(3);
  }
}
void loop() {}
