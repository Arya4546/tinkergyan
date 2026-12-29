/**
 * editor.store.ts
 *
 * Zustand store for all editor state. Keeps Editor.tsx clean — the page
 * component only reads state and dispatches actions; no async logic lives
 * in the component itself.
 *
 * Features:
 *   - Load existing project from API
 *   - Save / create project
 *   - Auto-save (debounced 30s)
 *   - Compile via /api/compile
 *   - Font size controls
 *   - Starter templates
 */
import { usePreferencesStore } from './preferences.store';
import { create } from 'zustand';
import { api } from '../services/api';
import { aiEngine } from '../lib/ai-engine';
import { isPythonTarget } from '../lib/python/targets';
import { audioTrainerEngine } from '../lib/audio-trainer-engine';
import { poseTrainerEngine } from '../lib/pose-trainer-engine';
import { handTrainerEngine } from '../lib/hand-trainer-engine';
import { resetAllAIState } from '../lib/reset-ai-state';
import { textAIEngine } from '../lib/text-ai-engine';
import { useAIStore } from './ai.store';
import { useSimulatorStore, type SimulatorSprite } from './simulator.store';

// ─── Types ────────────────────────────────────────────────────────────────────

export interface AIMetadata {
  tab?: 'image' | 'text' | 'audio' | 'pose' | 'hand' | 'numbers' | undefined;
  /**
   * Modality a dedicated AI project was created for — written once at
   * creation. AI Studio opens only this trainer, so the five modalities can
   * no longer bleed into each other inside one project.
   */
  kind?: 'image' | 'text' | 'audio' | 'pose' | 'hand' | 'numbers' | undefined;
  /** Image-tab class names. */
  classes?: string[] | undefined;
  /** Audio-tab class names (kept separate so Image labels never leak into Audio). */
  audioClasses?: string[] | undefined;
  /** Pose-tab class names (kept separate so Image labels never leak into Pose). */
  poseClasses?: string[] | undefined;
  /** Hand-tab class names. */
  handClasses?: string[] | undefined;
  thumbnails?: Record<string, string[]> | undefined;
  textData?: { classes: { name: string; sentences: string[] }[] } | undefined;
}

export interface CompileError {
  line: number;
  column: number;
  message: string;
  severity: 'error' | 'warning';
}

export interface CompileResult {
  success: boolean;
  stdout: string;
  stderr: string;
  errors: CompileError[];
  durationMs: number;
  engine: 'wandbox' | 'arduino' | 'mock';
  hexBase64?: string;
}

export type EditorMode = 'block' | 'code';

// ─── Starter Templates ───────────────────────────────────────────────────────

export interface StarterTemplate {
  id: string;
  title: string;
  desc: string;
  board: string;
  mode: EditorMode;
  code: string;
}

export const STARTER_TEMPLATES: StarterTemplate[] = [
  {
    id: 'blink',
    title: 'Blink LED',
    desc: 'Classic LED blink on pin 13',
    board: 'arduino:avr:uno',
    mode: 'code',
    code: `// Blink LED — the "Hello World" of Arduino
// Toggles the built-in LED on pin 13 every second.

void setup() {
  pinMode(13, OUTPUT);
}

void loop() {
  digitalWrite(13, HIGH);
  delay(1000);
  digitalWrite(13, LOW);
  delay(1000);
}
`,
  },
  {
    id: 'serial-hello',
    title: 'Serial Hello',
    desc: 'Print to Serial Monitor',
    board: 'arduino:avr:uno',
    mode: 'code',
    code: `// Serial Hello World
// Opens serial at 9600 baud and prints a message every second.

void setup() {
  Serial.begin(9600);
  Serial.println("Tinkergyan booting...");
}

void loop() {
  Serial.println("Hello from Arduino!");
  delay(1000);
}
`,
  },
  {
    id: 'button-read',
    title: 'Button Read',
    desc: 'Read a push button on pin 2',
    board: 'arduino:avr:uno',
    mode: 'code',
    code: `// Button Read
// Reads a push button on pin 2 and lights LED on pin 13.

const int buttonPin = 2;
const int ledPin = 13;

void setup() {
  pinMode(buttonPin, INPUT_PULLUP);
  pinMode(ledPin, OUTPUT);
  Serial.begin(9600);
}

void loop() {
  int state = digitalRead(buttonPin);
  digitalWrite(ledPin, state == LOW ? HIGH : LOW);
  Serial.print("Button: ");
  Serial.println(state == LOW ? "PRESSED" : "RELEASED");
  delay(100);
}
`,
  },
  {
    id: 'analog-sensor',
    title: 'Analog Sensor',
    desc: 'Read analog value from A0',
    board: 'arduino:avr:uno',
    mode: 'code',
    code: `// Analog Sensor Reader
// Reads analog input on A0 and prints the value to Serial.

void setup() {
  Serial.begin(9600);
}

void loop() {
  int sensorValue = analogRead(A0);
  float voltage = sensorValue * (5.0 / 1023.0);
  Serial.print("Raw: ");
  Serial.print(sensorValue);
  Serial.print(" | Voltage: ");
  Serial.println(voltage);
  delay(250);
}
`,
  },
  {
    id: 'cpp-hello',
    title: 'C++ Hello World',
    desc: 'Standard C++ program (runs on Wandbox)',
    board: 'arduino:avr:uno',
    mode: 'code',
    code: `// Standard C++ Hello World
// This runs on a real GCC compiler via Wandbox.

#include <iostream>
#include <vector>
#include <string>

int main() {
    std::cout << "Hello from Tinkergyan!" << std::endl;

    std::vector<std::string> topics = {
        "Variables", "Loops", "Functions", "Arrays", "Pointers"
    };

    std::cout << "\\nC++ Topics to Learn:" << std::endl;
    for (size_t i = 0; i < topics.size(); i++) {
        std::cout << "  " << (i + 1) << ". " << topics[i] << std::endl;
    }

    return 0;
}
`,
  },
];

// ─── State Interface ──────────────────────────────────────────────────────────

export interface EditorState {
  // ── Mode ──────────────────────────────────────────────────────────────────
  mode: EditorMode;
  setMode: (mode: EditorMode) => void;

  // ── Code ──────────────────────────────────────────────────────────────────
  generatedCode: string;
  manualCode: string;
  setGeneratedCode: (code: string) => void;
  setManualCode: (code: string) => void;

  // ── Board ─────────────────────────────────────────────────────────────────
  board: string;
  setBoard: (board: string) => void;

  // ── Font Size ─────────────────────────────────────────────────────────────
  fontSize: number;
  increaseFontSize: () => void;
  decreaseFontSize: () => void;

  // ── Compile ───────────────────────────────────────────────────────────────
  isCompiling: boolean;
  compileResult: CompileResult | null;
  stdinInput: string;
  setStdinInput: (val: string) => void;
  compile: (code: string, target?: 'simulate' | 'firmware') => Promise<void>;
  clearResult: () => void;

  // ── Project ───────────────────────────────────────────────────────────────
  projectId: string | null;
  projectTitle: string;
  blockXml: string;
  isSaving: boolean;
  isLoading: boolean;
  /**
   * Id of a project that was asked for (loadProject) but is not open — still
   * loading, or the load failed (e.g. the session expired). While set, saving
   * must NOT fall back to creating a new project: that silently forked the
   * student's work into a blank "New_Project" with a fresh id.
   */
  unresolvedProjectId: string | null;
  isDirty: boolean;
  isPublic: boolean;
  lastLoadedAIState: {
    aiDataset?: string;
    aiAudioDataset?: string;
    aiPoseDataset?: string;
    aiHandDataset?: string;
    aiTab?: 'image' | 'text' | 'audio' | 'pose' | 'hand' | 'numbers';
    aiKind?: 'image' | 'text' | 'audio' | 'pose' | 'hand' | 'numbers';
    aiClasses?: string[];
    aiAudioClasses?: string[];
    aiPoseClasses?: string[];
    aiHandClasses?: string[];
    aiThumbnails?: Record<string, string[]>;
    aiTextData?: { classes: { name: string; sentences: string[] }[] };
  } | null;
  setProjectTitle: (title: string) => void;
  setBlockXml: (xml: string) => void;
  saveProject: (blockXml: string, aiMetadata?: AIMetadata) => Promise<void>;
  loadProject: (id: string) => Promise<void>;
  resetEditor: () => void;
  loadTemplate: (template: StarterTemplate) => void;
  markDirty: () => void;
  duplicateProject: () => Promise<string>;
  togglePublic: () => Promise<boolean>;

  // ── Auto-save ─────────────────────────────────────────────────────────────
  _autoSaveTimer: ReturnType<typeof setTimeout> | null;
  scheduleAutoSave: (getBlockXml: () => string) => void;
}

// ─── ESP Pin Conflict Detection (ESP8266 + every ESP32 chip variant) ─────────
// Which GPIOs will crash the board (reserved for flash/strapping/USB) and
// which are input-only is chip-specific, not just "AVR vs ESP" — ESP32,
// ESP32-S3 and ESP32-C3 each reserve a different set (see boards.ts, which
// already keeps these pins out of the Blockly dropdowns; this regex check is
// the equivalent safety net for a student typing raw pin numbers in Code mode).
interface EspPinProfile {
  boardName: string;
  /** Pins that crash the board if driven — internal flash/PSRAM/strapping. */
  reservedPins: readonly string[];
  /** Pins that silently no-op on digitalWrite/analogWrite. */
  inputOnlyPins: readonly string[];
  safePinHint: string;
}

const ESP_PIN_PROFILES: Record<string, EspPinProfile> = {
  'esp8266:esp8266:nodemcuv2': {
    boardName: 'ESP8266 (NodeMCU)',
    reservedPins: ['6', '7', '8', '9', '10', '11'],
    inputOnlyPins: [],
    safePinHint: 'Please use safe pins like D1 (5), D2 (4), D5 (14), or D6 (12).',
  },
  'esp32:esp32:esp32': {
    boardName: 'ESP32',
    // 0 (boot strap) and 1/3 (Serial0 TX/RX) were missing here — S3 and C3's
    // profiles below both correctly reserve their equivalents, this one
    // didn't. Driving 1/3 while Serial.begin() is active breaks Serial
    // output and can break the next Upload's auto-reset handshake.
    reservedPins: ['0', '1', '3', '6', '7', '8', '9', '10', '11'],
    inputOnlyPins: ['34', '35', '36', '39'],
    safePinHint: 'Please use safe pins like 4, 5, 16, 17, 25, 26, or 27.',
  },
  'esp32:esp32:esp32s3': {
    boardName: 'ESP32-S3',
    // 22-34 is a conservative addition: it's neither in boards.ts's safe
    // dropdown list nor was it in this reserved list before, so a hand-typed
    // digitalWrite(28, ...) got no warning either way. Several real S3
    // boards use part of this range for octal PSRAM/flash, so treating it as
    // reserved (warn, don't silently allow) is the safer default.
    reservedPins: [
      '0',
      '3',
      '19',
      '20',
      '22',
      '23',
      '24',
      '25',
      '26',
      '27',
      '28',
      '29',
      '30',
      '31',
      '32',
      '33',
      '34',
      '35',
      '36',
      '37',
      '43',
      '44',
      '45',
      '46',
    ],
    inputOnlyPins: [],
    safePinHint: 'Please use safe pins like 4, 5, 6, 7, 8, 9, 10, or 11.',
  },
  'esp32:esp32:esp32c3': {
    boardName: 'ESP32-C3',
    reservedPins: ['2', '8', '9', '12', '13', '14', '15', '16', '17', '18', '19', '20', '21'],
    inputOnlyPins: [],
    safePinHint: 'Please use safe pins like 0, 1, 3, 4, 5, 6, 7, 10, or 11.',
  },
  'esp32:esp32:esp32cam': {
    boardName: 'ESP32-CAM',
    reservedPins: [
      '0',
      '1',
      '3',
      '5',
      '18',
      '19',
      '21',
      '22',
      '23',
      '25',
      '26',
      '27',
      '32',
      '34',
      '35',
      '36',
      '39',
    ],
    inputOnlyPins: [],
    safePinHint: 'Please use safe pins like 2, 4 (Flash LED), 12, 13, 14, or 15.',
  },
};

function detectEspPinConflicts(code: string, board: string): CompileError[] {
  const profile = ESP_PIN_PROFILES[board];
  if (!profile) return [];
  const { boardName, reservedPins, inputOnlyPins, safePinHint } = profile;
  if (reservedPins.length === 0 && inputOnlyPins.length === 0) return [];
  const errors: CompileError[] = [];
  const lines = code.split('\n');

  const reservedAlternation = reservedPins.join('|');

  // Find variable declarations or defines assigning a reserved pin
  const varRegex = new RegExp(
    `(?:const\\s+)?(?:int|char|byte|short|uint8_t|uint16_t)\\s+([a-zA-Z_][a-zA-Z0-9_]*)\\s*=\\s*(${reservedAlternation})\\b`,
    'i',
  );
  const defineRegex = new RegExp(
    `#define\\s+([a-zA-Z_][a-zA-Z0-9_]*)\\s+(${reservedAlternation})\\b`,
    'i',
  );

  const restrictedVars = new Map<string, { pin: string; lineNum: number }>();

  lines.forEach((line, index) => {
    const trimmed = line.trim();
    if (trimmed.startsWith('//') || trimmed.startsWith('*') || trimmed.startsWith('/*')) {
      return;
    }
    const varMatch = line.match(varRegex);
    if (varMatch && varMatch[1] && varMatch[2]) {
      restrictedVars.set(varMatch[1], { pin: varMatch[2], lineNum: index + 1 });
      return;
    }
    const defineMatch = line.match(defineRegex);
    if (defineMatch && defineMatch[1] && defineMatch[2]) {
      restrictedVars.set(defineMatch[1], { pin: defineMatch[2], lineNum: index + 1 });
    }
  });

  // Check for direct usage or variable usage of a reserved pin in GPIO/Servo functions
  const functionRegex =
    /\b(pinMode|digitalWrite|digitalRead|analogWrite|analogRead|pulseIn|attach)\s*\(\s*([^,)]+)/i;
  const rawReservedRegex = new RegExp(`^(${reservedAlternation})$`);

  if (reservedPins.length > 0) {
    lines.forEach((line, index) => {
      const trimmed = line.trim();
      if (trimmed.startsWith('//') || trimmed.startsWith('*') || trimmed.startsWith('/*')) {
        return;
      }
      const match = line.match(functionRegex);
      if (match && match[1] && match[2]) {
        const funcName = match[1];
        const firstArg = match[2].trim();

        // Check if it's a raw reserved pin number
        if (rawReservedRegex.test(firstArg)) {
          errors.push({
            line: index + 1,
            column: line.indexOf(firstArg) + 1,
            severity: 'warning',
            message: `Warning: Pin ${firstArg} is used in ${funcName}(). On ${boardName}, this pin is reserved internally (flash/PSRAM/strapping or native USB) and driving it will crash the board or prevent it from booting. ${safePinHint}`,
          });
        }
        // Check if it's a variable holding a reserved pin
        else if (restrictedVars.has(firstArg)) {
          const info = restrictedVars.get(firstArg)!;
          errors.push({
            line: index + 1,
            column: line.indexOf(firstArg) + 1,
            severity: 'warning',
            message: `Warning: Variable '${firstArg}' (assigned to pin ${info.pin}) is used in ${funcName}(). On ${boardName}, this pin is reserved internally (flash/PSRAM/strapping or native USB) and driving it will crash the board or prevent it from booting. ${safePinHint}`,
          });
        }
      }
    });
  }

  // Input-only pins (classic ESP32's GPIO34-39) have no output driver — writing to them silently fails
  if (inputOnlyPins.length > 0) {
    const inputOnlyAlternation = inputOnlyPins.join('|');
    const outputOnInputOnlyRegex = new RegExp(
      `\\b(digitalWrite|analogWrite)\\s*\\(\\s*(${inputOnlyAlternation})\\b|\\bpinMode\\s*\\(\\s*(${inputOnlyAlternation})\\s*,\\s*OUTPUT\\b`,
    );
    lines.forEach((line, index) => {
      const trimmed = line.trim();
      if (trimmed.startsWith('//') || trimmed.startsWith('*') || trimmed.startsWith('/*')) {
        return;
      }
      const match = line.match(outputOnInputOnlyRegex);
      if (match) {
        const pin = match[2] ?? match[3] ?? '';
        errors.push({
          line: index + 1,
          column: line.indexOf(pin) + 1,
          severity: 'warning',
          message: `Warning: Pin ${pin} is input-only on ${boardName} (GPIO${inputOnlyPins[0]} to GPIO${inputOnlyPins[inputOnlyPins.length - 1]} can only read). Writing to it will not work. ${safePinHint}`,
        });
      }
    });
  }

  return errors;
}

// ─── Initial State ────────────────────────────────────────────────────────────

const INITIAL_STATE = {
  mode: 'block' as EditorMode,
  generatedCode: '',
  manualCode: '',
  board: 'arduino:avr:uno',
  fontSize: 14,
  isCompiling: false,
  compileResult: null as CompileResult | null,
  stdinInput: '',
  projectId: null as string | null,
  projectTitle: 'New_Project',
  blockXml: '',
  isSaving: false,
  isLoading: false,
  unresolvedProjectId: null as string | null,
  isDirty: false,
  isPublic: false,
  lastLoadedAIState: null as {
    aiDataset?: string;
    aiAudioDataset?: string;
    aiPoseDataset?: string;
    aiHandDataset?: string;
    aiTab?: 'image' | 'text' | 'audio' | 'pose' | 'hand' | 'numbers';
    aiKind?: 'image' | 'text' | 'audio' | 'pose' | 'hand' | 'numbers';
    aiClasses?: string[];
    aiAudioClasses?: string[];
    aiPoseClasses?: string[];
    aiHandClasses?: string[];
    aiThumbnails?: Record<string, string[]>;
    aiTextData?: { classes: { name: string; sentences: string[] }[] };
  } | null,
  _autoSaveTimer: null as ReturnType<typeof setTimeout> | null,
};

// ─── Store ────────────────────────────────────────────────────────────────────

export const useEditorStore = create<EditorState>()((set, get) => ({
  ...INITIAL_STATE,

  // ── Mode ──────────────────────────────────────────────────────────────────
  setMode: (mode) => set({ mode }),

  // ── Code ──────────────────────────────────────────────────────────────────
  setGeneratedCode: (generatedCode) => set({ generatedCode, isDirty: true }),
  setManualCode: (manualCode) => set({ manualCode, isDirty: true }),

  // ── Board ─────────────────────────────────────────────────────────────────
  setBoard: (board) => set({ board, isDirty: true }),

  // ── Font Size ─────────────────────────────────────────────────────────────
  increaseFontSize: () => set((s) => ({ fontSize: Math.min(s.fontSize + 2, 28) })),
  decreaseFontSize: () => set((s) => ({ fontSize: Math.max(s.fontSize - 2, 10) })),

  setStdinInput: (val: string) => set({ stdinInput: val }),

  // ── Compile ───────────────────────────────────────────────────────────────
  compile: async (code: string, target?: 'simulate' | 'firmware') => {
    set({ isCompiling: true, compileResult: null });
    try {
      const { data } = await api.post('/compile', {
        code,
        board: get().board,
        stdin: get().stdinInput,
        target,
      });
      const result = data.data.result as CompileResult;

      if (get().board.startsWith('esp')) {
        const localErrors = detectEspPinConflicts(code, get().board);
        if (localErrors.length > 0) {
          result.errors = [...result.errors, ...localErrors];
        }
      }

      set({ compileResult: result });
    } catch (err: any) {
      const message = err?.response?.data?.error?.message ?? 'Compilation failed unexpectedly';
      const result: CompileResult = {
        success: false,
        stdout: '',
        stderr: message,
        errors: [{ line: 0, column: 0, severity: 'error', message }],
        durationMs: 0,
        engine: 'wandbox',
      };

      if (get().board.startsWith('esp')) {
        const localErrors = detectEspPinConflicts(code, get().board);
        if (localErrors.length > 0) {
          result.errors = [...result.errors, ...localErrors];
        }
      }

      set({ compileResult: result });
    } finally {
      set({ isCompiling: false });
    }
  },

  clearResult: () => set({ compileResult: null }),

  // ── Project ───────────────────────────────────────────────────────────────
  setProjectTitle: (projectTitle) => set({ projectTitle, isDirty: true }),
  setBlockXml: (blockXml) => set({ blockXml }),

  loadProject: async (id: string) => {
    // Cancel any pending autosave: it belongs to whatever was open before.
    const pending = get()._autoSaveTimer;
    if (pending) clearTimeout(pending);
    set({ isLoading: true, unresolvedProjectId: id, _autoSaveTimer: null });
    try {
      // Wipe singleton engines + AI store before restoring this project so
      // leftover classes from a deleted/previous project cannot leak in.
      resetAllAIState();

      const { data } = await api.get(`/projects/${id}`);
      const project = data.data.project;

      // Extract blockXml and AI dataset from blockState
      let blockXml = '';
      let aiDataset: string | null = null;
      let aiAudioDataset: string | null = null;
      let aiPoseDataset: string | null = null;
      let aiHandDataset: string | null = null;
      let aiTab: 'image' | 'text' | 'audio' | 'pose' | 'hand' | 'numbers' | undefined;
      let aiKind: 'image' | 'text' | 'audio' | 'pose' | 'hand' | 'numbers' | undefined;
      let aiClasses: string[] | undefined;
      let aiAudioClasses: string[] | undefined;
      let aiPoseClasses: string[] | undefined;
      let aiHandClasses: string[] | undefined;
      let aiThumbnails: Record<string, string[]> | undefined;
      let aiTextData: { classes: { name: string; sentences: string[] }[] } | undefined;
      let savedSprites: SimulatorSprite[] | undefined;
      let savedActiveSpriteId: string | undefined;

      const rawState: unknown = project.blockState;
      const parsedState =
        typeof rawState === 'string' && rawState.trimStart().startsWith('{')
          ? (JSON.parse(rawState) as unknown)
          : rawState;

      if (typeof parsedState === 'string') {
        // Legacy format: plain XML string
        blockXml = parsedState;
      } else if (parsedState && typeof parsedState === 'object') {
        // New format: { blockXml: string, aiDataset?: string, ... }, stored as a JSON string
        const state = parsedState as {
          blockXml?: string;
          aiDataset?: string;
          aiAudioDataset?: string;
          aiPoseDataset?: string;
          aiHandDataset?: string;
          aiTab?: 'image' | 'text' | 'audio' | 'pose' | 'hand' | 'numbers';
          aiKind?: 'image' | 'text' | 'audio' | 'pose' | 'hand' | 'numbers';
          aiClasses?: string[];
          aiAudioClasses?: string[];
          aiPoseClasses?: string[];
          aiHandClasses?: string[];
          aiThumbnails?: Record<string, string[]>;
          aiTextData?: { classes: { name: string; sentences: string[] }[] };
          sprites?: SimulatorSprite[];
          activeSpriteId?: string;
        };
        blockXml = state.blockXml ?? '';
        aiDataset = state.aiDataset ?? null;
        aiAudioDataset = state.aiAudioDataset ?? null;
        aiPoseDataset = state.aiPoseDataset ?? null;
        aiHandDataset = state.aiHandDataset ?? null;
        aiTab = state.aiTab;
        aiKind = state.aiKind;
        aiClasses = state.aiClasses;
        aiAudioClasses = state.aiAudioClasses;
        aiPoseClasses = state.aiPoseClasses;
        aiHandClasses = state.aiHandClasses;
        aiThumbnails = state.aiThumbnails;
        aiTextData = state.aiTextData;
        savedSprites = state.sprites;
        savedActiveSpriteId = state.activeSpriteId;
      }

      const simulator = useSimulatorStore.getState();
      simulator.setProjectSprites(savedSprites, savedActiveSpriteId);
      if (!savedSprites) {
        const activeSpriteId = useSimulatorStore.getState().activeSpriteId;
        if (activeSpriteId) simulator.setSpriteProgram(activeSpriteId, blockXml);
      }

      const loadedAIState = {
        ...(aiDataset ? { aiDataset } : {}),
        ...(aiAudioDataset ? { aiAudioDataset } : {}),
        ...(aiPoseDataset ? { aiPoseDataset } : {}),
        ...(aiHandDataset ? { aiHandDataset } : {}),
        ...(aiTab ? { aiTab } : {}),
        ...(aiKind ? { aiKind } : {}),
        ...(aiClasses ? { aiClasses } : {}),
        ...(aiAudioClasses ? { aiAudioClasses } : {}),
        ...(aiPoseClasses ? { aiPoseClasses } : {}),
        ...(aiHandClasses ? { aiHandClasses } : {}),
        ...(aiThumbnails ? { aiThumbnails } : {}),
        ...(aiTextData ? { aiTextData } : {}),
      };

      // Pass null (not undefined) for missing fields so setSavedProjectAI
      // clears leftover metadata from the previous project. Class names are
      // per-modality — Image "specs" must never become Audio/Pose labels.
      // Legacy projects only had `aiClasses`; route them by aiTab so Audio/Pose
      // names never land in savedImageClasses.
      const legacyImage = !aiTab || aiTab === 'image' ? (aiClasses ?? null) : null;
      const legacyAudio = aiAudioClasses ?? (aiTab === 'audio' ? (aiClasses ?? null) : null);
      const legacyPose = aiPoseClasses ?? (aiTab === 'pose' ? (aiClasses ?? null) : null);
      useAIStore.getState().setSavedProjectAI({
        tab: aiTab ?? null,
        // null for a project with no declared kind — AI Studio then keeps all
        // tabs (hardware/software "Train AI", or a pre-kinds AI project).
        kind: aiKind ?? null,
        imageClasses: legacyImage,
        audioClasses: legacyAudio,
        poseClasses: legacyPose,
        handClasses: aiHandClasses ?? null,
        thumbnails: aiThumbnails ?? null,
        textData: aiTextData ?? null,
      });

      // Publish the saved class names NOW, before any model work. They are
      // plain strings in the project JSON, but until this they only reached
      // the store after MobileNet had downloaded and the dataset had
      // deserialised — so a slow or failed model load, or any error in that
      // restore (it only console.warns), left the Blockly "when AI sees
      // [class]" dropdowns reading "(no classes trained)" on a project that
      // plainly has classes. Real sample counts arrive with the dataset below;
      // the names no longer depend on it.
      // Same for Audio and Pose: "if I hear [clap]" / "if AI sees [thumbs up]"
      // list those names only for a trained model, and the blocks load before
      // the model restores below — so a saved choice would be reset to the
      // first option on every reload. The project has the model: say so now.
      if (aiAudioDataset) useAIStore.getState().setAudioModelLoaded(true);
      if (aiPoseDataset) useAIStore.getState().setPoseModelLoaded(true);
      if (aiHandDataset) useAIStore.getState().setHandModelLoaded(true);

      const earlyImageLabels = legacyImage ?? [];
      const earlyTextClasses = (aiTextData?.classes ?? []).filter((c) => c.sentences.length > 0);
      if (earlyImageLabels.length > 0 || earlyTextClasses.length > 0) {
        const earlyCounts: Record<string, number> = {};
        for (const label of earlyImageLabels) earlyCounts[label] = 0;
        for (const cls of earlyTextClasses) earlyCounts[`text:${cls.name}`] = cls.sentences.length;
        useAIStore
          .getState()
          .updateTrainingState(
            [...earlyImageLabels, ...earlyTextClasses.map((c) => `text:${c.name}`)],
            earlyCounts,
          );
      }

      set({
        projectId: project.id,
        projectTitle: project.title,
        mode: project.type === 'CODE' ? 'code' : 'block',
        board: project.boardTarget || 'arduino:avr:uno',
        manualCode: project.code || '',
        generatedCode: project.code || '',
        blockXml,
        isPublic: !!project.isPublic,
        isDirty: false,
        compileResult: null,
        lastLoadedAIState: loadedAIState,
        unresolvedProjectId: null,
      });

      // Restore Image AI model if dataset exists
      if (aiDataset) {
        try {
          if (!aiEngine.isInitialised) await aiEngine.init();
          aiEngine.deserializeDataset(aiDataset);
          const labels =
            (legacyImage && legacyImage.length > 0 ? legacyImage : aiEngine.getClassLabels()) ?? [];
          const counts = aiEngine.getExampleCounts();
          // Preserve text:* labels so restoring Image does not wipe Text blocks.
          const prev = useAIStore.getState();
          const textLabels = prev.classLabels.filter((l) => l.startsWith('text:'));
          const textCounts: Record<string, number> = {};
          for (const l of textLabels) {
            textCounts[l] = prev.exampleCounts[l] ?? 0;
          }
          useAIStore.getState().setModelLoaded(true);
          useAIStore.getState().updateTrainingState([...labels, ...textLabels], {
            ...counts,
            ...textCounts,
          });
          useAIStore.getState().setSerializedDataset(aiDataset);
          useAIStore.getState().setImageModelLoaded(true);
        } catch (err) {
          console.warn('Failed to restore AI image model from project:', err);
        }
      }

      // Restore Audio AI model if dataset exists
      if (aiAudioDataset) {
        try {
          if (!audioTrainerEngine.isInitialised) await audioTrainerEngine.init();
          audioTrainerEngine.deserializeDataset(aiAudioDataset);
          useAIStore.getState().setAudioModelLoaded(true);
          // Prefer explicit audio class names; fall back to labels inside the dataset.
          if (!aiAudioClasses || aiAudioClasses.length === 0) {
            const fromEngine = Object.keys(audioTrainerEngine.getExampleCounts());
            if (fromEngine.length > 0) {
              useAIStore.getState().setSavedProjectAI({ audioClasses: fromEngine });
            }
          }
        } catch (err) {
          console.warn('Failed to restore AI audio model from project:', err);
        }
      }

      // Restore Pose AI model if dataset exists
      if (aiPoseDataset) {
        try {
          if (!poseTrainerEngine.isInitialised) await poseTrainerEngine.init();
          poseTrainerEngine.deserializeDataset(aiPoseDataset);
          useAIStore.getState().setPoseModelLoaded(true);
          if (!aiPoseClasses || aiPoseClasses.length === 0) {
            const fromEngine = Object.keys(poseTrainerEngine.getExampleCounts());
            if (fromEngine.length > 0) {
              useAIStore.getState().setSavedProjectAI({ poseClasses: fromEngine });
            }
          }
        } catch (err) {
          console.warn('Failed to restore AI pose model from project:', err);
        }
      }

      // Restore Hand AI model if dataset exists
      if (aiHandDataset) {
        try {
          if (!handTrainerEngine.isInitialised) await handTrainerEngine.init();
          handTrainerEngine.deserializeDataset(aiHandDataset);
          useAIStore.getState().setHandModelLoaded(true);
          if (!aiHandClasses || aiHandClasses.length === 0) {
            const fromEngine = Object.keys(handTrainerEngine.getExampleCounts());
            if (fromEngine.length > 0) {
              useAIStore.getState().setSavedProjectAI({ handClasses: fromEngine });
            }
          }
        } catch (err) {
          console.warn('Failed to restore AI hand model from project:', err);
        }
      }

      // Restore Text classifier from saved sentences (re-embed + train).
      if (aiTextData?.classes && aiTextData.classes.length > 0) {
        const valid = aiTextData.classes.filter((c) => c.sentences.length > 0);
        if (valid.length >= 2) {
          try {
            if (!textAIEngine.isInitialised) await textAIEngine.init();
            textAIEngine.clearAll();
            for (const cls of aiTextData.classes) {
              for (const sentence of cls.sentences) {
                textAIEngine.addTextExample(sentence, cls.name);
              }
            }
            await textAIEngine.trainModel();
            const labels = valid.map((c) => `text:${c.name}`);
            const counts: Record<string, number> = {};
            for (const c of valid) counts[`text:${c.name}`] = c.sentences.length;
            const prev = useAIStore.getState();
            const nonText = prev.classLabels.filter((l) => !l.startsWith('text:'));
            const nonTextCounts: Record<string, number> = {};
            for (const l of nonText) nonTextCounts[l] = prev.exampleCounts[l] ?? 0;
            useAIStore.getState().updateTrainingState([...nonText, ...labels], {
              ...nonTextCounts,
              ...counts,
            });
          } catch (err) {
            console.warn('Failed to restore AI text model from project:', err);
          }
        }
      }
    } catch (err) {
      // Keep unresolvedProjectId set so nothing can save this empty editor
      // as a brand-new project. Callers surface the error to the student.
      if (get().unresolvedProjectId === id) throw err;
    } finally {
      set({ isLoading: false });
    }
  },

  resetEditor: () => {
    const timer = get()._autoSaveTimer;
    if (timer) clearTimeout(timer);
    resetAllAIState();
    set({ ...INITIAL_STATE });
  },

  loadTemplate: (template: StarterTemplate) => {
    const timer = get()._autoSaveTimer;
    if (timer) clearTimeout(timer);
    resetAllAIState();
    set({
      ...INITIAL_STATE,
      projectTitle: template.title,
      mode: template.mode,
      board: template.board,
      manualCode: template.code,
      generatedCode: '',
      isDirty: true,
    });
  },

  markDirty: () => set({ isDirty: true }),

  saveProject: async (blockXml: string, aiMetadata?: AIMetadata) => {
    const { projectId, projectTitle, generatedCode, board, mode, manualCode, lastLoadedAIState } =
      get();
    if (!projectId && get().unresolvedProjectId) {
      throw new Error(
        "This project hasn't opened yet (you may have been signed out). Reload the page to open it before saving.",
      );
    }
    set({ isSaving: true });
    try {
      const code = mode === 'code' ? manualCode : generatedCode;

      // 1. Image AI dataset — null serialize after clear/start-over must wipe,
      // not fall back to lastLoadedAIState (that resurrected deleted models).
      let aiDataset = lastLoadedAIState?.aiDataset ?? null;
      if (aiEngine.isInitialised) {
        try {
          aiDataset = await aiEngine.serializeDataset();
        } catch {
          // Keep previous on unexpected serialize failure
        }
      }

      // 2. Audio AI dataset
      let aiAudioDataset = lastLoadedAIState?.aiAudioDataset ?? null;
      if (audioTrainerEngine.isInitialised) {
        try {
          aiAudioDataset = await audioTrainerEngine.serializeDataset();
        } catch {
          // Keep previous on unexpected serialize failure
        }
      }

      // 3. Pose AI dataset
      let aiPoseDataset = lastLoadedAIState?.aiPoseDataset ?? null;
      if (poseTrainerEngine.isInitialised) {
        try {
          aiPoseDataset = await poseTrainerEngine.serializeDataset();
        } catch {
          // Keep previous on unexpected serialize failure
        }
      }

      // 4. Hand AI dataset
      let aiHandDataset = lastLoadedAIState?.aiHandDataset ?? null;
      if (handTrainerEngine.isInitialised) {
        try {
          aiHandDataset = await handTrainerEngine.serializeDataset();
        } catch {
          // Keep previous on unexpected serialize failure
        }
      }

      // 5. Tab + per-modality class names + thumbnails + textData.
      // Prefer live store / explicit metadata. Do NOT fall back to
      // lastLoadedAIState for class/thumb/text — that resurrected cleared
      // "Start over" metadata on Editor autosave with no aiMetadata.
      const aiStore = useAIStore.getState();
      const aiTab = aiMetadata?.tab ?? aiStore.savedTab ?? lastLoadedAIState?.aiTab;
      // The kind is immutable once set — a save must never drop or rewrite it,
      // or the next open would fall back to showing every modality again.
      const aiKind = lastLoadedAIState?.aiKind ?? aiStore.savedAIKind ?? aiMetadata?.kind;
      const aiClasses = aiMetadata?.classes ?? aiStore.savedImageClasses ?? undefined;
      const aiAudioClasses = aiMetadata?.audioClasses ?? aiStore.savedAudioClasses ?? undefined;
      const aiPoseClasses = aiMetadata?.poseClasses ?? aiStore.savedPoseClasses ?? undefined;
      const aiHandClasses = aiMetadata?.handClasses ?? aiStore.savedHandClasses ?? undefined;
      const aiThumbnails = aiMetadata?.thumbnails ?? aiStore.savedThumbnails ?? undefined;
      const aiTextData = aiMetadata?.textData ?? aiStore.savedTextData ?? undefined;

      const simulator = useSimulatorStore.getState();
      const sprites = simulator.sprites.map((s) =>
        s.id === simulator.activeSpriteId ? { ...s, blockXml } : s,
      );
      const blockState = JSON.stringify({
        blockXml,
        ...(aiDataset ? { aiDataset } : {}),
        ...(aiAudioDataset ? { aiAudioDataset } : {}),
        ...(aiPoseDataset ? { aiPoseDataset } : {}),
        ...(aiHandDataset ? { aiHandDataset } : {}),
        ...(aiTab ? { aiTab } : {}),
        ...(aiKind ? { aiKind } : {}),
        ...(aiClasses && aiClasses.length > 0 ? { aiClasses } : {}),
        ...(aiAudioClasses && aiAudioClasses.length > 0 ? { aiAudioClasses } : {}),
        ...(aiPoseClasses && aiPoseClasses.length > 0 ? { aiPoseClasses } : {}),
        ...(aiHandClasses && aiHandClasses.length > 0 ? { aiHandClasses } : {}),
        ...(aiThumbnails && Object.keys(aiThumbnails).length > 0 ? { aiThumbnails } : {}),
        ...(aiTextData ? { aiTextData } : {}),
        sprites,
        activeSpriteId: simulator.activeSpriteId,
      });

      const updatedAIState = {
        ...(aiDataset ? { aiDataset } : {}),
        ...(aiAudioDataset ? { aiAudioDataset } : {}),
        ...(aiPoseDataset ? { aiPoseDataset } : {}),
        ...(aiHandDataset ? { aiHandDataset } : {}),
        ...(aiTab ? { aiTab } : {}),
        ...(aiKind ? { aiKind } : {}),
        ...(aiClasses ? { aiClasses } : {}),
        ...(aiAudioClasses ? { aiAudioClasses } : {}),
        ...(aiPoseClasses ? { aiPoseClasses } : {}),
        ...(aiHandClasses ? { aiHandClasses } : {}),
        ...(aiThumbnails ? { aiThumbnails } : {}),
        ...(aiTextData ? { aiTextData } : {}),
      };

      if (projectId) {
        await api.patch(`/projects/${projectId}`, {
          title: projectTitle,
          code,
          blockState,
          boardTarget: board,
          // Python projects switch between blocks and text, so the format has
          // to follow them. Other engines keep the format they were created with.
          ...(isPythonTarget(board) ? { type: mode === 'block' ? 'BLOCK' : 'CODE' } : {}),
        });
      } else {
        const { data } = await api.post('/projects', {
          title: projectTitle,
          type: mode === 'block' ? 'BLOCK' : 'CODE',
          code,
          blockState,
          boardTarget: board,
        });
        set({ projectId: data.data.project.id });
      }
      set({ isDirty: false, blockXml, lastLoadedAIState: updatedAIState });
    } finally {
      set({ isSaving: false });
    }
  },

  duplicateProject: async () => {
    const { projectId } = get();
    if (!projectId) throw new Error('No project to duplicate');
    const { data } = await api.post(`/projects/${projectId}/fork`);
    const newProject = data.data.project;
    set({
      projectId: newProject.id,
      projectTitle: newProject.title,
      isDirty: false,
    });
    return newProject.id;
  },

  togglePublic: async () => {
    const { projectId, isPublic } = get();
    if (!projectId) throw new Error('No project to toggle');
    const newStatus = !isPublic;
    await api.patch(`/projects/${projectId}`, { isPublic: newStatus });
    set({ isPublic: newStatus });
    return newStatus;
  },

  // ── Auto-save ─────────────────────────────────────────────────────────────
  scheduleAutoSave: (getBlockXml: () => string) => {
    const timer = get()._autoSaveTimer;
    if (timer) clearTimeout(timer);

    const newTimer = setTimeout(async () => {
      // Respect the Auto Save switch in Settings, checked when the timer fires
      // (not when it was scheduled) so turning it off cancels a pending save.
      await usePreferencesStore.getState().ensureLoaded();
      if (!usePreferencesStore.getState().autoSave) return;
      const state = get();
      if (!state.isDirty || state.isSaving || state.isCompiling || state.isLoading) return;
      if (!state.projectId && state.unresolvedProjectId) return;
      try {
        await state.saveProject(getBlockXml());
      } catch {
        // Silent fail — user can manually save
      }
    }, 5_000);

    set({ _autoSaveTimer: newTimer });
  },
}));
