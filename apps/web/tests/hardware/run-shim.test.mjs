// The editor's Run: sketches as the Arduino IDE accepts them, and clear messages
// when a library is missing.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { declareFunctions, prepareForWandbox } from '../../../api/src/lib/arduino-shim.ts';

function run(code) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'run-shim-'));
  try {
    fs.writeFileSync(`${dir}/a.cpp`, prepareForWandbox(code).code);
    execFileSync('g++', ['-std=c++17', '-w', '-o', `${dir}/a`, `${dir}/a.cpp`], { stdio: 'pipe' });
    return execFileSync(`${dir}/a`, { encoding: 'utf8', timeout: 20_000 });
  } finally {
    fs.rmSync(dir, { recursive: true });
  }
}

test('pulse sensor sketch from a student runs', () => {
  const code = fs.readFileSync(new URL('./pulse-sensor.ino', import.meta.url), 'utf8');
  assert.match(run(code), /Raw BPM: 75 \| Avg BPM: 75/);
});

test('functions may be used before they are written', () => {
  const out = run(`
struct Point { int x; int y; };
int twice(int n) {
  return helper(n) * 2;
}
/* int fake(int a) { } */
template <typename T>
T same(T v) { return v; }
int helper(int n) { return n + 1; }
int sumOf(const Point &p, int values[], int count = 1) { return p.x + p.y + values[0]; }
const char *word(bool b)
{
  return b ? "yes{" : "no";
}
class Box { public: int get() { return 7; } };
void setup() { Serial.begin(9600); Serial.println(twice(4)); Serial.println(word(true)); }
void loop() { later(); }
void later() { Point p = {1, 2}; int v[] = {3}; Serial.println(sumOf(p, v)); }
`);
  assert.match(out, /10[\s\S]*yes\{[\s\S]*6/);
});

test('line numbers stay the same, and code without functions is unchanged', () => {
  const code = 'int a = 1;\n\nvoid setup() {}\nvoid loop() { go(); }\nvoid go() {}\n';
  const out = declareFunctions(code);
  assert.equal(out.split('\n').length, code.split('\n').length);
  assert.match(out.split('\n')[2], /^void go\(\); void setup/);
  assert.equal(declareFunctions('int a = 1;'), 'int a = 1;');
});

test('clock module, SD card and String', () => {
  const out = run(`
#include <SPI.h>
#include <SD.h>
#include <RTClib.h>
RTC_DS1307 rtc;
void setup() {
  Serial.begin(9600);
  SD.begin(10); rtc.begin();
  if (!rtc.isrunning()) rtc.adjust(DateTime(F(__DATE__), F(__TIME__)));
  rtc.adjust(DateTime(2028, 2, 29, 10, 5, 0));
  char text[] = "DD/MM/YYYY hh:mm";
  Serial.println(rtc.now().toString(text));
  File f = SD.open("log.txt", FILE_WRITE); f.print("a"); f.println(5); f.close();
  f = SD.open("/LOG.TXT"); while (f.available()) Serial.write(f.read()); f.close();
  Serial.println(SD.exists("no.txt"));
  String s = "Value: "; s += 12; s += '!'; s = s + 3.5 + " ok";
  Serial.println(s); Serial.println(String(255, HEX) + " " + String(2.345, 1) + " " + s.length());
  Serial.println(s.substring(0, 5) + s.indexOf("12") + String("42").toInt());
}
void loop() {}
`);
  assert.match(out, /29\/02\/2028 10:05/);
  assert.match(out, /a5\r?\n0/);
  assert.match(out, /Value: 12!3\.50 ok/);
  assert.match(out, /ff 2\.3 17/);
  assert.match(out, /Value742/);
});
