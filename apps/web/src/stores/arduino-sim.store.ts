/**
 * arduino-sim.store.ts
 *
 * State for the in-browser Arduino simulator: pin state, Serial output, and
 * the virtual inputs a student can drive from the stage.
 *
 * This exists because the old "Run" never simulated anything. It shipped the
 * sketch to wandbox.org, which compiled a shim that capped every delay at 10ms,
 * returned `(pin % 6) * 170 + 42` from analogRead, echoed your own writes back
 * from digitalRead, and ran loop() exactly five times. Output looked plausible
 * and was wrong on every board — identically wrong, since the shim compiled for
 * x86 and ignored the board entirely. Everything here runs locally against real
 * state, so what a student sees matches what the hardware would do.
 */
import { create } from 'zustand';

export type PinMode = 'INPUT' | 'OUTPUT' | 'INPUT_PULLUP';

export interface PinState {
  mode: PinMode;
  /** Digital level. For a PWM pin this is HIGH whenever duty > 0. */
  value: 0 | 1;
  /** analogWrite duty, 0-255. Undefined until the pin is written with PWM. */
  duty?: number;
}

/** One line of simulated Serial output. */
export interface SerialLine {
  text: string;
  /** ms since the sketch started — the sketch's own clock, not wall time. */
  at: number;
}

/** Simulated I2C character LCD screen state (e.g., 16x2 or 20x4). */
export interface LcdSimState {
  cols: number;
  rows: number;
  lines: string[];
  cursorCol: number;
  cursorRow: number;
  backlight: boolean;
}

const createLcdState = (cols = 16, rows = 2): LcdSimState => ({
  cols,
  rows,
  lines: Array.from({ length: rows }, () => ' '.repeat(cols)),
  cursorCol: 0,
  cursorRow: 0,
  backlight: true,
});

export type OledDrawItem =
  | { kind: 'text'; text: string; x: number; y: number; size: number }
  | { kind: 'rect'; x: number; y: number; w: number; h: number; fill: boolean }
  | { kind: 'circle'; x: number; y: number; r: number; fill: boolean };

/** Simulated I2C SSD1306 OLED screen state (128x64 or 128x32). */
export interface OledSimState {
  width: number;
  height: number;
  inverted: boolean;
  items: OledDrawItem[];
}

/** Simulated ESP32-CAM sensor & flash LED state. */
export interface CamSimState {
  active: boolean;
  frameSize: string;
  quality: number;
  flash: boolean;
  captures: number;
  lastCaptureBytes: number;
}

const createCamState = (frameSize = '320x240', quality = 12): CamSimState => ({
  active: true,
  frameSize,
  quality,
  flash: false,
  captures: 0,
  lastCaptureBytes: 0,
});

const MAX_OLED_ITEMS = 200;

const createOledState = (width = 128, height = 64): OledSimState => ({
  width,
  height,
  inverted: false,
  items: [],
});

/** Cap so a runaway `Serial.println` in a tight loop can't exhaust memory. */
const MAX_SERIAL_LINES = 500;

interface ArduinoSimState {
  isRunning: boolean;
  /** Which half of the sketch is executing — surfaced in the UI. */
  phase: 'idle' | 'setup' | 'loop';
  /** Completed loop() iterations, so the UI can show the sketch is alive. */
  iterations: number;
  /** Keyed by normalized pin id (see normalizePin in the engine). */
  pins: Record<string, PinState>;
  serial: SerialLine[];
  /** Baud from Serial.begin — display only; timing is not simulated. */
  baud: number | null;
  /** Simulated I2C LCD display state, populated once an LCD block runs. */
  lcd: LcdSimState | null;
  /** Simulated I2C OLED display state, populated once an OLED block runs. */
  oled: OledSimState | null;
  /** Simulated ESP32-CAM sensor state, populated once a camera block runs. */
  cam: CamSimState | null;
  /**
   * Virtual inputs. digitalRead/analogRead resolve here, so a student can wire
   * a button or potentiometer on the stage and have their sketch actually read
   * it. Absent pin = pulled low (or high, under INPUT_PULLUP).
   */
  digitalInputs: Record<string, 0 | 1>;
  analogInputs: Record<string, number>;
  /** Set when a sketch stops because it threw, so the UI can show why. */
  error: string | null;

  setRunning: (running: boolean) => void;
  setPhase: (phase: ArduinoSimState['phase']) => void;
  bumpIteration: () => void;
  setPinMode: (pin: string, mode: PinMode) => void;
  writePin: (pin: string, value: 0 | 1, duty?: number) => void;
  setBaud: (baud: number | null) => void;
  appendSerial: (text: string, at: number) => void;
  initLcd: (cols: number, rows: number) => void;
  setLcdCursor: (col: number, row: number) => void;
  printLcd: (text: string) => void;
  clearLcd: () => void;
  setLcdBacklight: (on: boolean) => void;
  initOled: (width: number, height: number) => void;
  oledPrintAt: (text: string, x: number, y: number, size: number) => void;
  oledRect: (x: number, y: number, w: number, h: number, fill: boolean) => void;
  oledCircle: (x: number, y: number, r: number, fill: boolean) => void;
  oledClear: () => void;
  oledInvert: (inverted: boolean) => void;
  initCam: (frameSize: string, quality: number) => void;
  captureCam: (bytes: number) => void;
  setCamFlash: (on: boolean) => void;
  deinitCam: () => void;
  setDigitalInput: (pin: string, value: 0 | 1) => void;
  setAnalogInput: (pin: string, value: number) => void;
  setError: (message: string | null) => void;
  /** Back to power-on state, keeping the student's virtual input settings. */
  reset: () => void;
}

export const useArduinoSimStore = create<ArduinoSimState>()((set) => ({
  isRunning: false,
  phase: 'idle',
  iterations: 0,
  pins: {},
  serial: [],
  baud: null,
  lcd: null,
  oled: null,
  cam: null,
  digitalInputs: {},
  analogInputs: {},
  error: null,

  setRunning: (isRunning) => set({ isRunning }),
  setPhase: (phase) => set({ phase }),
  bumpIteration: () => set((s) => ({ iterations: s.iterations + 1 })),

  setPinMode: (pin, mode) =>
    set((s) => ({
      pins: { ...s.pins, [pin]: { value: 0, ...s.pins[pin], mode } },
    })),

  writePin: (pin, value, duty) =>
    set((s) => ({
      pins: {
        ...s.pins,
        [pin]: {
          mode: s.pins[pin]?.mode ?? 'OUTPUT',
          value,
          ...(duty === undefined ? {} : { duty }),
        },
      },
    })),

  setBaud: (baud) => set({ baud }),

  initLcd: (cols, rows) => set({ lcd: createLcdState(cols, rows) }),

  setLcdCursor: (col, row) =>
    set((s) => {
      const cur = s.lcd ?? createLcdState();
      const c = Math.max(0, Math.min(cur.cols - 1, Math.trunc(col) || 0));
      const r = Math.max(0, Math.min(cur.rows - 1, Math.trunc(row) || 0));
      return { lcd: { ...cur, cursorCol: c, cursorRow: r } };
    }),

  printLcd: (text) =>
    set((s) => {
      const cur = s.lcd ?? createLcdState();
      const lines = [...cur.lines];
      const r = cur.cursorRow;
      const chars = (lines[r] ?? ' '.repeat(cur.cols)).split('');
      let c = cur.cursorCol;
      for (const ch of text) {
        if (c >= cur.cols) break;
        if (c >= 0) chars[c] = ch;
        c++;
      }
      lines[r] = chars.join('');
      return { lcd: { ...cur, lines, cursorCol: Math.min(cur.cols, c) } };
    }),

  clearLcd: () =>
    set((s) => {
      const cur = s.lcd ?? createLcdState();
      return {
        lcd: {
          ...cur,
          lines: Array.from({ length: cur.rows }, () => ' '.repeat(cur.cols)),
          cursorCol: 0,
          cursorRow: 0,
        },
      };
    }),

  setLcdBacklight: (on) =>
    set((s) => {
      const cur = s.lcd ?? createLcdState();
      return { lcd: { ...cur, backlight: on } };
    }),

  initOled: (width, height) => set({ oled: createOledState(width, height) }),

  oledPrintAt: (text, x, y, size) =>
    set((s) => {
      const cur = s.oled ?? createOledState();
      const next = [...cur.items, { kind: 'text' as const, text, x, y, size }];
      return { oled: { ...cur, items: next.slice(-MAX_OLED_ITEMS) } };
    }),

  oledRect: (x, y, w, h, fill) =>
    set((s) => {
      const cur = s.oled ?? createOledState();
      const next = [...cur.items, { kind: 'rect' as const, x, y, w, h, fill }];
      return { oled: { ...cur, items: next.slice(-MAX_OLED_ITEMS) } };
    }),

  oledCircle: (x, y, r, fill) =>
    set((s) => {
      const cur = s.oled ?? createOledState();
      const next = [...cur.items, { kind: 'circle' as const, x, y, r, fill }];
      return { oled: { ...cur, items: next.slice(-MAX_OLED_ITEMS) } };
    }),

  oledClear: () =>
    set((s) => {
      const cur = s.oled ?? createOledState();
      return { oled: { ...cur, items: [] } };
    }),

  oledInvert: (inverted) =>
    set((s) => {
      const cur = s.oled ?? createOledState();
      return { oled: { ...cur, inverted } };
    }),

  initCam: (frameSize, quality) =>
    set((s) => ({
      cam: {
        ...(s.cam ?? createCamState(frameSize, quality)),
        active: true,
        frameSize,
        quality,
      },
    })),

  captureCam: (bytes) =>
    set((s) => {
      const cur = s.cam ?? createCamState();
      return {
        cam: {
          ...cur,
          active: true,
          captures: cur.captures + 1,
          lastCaptureBytes: bytes,
        },
      };
    }),

  setCamFlash: (flash) =>
    set((s) => {
      const cur = s.cam ?? createCamState();
      return { cam: { ...cur, flash } };
    }),

  deinitCam: () =>
    set((s) => {
      const cur = s.cam ?? createCamState();
      return { cam: { ...cur, active: false } };
    }),

  appendSerial: (text, at) =>
    set((s) => {
      const next = [...s.serial, { text, at }];
      // Drop from the front rather than refusing to append — students care
      // about the most recent output, not the first 500 lines.
      return { serial: next.length > MAX_SERIAL_LINES ? next.slice(-MAX_SERIAL_LINES) : next };
    }),

  setDigitalInput: (pin, value) =>
    set((s) => ({ digitalInputs: { ...s.digitalInputs, [pin]: value } })),

  setAnalogInput: (pin, value) =>
    set((s) => ({ analogInputs: { ...s.analogInputs, [pin]: value } })),

  setError: (error) => set({ error }),

  reset: () =>
    set({
      isRunning: false,
      phase: 'idle',
      iterations: 0,
      pins: {},
      serial: [],
      baud: null,
      lcd: null,
      oled: null,
      cam: null,
      error: null,
    }),
}));
