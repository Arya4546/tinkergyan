#include <Wire.h>
#include <LiquidCrystal_I2C.h>
LiquidCrystal_I2C lcd(0x27, 16, 2);
void setup() {
  Serial.begin(9600); Wire.begin();
  for (byte a = 1; a < 127; a++) { Wire.beginTransmission(a); if (Wire.endTransmission() == 0) { Serial.print("i2c 0x"); Serial.println(a, HEX); } }
  lcd.init(); lcd.backlight(); lcd.print("I2C works"); lcd.setCursor(0, 1); lcd.print("line 2");
}
void loop() {}
