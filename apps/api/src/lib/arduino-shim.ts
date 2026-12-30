/**
 * arduino-shim.ts
 *
 * A C++ compatibility header that emulates core Arduino APIs on a standard
 * GCC compiler (Wandbox). When the user writes Arduino sketches with
 * setup()/loop(), this shim is auto-prepended so the code compiles and
 * produces meaningful simulated Serial output.
 *
 * Coverage:
 *   - Digital I/O:  pinMode, digitalWrite, digitalRead, pulseIn (fixed ~20 cm echo)
 *   - Analog I/O:   analogRead, analogWrite
 *   - Timing:       delay, delayMicroseconds, millis, micros
 *   - Serial:       Serial.begin, print, println, available, read
 *   - Math helpers: map, constrain, random, randomSeed, abs, min, max
 *   - Constants:    HIGH, LOW, INPUT, OUTPUT, INPUT_PULLUP, LED_BUILTIN, A0–A5
 *   - Types:        byte, boolean, String (basic)
 *   - Entry point:  main() calls setup() then loop() N times
 */

export const ARDUINO_SHIM = `
// ═══════════════════════════════════════════════════════════════════════
// TinkerGyan Arduino Simulator Shim — DO NOT EDIT
// Emulates Arduino APIs on standard GCC for cloud compilation.
// ═══════════════════════════════════════════════════════════════════════
#include <iostream>
#include <iomanip>
#include <string>
#include <sstream>
#include <cstdlib>
#include <cstdint>
#include <cmath>
#include <cstring>
#include <chrono>
#include <thread>
#include <algorithm>
#include <cstdio>
#include <ctime>
#include <map>
#include <type_traits>

// ── Constants ────────────────────────────────────────────────────────────
#define HIGH 1
#define LOW  0
#define INPUT  0
#define OUTPUT 1
#define INPUT_PULLUP 2
#define LED_BUILTIN 13
#define A0 14
#define A1 15
#define A2 16
#define A3 17
#define A4 18
#define A5 19

// ── ESP8266 NodeMCU pin aliases ─────────────────────────────────────────
#ifndef D0
#define D0 16
#define D1 5
#define D2 4
#define D3 0
#define D4 2
#define D5 14
#define D6 12
#define D7 13
#define D8 15
#define RX 3
#define TX 1
#endif

#ifndef F
#define F(s) (s)
#endif

// ── Types ────────────────────────────────────────────────────────────────
typedef unsigned char byte;
typedef bool boolean;
// Arduino's String: text that can also be made from numbers.
class String : public std::string {
public:
  String() {}
  String(const char *s) : std::string(s ? s : "") {}
  String(const std::string &s) : std::string(s) {}
  String(char c) : std::string(1, c) {}
  String(bool b) : std::string(b ? "1" : "0") {}
  String(float v, int digits = 2) { number(v, digits); }
  String(double v, int digits = 2) { number(v, digits); }
  template <typename T, typename = typename std::enable_if<std::is_integral<T>::value>::type>
  String(T v, int base = 10) {
    if (base == 10) { assign(std::to_string(v)); return; }
    unsigned long n = (unsigned long)v;
    do { insert(begin(), "0123456789abcdef"[n % base]); n /= base; } while (n);
  }
  long toInt() const { return std::strtol(c_str(), nullptr, 10); }
  float toFloat() const { return std::strtof(c_str(), nullptr); }
  double toDouble() const { return std::strtod(c_str(), nullptr); }
  char charAt(unsigned int i) const { return i < size() ? (*this)[i] : 0; }
  void setCharAt(unsigned int i, char c) { if (i < size()) (*this)[i] = c; }
  bool equals(const String &s) const { return *this == s; }
  bool equalsIgnoreCase(const String &s) const { String a(*this), b(s); a.toLowerCase(); b.toLowerCase(); return a == b; }
  bool startsWith(const String &s) const { return compare(0, s.size(), s) == 0; }
  bool endsWith(const String &s) const { return size() >= s.size() && compare(size() - s.size(), s.size(), s) == 0; }
  int indexOf(const String &s, unsigned int from = 0) const { size_t i = find(s, from); return i == npos ? -1 : (int)i; }
  int lastIndexOf(const String &s) const { size_t i = rfind(s); return i == npos ? -1 : (int)i; }
  String substring(unsigned int from) const { return from >= size() ? String() : String(substr(from)); }
  String substring(unsigned int from, unsigned int to) const { return from >= size() || to <= from ? String() : String(substr(from, to - from)); }
  void replace(const String &a, const String &b) {
    if (a.empty()) return;
    for (size_t i = 0; (i = find(a, i)) != npos; i += b.size()) std::string::replace(i, a.size(), b);
  }
  void remove(unsigned int from, unsigned int count = (unsigned int)-1) { if (from < size()) erase(from, count); }
  void toUpperCase() { for (char &c : *this) c = std::toupper(c); }
  void toLowerCase() { for (char &c : *this) c = std::tolower(c); }
  void trim() {
    size_t a = find_first_not_of(" \\t\\r\\n"), b = find_last_not_of(" \\t\\r\\n");
    if (a == npos) clear(); else assign(substr(a, b - a + 1));
  }
  template <typename T> bool concat(const T &v) { *this += v; return true; }
  template <typename T> String &operator+=(const T &v) { append(String(v)); return *this; }
private:
  void number(double v, int digits) { char b[64]; std::snprintf(b, sizeof b, "%.*f", digits, v); assign(b); }
};
template <typename T> String operator+(const String &a, const T &b) { String r(a); r.append(String(b)); return r; }
inline String operator+(const String &a, const String &b) { String r(a); r.append(b); return r; }
inline String operator+(const char *a, const String &b) { String r(a); r.append(b); return r; }

// ── Timing (simulated) ──────────────────────────────────────────────────
static auto __start_time = std::chrono::steady_clock::now();

unsigned long millis() {
  auto now = std::chrono::steady_clock::now();
  return (unsigned long)std::chrono::duration_cast<std::chrono::milliseconds>(now - __start_time).count();
}

unsigned long micros() {
  auto now = std::chrono::steady_clock::now();
  return (unsigned long)std::chrono::duration_cast<std::chrono::microseconds>(now - __start_time).count();
}

void delay(unsigned long ms) {
  // In simulation, cap delay to 10ms to prevent timeout
  unsigned long actual = ms > 10 ? 10 : ms;
  std::this_thread::sleep_for(std::chrono::milliseconds(actual));
}

void delayMicroseconds(unsigned int us) {
  // Simulated — no-op in cloud mode
  (void)us;
}

// ── Pin state tracking ──────────────────────────────────────────────────
static int __pin_modes[64] = {0};
static int __pin_values[64] = {0};

void pinMode(int pin, int mode) {
  if (pin >= 0 && pin < 64) __pin_modes[pin] = mode;
  std::cout << "[SIM] pinMode(" << pin << ", "
            << (mode == OUTPUT ? "OUTPUT" : mode == INPUT_PULLUP ? "INPUT_PULLUP" : "INPUT")
            << ")" << std::endl;
}

void digitalWrite(int pin, int value) {
  if (pin >= 0 && pin < 64) __pin_values[pin] = value;
  std::cout << "[SIM] digitalWrite(" << pin << ", " << (value ? "HIGH" : "LOW") << ")" << std::endl;
}

int digitalRead(int pin) {
  int val = (pin >= 0 && pin < 64) ? __pin_values[pin] : 0;
  std::cout << "[SIM] digitalRead(" << pin << ") -> " << val << std::endl;
  return val;
}

// Ultrasonic sensors (HC-SR04) time the echo with pulseIn. There is no sensor
// here, so the echo always comes back after 1166 us: about 20 cm.
unsigned long pulseIn(int pin, int state, unsigned long timeout = 1000000UL) {
  (void)timeout;
  std::cout << "[SIM] pulseIn(" << pin << ", " << (state ? "HIGH" : "LOW") << ") -> 1166" << std::endl;
  return 1166UL;
}

int analogRead(int pin) {
  // Return a simulated analog value
  int val = (pin % 6) * 170 + 42;
  std::cout << "[SIM] analogRead(" << pin << ") -> " << val << std::endl;
  return val;
}

void analogWrite(int pin, int value) {
  std::cout << "[SIM] analogWrite(" << pin << ", " << value << ")" << std::endl;
}

// ── Serial emulation ────────────────────────────────────────────────────
#define DEC 10
#define HEX 16
#define OCT 8
#define BIN 2

class SerialClass {
public:
  // print(value, HEX) and print(3.14159, 4)
  template <typename T> void print(T v, int format)   { std::cout << String(v, format); }
  template <typename T> void println(T v, int format) { std::cout << String(v, format) << std::endl; }
  size_t write(int c)         { std::cout << (char)c; return 1; }
  size_t write(const char *s) { std::cout << s; return std::strlen(s); }

  void begin(int baud) {
    std::cout << "[SIM] Serial.begin(" << baud << ")" << std::endl;
  }

  // Print overloads for all common types
  void print(const char* s)       { std::cout << s; }
  void print(const std::string& s){ std::cout << s; }
  void print(int v)               { std::cout << v; }
  void print(unsigned int v)      { std::cout << v; }
  void print(long v)              { std::cout << v; }
  void print(unsigned long v)     { std::cout << v; }
  void print(float v)             { std::cout << v; }
  void print(double v)            { std::cout << v; }
  void print(char c)              { std::cout << c; }

  void println()                    { std::cout << std::endl; }
  void println(const char* s)       { std::cout << s << std::endl; }
  void println(const std::string& s){ std::cout << s << std::endl; }
  void println(int v)               { std::cout << v << std::endl; }
  void println(unsigned int v)      { std::cout << v << std::endl; }
  void println(long v)              { std::cout << v << std::endl; }
  void println(unsigned long v)     { std::cout << v << std::endl; }
  void println(float v)             { std::cout << v << std::endl; }
  void println(double v)            { std::cout << v << std::endl; }
  void println(char c)              { std::cout << c << std::endl; }

  int available() { return 0; }
  int read()      { return -1; }
};

SerialClass Serial;

// ── Servo emulation ─────────────────────────────────────────────────────
class Servo {
private:
  int _pin;
  int _angle;
  int _min;
  int _max;
  bool _attached;
public:
  Servo() : _pin(-1), _angle(0), _min(544), _max(2400), _attached(false) {}

  uint8_t attach(int pin) {
    return attach(pin, 544, 2400);
  }

  uint8_t attach(int pin, int min, int max) {
    _pin = pin;
    _min = min;
    _max = max;
    _attached = true;
    std::cout << "[SIM] Servo.attach(" << pin << ")" << std::endl;
    return 1;
  }

  void detach() {
    if (_attached) {
      std::cout << "[SIM] Servo.detach(" << _pin << ")" << std::endl;
      _attached = false;
      _pin = -1;
    }
  }

  void write(int angle) {
    _angle = angle < 0 ? 0 : (angle > 180 ? 180 : angle);
    std::cout << "[SIM] Servo.write(" << _angle << " deg on pin " << _pin << ")" << std::endl;
  }

  void writeMicroseconds(int us) {
    std::cout << "[SIM] Servo.writeMicroseconds(" << us << " us on pin " << _pin << ")" << std::endl;
  }

  int read() {
    return _angle;
  }

  int readMicroseconds() {
    return _min + (_angle * (_max - _min) / 180);
  }

  bool attached() {
    return _attached;
  }
};

// ── Buzzer, DHT, NeoPixel and IR remote ─────────────────────────────────
inline void tone(int pin, unsigned int hz, unsigned long ms = 0) {
  std::cout << "[SIM] tone(pin " << pin << ", " << hz << " Hz";
  if (ms) std::cout << ", " << ms << " ms";
  std::cout << ")" << std::endl;
}
inline void noTone(int pin) { std::cout << "[SIM] noTone(pin " << pin << ")" << std::endl; }

#define DHT11 11
#define DHT21 21
#define DHT22 22
class DHT {
public:
  DHT(int, int, int = 0) {}
  void begin(int = 0) {}
  // There is no real sensor here: an ordinary room.
  float readTemperature(bool fahrenheit = false, bool = false) { return fahrenheit ? 77.0f : 25.0f; }
  float readHumidity(bool = false) { return 50.0f; }
};

#define NEO_RGB 6
#define NEO_GRB 82
#define NEO_KHZ800 0
class Adafruit_NeoPixel {
  int _count, _pin;
public:
  Adafruit_NeoPixel(int count, int pin = 6, int = 0) : _count(count), _pin(pin) {}
  void begin() {}
  void show() { std::cout << "[SIM] NeoPixel.show(pin " << _pin << ")" << std::endl; }
  void clear() {}
  void fill(uint32_t = 0, int = 0, int = 0) {}
  void setBrightness(int) {}
  void setPixelColor(int, uint32_t) {}
  void setPixelColor(int, int, int, int) {}
  int numPixels() { return _count; }
  static uint32_t Color(int r, int g, int b) {
    return ((uint32_t)(r & 255) << 16) | ((g & 255) << 8) | (b & 255);
  }
  static uint32_t ColorHSV(long hue, int = 255, int = 255) { return (uint32_t)(hue & 65535); }
  static uint32_t gamma32(uint32_t c) { return c; }
};

#define IRDATA_FLAGS_IS_REPEAT 1
struct __SimIrData { int command = 0; int address = 0; int flags = 0; };
class __SimIrReceiver {
public:
  __SimIrData decodedIRData;
  void begin(int, bool = false) {}
  bool decode() { return false; }
  void resume() {}
};
__SimIrReceiver IrReceiver;

// ── Clock module and SD card ───────────────────────────────────────────
class DateTime {
  std::tm _t = {};
public:
  DateTime(long unixTime = 0) { std::time_t t = unixTime; _t = *std::gmtime(&t); }
  DateTime(int y, int mo, int d, int h = 0, int mi = 0, int s = 0) {
    _t.tm_year = y - 1900; _t.tm_mon = mo - 1; _t.tm_mday = d; _t.tm_hour = h; _t.tm_min = mi; _t.tm_sec = s;
    std::mktime(&_t);
  }
  DateTime(const char *, const char *) { std::time_t t = std::time(nullptr); _t = *std::localtime(&t); }
  int year() const { return _t.tm_year + 1900; }
  int month() const { return _t.tm_mon + 1; }
  int day() const { return _t.tm_mday; }
  int hour() const { return _t.tm_hour; }
  int minute() const { return _t.tm_min; }
  int second() const { return _t.tm_sec; }
  int dayOfTheWeek() const { return _t.tm_wday; }
  long unixtime() const { std::tm t = _t; return (long)timegm(&t); }
  char *toString(char *text) const {
    auto put = [&](const char *key, int v) {
      char b[8]; std::snprintf(b, sizeof b, "%0*d", (int)std::strlen(key), v);
      if (char *at = std::strstr(text, key)) std::memcpy(at, b, std::strlen(key));
    };
    put("YYYY", year()); put("MM", month()); put("DD", day()); put("hh", hour()); put("mm", minute()); put("ss", second());
    return text;
  }
};
class RTC_DS1307 {
  long _shift = 0;
  static long real() { return DateTime("", "").unixtime(); }
public:
  bool begin() { return true; }
  bool isrunning() { return true; }
  bool lostPower() { return false; }
  void adjust(const DateTime &t) { _shift = t.unixtime() - real(); }
  DateTime now() { return DateTime(real() + _shift); }
  float getTemperature() { return 25.0f; }
};
typedef RTC_DS1307 RTC_DS3231;

#define FILE_READ 0
#define FILE_WRITE 1
#define FILE_APPEND 2
static std::map<std::string, std::string> __sd_files;
class File {
  std::string _name; size_t _at = 0; bool _ok = false;
  std::string &data() { return __sd_files[_name]; }
public:
  File() {}
  File(const std::string &name) : _name(name), _ok(true) {}
  operator bool() const { return _ok; }
  int available() { return _ok ? (int)(data().size() - std::min(_at, data().size())) : 0; }
  int read() { return available() ? (unsigned char)data()[_at++] : -1; }
  bool seek(size_t p) { _at = p; return true; }
  size_t size() { return _ok ? data().size() : 0; }
  size_t position() { return _at; }
  const char *name() { return _name.c_str(); }
  template <typename T> size_t print(const T &v) { if (_ok) data() += String(v); return 1; }
  template <typename T> size_t println(const T &v) { print(v); return print("\\r\\n"); }
  size_t println() { return print("\\r\\n"); }
  size_t write(int c) { return print((char)c); }
  void flush() {}
  void close() { _ok = false; }
};
class __SimSd {
  // One spelling for LOG.TXT, /log.txt and log.txt.
  static std::string key(const String &name) { String k(name); k.toUpperCase(); return k.startsWith("/") ? k.substr(1) : k; }
public:
  bool begin(int = 10) { return true; }
  bool exists(const String &name) { return __sd_files.count(key(name)) > 0; }
  bool remove(const String &name) { return __sd_files.erase(key(name)) > 0; }
  bool mkdir(const String &) { return true; }
  File open(const String &name, int mode = FILE_READ) {
    if (mode == FILE_READ && !exists(name)) return File();
    return File(key(name));
  }
};
__SimSd SD;

// ── PulseSensor Playground: a steady 75 beats per minute ───────────────
class PulseSensorPlayground {
  bool _beat = false;
public:
  PulseSensorPlayground(int = 1) {}
  bool begin() { return true; }
  void analogInput(int, int = 0) {}
  void blinkOnPulse(int, int = 0) {}
  void fadeOnPulse(int, int = 0) {}
  void setThreshold(int, int = 0) {}
  void setSerial(...) {}
  void setOutputType(int) {}
  void outputSample() {}
  void outputBeat(int = 0) {}
  void pause() {}
  void resume() {}
  bool sawNewSample() { return true; }
  // Run shows only a few rounds of loop(), so every second round has a beat.
  bool sawStartOfBeat(int = 0) { _beat = !_beat; return _beat; }
  bool isInsideBeat(int = 0) { return _beat; }
  int getBeatsPerMinute(int = 0) { return 75; }
  int getInterBeatIntervalMs(int = 0) { return 800; }
  int getPulseAmplitude(int = 0) { return 200; }
  int getLatestSample(int = 0) { return _beat ? 700 : 500; }
};

// ── Wire (I2C) & LCD emulation ──────────────────────────────────────────
class TwoWire {
public:
  void begin() {}
  void begin(int sda, int scl) { (void)sda; (void)scl; }
  void beginTransmission(uint8_t addr) { (void)addr; }
  uint8_t endTransmission() { return 0; }
  size_t write(uint8_t data) { (void)data; return 1; }
  uint8_t requestFrom(uint8_t addr, uint8_t qty) { (void)addr; (void)qty; return 0; }
  int available() { return 0; }
  int read() { return -1; }
};

TwoWire Wire;

class __SimLcdBase {
protected:
  uint8_t _cols;
  uint8_t _rows;
  uint8_t _col;
  uint8_t _row;
  bool _backlight;
public:
  __SimLcdBase(uint8_t cols = 16, uint8_t rows = 2)
    : _cols(cols), _rows(rows), _col(0), _row(0), _backlight(true) {}

  void begin(uint8_t cols, uint8_t rows) {
    _cols = cols;
    _rows = rows;
    std::cout << "[SIM] LCD.begin(" << (int)_cols << ", " << (int)_rows << ")" << std::endl;
  }
  void clear() {
    _col = 0;
    _row = 0;
    std::cout << "[SIM] LCD.clear()" << std::endl;
  }
  void home() {
    _col = 0;
    _row = 0;
    std::cout << "[SIM] LCD.home()" << std::endl;
  }
  void setCursor(uint8_t col, uint8_t row) {
    _col = col;
    _row = row;
    std::cout << "[SIM] LCD.setCursor(" << (int)col << ", " << (int)row << ")" << std::endl;
  }
  void display() { std::cout << "[SIM] LCD.display()" << std::endl; }
  void noDisplay() { std::cout << "[SIM] LCD.noDisplay()" << std::endl; }
  void blink() {}
  void noBlink() {}
  void cursor() {}
  void noCursor() {}
  void scrollDisplayLeft() { std::cout << "[SIM] LCD.scrollDisplayLeft()" << std::endl; }
  void scrollDisplayRight() { std::cout << "[SIM] LCD.scrollDisplayRight()" << std::endl; }
  void autoscroll() {}
  void noAutoscroll() {}
  void leftToRight() {}
  void rightToLeft() {}
  void createChar(uint8_t location, const uint8_t charmap[]) { (void)location; (void)charmap; }

  size_t write(uint8_t value) {
    std::cout << "[SIM] LCD(" << (int)_col << "," << (int)_row << "): " << (char)value << std::endl;
    _col++;
    return 1;
  }

  template <typename T>
  size_t print(const T& val) {
    std::ostringstream oss;
    oss << val;
    std::string out = oss.str();
    std::cout << "[SIM] LCD(" << (int)_col << "," << (int)_row << "): " << out << std::endl;
    _col = (uint8_t)(_col + out.size());
    return out.size();
  }

  size_t print(double val, int decimals) {
    std::ostringstream oss;
    oss << std::fixed << std::setprecision(decimals) << val;
    std::string out = oss.str();
    std::cout << "[SIM] LCD(" << (int)_col << "," << (int)_row << "): " << out << std::endl;
    _col = (uint8_t)(_col + out.size());
    return out.size();
  }
};

class LiquidCrystal_I2C : public __SimLcdBase {
private:
  uint8_t _addr;
public:
  LiquidCrystal_I2C(uint8_t addr = 0x27, uint8_t cols = 16, uint8_t rows = 2)
    : __SimLcdBase(cols, rows), _addr(addr) {}

  void init() {
    std::cout << "[SIM] LCD_I2C.init(0x" << std::hex << (int)_addr << std::dec
              << ", " << (int)_cols << "x" << (int)_rows << ")" << std::endl;
  }
  void begin() { init(); }
  void begin(uint8_t cols, uint8_t rows, uint8_t charsize = 0) {
    (void)charsize;
    _cols = cols;
    _rows = rows;
    init();
  }
  void backlight() {
    _backlight = true;
    std::cout << "[SIM] LCD.backlight(ON)" << std::endl;
  }
  void noBacklight() {
    _backlight = false;
    std::cout << "[SIM] LCD.backlight(OFF)" << std::endl;
  }
  void setBacklight(uint8_t val) {
    if (val) backlight();
    else noBacklight();
  }
};

class LiquidCrystal : public __SimLcdBase {
public:
  LiquidCrystal(uint8_t rs, uint8_t en, uint8_t d4, uint8_t d5, uint8_t d6, uint8_t d7)
    : __SimLcdBase(16, 2) {
    (void)rs; (void)en; (void)d4; (void)d5; (void)d6; (void)d7;
  }
  LiquidCrystal(uint8_t rs, uint8_t rw, uint8_t en, uint8_t d4, uint8_t d5, uint8_t d6, uint8_t d7)
    : __SimLcdBase(16, 2) {
    (void)rs; (void)rw; (void)en; (void)d4; (void)d5; (void)d6; (void)d7;
  }
};

// ── OLED (Adafruit_SSD1306 / Adafruit_GFX) emulation ────────────────────
#ifndef SSD1306_SWITCHCAPVCC
#define SSD1306_SWITCHCAPVCC 0x02
#endif
#ifndef SSD1306_EXTERNALVCC
#define SSD1306_EXTERNALVCC 0x01
#endif
#ifndef SSD1306_WHITE
#define SSD1306_WHITE 1
#endif
#ifndef SSD1306_BLACK
#define SSD1306_BLACK 0
#endif
#ifndef SSD1306_INVERSE
#define SSD1306_INVERSE 2
#endif
#ifndef WHITE
#define WHITE 1
#endif
#ifndef BLACK
#define BLACK 0
#endif

class Adafruit_SSD1306 {
private:
  int _w;
  int _h;
  int _x;
  int _y;
  uint8_t _textSize;
  uint16_t _textColor;
  bool _inverted;
public:
  Adafruit_SSD1306(int w = 128, int h = 64, TwoWire* twi = &Wire, int8_t rst = -1)
    : _w(w), _h(h), _x(0), _y(0), _textSize(1), _textColor(SSD1306_WHITE), _inverted(false) {
    (void)twi; (void)rst;
  }
  Adafruit_SSD1306(int8_t rst)
    : _w(128), _h(64), _x(0), _y(0), _textSize(1), _textColor(SSD1306_WHITE), _inverted(false) {
    (void)rst;
  }

  bool begin(uint8_t vcs = SSD1306_SWITCHCAPVCC, uint8_t addr = 0x3C, bool reset = true, bool periphBegin = true) {
    (void)vcs; (void)reset; (void)periphBegin;
    std::cout << "[SIM] OLED.begin(" << _w << "x" << _h << ", 0x" << std::hex << (int)addr << std::dec << ")" << std::endl;
    return true;
  }
  void clearDisplay() {
    _x = 0;
    _y = 0;
    std::cout << "[SIM] OLED.clear()" << std::endl;
  }
  void display() {
    std::cout << "[SIM] OLED.display()" << std::endl;
  }
  void setTextSize(uint8_t s) { _textSize = s; }
  void setTextColor(uint16_t c) { _textColor = c; }
  void setTextColor(uint16_t c, uint16_t bg) { _textColor = c; (void)bg; }
  void setCursor(int16_t x, int16_t y) { _x = x; _y = y; }
  void invertDisplay(bool i) {
    _inverted = i;
    std::cout << "[SIM] OLED.invert(" << (i ? "ON" : "OFF") << ")" << std::endl;
  }
  void dim(bool d) { (void)d; }
  void setRotation(uint8_t r) { (void)r; }
  void drawPixel(int16_t x, int16_t y, uint16_t c) { (void)x; (void)y; (void)c; }
  void drawLine(int16_t x0, int16_t y0, int16_t x1, int16_t y1, uint16_t c) {
    (void)c;
    std::cout << "[SIM] OLED.line(" << x0 << "," << y0 << " -> " << x1 << "," << y1 << ")" << std::endl;
  }
  void drawRect(int16_t x, int16_t y, int16_t w, int16_t h, uint16_t c) {
    (void)c;
    std::cout << "[SIM] OLED.drawRect(" << x << "," << y << "," << w << "," << h << ")" << std::endl;
  }
  void fillRect(int16_t x, int16_t y, int16_t w, int16_t h, uint16_t c) {
    (void)c;
    std::cout << "[SIM] OLED.fillRect(" << x << "," << y << "," << w << "," << h << ")" << std::endl;
  }
  void drawCircle(int16_t x, int16_t y, int16_t r, uint16_t c) {
    (void)c;
    std::cout << "[SIM] OLED.drawCircle(" << x << "," << y << "," << r << ")" << std::endl;
  }
  void fillCircle(int16_t x, int16_t y, int16_t r, uint16_t c) {
    (void)c;
    std::cout << "[SIM] OLED.fillCircle(" << x << "," << y << "," << r << ")" << std::endl;
  }
  template <typename T>
  size_t print(const T& val) {
    std::ostringstream oss;
    oss << val;
    std::string out = oss.str();
    std::cout << "[SIM] OLED(" << _x << "," << _y << " s" << (int)_textSize << "): " << out << std::endl;
    return out.size();
  }
  template <typename T>
  size_t println(const T& val) {
    size_t n = print(val);
    _y += 8 * _textSize;
    return n;
  }
  size_t println() {
    _y += 8 * _textSize;
    return 1;
  }
};

// ── ESP32-CAM (esp_camera.h) emulation ──────────────────────────────────
typedef int esp_err_t;
#ifndef ESP_OK
#define ESP_OK 0
#endif
#ifndef ESP_FAIL
#define ESP_FAIL -1
#endif

typedef enum {
  PIXFORMAT_RGB565 = 0,
  PIXFORMAT_YUV422,
  PIXFORMAT_GRAYSCALE,
  PIXFORMAT_JPEG,
} pixformat_t;

typedef enum {
  FRAMESIZE_QQVGA = 0,
  FRAMESIZE_QVGA = 5,
  FRAMESIZE_CIF = 6,
  FRAMESIZE_VGA = 8,
  FRAMESIZE_SVGA = 9,
  FRAMESIZE_XGA = 10,
  FRAMESIZE_HD = 11,
  FRAMESIZE_SXGA = 12,
  FRAMESIZE_UXGA = 13,
} framesize_t;

typedef enum {
  CAMERA_GRAB_WHEN_EMPTY = 0,
  CAMERA_GRAB_LATEST = 1,
} camera_grab_mode_t;

typedef enum {
  CAMERA_FB_IN_PSRAM = 0,
  CAMERA_FB_IN_DRAM = 1,
} camera_fb_location_t;

#ifndef LEDC_TIMER_0
#define LEDC_TIMER_0 0
#endif
#ifndef LEDC_CHANNEL_0
#define LEDC_CHANNEL_0 0
#endif

struct camera_config_t {
  int pin_pwdn = -1;
  int pin_reset = -1;
  int pin_xclk = 0;
  union { int pin_sccb_sda = 26; int pin_sscb_sda; };
  union { int pin_sccb_scl = 27; int pin_sscb_scl; };
  int pin_d7 = 35;
  int pin_d6 = 34;
  int pin_d5 = 39;
  int pin_d4 = 36;
  int pin_d3 = 21;
  int pin_d2 = 19;
  int pin_d1 = 18;
  int pin_d0 = 5;
  int pin_vsync = 25;
  int pin_href = 23;
  int pin_pclk = 22;
  int xclk_freq_hz = 20000000;
  int ledc_timer = LEDC_TIMER_0;
  int ledc_channel = LEDC_CHANNEL_0;
  pixformat_t pixel_format = PIXFORMAT_JPEG;
  framesize_t frame_size = FRAMESIZE_QVGA;
  int jpeg_quality = 12;
  size_t fb_count = 1;
  camera_fb_location_t fb_location = CAMERA_FB_IN_PSRAM;
  camera_grab_mode_t grab_mode = CAMERA_GRAB_WHEN_EMPTY;
};

struct camera_fb_t {
  uint8_t* buf;
  size_t len;
  size_t width;
  size_t height;
  pixformat_t format;
};

struct sensor_t {
  int (*set_framesize)(sensor_t*, framesize_t) = [](sensor_t*, framesize_t) { return 0; };
  int (*set_brightness)(sensor_t*, int) = [](sensor_t*, int) { return 0; };
  int (*set_contrast)(sensor_t*, int) = [](sensor_t*, int) { return 0; };
  int (*set_saturation)(sensor_t*, int) = [](sensor_t*, int) { return 0; };
  int (*set_vflip)(sensor_t*, int) = [](sensor_t*, int) { return 0; };
  int (*set_hmirror)(sensor_t*, int) = [](sensor_t*, int) { return 0; };
};

inline bool psramFound() { return true; }

inline esp_err_t esp_camera_init(const camera_config_t* config) {
  std::cout << "[SIM] ESP32-CAM.init(frame_size=" << (config ? (int)config->frame_size : 5)
            << ", quality=" << (config ? config->jpeg_quality : 12) << ")" << std::endl;
  return ESP_OK;
}

inline camera_fb_t* esp_camera_fb_get() {
  static uint8_t dummy_jpeg[4] = { 0xFF, 0xD8, 0xFF, 0xD9 };
  static camera_fb_t fb = { dummy_jpeg, 1420, 320, 240, PIXFORMAT_JPEG };
  std::cout << "[SIM] ESP32-CAM.capture() -> 1420 bytes (320x240 JPEG)" << std::endl;
  return &fb;
}

inline void esp_camera_fb_return(camera_fb_t* fb) {
  (void)fb;
}

inline esp_err_t esp_camera_deinit() {
  std::cout << "[SIM] ESP32-CAM.deinit()" << std::endl;
  return ESP_OK;
}

inline sensor_t* esp_camera_sensor_get() {
  static sensor_t s;
  return &s;
}

// ── Math helpers ────────────────────────────────────────────────────────
long map(long x, long in_min, long in_max, long out_min, long out_max) {
  return (x - in_min) * (out_max - out_min) / (in_max - in_min) + out_min;
}

long constrain(long x, long a, long b) {
  return x < a ? a : (x > b ? b : x);
}

long random(long max_val) {
  return std::rand() % max_val;
}

long random(long min_val, long max_val) {
  return min_val + (std::rand() % (max_val - min_val));
}

void randomSeed(unsigned long seed) {
  std::srand((unsigned int)seed);
}

// ── Forward declarations (user provides these) ──────────────────────────
void setup();
void loop();

// ── Entry point ─────────────────────────────────────────────────────────
int main() {
  std::cout << "╔══════════════════════════════════════╗" << std::endl;
  std::cout << "║  TinkerGyan Arduino Simulator v1.0   ║" << std::endl;
  std::cout << "╚══════════════════════════════════════╝" << std::endl;
  std::cout << std::endl;

  setup();

  std::cout << "\\n--- loop() running (5 iterations) ---\\n" << std::endl;
  for (int __i = 0; __i < 5; __i++) {
    std::cout << "[loop " << (__i + 1) << "/5]" << std::endl;
    loop();
    std::cout << std::endl;
  }

  std::cout << "--- Simulation complete ---" << std::endl;
  return 0;
}

// ═══════════════════════════════════════════════════════════════════════
// User sketch begins below:
// ═══════════════════════════════════════════════════════════════════════

`;

/**
 * Detect if the source code is an Arduino sketch (uses setup/loop pattern)
 * vs a standard C++ program (has its own main()).
 */
export function isArduinoSketch(code: string): boolean {
  const stripped = code.replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '');
  const hasSetup = /void\s+setup\s*\(\s*\)/.test(stripped);
  const hasLoop = /void\s+loop\s*\(\s*\)/.test(stripped);
  const hasMain = /int\s+main\s*\(/.test(stripped);
  const hasArduinoH = /#include\s*<Arduino\.h>/.test(stripped);
  const hasEsp8266H = /#include\s*<ESP8266WiFi\.h>/.test(stripped);
  const hasServoH = /#include\s*<(?:Servo|ESP32Servo)\.h>/.test(stripped);
  const hasLcdH = /#include\s*[<"](?:LiquidCrystal_I2C|LiquidCrystal|Wire)\.h[>"]/.test(stripped);
  const hasOledH = /#include\s*[<"](?:Adafruit_SSD1306|Adafruit_GFX)\.h[>"]/.test(stripped);
  const hasCamH = /#include\s*[<"]esp_camera\.h[>"]/.test(stripped);

  if (hasArduinoH || hasEsp8266H || hasServoH || hasLcdH || hasOledH || hasCamH) return true;
  if (hasMain && !hasSetup) return false;
  if (hasSetup || hasLoop) return true;
  return false;
}

/**
 * Prepare code for Wandbox compilation.
 * - Arduino sketches get the shim prepended and #include <Arduino.h> stripped.
 * - Standard C++ code is passed through as-is.
 */
/**
 * Arduino lets a sketch call a function written further down: the IDE declares
 * them all first. Do the same, on the line of the first function so that line
 * numbers in error messages stay right.
 */
export function declareFunctions(code: string): string {
  // Same length without comments, text and nested code, so positions still match.
  const blank = (s: string) => s.replace(/[^\n]/g, ' ');
  const plain = code
    .replace(/\/\/.*|\/\*[\s\S]*?\*\/|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])+'/g, blank)
    .replace(/^[ \t]*#(?:.*\\\n)*.*/gm, blank);
  let depth = 0;
  let top = '';
  for (const c of plain) {
    if (c === '}') depth--;
    top += depth === 0 || c === '\n' ? c : ' ';
    if (c === '{') depth++;
  }
  const found: string[] = [];
  let first = -1;
  const definition =
    /^[ \t]*((?:[A-Za-z_][\w:]*(?:<[\w:, ]*>)?[ \t*&]+)+)([A-Za-z_]\w*)[ \t]*\(([^(){};=]*)\)\s*\{/gm;
  for (const m of top.matchAll(definition)) {
    const [, type = '', name = '', args = ''] = m;
    if (/\b(?:template|struct|class|enum|union|namespace|else|return|new)\b/.test(type)) continue;
    // `template <class T>` on the line above belongs to this function.
    if (/>\s*$/.test(top.slice(0, m.index))) continue;
    if (first < 0) first = m.index;
    if (name !== 'setup' && name !== 'loop') found.push(`${type.trim()} ${name}(${args.trim()});`);
  }
  if (found.length === 0) return code;
  return `${code.slice(0, first)}${found.join(' ').replace(/\s+/g, ' ')} ${code.slice(first)}`;
}

export function prepareForWandbox(code: string): { code: string; isArduino: boolean } {
  const isArduino = isArduinoSketch(code);

  if (!isArduino) {
    return { code, isArduino: false };
  }

  // Strip headers provided by the shim
  let cleaned = code.replace(/^\s*#include\s*<Arduino\.h>\s*$/gm, '');
  cleaned = cleaned.replace(/^\s*#include\s*<ESP8266WiFi\.h>\s*$/gm, '');
  cleaned = cleaned.replace(/^\s*#include\s*<(?:Servo|ESP32Servo)\.h>\s*$/gm, '');
  cleaned = cleaned.replace(
    /^\s*#include\s*[<"](?:LiquidCrystal_I2C|LiquidCrystal|Wire)\.h[>"]\s*$/gm,
    '',
  );
  cleaned = cleaned.replace(
    /^\s*#include\s*[<"](?:Adafruit_SSD1306|Adafruit_GFX)\.h[>"]\s*$/gm,
    '',
  );
  cleaned = cleaned.replace(
    /^\s*#include\s*[<"](?:DHT\.h|Adafruit_NeoPixel\.h|IRremote\.hpp|IRremote\.h|PulseSensorPlayground\.h|RTClib\.h|SD\.h|SPI\.h)[>"]\s*$/gm,
    '',
  );
  cleaned = cleaned.replace(/^\s*#include\s*[<"]esp_camera\.h[>"]\s*$/gm, '');
  // Strip any duplicate main() that might conflict
  // (the shim already provides main)

  return { code: ARDUINO_SHIM + declareFunctions(cleaned), isArduino: true };
}

/**
 * Adjust error line numbers to account for the shim offset.
 * The shim adds N lines before user code, so reported line numbers
 * need to be shifted back.
 */
export function adjustLineNumbers(
  errors: Array<{ line: number; column: number; message: string; severity: string }>,
  isArduino: boolean,
): Array<{ line: number; column: number; message: string; severity: 'error' | 'warning' }> {
  if (!isArduino) {
    return errors as Array<{
      line: number;
      column: number;
      message: string;
      severity: 'error' | 'warning';
    }>;
  }

  const shimLines = ARDUINO_SHIM.split('\n').length;

  return errors.map((e) => ({
    ...e,
    severity: e.severity as 'error' | 'warning',
    line: Math.max(1, e.line - shimLines),
  }));
}
