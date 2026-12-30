// 20x4 over I2C and wired pin by pin.
#include <Wire.h>
#include <LiquidCrystal_I2C.h>
#include <LiquidCrystal.h>
LiquidCrystal_I2C a(0x27, 20, 4);
LiquidCrystal b(12, 11, 5, 4, 3, 2);
void setup() {
  a.init(); a.backlight(); b.begin(20, 4);
  a.setCursor(0, 2); a.print("third row"); b.setCursor(0, 3); b.print("fourth row");
}
void loop() {}
