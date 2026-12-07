/**
 * ArduinoSimEngine.ts
 *
 * Runs the JavaScript emitted by arduino-sim-generator.ts, in the browser,
 * against real state.
 *
 * The contract this engine exists to keep: **what the student sees is what the
 * hardware would do.** `delay(1000)` waits a real second. `loop()` runs forever
 * until Stop. `digitalRead` returns what is actually wired to the pin. The
 * previous implementation (a C++ shim compiled on wandbox.org) broke all three
 * — 10ms delays, five loop iterations, and `analogRead` returning a made-up
 * `(pin % 6) * 170 + 42`. Correctness here matters more than features: a
 * simulator that lies teaches the wrong thing more effectively than no
 * simulator at all.
 */
import { useArduinoSimStore, type PinMode } from '../../../stores/arduino-sim.store';
import { useEditorStore } from '../../../stores/editor.store';
import { useAIStore } from '../../../stores/ai.store';
import { aiEngine } from '../../../lib/ai-engine';
import { emotionEngine } from '../../../lib/emotion-engine';
import { handEngine } from '../../../lib/hand-engine';
import { speechEngine } from '../../../lib/speech-engine';
import { textAIEngine } from '../../../lib/text-ai-engine';
import { musicEngine } from '../../../lib/music-engine';
import { workspaceToArduinoSimCode } from '../arduino-sim-generator';

/** API surface handed to generated sketch code as `api`. */
export interface ArduinoSimAPI {
  onSetup: (cb: () => Promise<void>) => void;
  onLoop: (cb: () => Promise<void>) => void;

  pinMode: (pin: string, mode: string) => Promise<void>;
  digitalWrite: (pin: string, value: string | number) => Promise<void>;
  digitalRead: (pin: string) => Promise<number>;
  analogWrite: (pin: string, value: number) => Promise<void>;
  analogRead: (pin: string) => Promise<number>;

  delay: (ms: number) => Promise<void>;
  millis: () => number;
  /**
   * Yield point injected into every loop body via INFINITE_LOOP_TRAP, so a
   * loop with no hardware call in it still can't lock the page or outrun Stop.
   */
  tick: () => Promise<void>;

  serialBegin: (baud: number) => Promise<void>;
  serialPrint: (text: unknown) => Promise<void>;
  serialPrintln: (text: unknown) => Promise<void>;

  lcdInit: (cols: number, rows: number) => Promise<void>;
  lcdSetCursor: (col: number, row: number) => Promise<void>;
  lcdPrint: (text: unknown) => Promise<void>;
  lcdClear: () => Promise<void>;
  lcdBacklight: (on: boolean) => Promise<void>;

  oledInit: (width: number, height: number) => Promise<void>;
  oledPrintAt: (text: unknown, x: number, y: number, size: number) => Promise<void>;
  oledRect: (x: number, y: number, w: number, h: number, fill: boolean) => Promise<void>;
  oledCircle: (x: number, y: number, r: number, fill: boolean) => Promise<void>;
  oledClear: () => Promise<void>;
  oledInvert: (inverted: boolean) => Promise<void>;

  camInit: (frameSize: string, quality: number) => Promise<void>;
  camCaptureBytes: () => Promise<number>;
  camFlash: (on: boolean) => Promise<void>;
  camDeinit: () => Promise<void>;

  // ── AI Vision ────────────────────────────────────────────────────────────
  aiStartVision: () => Promise<void>;
  aiStopVision: () => Promise<void>;
  onAIPredicted: (label: string, callback: () => Promise<void>) => void;
  getAIPrediction: () => string;
  getAIConfidence: (label: string) => number;
  isAIPredicting: (label: string) => boolean;

  // ── AI Pose & Audio ──────────────────────────────────────────────────────
  getPoseKeypoint: (partName: string, axis: 'x' | 'y') => number;
  startAudioListening: () => Promise<void>;
  stopAudioListening: () => Promise<void>;
  onSpeechCommand: (word: string, callback: () => Promise<void>) => void;
  getLatestSpeechCommand: () => string;

  // ── AI Emotion ───────────────────────────────────────────────────────────
  aiStartEmotion: () => Promise<void>;
  aiStopEmotion: () => Promise<void>;
  onAIEmotion: (emotion: string, callback: () => Promise<void>) => void;
  getAIEmotion: () => string;
  getAIEmotionConfidence: (emotion: string) => number;
  isFaceDetected: () => boolean;
  getFacePosition: (axis: string) => number;

  // ── AI Hand Tracking ─────────────────────────────────────────────────────
  aiStartHandTracking: () => Promise<void>;
  aiStopHandTracking: () => Promise<void>;
  onHandGesture: (gesture: string, callback: () => Promise<void>) => void;
  getHandGesture: () => string;
  getHandLandmark: (landmark: string, axis: string) => number;
  isHandDetected: () => boolean;

  // ── Speech-to-Text (Free form) ───────────────────────────────────────────
  startSpeechListening: () => void;
  stopSpeechListening: () => void;
  getSpeechTranscript: () => string;
  onSpeechContains: (phrase: string, callback: () => Promise<void>) => void;

  // ── Text-to-Speech ───────────────────────────────────────────────────────
  speak: (text: string, lang?: string) => void;
  setSpeechSpeed: (speed: number) => void;
  stopSpeaking: () => void;

  // ── Text Classification (NLP) ────────────────────────────────────────────
  classifyText: (text: string) => Promise<string>;
  onTextClassified: (text: string, label: string, callback: () => Promise<void>) => void;

  // ── AI Music (Magenta) ───────────────────────────────────────────────────
  aiPlayMusic: (notes: number[], steps: number, temperature: number) => Promise<void>;
  aiStopMusic: () => void;
}

/**
 * Per-board hardware facts the simulation has to respect.
 *
 * This is the whole reason a block interpreter can be board-accurate without
 * emulating a CPU: the differences that matter to a beginner's sketch are a
 * short list of constants. An ESP32 reading a potentiometer really does return
 * 0-4095 where an Uno returns 0-1023, and a sketch that maps one range will
 * behave differently on the two boards — exactly as it would on a real desk.
 */
interface BoardProfile {
  /** Pin that LED_BUILTIN resolves to, so `13` and `LED_BUILTIN` are one pin. */
  builtinLed: string;
  /** Max value from analogRead. AVR is 10-bit, ESP32 is 12-bit. */
  adcMax: number;
  /** Max duty accepted by analogWrite. */
  pwmMax: number;
}

const BOARD_PROFILES: Record<string, BoardProfile> = {
  'arduino:avr:uno': { builtinLed: '13', adcMax: 1023, pwmMax: 255 },
  'arduino:avr:nano': { builtinLed: '13', adcMax: 1023, pwmMax: 255 },
  'arduino:avr:mega': { builtinLed: '13', adcMax: 1023, pwmMax: 255 },
  'esp8266:esp8266:nodemcuv2': { builtinLed: '2', adcMax: 1023, pwmMax: 255 },
  'esp32:esp32:esp32': { builtinLed: '2', adcMax: 4095, pwmMax: 255 },
  // S3/C3 are different chips, but the same 12-bit ADC / LEDC PWM facts hold.
  'esp32:esp32:esp32s3': { builtinLed: '2', adcMax: 4095, pwmMax: 255 },
  // Not '2' like the other ESP32 variants — GPIO2 is a strapping/boot pin on
  // C3 (see boards.ts's ESP32C3_OUTPUT_CAPABLE comment); '4' matches the
  // single source of truth now shared with boards.ts/hardware-binding.ts.
  'esp32:esp32:esp32c3': { builtinLed: '4', adcMax: 4095, pwmMax: 255 },
};

const DEFAULT_PROFILE: BoardProfile = BOARD_PROFILES['arduino:avr:uno']!;

/**
 * How long the engine may run without handing control back to the browser.
 *
 * A `loop()` with no delay is legal Arduino and common in real sketches, but
 * here it would peg the main thread and freeze the tab. Yielding on this
 * interval keeps the UI responsive without slowing sketches that do call delay.
 */
const YIELD_INTERVAL_MS = 16;

export class ArduinoSimEngine {
  private abortController: AbortController | null = null;
  /**
   * setup()/loop() bodies, registered by the generated code when it runs.
   *
   * Held in a holder object rather than two fields so the compiler keeps their
   * declared types: assigning `null` to a field and then calling opaque
   * generated code narrows the field to `never`, since TypeScript cannot see
   * the assignment that happens inside `new Function`.
   */
  private hooks: { setup?: () => Promise<void>; loop?: () => Promise<void> } = {};
  /**
   * Which run is current. Guards against a superseded run tearing down its
   * replacement — see the `finally` in run().
   */
  private runId = 0;
  private startedAt = 0;
  private lastYieldAt = 0;
  /** Buffered partial line from Serial.print (no newline) — flushed by println. */
  private serialBuffer = '';
  /** Hidden <video> feeding the AI inference loop, created lazily by aiStartVision. */
  private aiVideoEl: HTMLVideoElement | null = null;
  /** "if AI sees [label]" callbacks registered by the generated sketch. */
  private aiPredictedCallbacks: Map<string, Array<() => Promise<void>>> = new Map();
  private emotionCallbacks: Map<string, Array<() => Promise<void>>> = new Map();
  private handGestureCallbacks: Map<string, Array<() => Promise<void>>> = new Map();
  private speechCommandCallbacks: Map<string, Array<() => Promise<void>>> = new Map();
  private speechContainsCallbacks: Array<{ phrase: string; cb: () => Promise<void> }> = [];
  private speechBridgeRegistered = false;
  private sttBridgeRegistered = false;

  private get board(): BoardProfile {
    return BOARD_PROFILES[useEditorStore.getState().board] ?? DEFAULT_PROFILE;
  }

  /** Collapses aliases so LED_BUILTIN and its pin number are the same pin. */
  private normalizePin(pin: string): string {
    return pin === 'LED_BUILTIN' ? this.board.builtinLed : pin;
  }

  /**
   * Vision, Emotion and Hand Tracking all share the one physical camera
   * through aiEngine's stream singleton, and `aiEngine.startWebcam()` no-ops
   * if a stream is already running. Without this, starting a second one of
   * the three (or re-starting after a real-hardware Upload session already
   * grabbed the camera, in the same tab) would leave its video element bound
   * to nothing — the overlay looks fine (it reads the stream directly) but
   * that feature's own predictions never fire. Call this before starting any
   * one of them so there's always exactly one active, cleanly.
   */
  private stopAnyActiveCameraAIFeature(): void {
    aiEngine.stopPredicting();
    emotionEngine.stopDetecting();
    handEngine.stopTracking();
    aiEngine.stopWebcam();
  }

  /**
   * The single yield point every API call passes through.
   *
   * Checks abort and, when the sketch has been hogging the thread, hands
   * control back to the browser. Treating "no controller" as aborted is what
   * makes Stop reliable: a stopped sketch cannot get past its next await, no
   * matter where the abort landed. (The Scratch engine had exactly this bug —
   * `stop()` nulled the controller, so the next await got an undefined signal,
   * resolved normally, and `forever` loops carried on running.)
   */
  private async tick(): Promise<void> {
    const ctrl = this.abortController;
    if (!ctrl || ctrl.signal.aborted) throw new Error('Aborted');
    const now = Date.now();
    if (now - this.lastYieldAt >= YIELD_INTERVAL_MS) {
      this.lastYieldAt = now;
      await this.sleep(0);
    }
  }

  /** Abortable sleep. Resolves after ms, rejects the moment Stop is pressed. */
  private sleep(ms: number): Promise<void> {
    const signal = this.abortController?.signal;
    return new Promise<void>((resolve, reject) => {
      if (!signal || signal.aborted) return reject(new Error('Aborted'));
      const timer = setTimeout(resolve, ms);
      signal.addEventListener(
        'abort',
        () => {
          clearTimeout(timer);
          reject(new Error('Aborted'));
        },
        { once: true },
      );
    });
  }

  private buildApi(): ArduinoSimAPI {
    const store = () => useArduinoSimStore.getState();

    const toLevel = (value: string | number): 0 | 1 => {
      if (typeof value === 'number') return value ? 1 : 0;
      return value === 'HIGH' || value === '1' || value === 'true' ? 1 : 0;
    };

    /**
     * Formats a value the way Arduino's Serial does, not the way JS does.
     *
     * `Serial.println(3.14159)` prints `3.14` on a real board — print(float)
     * defaults to two decimal places. JavaScript would print `3.14159`, so a
     * student comparing the simulator against their hardware would see two
     * different numbers and reasonably conclude one of them is broken.
     * Integers print bare, as they do on the board.
     */
    const formatForSerial = (value: unknown): string => {
      if (typeof value !== 'number') return String(value);
      if (!Number.isFinite(value)) return String(value);
      return Number.isInteger(value) ? String(value) : value.toFixed(2);
    };

    const writeSerial = (text: string) => {
      // Arduino's print/println split lines by newline, not by call. Buffer
      // partial text so `print("a"); print("b"); println()` is one line "ab".
      this.serialBuffer += text;
      const parts = this.serialBuffer.split('\n');
      this.serialBuffer = parts.pop() ?? '';
      for (const line of parts) store().appendSerial(line, this.millisNow());
    };

    return {
      onSetup: (cb) => {
        this.hooks.setup = cb;
      },
      onLoop: (cb) => {
        this.hooks.loop = cb;
      },

      pinMode: async (pin, mode) => {
        await this.tick();
        store().setPinMode(this.normalizePin(pin), mode as PinMode);
      },

      digitalWrite: async (pin, value) => {
        await this.tick();
        store().writePin(this.normalizePin(pin), toLevel(value));
      },

      digitalRead: async (pin) => {
        await this.tick();
        const id = this.normalizePin(pin);
        const s = store();
        const wired = s.digitalInputs[id];
        if (wired !== undefined) return wired;
        // Nothing wired: INPUT_PULLUP idles HIGH, a bare INPUT floats low.
        // Never echo back what the sketch itself wrote — that was the old
        // shim's behaviour and it made every button appear pressed.
        return s.pins[id]?.mode === 'INPUT_PULLUP' ? 1 : 0;
      },

      analogWrite: async (pin, value) => {
        await this.tick();
        const duty = Math.max(0, Math.min(this.board.pwmMax, Math.round(Number(value) || 0)));
        store().writePin(this.normalizePin(pin), duty > 0 ? 1 : 0, duty);
      },

      analogRead: async (pin) => {
        await this.tick();
        const id = this.normalizePin(pin);
        const wired = store().analogInputs[id];
        // Unwired ADC pins read 0. Real floating inputs drift, but inventing
        // noise would make sketches non-reproducible for no teaching benefit.
        if (wired === undefined) return 0;
        return Math.max(0, Math.min(this.board.adcMax, Math.round(wired)));
      },

      delay: async (ms) => {
        const requested = Math.max(0, Number(ms) || 0);
        await this.tick();
        // The real thing. No cap — this is the single biggest correctness fix
        // over the old shim, which silently clamped every delay to 10ms and so
        // ran every blink sketch 100x too fast.
        if (requested > 0) await this.sleep(requested);
        this.lastYieldAt = Date.now();
      },

      millis: () => this.millisNow(),

      tick: () => this.tick(),

      serialBegin: async (baud) => {
        await this.tick();
        store().setBaud(baud);
      },

      serialPrint: async (text) => {
        await this.tick();
        writeSerial(formatForSerial(text));
      },

      serialPrintln: async (text) => {
        await this.tick();
        writeSerial(`${formatForSerial(text)}\n`);
      },

      lcdInit: async (cols, rows) => {
        await this.tick();
        store().initLcd(cols, rows);
      },

      lcdSetCursor: async (col, row) => {
        await this.tick();
        store().setLcdCursor(Number(col) || 0, Number(row) || 0);
      },

      lcdPrint: async (text) => {
        await this.tick();
        store().printLcd(formatForSerial(text));
      },

      lcdClear: async () => {
        await this.tick();
        store().clearLcd();
      },

      lcdBacklight: async (on) => {
        await this.tick();
        store().setLcdBacklight(Boolean(on));
      },

      oledInit: async (width, height) => {
        await this.tick();
        store().initOled(Number(width) || 128, Number(height) || 64);
      },

      oledPrintAt: async (text, x, y, size) => {
        await this.tick();
        store().oledPrintAt(
          formatForSerial(text),
          Math.trunc(Number(x) || 0),
          Math.trunc(Number(y) || 0),
          Math.max(1, Math.trunc(Number(size) || 1)),
        );
      },

      oledRect: async (x, y, w, h, fill) => {
        await this.tick();
        store().oledRect(
          Math.trunc(Number(x) || 0),
          Math.trunc(Number(y) || 0),
          Math.trunc(Number(w) || 0),
          Math.trunc(Number(h) || 0),
          Boolean(fill),
        );
      },

      oledCircle: async (x, y, r, fill) => {
        await this.tick();
        store().oledCircle(
          Math.trunc(Number(x) || 0),
          Math.trunc(Number(y) || 0),
          Math.max(0, Math.trunc(Number(r) || 0)),
          Boolean(fill),
        );
      },

      oledClear: async () => {
        await this.tick();
        store().oledClear();
      },

      oledInvert: async (inverted) => {
        await this.tick();
        store().oledInvert(Boolean(inverted));
      },

      camInit: async (frameSize, quality) => {
        await this.tick();
        store().initCam(
          frameSize || '320x240',
          Math.max(4, Math.min(63, Math.trunc(Number(quality) || 12))),
        );
      },

      camCaptureBytes: async () => {
        await this.tick();
        const cur = store().cam;
        const size = cur?.frameSize ?? '320x240';
        const q = cur?.quality ?? 12;
        const base =
          size === '1280x720'
            ? 18400
            : size === '800x600'
              ? 11200
              : size === '640x480'
                ? 5800
                : 1420;
        const bytes = Math.max(400, Math.round(base * (14 / Math.max(4, q))));
        store().captureCam(bytes);
        return bytes;
      },

      camFlash: async (on) => {
        await this.tick();
        store().setCamFlash(Boolean(on));
        store().setPinMode('4', 'OUTPUT');
        store().writePin('4', on ? 1 : 0);
      },

      camDeinit: async () => {
        await this.tick();
        store().deinitCam();
      },

      // ── AI Vision ──────────────────────────────────────────────────────
      aiStartVision: async () => {
        try {
          this.stopAnyActiveCameraAIFeature();
          if (!aiEngine.isInitialised) await aiEngine.init();
          // These blocks read pose keypoints, and MoveNet is loaded on demand
          // now — wait for it here so "nose x" isn't 0 on the first frames.
          await aiEngine.ensurePoseDetector();
          useAIStore.getState().setModelLoaded(true);

          if (!this.aiVideoEl) {
            this.aiVideoEl = document.createElement('video');
            this.aiVideoEl.setAttribute('autoplay', '');
            this.aiVideoEl.setAttribute('playsinline', '');
            this.aiVideoEl.setAttribute('muted', '');
            this.aiVideoEl.style.display = 'none';
            document.body.appendChild(this.aiVideoEl);
          }

          await aiEngine.startWebcam(this.aiVideoEl);
          useAIStore.getState().setWebcamActive(true);

          if (!aiEngine.isReadyToPredict) {
            useArduinoSimStore
              .getState()
              .appendSerial(
                '[AI Vision] Camera started, but no trained classes were found — train and save at least 2 classes in AI Studio first.',
                Date.now(),
              );
            return;
          }

          aiEngine.startPredicting(
            this.aiVideoEl,
            (result) => {
              useAIStore.getState().updatePrediction(result.label, result.allConfidences);

              const callbacks = this.aiPredictedCallbacks.get(result.label);
              if (callbacks && result.confidence >= 70) {
                for (const cb of callbacks) {
                  void cb().catch((e) => {
                    if (e instanceof Error && e.message !== 'Aborted')
                      console.error('AI Script Error:', e);
                  });
                }
              }
            },
            true,
            true,
          );
          useAIStore.getState().setPredicting(true);
        } catch (e) {
          const msg = e instanceof Error ? e.message : String(e);
          console.error('[AI Vision] Failed to start:', e);
          useArduinoSimStore
            .getState()
            .appendSerial(`[AI Vision] Could not start camera: ${msg}`, Date.now());
        }
      },

      aiStopVision: async () => {
        aiEngine.stopPredicting();
        aiEngine.stopWebcam();
        if (this.aiVideoEl) {
          this.aiVideoEl.remove();
          this.aiVideoEl = null;
        }
        useAIStore.getState().setWebcamActive(false);
        useAIStore.getState().setPredicting(false);
        useAIStore.getState().clearPrediction();
        await this.tick();
      },

      onAIPredicted: (label, callback) => {
        const list = this.aiPredictedCallbacks.get(label) ?? [];
        list.push(callback);
        this.aiPredictedCallbacks.set(label, list);
      },

      getAIPrediction: () => useAIStore.getState().currentPrediction ?? '',

      getAIConfidence: (label) => useAIStore.getState().confidences[label] ?? 0,

      isAIPredicting: (label) => useAIStore.getState().currentPrediction === label,

      // ── AI Pose & Audio ──────────────────────────────────────────────────
      getPoseKeypoint: (partName, axis) => aiEngine.getPoseKeypoint(partName, axis),

      startAudioListening: async () => {
        try {
          if (!aiEngine.isInitialised) await aiEngine.init();
          await aiEngine.startAudioListening();

          if (!this.speechBridgeRegistered) {
            aiEngine.onSpeechCommand((word) => {
              const callbacks = this.speechCommandCallbacks.get(word);
              if (callbacks) {
                for (const cb of callbacks) {
                  void cb().catch((e) => {
                    if (e instanceof Error && e.message !== 'Aborted')
                      console.error('Speech Script Error:', e);
                  });
                }
              }
            });
            this.speechBridgeRegistered = true;
          }
        } catch (e) {
          const msg = e instanceof Error ? e.message : String(e);
          console.error('[AI Audio] Failed to start:', e);
          useArduinoSimStore
            .getState()
            .appendSerial(`[AI Audio] Could not start: ${msg}`, Date.now());
        }
      },

      stopAudioListening: () => {
        aiEngine.stopAudioListening();
        return Promise.resolve();
      },

      onSpeechCommand: (word, callback) => {
        const list = this.speechCommandCallbacks.get(word) ?? [];
        list.push(callback);
        this.speechCommandCallbacks.set(word, list);
      },

      getLatestSpeechCommand: () => aiEngine.getLatestSpeechCommand(),

      // ── AI Emotion ───────────────────────────────────────────────────────
      aiStartEmotion: async () => {
        try {
          this.stopAnyActiveCameraAIFeature();
          if (!emotionEngine.isInitialised) await emotionEngine.init();
          if (!this.aiVideoEl) {
            this.aiVideoEl = document.createElement('video');
            this.aiVideoEl.setAttribute('autoplay', '');
            this.aiVideoEl.setAttribute('playsinline', '');
            this.aiVideoEl.setAttribute('muted', '');
            this.aiVideoEl.style.display = 'none';
            document.body.appendChild(this.aiVideoEl);
          }
          await aiEngine.startWebcam(this.aiVideoEl);
          emotionEngine.startDetecting(this.aiVideoEl, (result) => {
            useAIStore
              .getState()
              .updateEmotion(result.emotion, result.allEmotions, result.faceDetected);
            const cbs = this.emotionCallbacks.get(result.emotion);
            if (cbs && result.faceDetected && result.confidence >= 50) {
              for (const cb of cbs) {
                void cb().catch((e) => {
                  if (e instanceof Error && e.message !== 'Aborted')
                    console.error('Emotion Script Error:', e);
                });
              }
            }
          });
          useAIStore.getState().setEmotionActive(true);
        } catch (e) {
          const msg = e instanceof Error ? e.message : String(e);
          console.error('[AI Emotion] Failed to start:', e);
          useArduinoSimStore
            .getState()
            .appendSerial(`[AI Emotion] Could not start camera: ${msg}`, Date.now());
        }
      },

      aiStopEmotion: () => {
        emotionEngine.stopDetecting();
        aiEngine.stopWebcam();
        if (this.aiVideoEl) {
          this.aiVideoEl.remove();
          this.aiVideoEl = null;
        }
        useAIStore.getState().setEmotionActive(false);
        return Promise.resolve();
      },

      onAIEmotion: (emotion, callback) => {
        const list = this.emotionCallbacks.get(emotion) ?? [];
        list.push(callback);
        this.emotionCallbacks.set(emotion, list);
      },

      getAIEmotion: () => useAIStore.getState().currentEmotion ?? '',

      getAIEmotionConfidence: (emotion) =>
        useAIStore.getState().emotionConfidences[
          emotion as 'happy' | 'sad' | 'angry' | 'disgusted' | 'fearful' | 'surprised' | 'neutral'
        ] ?? 0,

      isFaceDetected: () => useAIStore.getState().faceDetected,

      getFacePosition: (axis) => emotionEngine.getFacePosition(axis as 'x' | 'y'),

      // ── AI Hand Tracking ─────────────────────────────────────────────────
      aiStartHandTracking: async () => {
        try {
          this.stopAnyActiveCameraAIFeature();
          if (!handEngine.isInitialised) await handEngine.init();
          if (!this.aiVideoEl) {
            this.aiVideoEl = document.createElement('video');
            this.aiVideoEl.setAttribute('autoplay', '');
            this.aiVideoEl.setAttribute('playsinline', '');
            this.aiVideoEl.setAttribute('muted', '');
            this.aiVideoEl.style.display = 'none';
            document.body.appendChild(this.aiVideoEl);
          }
          await aiEngine.startWebcam(this.aiVideoEl);
          handEngine.startTracking(this.aiVideoEl, (result) => {
            useAIStore
              .getState()
              .updateHandKeypoints(
                result.detected,
                Object.fromEntries(
                  Object.entries(result.keypoints).map(([k, v]) => [k, { x: v.x, y: v.y }]),
                ),
              );
            const cbs = this.handGestureCallbacks.get(result.gesture);
            if (cbs && result.detected) {
              for (const cb of cbs) {
                void cb().catch((e) => {
                  if (e instanceof Error && e.message !== 'Aborted')
                    console.error('Hand Script Error:', e);
                });
              }
            }
          });
          useAIStore.getState().setHandTrackingActive(true);
        } catch (e) {
          const msg = e instanceof Error ? e.message : String(e);
          console.error('[AI Hand Tracking] Failed to start:', e);
          useArduinoSimStore
            .getState()
            .appendSerial(`[AI Hand Tracking] Could not start camera: ${msg}`, Date.now());
        }
      },

      aiStopHandTracking: () => {
        handEngine.stopTracking();
        aiEngine.stopWebcam();
        if (this.aiVideoEl) {
          this.aiVideoEl.remove();
          this.aiVideoEl = null;
        }
        useAIStore.getState().setHandTrackingActive(false);
        return Promise.resolve();
      },

      onHandGesture: (gesture, callback) => {
        const list = this.handGestureCallbacks.get(gesture) ?? [];
        list.push(callback);
        this.handGestureCallbacks.set(gesture, list);
      },

      getHandGesture: () => handEngine.getGesture(),

      getHandLandmark: (landmark, axis) => handEngine.getKeypoint(landmark, axis as 'x' | 'y'),

      isHandDetected: () => handEngine.isHandDetected(),

      // ── Speech-to-Text (Free form) ────────────────────────────────────────
      startSpeechListening: () => {
        speechEngine.startListening();
        useAIStore.getState().setSpeechListening(true);

        if (!this.sttBridgeRegistered) {
          speechEngine.onTranscript((text) => {
            useAIStore.getState().setLatestTranscript(text);
            for (const { phrase, cb } of this.speechContainsCallbacks) {
              if (text.includes(phrase.toLowerCase())) {
                void cb().catch((e) => {
                  if (e instanceof Error && e.message !== 'Aborted')
                    console.error('STT Script Error:', e);
                });
              }
            }
          });
          this.sttBridgeRegistered = true;
        }
      },

      stopSpeechListening: () => {
        speechEngine.stopListening();
        useAIStore.getState().setSpeechListening(false);
      },

      getSpeechTranscript: () => speechEngine.getLatestTranscript(),

      onSpeechContains: (phrase, callback) => {
        this.speechContainsCallbacks.push({ phrase, cb: callback });
      },

      // ── Text-to-Speech ─────────────────────────────────────────────────────
      speak: (text, lang) => speechEngine.speak(text, lang),

      setSpeechSpeed: (speed) => speechEngine.setSpeechRate(speed),

      stopSpeaking: () => speechEngine.stopSpeaking(),

      // ── Text Classification (NLP) ─────────────────────────────────────────
      classifyText: async (text) => {
        if (!textAIEngine.isInitialised) await textAIEngine.init();
        if (!textAIEngine.isReadyToClassify) return '';
        const result = await textAIEngine.classifyText(text);
        return result.label;
      },

      onTextClassified: (text, label, callback) => {
        void (async () => {
          if (!textAIEngine.isInitialised) await textAIEngine.init();
          if (!textAIEngine.isReadyToClassify) return;
          const result = await textAIEngine.classifyText(text);
          if (result.label === label) {
            void callback().catch((e) => {
              if (e instanceof Error && e.message !== 'Aborted')
                console.error('Text AI Script Error:', e);
            });
          }
        })();
      },

      // ── AI Music (Magenta) ─────────────────────────────────────────────────
      aiPlayMusic: async (notes, steps, temperature) => {
        if (!musicEngine.isInitialised) await musicEngine.init();
        await musicEngine.playAIMelody(notes, steps, temperature);
      },

      aiStopMusic: () => {
        musicEngine.stop();
      },
    };
  }

  private millisNow(): number {
    return this.startedAt ? Date.now() - this.startedAt : 0;
  }

  /**
   * Compiles the generated sketch code and runs it: setup() once, then loop()
   * until stopped. Resolves when the sketch stops; never throws for Stop.
   */
  public async run(code: string): Promise<void> {
    // Claim this run before stopping the previous one, so the outgoing run can
    // tell it has been superseded.
    const myRun = ++this.runId;
    this.stop();

    const store = useArduinoSimStore.getState();
    store.reset();

    this.abortController = new AbortController();
    this.hooks = {};
    this.aiPredictedCallbacks = new Map();
    this.emotionCallbacks = new Map();
    this.handGestureCallbacks = new Map();
    this.speechCommandCallbacks = new Map();
    this.speechContainsCallbacks = [];
    this.speechBridgeRegistered = false;
    this.sttBridgeRegistered = false;
    this.serialBuffer = '';
    this.startedAt = Date.now();
    this.lastYieldAt = Date.now();

    const api = this.buildApi();

    try {
      // eslint-disable-next-line @typescript-eslint/no-implied-eval
      const register = new Function('api', code);
      // eslint-disable-next-line @typescript-eslint/no-unsafe-call
      register(api);
    } catch (e) {
      store.setError(e instanceof Error ? e.message : 'Could not read your blocks');
      this.stop();
      return;
    }

    const { setup, loop } = this.hooks;
    if (!setup && !loop) {
      store.setError('Add an Arduino Program block with some code inside it.');
      this.stop();
      return;
    }

    useArduinoSimStore.getState().setRunning(true);

    try {
      useArduinoSimStore.getState().setPhase('setup');
      if (setup) await setup();

      useArduinoSimStore.getState().setPhase('loop');
      // Forever, exactly like the chip. Bounded only by Stop.
      while (this.abortController && !this.abortController.signal.aborted) {
        if (loop) await loop();
        useArduinoSimStore.getState().bumpIteration();
        // An empty or instantaneous loop() must still let the browser breathe.
        await this.tick();
        await this.sleep(0);
      }
    } catch (e) {
      if (e instanceof Error && e.message !== 'Aborted' && this.runId === myRun) {
        useArduinoSimStore.getState().setError(e.message);
      }
    } finally {
      /**
       * Only tear down if we are still the current run.
       *
       * Pressing Run twice (Ctrl+Enter is not gated by the Stop button) used to
       * kill the sketch outright: the second run aborted the first, then the
       * first unwound into this `finally` and called stop() — which aborted the
       * *second* run's controller and cleared isRunning. The result was a Run
       * that appeared to do nothing at all.
       */
      if (this.runId === myRun) this.stop();
    }
  }

  /** Halts the sketch. Safe to call when nothing is running. */
  public stop(): void {
    if (this.abortController) {
      this.abortController.abort();
      this.abortController = null;
    }
    const store = useArduinoSimStore.getState();
    // Flush a trailing Serial.print that never got its newline, so the last
    // thing a student printed doesn't vanish when they hit Stop.
    if (this.serialBuffer) {
      store.appendSerial(this.serialBuffer, this.millisNow());
      this.serialBuffer = '';
    }
    store.setRunning(false);
    store.setPhase('idle');

    // Clean up any AI resources a stopped/finished sketch left running.
    aiEngine.stopPredicting();
    aiEngine.stopWebcam();
    aiEngine.stopAudioListening();
    aiEngine.clearSpeechListeners();
    emotionEngine.stopDetecting();
    handEngine.stopTracking();
    handEngine.clearListeners();
    speechEngine.stopListening();
    speechEngine.stopSpeaking();
    musicEngine.stop();
    if (this.aiVideoEl) {
      this.aiVideoEl.remove();
      this.aiVideoEl = null;
    }
    useAIStore.getState().setWebcamActive(false);
    useAIStore.getState().setPredicting(false);
    useAIStore.getState().setEmotionActive(false);
    useAIStore.getState().setHandTrackingActive(false);
    useAIStore.getState().setSpeechListening(false);
  }
}

export const arduinoSimEngine = new ArduinoSimEngine();

/**
 * Compiles whatever is on the Blockly canvas and runs it.
 *
 * Shared by the toolbar's Run button and the green flag above the stage, so the
 * two cannot drift apart. The stage flag matters: enabling the stage in
 * hardware mode put a second, Scratch-wired run button on screen that did
 * nothing for an Arduino sketch — two Run buttons, one of them a dud.
 *
 * Reads the workspace off the global the editor already exposes rather than
 * threading a ref through the stage components, which have no other reason to
 * know Blockly exists.
 */
export function runArduinoSketchFromWorkspace(): boolean {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const workspace = (window as any).Blockly?.getMainWorkspace?.();
  if (!workspace) return false;
  void arduinoSimEngine.run(workspaceToArduinoSimCode(workspace));
  return true;
}
