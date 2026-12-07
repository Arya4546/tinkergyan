/**
 * display-modules.ts — `/lcd_i2c.py` and `/ssd1306.py` uploaded automatically
 * to ESP32 MicroPython boards when a student's code imports `lcd_i2c` or
 * `ssd1306`.
 *
 * Official upstream MicroPython v1.29.0 builds do not freeze third-party
 * I2C display drivers into flash, so providing these tiny drivers on-board
 * (the exact same pattern as `ai-module.ts`) means both Display blocks and
 * hand-written MicroPython (`from ssd1306 import SSD1306_I2C`) work out of
 * the box without any manual file uploads.
 */

export const LCD_MODULE = `# lcd_i2c.py - PCF8574 I2C 16x2 / 20x4 character LCD driver for MicroPython
import time

_MASK_RS = 0x01
_MASK_E = 0x04
_SHIFT_BACKLIGHT = 3
_SHIFT_DATA = 4

_LCD_CLR = 0x01
_LCD_HOME = 0x02
_LCD_ENTRY_MODE = 0x04
_LCD_ENTRY_INC = 0x02
_LCD_ON_CTRL = 0x08
_LCD_ON_DISPLAY = 0x04
_LCD_FUNCTION = 0x20
_LCD_FUNCTION_2LINES = 0x08
_LCD_DDRAM = 0x80
_ROW_OFFSETS = (0x00, 0x40, 0x14, 0x54)


class LcdI2c:
    def __init__(self, i2c, addr=0x27, cols=16, rows=2):
        self.i2c = i2c
        self.addr = addr
        self.cols = cols
        self.rows = rows
        self._bl = 1 << _SHIFT_BACKLIGHT
        self._buf = bytearray(1)
        self._col = 0
        self._row = 0

        time.sleep_ms(20)
        self._write_init_nibble(0x30)
        time.sleep_ms(5)
        self._write_init_nibble(0x30)
        time.sleep_ms(1)
        self._write_init_nibble(0x30)
        time.sleep_ms(1)
        self._write_init_nibble(0x20)
        time.sleep_ms(1)

        cmd = _LCD_FUNCTION
        if rows > 1:
            cmd |= _LCD_FUNCTION_2LINES
        self._write_cmd(cmd)
        self._write_cmd(_LCD_ON_CTRL | _LCD_ON_DISPLAY)
        self.clear()
        self._write_cmd(_LCD_ENTRY_MODE | _LCD_ENTRY_INC)

    def _i2c_write(self, val):
        self._buf[0] = val
        self.i2c.writeto(self.addr, self._buf)

    def _write_init_nibble(self, nibble):
        byte = ((nibble >> 4) & 0x0F) << _SHIFT_DATA
        self._i2c_write(byte | _MASK_E)
        self._i2c_write(byte)

    def _write_byte(self, val, mode):
        hi = mode | (val & 0xF0) | self._bl
        lo = mode | ((val << 4) & 0xF0) | self._bl
        self._i2c_write(hi | _MASK_E)
        self._i2c_write(hi)
        self._i2c_write(lo | _MASK_E)
        self._i2c_write(lo)

    def _write_cmd(self, cmd):
        self._write_byte(cmd, 0)
        if cmd <= 3:
            time.sleep_ms(5)

    def _write_data(self, data):
        self._write_byte(data, _MASK_RS)

    def clear(self):
        self._write_cmd(_LCD_CLR)
        self._write_cmd(_LCD_HOME)
        self._col = 0
        self._row = 0

    def home(self):
        self._write_cmd(_LCD_HOME)
        self._col = 0
        self._row = 0

    def backlight(self, on=True):
        self._bl = (1 << _SHIFT_BACKLIGHT) if on else 0
        self._i2c_write(self._bl)

    def move_to(self, col, row):
        col = max(0, min(self.cols - 1, int(col)))
        row = max(0, min(self.rows - 1, int(row)))
        self._col = col
        self._row = row
        addr = col + _ROW_OFFSETS[row]
        self._write_cmd(_LCD_DDRAM | addr)

    def putchar(self, ch):
        if ch == '\\n':
            self._row = (self._row + 1) % self.rows
            self.move_to(0, self._row)
            return
        self._write_data(ord(ch))
        self._col += 1
        if self._col >= self.cols:
            self._col = 0
            self._row = (self._row + 1) % self.rows
            self.move_to(self._col, self._row)

    def putstr(self, text):
        for ch in str(text):
            self.putchar(ch)
`;

export const OLED_MODULE = `# ssd1306.py - MicroPython SSD1306 I2C OLED driver (based on official MicroPython ssd1306)
from micropython import const
import framebuf

SET_CONTRAST = const(0x81)
SET_ENTIRE_ON = const(0xA4)
SET_NORM_INV = const(0xA6)
SET_DISP = const(0xAE)
SET_MEM_ADDR = const(0x20)
SET_COL_ADDR = const(0x21)
SET_PAGE_ADDR = const(0x22)
SET_DISP_START_LINE = const(0x40)
SET_SEG_REMAP = const(0xA0)
SET_MUX_RATIO = const(0xA8)
SET_IREF_SELECT = const(0xAD)
SET_COM_OUT_DIR = const(0xC0)
SET_DISP_OFFSET = const(0xD3)
SET_COM_PIN_CFG = const(0xDA)
SET_DISP_CLK_DIV = const(0xD5)
SET_PRECHARGE = const(0xD9)
SET_VCOM_DESEL = const(0xDB)
SET_CHARGE_PUMP = const(0x8D)


class SSD1306(framebuf.FrameBuffer):
    def __init__(self, width, height, external_vcc):
        self.width = width
        self.height = height
        self.external_vcc = external_vcc
        self.pages = self.height // 8
        self.buffer = bytearray(self.pages * self.width)
        super().__init__(self.buffer, self.width, self.height, framebuf.MONO_VLSB)
        self.init_display()

    def init_display(self):
        for cmd in (
            SET_DISP,
            SET_MEM_ADDR,
            0x00,
            SET_DISP_START_LINE,
            SET_SEG_REMAP | 0x01,
            SET_MUX_RATIO,
            self.height - 1,
            SET_COM_OUT_DIR | 0x08,
            SET_DISP_OFFSET,
            0x00,
            SET_COM_PIN_CFG,
            0x02 if self.width > 2 * self.height else 0x12,
            SET_DISP_CLK_DIV,
            0x80,
            SET_PRECHARGE,
            0x22 if self.external_vcc else 0xF1,
            SET_VCOM_DESEL,
            0x30,
            SET_CONTRAST,
            0xFF,
            SET_ENTIRE_ON,
            SET_NORM_INV,
            SET_IREF_SELECT,
            0x30,
            SET_CHARGE_PUMP,
            0x10 if self.external_vcc else 0x14,
            SET_DISP | 0x01,
        ):
            self.write_cmd(cmd)
        self.fill(0)
        self.show()

    def poweroff(self):
        self.write_cmd(SET_DISP)

    def poweron(self):
        self.write_cmd(SET_DISP | 0x01)

    def contrast(self, contrast):
        self.write_cmd(SET_CONTRAST)
        self.write_cmd(contrast)

    def invert(self, invert):
        self.write_cmd(SET_NORM_INV | (1 if invert else 0))

    def show(self):
        x0 = 0
        x1 = self.width - 1
        if self.width != 128:
            col_offset = (128 - self.width) // 2
            x0 += col_offset
            x1 += col_offset
        self.write_cmd(SET_COL_ADDR)
        self.write_cmd(x0)
        self.write_cmd(x1)
        self.write_cmd(SET_PAGE_ADDR)
        self.write_cmd(0)
        self.write_cmd(self.pages - 1)
        self.write_data(self.buffer)


class SSD1306_I2C(SSD1306):
    def __init__(self, width, height, i2c, addr=0x3C, external_vcc=False):
        self.i2c = i2c
        self.addr = addr
        self.temp = bytearray(2)
        self.write_list = [b'\\x40', None]
        super().__init__(width, height, external_vcc)

    def write_cmd(self, cmd):
        self.temp[0] = 0x80
        self.temp[1] = cmd
        self.i2c.writeto(self.addr, self.temp)

    def write_data(self, buf):
        self.write_list[1] = buf
        self.i2c.writevto(self.addr, self.write_list)
`;

/** True when a MicroPython program imports lcd_i2c. */
export function usesLcd(code: string): boolean {
  return /^[ \t]*(?:import[ \t]+lcd_i2c\b|from[ \t]+lcd_i2c[ \t]+import\b)/m.test(code);
}

/** True when a MicroPython program imports ssd1306. */
export function usesOled(code: string): boolean {
  return /^[ \t]*(?:import[ \t]+ssd1306\b|from[ \t]+ssd1306[ \t]+import\b)/m.test(code);
}
