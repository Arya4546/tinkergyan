#include <DHT.h>
DHT a(2, DHT11); DHT b(3, DHT22);
void setup() { Serial.begin(9600); a.begin(); b.begin(); }
void loop() {
  delay(2000);
  Serial.print("11: "); Serial.print(a.readTemperature()); Serial.print(" "); Serial.println(a.readHumidity());
  Serial.print("22: "); Serial.print(b.readTemperature()); Serial.print(" "); Serial.println(b.readHumidity());
}
