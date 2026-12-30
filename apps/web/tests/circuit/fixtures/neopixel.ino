#include <Adafruit_NeoPixel.h>
Adafruit_NeoPixel strip(8, 6, NEO_GRB + NEO_KHZ800);
void setup() { strip.begin(); strip.setPixelColor(0, 255, 0, 0); strip.setPixelColor(1, 0, 128, 0); strip.setPixelColor(7, 1, 2, 3); strip.show(); }
void loop() {}
