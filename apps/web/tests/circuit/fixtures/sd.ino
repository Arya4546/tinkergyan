#include <SPI.h>
#include <SD.h>
void cat(const char *name) { File f = SD.open(name); Serial.print(name); Serial.print('['); while (f && f.available()) Serial.write(f.read()); Serial.println(']'); f.close(); }
void setup() {
  Serial.begin(115200);
  if (!SD.begin(10)) { Serial.println("no card"); return; }
  cat("hello.txt");
  SD.remove("log.txt");
  for (int i = 0; i < 3; i++) { File f = SD.open("log.txt", FILE_WRITE); f.print("line "); f.println(i); f.close(); }
  cat("log.txt");
  File big = SD.open("big.txt", FILE_WRITE); for (int i = 0; i < 300; i++) big.println("0123456789"); big.close();
  big = SD.open("big.txt"); Serial.print("size="); Serial.println(big.size()); big.seek(3596); Serial.print("end="); Serial.println((char)big.read()); big.close();
  Serial.print("exists="); Serial.print(SD.exists("hello.txt")); Serial.println(SD.exists("nope.txt"));
  SD.remove("hello.txt"); Serial.print("gone="); Serial.println(SD.exists("hello.txt"));
  Serial.println("done");
}
void loop() {}
