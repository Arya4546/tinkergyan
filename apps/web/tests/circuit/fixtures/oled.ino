#include <Wire.h>
#include <Adafruit_GFX.h>
#include <Adafruit_SSD1306.h>
Adafruit_SSD1306 d(128, 64, &Wire, -1);
void setup() {
  Serial.begin(9600);
  Serial.println(d.begin(SSD1306_SWITCHCAPVCC, 0x3C) ? "oled ok" : "oled fail");
  d.clearDisplay(); d.fillRect(10, 20, 30, 5, SSD1306_WHITE); d.drawPixel(127, 63, SSD1306_WHITE); d.display();
  Serial.println("drawn");
}
void loop() {}
