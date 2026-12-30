// Keypad scanning (rows 9-6, columns 5-2) and a 74HC595 on 11/12/13.
const char K[4][5] = {"123A", "456B", "789C", "*0#D"};
void setup() {
  Serial.begin(9600);
  for (int r = 0; r < 4; r++) pinMode(9 - r, INPUT_PULLUP);
  for (int c = 0; c < 4; c++) pinMode(5 - c, INPUT);
  pinMode(11, OUTPUT); pinMode(12, OUTPUT); pinMode(13, OUTPUT);
  digitalWrite(12, LOW); shiftOut(11, 13, MSBFIRST, 0xA5); digitalWrite(12, HIGH);
}
char last = 0;
void loop() {
  char now = 0;
  for (int c = 0; c < 4; c++) {
    pinMode(5 - c, OUTPUT); digitalWrite(5 - c, LOW); delayMicroseconds(5);
    for (int r = 0; r < 4; r++) if (digitalRead(9 - r) == LOW) now = K[r][c];
    pinMode(5 - c, INPUT);
  }
  if (now && now != last) { Serial.print("key "); Serial.println(now); }
  last = now; delay(5);
}
