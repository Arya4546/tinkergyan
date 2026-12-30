#include <RTClib.h>
RTC_DS1307 rtc;
void show(const DateTime &t) { char s[] = "YYYY-MM-DD hh:mm:ss"; Serial.print(t.toString(s)); Serial.print(' '); Serial.println(t.dayOfTheWeek()); }
void setup() {
  Serial.begin(115200); Serial.println(rtc.begin()); Serial.println(rtc.isrunning());
  show(rtc.now()); delay(2100); show(rtc.now());
  rtc.adjust(DateTime(2028, 2, 28, 23, 59, 58)); delay(3050); show(rtc.now());
  rtc.writeSqwPinMode(DS1307_SquareWave1HZ); pinMode(3, INPUT_PULLUP);
  int n = 0; bool was = digitalRead(3); for (unsigned long t = millis(); millis() - t < 3000;) { bool now = digitalRead(3); if (now != was) n++; was = now; }
  Serial.print("sqw="); Serial.println(n);
}
void loop() {}
