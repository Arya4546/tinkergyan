// Blink, button with pull-up, analogRead, Serial both ways, millis.
void setup() { Serial.begin(9600); pinMode(13, OUTPUT); pinMode(2, INPUT_PULLUP); Serial.println("ready"); }
void loop() {
  digitalWrite(13, HIGH); delay(100);
  digitalWrite(13, LOW); delay(100);
  Serial.print("btn="); Serial.print(digitalRead(2));
  Serial.print(" a0="); Serial.print(analogRead(A0));
  Serial.print(" t="); Serial.println(millis());
  while (Serial.available()) { char c = Serial.read(); Serial.print("got "); Serial.println(c); }
}
