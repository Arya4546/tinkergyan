/**
 * cpp-to-blocks.ts
 *
 * A recursive-descent parser that translates a restricted subset of Arduino C++
 * into a valid Blockly XML workspace string.
 *
 * Supported constructs:
 *   - void setup(), void loop()
 *   - Global variable declarations
 *   - delay(ms / s), delayMicroseconds(ms)
 *   - pinMode, digitalWrite, digitalRead, analogRead, analogWrite
 *   - Serial.begin, Serial.print, Serial.println
 *   - Servo: `Servo s; s.attach(9); s.write(90); s.detach();` and the helpers
 *     the servo blocks generate (servoWrite / servoSweep / servoSpin)
 *   - if-else statements, while loops, for loops
 *   - Basic math and logical operations
 */

export class ParserError extends Error {
  line: number;
  col: number;

  constructor(message: string, line: number, col: number) {
    super(message);
    this.line = line;
    this.col = col;
    this.name = 'ParserError';
  }
}

export const ARDUINO_CONSTANTS = new Set([
  'HIGH',
  'LOW',
  'INPUT',
  'OUTPUT',
  'INPUT_PULLUP',
  'LED_BUILTIN',
  'A0',
  'A1',
  'A2',
  'A3',
  'A4',
  'A5',
  'A6',
  'A7',
  'A8',
  'A9',
  'A10',
  'A11',
  'A12',
  'A13',
  'A14',
  'A15',
]);

/** Pin names that aren't variables when converting (ESP8266 NodeMCU D0–D8). */
const BOARD_PIN_NAMES = /^D[0-8]$/;
/** Functions the clock and SD card blocks bring along. */
const CLOCK_SD_HELPERS = ['clockSetup', 'clockText', 'sdWriteLine', 'sdReadFile', 'sdDelete'];
const CLOCK_PARTS = ['hour', 'minute', 'second', 'day', 'month', 'year', 'dayOfTheWeek'];
/** The codes the "IR button" block lists (IR_BUTTONS in arduino-blocks.ts). */
const IR_CODES = new Set('22 12 24 94 8 28 90 66 82 74 69 71 68 64 25 67 7 21 9 13'.split(' '));
/** The colours the NeoPixel colour block lists (NEO_COLOURS in arduino-blocks.ts). */
const NAMED_COLOURS = new Set([
  '255, 0, 0',
  '255, 80, 0',
  '255, 180, 0',
  '0, 255, 0',
  '0, 255, 255',
  '0, 0, 255',
  '150, 0, 255',
  '255, 0, 100',
  '255, 255, 255',
  '0, 0, 0',
]);
/** What a servo block's pin dropdown can hold. */
const PIN_NAME = /^(?:\d+|A\d+|D\d+)$/;

export interface Token {
  type:
    | 'KEYWORD'
    | 'IDENTIFIER'
    | 'NUMBER'
    | 'STRING'
    | 'CHAR'
    | 'OPERATOR'
    | 'PUNCTUATION'
    | 'PREPROCESSOR'
    | 'EOF';
  value: string;
  line: number;
  col: number;
}

export interface CommentInfo {
  value: string;
  line: number;
}

interface BlockXml {
  type: string;
  mutation?: string;
  fields?: Record<string, string>;
  values?: Record<string, string>;
  statements?: Record<string, string>;
  rawXml?: string;
  comment?: string;
}

// ─── Tokenizer ───────────────────────────────────────────────────────────────

export function tokenize(code: string): { tokens: Token[]; comments: CommentInfo[] } {
  if (code.length > 1024 * 1024) {
    throw new ParserError('Input file size exceeds 1MB limit', 1, 1);
  }

  const tokens: Token[] = [];
  const comments: CommentInfo[] = [];
  let i = 0;
  let line = 1;
  let col = 1;

  const advance = (n = 1) => {
    for (let k = 0; k < n; k++) {
      if (code[i] === '\n') {
        line++;
        col = 1;
      } else {
        col++;
      }
      i++;
    }
  };

  const keywords = new Set([
    'void',
    'const',
    'int',
    'float',
    'double',
    'char',
    'String',
    'bool',
    'boolean',
    'byte',
    'word',
    'long',
    'short',
    'unsigned',
    'signed',
    'uint8_t',
    'int8_t',
    'uint16_t',
    'int16_t',
    'uint32_t',
    'int32_t',
    'static',
    'volatile',
    'if',
    'else',
    'while',
    'for',
    'return',
    'break',
    'continue',
    'true',
    'false',
  ]);

  while (i < code.length) {
    const char = code[i];
    if (char === undefined) break;

    if (/\s/.test(char)) {
      advance();
      continue;
    }

    if (char === '/' && code[i + 1] === '/') {
      const startLine = line;
      advance(2);
      let val = '';
      while (i < code.length && code[i] !== '\n') {
        val += code[i] || '';
        advance();
      }
      comments.push({ value: val.trim(), line: startLine });
      continue;
    }

    if (char === '/' && code[i + 1] === '*') {
      const startLine = line;
      const startCol = col;
      advance(2);
      let val = '';
      while (i < code.length && !(code[i] === '*' && code[i + 1] === '/')) {
        val += code[i] || '';
        advance();
      }
      if (i >= code.length) {
        throw new ParserError('Unterminated block comment', startLine, startCol);
      }
      advance(2);
      comments.push({ value: val.trim(), line: startLine });
      continue;
    }

    if (char === '#') {
      const startLine = line;
      const startCol = col;
      let val = '';
      while (i < code.length && code[i] !== '\n') {
        val += code[i];
        advance();
      }
      tokens.push({ type: 'PREPROCESSOR', value: val, line: startLine, col: startCol });
      continue;
    }

    // Hex numbers
    if (char === '0' && (code[i + 1] === 'x' || code[i + 1] === 'X')) {
      const startLine = line;
      const startCol = col;
      let val = '0x';
      advance(2);
      while (i < code.length && /[0-9a-fA-F]/.test(code[i] || '')) {
        val += code[i] || '';
        advance();
      }
      tokens.push({ type: 'NUMBER', value: val, line: startLine, col: startCol });
      continue;
    }

    // Binary numbers
    if (char === '0' && (code[i + 1] === 'b' || code[i + 1] === 'B')) {
      const startLine = line;
      const startCol = col;
      let val = '0b';
      advance(2);
      while (i < code.length && /[01]/.test(code[i] || '')) {
        val += code[i] || '';
        advance();
      }
      tokens.push({ type: 'NUMBER', value: val, line: startLine, col: startCol });
      continue;
    }

    // Decimal/floating/scientific numbers
    if (/\d/.test(char) || (char === '.' && /\d/.test(code[i + 1] || ''))) {
      const startLine = line;
      const startCol = col;
      let val = '';
      let hasDot = false;
      let hasExponent = false;

      while (i < code.length) {
        const current_char = code[i] || '';
        if (current_char === '.') {
          if (hasDot || hasExponent) break;
          hasDot = true;
          val += current_char;
          advance();
        } else if (/[eE]/.test(current_char)) {
          if (hasExponent) break;
          hasExponent = true;
          val += current_char;
          advance();
          if (code[i] === '+' || code[i] === '-') {
            val += code[i];
            advance();
          }
        } else if (/\d/.test(current_char)) {
          val += current_char;
          advance();
        } else if (val && /[uUlL]/.test(current_char)) {
          val += current_char;
          advance();
        } else {
          break;
        }
      }
      tokens.push({ type: 'NUMBER', value: val, line: startLine, col: startCol });
      continue;
    }

    // String literals
    if (char === '"') {
      const startLine = line;
      const startCol = col;
      let val = '';
      advance();
      while (i < code.length && code[i] !== '"') {
        if (code[i] === '\\') {
          val += code[i] + (code[i + 1] || '');
          advance(2);
        } else {
          val += code[i];
          advance();
        }
      }
      if (i >= code.length) {
        throw new ParserError('Unterminated string literal', startLine, startCol);
      }
      advance();
      tokens.push({ type: 'STRING', value: val, line: startLine, col: startCol });
      continue;
    }

    // Char literals — keep distinct from STRING so `'1'` does not round-trip
    // into String("1") (breaks Serial.read() / Bluetooth LED sketches).
    if (char === "'") {
      const startLine = line;
      const startCol = col;
      let val = '';
      advance();
      while (i < code.length && code[i] !== "'") {
        if (code[i] === '\\') {
          val += code[i] + (code[i + 1] || '');
          advance(2);
        } else {
          val += code[i];
          advance();
        }
      }
      if (i >= code.length) {
        throw new ParserError('Unterminated char literal', startLine, startCol);
      }
      advance();
      tokens.push({ type: 'CHAR', value: val, line: startLine, col: startCol });
      continue;
    }

    const threeChars = code.substring(i, i + 3);
    if (['<<=', '>>='].includes(threeChars)) {
      tokens.push({ type: 'OPERATOR', value: threeChars, line, col });
      advance(3);
      continue;
    }

    const twoChars = code.substring(i, i + 2);
    if (
      [
        '==',
        '!=',
        '<=',
        '>=',
        '&&',
        '||',
        '+=',
        '-=',
        '++',
        '--',
        '<<',
        '>>',
        '&=',
        '|=',
        '^=',
        '::',
      ].includes(twoChars)
    ) {
      tokens.push({ type: 'OPERATOR', value: twoChars, line, col });
      advance(2);
      continue;
    }

    if (
      ['=', '<', '>', '+', '-', '*', '/', '%', '!', '&', '|', '^', '~', '?', ':'].includes(char)
    ) {
      tokens.push({ type: 'OPERATOR', value: char, line, col });
      advance();
      continue;
    }

    if ([';', ',', '(', ')', '{', '}', '[', ']', '.'].includes(char)) {
      tokens.push({ type: 'PUNCTUATION', value: char, line, col });
      advance();
      continue;
    }

    if (/[a-zA-Z_]/.test(char)) {
      const startLine = line;
      const startCol = col;
      let val = '';
      while (i < code.length && /[a-zA-Z0-9_]/.test(code[i] || '')) {
        val += code[i] || '';
        advance();
      }
      if (keywords.has(val)) {
        tokens.push({ type: 'KEYWORD', value: val, line: startLine, col: startCol });
      } else {
        tokens.push({ type: 'IDENTIFIER', value: val, line: startLine, col: startCol });
      }
      continue;
    }

    throw new ParserError(`Unexpected character '${char}'`, line, col);
  }

  tokens.push({ type: 'EOF', value: '', line, col });
  return { tokens, comments };
}

// ─── Parser ──────────────────────────────────────────────────────────────────

class Parser {
  private tokens: Token[];
  private comments: CommentInfo[];
  private current = 0;
  public variables = new Set<string>();
  private variableTypes = new Map<string, string>();
  private variableValues = new Map<string, string>();
  public calledProcedures = new Map<string, string[]>();
  public definedFunctions = new Set<string>();
  private usedComments = new Set<CommentInfo>();
  private expressionDepth = 0;
  /** Servo objects declared in the sketch → the pin each is attached to (if known). */
  private servoPins = new Map<string, string | null>();
  /** Servo helper functions the blocks generate, by name → which block they are. */
  private servoHelpers = new Map<string, 'write' | 'sweep' | 'spin'>();
  /** LCD objects declared in the sketch (`LiquidCrystal_I2C` / `LiquidCrystal`) → config. */
  private lcdConfigs = new Map<string, { addr: string; size: string }>();
  /** DHT and NeoPixel objects declared in the sketch → their constructor arguments. */
  private partObjects = new Map<string, { type: string; args: string[] }>();
  /** Variables that hold the remote's last button. */
  private irVariables = new Set<string>();
  /** Functions the sketch itself defines. Any other call has no block. */
  private ownFunctions = new Set<string>();
  /** OLED objects declared in the sketch (`Adafruit_SSD1306`) → config. */
  private oledConfigs = new Map<string, { size: string }>();

  constructor(tokens: Token[], comments: CommentInfo[] = []) {
    this.tokens = tokens;
    this.comments = comments;
  }

  private getCommentsAbove(targetLine: number): string | null {
    const commentsList: string[] = [];
    let searchLine = targetLine - 1;
    let allowedBlankLines = 1;

    while (searchLine > 0) {
      const comment = this.comments.find((c) => c.line === searchLine && !this.usedComments.has(c));
      if (comment) {
        commentsList.unshift(comment.value);
        this.usedComments.add(comment);
        searchLine--;
      } else {
        if (allowedBlankLines > 0) {
          allowedBlankLines--;
          searchLine--;
        } else {
          break;
        }
      }
    }
    return commentsList.length > 0 ? commentsList.join('\n') : null;
  }

  private peek(): Token {
    return this.tokens[this.current] || { type: 'EOF', value: '', line: 0, col: 0 };
  }

  private check(type: string, value?: string): boolean {
    const t = this.peek();
    if (t.type !== type) return false;
    if (value !== undefined && t.value !== value) return false;
    return true;
  }

  private advance(): Token {
    const t = this.peek();
    if (t.type !== 'EOF') this.current++;
    return t;
  }

  private consume(type: string, value?: string, message = ''): Token {
    if (this.check(type, value)) {
      return this.advance();
    }
    const t = this.peek();
    throw new ParserError(
      `${message || `Expected token ${type}${value ? ` '${value}'` : ''}`}, found '${t.value}'`,
      t.line,
      t.col,
    );
  }

  public parse(): {
    variables: string[];
    setupCode: string;
    loopCode: string;
    functions: string[];
  } {
    const globalInitBlocks: BlockXml[] = [];
    let setupBlocks: BlockXml[] = [];
    let loopCode = '';
    const functions: string[] = [];
    this.scanServos();
    this.scanLcds();
    this.scanOleds();
    this.scanParts();
    this.scanFunctions();

    while (!this.check('EOF')) {
      const t = this.peek();

      if (t.type === 'PREPROCESSOR') {
        const match = t.value.match(/^#define\s+([a-zA-Z_][a-zA-Z0-9_]*)\s+([a-zA-Z0-9_]+)/);
        if (match && match[1] && match[2]) {
          this.variableValues.set(match[1], match[2]);
        }
        this.advance();
        continue;
      }

      try {
        if (this.isServoHelperDefinition() || this.isCamHelperDefinition()) {
          this.skipFunction();
        } else if (this.isLcdDeclaration() || this.isPartDeclaration()) {
          this.skipLcdDeclaration();
        } else if (this.isFunctionDeclaration()) {
          const fnXml = this.parseFunction();
          if (fnXml.name === 'setup') {
            setupBlocks = fnXml.rawBlocks;
          } else if (fnXml.name === 'loop') {
            loopCode = fnXml.body;
          } else {
            functions.push(fnXml.xml);
          }
        } else if (this.isVariableDeclaration()) {
          const decls = this.parseGlobalVariable();
          globalInitBlocks.push(...decls);
        } else {
          this.advance();
        }
      } catch (e) {
        if (e instanceof ParserError) {
          this.synchronize();
        } else {
          throw e;
        }
      }
    }

    const setupCode = this.statementsToXml([...globalInitBlocks, ...setupBlocks]);

    const filteredVars = Array.from(this.variables).filter(
      (v) =>
        !ARDUINO_CONSTANTS.has(v) &&
        !this.servoPins.has(v) &&
        !this.lcdConfigs.has(v) &&
        !this.oledConfigs.has(v) &&
        !this.partObjects.has(v) &&
        !BOARD_PIN_NAMES.test(v),
    );

    return {
      variables: filteredVars,
      setupCode,
      loopCode,
      functions,
    };
  }

  private static readonly MODIFIERS = new Set([
    'const',
    'static',
    'volatile',
    'unsigned',
    'signed',
  ]);

  private skipModifiers(start: number): number {
    let temp = start;
    while (temp < this.tokens.length) {
      const tok = this.tokens[temp];
      if (tok && Parser.MODIFIERS.has(tok.value)) {
        temp++;
      } else {
        break;
      }
    }
    return temp;
  }

  private isVariableDeclaration(): boolean {
    let temp = this.skipModifiers(this.current);

    const typeToken = this.tokens[temp];
    if (!typeToken) return false;
    if (typeToken.type !== 'KEYWORD' && typeToken.type !== 'IDENTIFIER') return false;

    temp++;
    const nameToken = this.tokens[temp];
    if (!nameToken || nameToken.type !== 'IDENTIFIER') return false;

    temp++;
    const nextToken = this.tokens[temp];
    if (
      nextToken &&
      (nextToken.value === ';' || nextToken.value === '=' || nextToken.value === ',')
    ) {
      return true;
    }
    return false;
  }

  private isFunctionDeclaration(): boolean {
    let temp = this.skipModifiers(this.current);

    const typeToken = this.tokens[temp];
    if (!typeToken) return false;
    if (typeToken.type !== 'KEYWORD' && typeToken.type !== 'IDENTIFIER') return false;

    temp++;
    const nameToken = this.tokens[temp];
    if (!nameToken || nameToken.type !== 'IDENTIFIER') return false;

    temp++;
    const nextToken = this.tokens[temp];
    if (nextToken && nextToken.value === '(') {
      return true;
    }
    return false;
  }

  // ── Servo ────────────────────────────────────────────────────────────────

  /**
   * Finds the Servo objects and their pins before parsing, so `s.write()` in
   * loop() knows its pin even when `s.attach(9)` comes later in the file.
   * Pins come from `s.attach(PIN…)` or a helper call `servoWrite(s, PIN, …)`.
   */
  private scanServos(): void {
    const tk = this.tokens;
    for (let i = 0; i + 1 < tk.length; i++) {
      if (tk[i]!.value === 'Servo' && tk[i + 1]!.type === 'IDENTIFIER') {
        // Servo a, b;
        for (let j = i + 1; j < tk.length && tk[j]!.type === 'IDENTIFIER'; j += 2) {
          if (!this.servoPins.has(tk[j]!.value)) this.servoPins.set(tk[j]!.value, null);
          if (tk[j + 1]?.value !== ',') break;
        }
      }
    }
    if (!this.servoPins.size) return;
    // void servoWrite(Servo &servo, … — helpers can be defined after their use.
    // Only with the generated helper's parameters: a student's own
    // servoWrite(Servo &s, int angle) is kept as their function.
    const params = { write: 3, spin: 3, sweep: 5 };
    for (let i = 0; i + 4 < tk.length; i++) {
      const m = /^servo(Write|Sweep|Spin)\d*$/.exec(tk[i + 1]!.value);
      if (
        !m ||
        tk[i]!.value !== 'void' ||
        tk[i + 2]!.value !== '(' ||
        tk[i + 3]!.value !== 'Servo' ||
        tk[i + 4]!.value !== '&'
      )
        continue;
      let commas = 0;
      let j = i + 3;
      for (; j < tk.length && tk[j]!.value !== ')'; j++) if (tk[j]!.value === ',') commas++;
      const kind = m[1]!.toLowerCase() as 'write' | 'sweep' | 'spin';
      if (commas + 1 === params[kind]) this.servoHelpers.set(tk[i + 1]!.value, kind);
    }
    const pinToken = (t: Token | undefined) =>
      t && (t.type === 'NUMBER' || t.type === 'IDENTIFIER') ? t.value : null;
    for (let i = 0; i + 3 < tk.length; i++) {
      const name = tk[i]!.value;
      // s.attach(PIN
      if (
        this.servoPins.has(name) &&
        tk[i + 1]!.value === '.' &&
        tk[i + 2]!.value === 'attach' &&
        tk[i + 3]!.value === '('
      ) {
        const pin = pinToken(tk[i + 4]);
        if (pin && this.servoPins.get(name) == null) this.servoPins.set(name, pin);
      }
      // helper(s, PIN
      if (
        tk[i]!.type === 'IDENTIFIER' &&
        tk[i + 1]!.value === '(' &&
        this.servoPins.has(tk[i + 2]!.value) &&
        tk[i + 3]!.value === ','
      ) {
        const pin = pinToken(tk[i + 4]);
        const obj = tk[i + 2]!.value;
        if (pin && tk[i + 5]?.value === ',' && this.servoPins.get(obj) == null)
          this.servoPins.set(obj, pin);
      }
    }
  }

  /** The pin a Servo object is on: from scanServos, else its name (servo_9). */
  private servoPin(obj: string): string | null {
    return (
      this.pinName(this.servoPins.get(obj) ?? null) ??
      this.pinName(/^servo_([AD]?\d+)$/.exec(obj)?.[1] ?? null)
    );
  }

  /** A pin the block's dropdown can hold (9, A0, D1, or a constant set to one), else null. */
  private pinName(value: string | null): string | null {
    if (value === null) return null;
    const pin = this.variableValues.get(value) ?? value;
    return PIN_NAME.test(pin) ? pin : null;
  }

  /** `void servoWrite(Servo &servo, …) {` — a helper the servo blocks generate. */
  private isServoHelperDefinition(): boolean {
    const t = this.tokens[this.current];
    const name = this.tokens[this.current + 1];
    return t?.value === 'void' && !!name && this.servoHelpers.has(name.value);
  }

  /** ESP32-CAM block helper functions emitted by arduino-generator.ts. */
  private isCamHelperDefinition(): boolean {
    const t = this.tokens[this.current];
    const name = this.tokens[this.current + 1];
    return (
      (t?.value === 'void' || t?.value === 'int' || t?.value === 'String') &&
      !!name &&
      ['camInit', 'camCaptureBytes', 'camFlash', 'irButton', ...CLOCK_SD_HELPERS].includes(
        name.value,
      )
    );
  }

  private skipFunction(): void {
    while (!this.check('EOF') && !this.check('PUNCTUATION', '{')) {
      // A prototype (no body) ends at its semicolon.
      if (this.advance().value === ';') return;
    }
    let depth = 0;
    while (!this.check('EOF')) {
      const t = this.advance();
      if (t.value === '{') depth++;
      else if (t.value === '}' && --depth === 0) return;
    }
  }

  private servoBlock(kind: string, pin: string, values: Record<string, string>): string {
    const num = (v: number) => `<block type="math_number"><field name="NUM">${v}</field></block>`;
    const defaults: Record<string, number> = { ANGLE: 90, FROM: 0, TO: 180, SECONDS: 1, SPEED: 0 };
    const inputs = Object.entries(values)
      .map(([k, v]) => `<value name="${k}">${v || num(defaults[k] ?? 0)}</value>`)
      .join('');
    return `<block type="arduino_servo_${kind}"><field name="PIN">${escapeXml(pin)}</field>${inputs}</block>`;
  }

  // ── LCD ──────────────────────────────────────────────────────────────────

  private scanLcds(): void {
    const tk = this.tokens;
    for (let i = 0; i + 2 < tk.length; i++) {
      const typeVal = tk[i]!.value;
      if (typeVal !== 'LiquidCrystal_I2C' && typeVal !== 'LiquidCrystal') continue;
      const nameTok = tk[i + 1];
      if (!nameTok || nameTok.type !== 'IDENTIFIER') continue;
      if (tk[i + 2]?.value !== '(') continue;
      const args: string[] = [];
      let j = i + 3;
      while (j < tk.length && tk[j]!.value !== ')' && tk[j]!.value !== ';') {
        if (tk[j]!.value !== ',') args.push(tk[j]!.value);
        j++;
      }
      let addr = '0x27';
      let size = '16x2';
      if (typeVal === 'LiquidCrystal_I2C') {
        if (args[0] && /^0x3f$/i.test(args[0])) addr = '0x3F';
        if (args[1] === '20' || args[2] === '4') size = '20x4';
      }
      this.lcdConfigs.set(nameTok.value, { addr, size });
    }
  }

  private scanOleds(): void {
    const tk = this.tokens;
    for (let i = 0; i + 2 < tk.length; i++) {
      if (tk[i]!.value !== 'Adafruit_SSD1306') continue;
      const nameTok = tk[i + 1];
      if (!nameTok || nameTok.type !== 'IDENTIFIER') continue;
      if (tk[i + 2]?.value !== '(') continue;
      const args: string[] = [];
      let j = i + 3;
      while (j < tk.length && tk[j]!.value !== ')' && tk[j]!.value !== ';') {
        if (tk[j]!.value !== ',') args.push(tk[j]!.value);
        j++;
      }
      const size = args[1] === '32' ? '128x32' : '128x64';
      this.oledConfigs.set(nameTok.value, { size });
    }
  }

  /** `DHT dht(2, DHT11);` and `Adafruit_NeoPixel strip(16, 6, NEO_GRB + NEO_KHZ800);` */
  private scanParts(): void {
    const tk = this.tokens;
    for (let i = 0; i + 2 < tk.length; i++) {
      const type = tk[i]!.value;
      const isClock = type === 'RTC_DS1307' || type === 'RTC_DS3231';
      if (!isClock && type !== 'DHT' && type !== 'Adafruit_NeoPixel') continue;
      const name = tk[i + 1]!;
      if (name.type !== 'IDENTIFIER') continue;
      if (isClock) {
        if (tk[i + 2]!.value === ';') this.partObjects.set(name.value, { type, args: [] });
        continue;
      }
      let j = i + 2;
      // The older way: Adafruit_NeoPixel strip = Adafruit_NeoPixel(16, 6, …);
      if (tk[j]?.value === '=' && tk[j + 1]?.value === type) j += 2;
      if (tk[j]?.value !== '(') continue;
      const args = [''];
      for (j++; j < tk.length && tk[j]!.value !== ')' && tk[j]!.value !== ';'; j++) {
        if (tk[j]!.value === ',') args.push('');
        else args[args.length - 1] += tk[j]!.value;
      }
      // Lights with another colour order have no block.
      const usual = [undefined, 'NEO_GRB+NEO_KHZ800', 'NEO_KHZ800+NEO_GRB', 'NEO_GRB'];
      if (type === 'Adafruit_NeoPixel' && !usual.includes(args[2])) continue;
      this.partObjects.set(name.value, { type, args });
    }
  }

  private isPartDeclaration(): boolean {
    const name = this.tokens[this.current + 1]?.value;
    const part = name === undefined ? undefined : this.partObjects.get(name);
    return part !== undefined && part.type === this.peek().value;
  }

  private scanFunctions(): void {
    const tk = this.tokens;
    let depth = 0;
    for (let i = 0; i + 2 < tk.length; i++) {
      if (tk[i + 1]!.value === '=' && tk[i + 2]!.value === 'irButton') {
        this.irVariables.add(tk[i]!.value);
      }
      if (tk[i]!.value === '{') depth++;
      else if (tk[i]!.value === '}') depth--;
      else if (
        depth === 0 &&
        (tk[i]!.type === 'KEYWORD' || tk[i]!.type === 'IDENTIFIER') &&
        tk[i + 1]!.type === 'IDENTIFIER' &&
        tk[i + 2]!.value === '('
      ) {
        this.ownFunctions.add(tk[i + 1]!.value);
      }
    }
  }

  /** The C++ of some tokens, for a block that keeps it as typed. */
  private textOf(from: number, to: number): string {
    let out = '';
    let before: Token | undefined;
    for (const t of this.tokens.slice(from, to)) {
      const text =
        t.type === 'STRING' ? `"${t.value}"` : t.type === 'CHAR' ? `'${t.value}'` : t.value;
      const isWord = (x: Token | undefined) =>
        x !== undefined && !['PUNCTUATION', 'OPERATOR'].includes(x.type);
      const isOperator = (x: Token | undefined) =>
        x?.type === 'OPERATOR' && !['!', '::', '~'].includes(x.value);
      const space =
        before !== undefined &&
        ((isWord(before) && isWord(t)) ||
          isOperator(before) ||
          isOperator(t) ||
          before.value === ',');
      out += (space ? ' ' : '') + text;
      before = t;
    }
    return out;
  }

  private isLcdDeclaration(): boolean {
    const t = this.tokens[this.current];
    const name = this.tokens[this.current + 1];
    const open = this.tokens[this.current + 2];
    if (!t || !name || !open) return false;
    return (
      (t.value === 'LiquidCrystal_I2C' ||
        t.value === 'LiquidCrystal' ||
        t.value === 'Adafruit_SSD1306') &&
      name.type === 'IDENTIFIER' &&
      open.value === '('
    );
  }

  private skipLcdDeclaration(): void {
    while (!this.check('EOF') && !this.check('PUNCTUATION', ';')) {
      this.advance();
    }
    this.consume('PUNCTUATION', ';');
  }

  private parseGlobalVariable(): BlockXml[] {
    if (this.check('IDENTIFIER', 'Servo')) {
      // Servo s;  — the servo blocks declare their own; no variable block.
      this.advance();
      while (!this.check('EOF') && !this.check('PUNCTUATION', ';')) this.advance();
      this.consume('PUNCTUATION', ';');
      return [];
    }
    while (
      this.check('KEYWORD', 'const') ||
      this.check('KEYWORD', 'static') ||
      this.check('KEYWORD', 'volatile') ||
      this.check('KEYWORD', 'unsigned') ||
      this.check('KEYWORD', 'signed')
    ) {
      this.advance();
    }

    const typeToken = this.advance(); // type
    const decls: BlockXml[] = [];

    while (true) {
      const nameToken = this.consume('IDENTIFIER', undefined, 'Expected variable name');
      if (this.check('PUNCTUATION', '[')) {
        this.advance();
        if (this.check('NUMBER')) this.advance();
        this.consume('PUNCTUATION', ']');
      }
      if (!ARDUINO_CONSTANTS.has(nameToken.value)) {
        this.variables.add(nameToken.value);
      }
      this.variableTypes.set(nameToken.value, typeToken.value);

      if (this.check('OPERATOR', '=')) {
        this.advance();
        const valXml = this.parseExpression(true);
        const literalVal = this.getLiteralValue(valXml);
        if (literalVal !== null) {
          this.variableValues.set(nameToken.value, literalVal);
        }
        decls.push({
          type: 'variables_set',
          mutation: '<mutation is_global_init="true"></mutation>',
          fields: { VAR: nameToken.value },
          values: { VALUE: valXml },
        });
      }

      if (this.check('PUNCTUATION', ',')) {
        this.advance();
      } else {
        break;
      }
    }
    this.consume('PUNCTUATION', ';', 'Expected semicolon after variable declaration');
    return decls;
  }

  private parseFunction(): { name: string; body: string; xml: string; rawBlocks: BlockXml[] } {
    const startToken = this.peek();
    while (
      this.check('KEYWORD', 'const') ||
      this.check('KEYWORD', 'static') ||
      this.check('KEYWORD', 'volatile') ||
      this.check('KEYWORD', 'unsigned') ||
      this.check('KEYWORD', 'signed')
    ) {
      this.advance();
    }
    const typeToken = this.advance();
    const nameToken = this.consume('IDENTIFIER', undefined, 'Expected function name');
    this.consume('PUNCTUATION', '(');

    const args: string[] = [];
    while (!this.check('PUNCTUATION', ')')) {
      const argType = this.advance(); // arg type
      const argName = this.consume('IDENTIFIER', undefined, 'Expected argument name');
      args.push(argName.value);
      this.variables.add(argName.value);
      this.variableTypes.set(argName.value, argType.value);
      if (this.check('PUNCTUATION', ',')) this.advance();
    }
    this.consume('PUNCTUATION', ')');

    this.consume('PUNCTUATION', '{');
    const bodyBlocks = this.parseStatements();
    this.consume('PUNCTUATION', '}');

    const bodyXml = this.statementsToXml(bodyBlocks);
    this.definedFunctions.add(nameToken.value);

    let xml = '';
    const isNoReturn = typeToken.value === 'void';
    if (nameToken.value !== 'setup' && nameToken.value !== 'loop') {
      const type = isNoReturn ? 'procedures_defnoreturn' : 'procedures_defreturn';
      const commentText = this.getCommentsAbove(startToken.line);
      const commentXml = commentText
        ? `<comment pinned="false" h="80" w="160">${escapeXml(commentText)}</comment>`
        : '';
      xml = `<block type="${type}">
        <field name="NAME">${escapeXml(nameToken.value)}</field>
        ${commentXml}
        <mutation>
          ${args.map((arg) => `<arg name="${escapeXml(arg)}"></arg>`).join('')}
        </mutation>
        <statement name="STACK">
          ${bodyXml}
        </statement>
      </block>`;
    }

    return {
      name: nameToken.value,
      body: bodyXml,
      rawBlocks: bodyBlocks,
      xml,
    };
  }

  private parseStatements(): BlockXml[] {
    const blocks: BlockXml[] = [];
    while (!this.check('PUNCTUATION', '}') && !this.check('EOF')) {
      const stmt = this.parseStatement();
      if (stmt) {
        if (Array.isArray(stmt)) {
          blocks.push(...stmt);
        } else {
          blocks.push(stmt);
        }
      }
    }
    return blocks;
  }

  private parseStatement(): BlockXml | BlockXml[] | null {
    const t = this.peek();
    const commentText = this.getCommentsAbove(t.line);
    try {
      const stmt = this.parseStatementInternal();
      if (stmt && commentText) {
        if (Array.isArray(stmt)) {
          if (stmt[0]) stmt[0].comment = commentText;
        } else {
          stmt.comment = commentText;
        }
      }
      return stmt;
    } catch (e) {
      if (e instanceof ParserError) {
        this.synchronize();
        return null;
      }
      throw e;
    }
  }

  private synchronize(): void {
    if (this.check('EOF')) return;
    this.advance(); // consume offending token
    while (!this.check('EOF')) {
      if (this.check('PUNCTUATION', ';')) {
        this.advance();
        return;
      }
      if (this.check('PUNCTUATION', '}')) {
        return;
      }
      const nextToken = this.peek();
      if (
        nextToken.type === 'KEYWORD' &&
        [
          'if',
          'while',
          'for',
          'return',
          'const',
          'void',
          'int',
          'float',
          'double',
          'char',
          'String',
          'bool',
        ].includes(nextToken.value)
      ) {
        return;
      }
      this.advance();
    }
  }

  private parseStatementInternal(): BlockXml | BlockXml[] | null {
    const t = this.peek();

    if (t.type === 'PUNCTUATION' && t.value === ';') {
      this.advance();
      return null;
    }

    if (t.type === 'KEYWORD' && t.value === 'if') {
      return this.parseIfStatement();
    }

    if (t.type === 'KEYWORD' && t.value === 'while') {
      return this.parseWhileStatement();
    }

    if (t.type === 'KEYWORD' && t.value === 'for') {
      return this.parseForStatement();
    }

    if (
      (t.type === 'KEYWORD' &&
        ['const', 'int', 'float', 'double', 'char', 'String', 'bool'].includes(t.value)) ||
      this.isVariableDeclaration()
    ) {
      return this.parseLocalVariable();
    }

    if (t.type === 'KEYWORD' && t.value === 'return') {
      this.advance();
      let valueXml = '';
      if (!this.check('PUNCTUATION', ';')) {
        valueXml = this.parseExpression();
      }
      this.consume('PUNCTUATION', ';');
      return {
        type: 'procedures_return',
        fields: {},
        values: valueXml ? { VALUE: valueXml } : {},
      };
    }

    if (t.type === 'KEYWORD' && (t.value === 'break' || t.value === 'continue')) {
      this.advance();
      this.consume('PUNCTUATION', ';');
      return {
        type: 'controls_flow_statements',
        fields: { FLOW: t.value.toUpperCase() },
      };
    }

    const expr = this.parseExpressionStatement();
    this.consume('PUNCTUATION', ';', 'Expected semicolon after statement');
    return expr;
  }

  private parseIfStatement(): BlockXml {
    this.consume('KEYWORD', 'if');
    this.consume('PUNCTUATION', '(');
    const condXml = this.parseExpression();
    this.consume('PUNCTUATION', ')');

    this.consume('PUNCTUATION', '{');
    const thenBlocks = this.parseStatements();
    this.consume('PUNCTUATION', '}');

    const elseIfs: { cond: string; body: string }[] = [];
    let elseBody = '';

    while (this.check('KEYWORD', 'else')) {
      this.advance();
      if (this.check('KEYWORD', 'if')) {
        this.advance();
        this.consume('PUNCTUATION', '(');
        const elseIfCond = this.parseExpression();
        this.consume('PUNCTUATION', ')');

        this.consume('PUNCTUATION', '{');
        const elseIfBlocks = this.parseStatements();
        this.consume('PUNCTUATION', '}');

        elseIfs.push({ cond: elseIfCond, body: this.statementsToXml(elseIfBlocks) });
      } else {
        this.consume('PUNCTUATION', '{');
        const elseBlocks = this.parseStatements();
        this.consume('PUNCTUATION', '}');
        elseBody = this.statementsToXml(elseBlocks);
        break;
      }
    }

    const values: Record<string, string> = { IF0: condXml };
    const statements: Record<string, string> = { DO0: this.statementsToXml(thenBlocks) };

    let mutation = '';
    if (elseIfs.length > 0 || elseBody) {
      mutation = `<mutation elseif="${elseIfs.length}" else="${elseBody ? 1 : 0}"></mutation>`;
    }

    for (let i = 0; i < elseIfs.length; i++) {
      const item = elseIfs[i];
      if (item) {
        values[`IF${i + 1}`] = item.cond;
        statements[`DO${i + 1}`] = item.body;
      }
    }
    if (elseBody) {
      statements['ELSE'] = elseBody;
    }

    return {
      type: 'controls_if',
      mutation,
      fields: {},
      values,
      statements,
    };
  }

  private parseWhileStatement(): BlockXml {
    this.consume('KEYWORD', 'while');
    this.consume('PUNCTUATION', '(');
    const condXml = this.parseExpression();
    this.consume('PUNCTUATION', ')');

    this.consume('PUNCTUATION', '{');
    const bodyBlocks = this.parseStatements();
    this.consume('PUNCTUATION', '}');

    return {
      type: 'controls_whileUntil',
      fields: { MODE: 'WHILE' },
      values: { BOOL: condXml },
      statements: { DO: this.statementsToXml(bodyBlocks) },
    };
  }

  private parseForStatement(): BlockXml {
    this.consume('KEYWORD', 'for');
    this.consume('PUNCTUATION', '(');

    // Check for empty loop for(;;)
    if (this.check('PUNCTUATION', ';')) {
      this.advance(); // consume ';'
      this.consume('PUNCTUATION', ';'); // consume ';'
      this.consume('PUNCTUATION', ')'); // consume ')'
      this.consume('PUNCTUATION', '{');
      const bodyBlocks = this.parseStatements();
      this.consume('PUNCTUATION', '}');
      return {
        type: 'controls_whileUntil',
        fields: { MODE: 'WHILE' },
        values: {
          BOOL: `<block type="logic_boolean"><field name="BOOL">TRUE</field></block>`,
        },
        statements: { DO: this.statementsToXml(bodyBlocks) },
      };
    }

    if (this.check('KEYWORD')) this.advance();
    const varToken = this.consume(
      'IDENTIFIER',
      undefined,
      'Expected variable in for-loop initialization',
    );
    const varName = varToken.value;
    this.variables.add(varName);

    this.consume('OPERATOR', '=');
    const fromXml = this.parseExpression(true);
    this.consume('PUNCTUATION', ';');

    let toXml = `<block type="math_number"><field name="NUM">10</field></block>`;
    if (!this.check('PUNCTUATION', ';')) {
      this.consume('IDENTIFIER', varName, `Expected loop variable '${varName}' in condition`);
      this.consume('OPERATOR', undefined, 'Expected comparison operator in loop condition');
      toXml = this.parseExpression(true);
    }
    this.consume('PUNCTUATION', ';');

    let byXml = `<block type="math_number"><field name="NUM">1</field></block>`;
    if (!this.check('PUNCTUATION', ')')) {
      this.consume('IDENTIFIER', varName, `Expected loop variable '${varName}' in step`);
      if (this.check('OPERATOR', '++')) {
        this.advance();
      } else if (this.check('OPERATOR', '--')) {
        this.advance();
        byXml = `<block type="math_number"><field name="NUM">-1</field></block>`;
      } else if (this.check('OPERATOR', '+=')) {
        this.advance();
        byXml = this.parseExpression(true);
      } else if (this.check('OPERATOR', '-=')) {
        this.advance();
        const stepVal = this.parseExpression(true);
        byXml = `<block type="math_arithmetic">
          <field name="OP">MINUS</field>
          <value name="A"><block type="math_number"><field name="NUM">0</field></block></value>
          <value name="B">${stepVal}</value>
        </block>`;
      } else if (this.check('OPERATOR', '=')) {
        this.advance();
        this.consume('IDENTIFIER', varName);
        const stepOp = this.consume('OPERATOR');
        const stepVal = this.parseExpression(true);
        if (stepOp.value === '+') {
          byXml = stepVal;
        } else {
          byXml = `<block type="math_arithmetic">
            <field name="OP">MINUS</field>
            <value name="A"><block type="math_number"><field name="NUM">0</field></block></value>
            <value name="B">${stepVal}</value>
          </block>`;
        }
      }
    }
    this.consume('PUNCTUATION', ')');

    this.consume('PUNCTUATION', '{');
    const bodyBlocks = this.parseStatements();
    this.consume('PUNCTUATION', '}');

    return {
      type: 'controls_for',
      fields: { VAR: varName },
      values: {
        FROM: fromXml,
        TO: toXml,
        BY: byXml,
      },
      statements: { DO: this.statementsToXml(bodyBlocks) },
    };
  }

  private parseLocalVariable(): BlockXml[] {
    if (this.check('KEYWORD', 'const')) this.advance();
    const typeToken = this.advance(); // type
    const decls: BlockXml[] = [];

    while (true) {
      const nameToken = this.consume('IDENTIFIER', undefined, 'Expected variable name');
      if (this.check('PUNCTUATION', '[')) {
        this.advance();
        if (this.check('NUMBER')) this.advance();
        this.consume('PUNCTUATION', ']');
      }
      this.variables.add(nameToken.value);
      this.variableTypes.set(nameToken.value, typeToken.value);

      let valXml = `<block type="math_number"><field name="NUM">0</field></block>`;
      if (this.check('OPERATOR', '=')) {
        this.advance();
        valXml = this.parseExpression(true);
        const literalVal = this.getLiteralValue(valXml);
        if (literalVal !== null) {
          this.variableValues.set(nameToken.value, literalVal);
        }
      }

      decls.push({
        type: 'variables_set',
        fields: { VAR: nameToken.value },
        values: { VALUE: valXml },
      });

      if (this.check('PUNCTUATION', ',')) {
        this.advance();
      } else {
        break;
      }
    }
    this.consume('PUNCTUATION', ';');

    return decls;
  }

  private parseExpressionStatement(): BlockXml | null {
    const leftToken = this.peek();

    if (leftToken.type === 'IDENTIFIER') {
      const name = leftToken.value;
      const nextToken = this.tokens[this.current + 1];
      if (nextToken && nextToken.type === 'OPERATOR') {
        if (nextToken.value === '++') {
          this.advance();
          this.advance();
          this.variables.add(name);
          return {
            type: 'math_change',
            fields: { VAR: name },
            values: { DELTA: `<block type="math_number"><field name="NUM">1</field></block>` },
          };
        }
        if (nextToken.value === '--') {
          this.advance();
          this.advance();
          this.variables.add(name);
          return {
            type: 'math_change',
            fields: { VAR: name },
            values: { DELTA: `<block type="math_number"><field name="NUM">-1</field></block>` },
          };
        }
        if (nextToken.value === '+=') {
          this.advance();
          this.advance();
          this.variables.add(name);
          const deltaXml = this.parseExpression();
          return {
            type: 'math_change',
            fields: { VAR: name },
            values: { DELTA: deltaXml },
          };
        }
        if (nextToken.value === '=') {
          this.advance();
          this.advance();
          this.variables.add(name);
          const valXml = this.parseExpression();
          return {
            type: 'variables_set',
            fields: { VAR: name },
            values: { VALUE: valXml },
          };
        }
      }
    }

    const exprXml = this.parseExpression(false);
    // s.attach(9) makes no block: the servo blocks attach by themselves.
    if (!exprXml) return null;
    return {
      type: 'raw_expr',
      rawXml: exprXml,
    };
  }

  private parseExpression(inExpression = true): string {
    this.expressionDepth++;
    if (this.expressionDepth > 200) {
      throw new ParserError(
        'Maximum expression nesting depth exceeded',
        this.peek().line,
        this.peek().col,
      );
    }
    const xml = this.parseLogicalOr(inExpression);
    this.expressionDepth--;
    return xml;
  }

  private parseLogicalOr(inExpression = false): string {
    let xml = this.parseLogicalAnd(inExpression);
    while (this.check('OPERATOR', '||')) {
      this.advance();
      const rightXml = this.parseLogicalAnd(inExpression);
      xml = `<block type="logic_operation">
        <field name="OP">OR</field>
        <value name="A">${xml}</value>
        <value name="B">${rightXml}</value>
      </block>`;
    }
    return xml;
  }

  private parseLogicalAnd(inExpression = false): string {
    let xml = this.parseEquality(inExpression);
    while (this.check('OPERATOR', '&&')) {
      this.advance();
      const rightXml = this.parseEquality(inExpression);
      xml = `<block type="logic_operation">
        <field name="OP">AND</field>
        <value name="A">${xml}</value>
        <value name="B">${rightXml}</value>
      </block>`;
    }
    return xml;
  }

  private parseEquality(inExpression = false): string {
    let xml = this.parseComparison(inExpression);
    while (this.check('OPERATOR', '==') || this.check('OPERATOR', '!=')) {
      const op = this.advance().value;
      const rightXml = this.irKey(xml, this.parseComparison(inExpression));
      const blockOp = op === '==' ? 'EQ' : 'NEQ';
      xml = `<block type="logic_compare">
        <field name="OP">${blockOp}</field>
        <value name="A">${xml}</value>
        <value name="B">${rightXml}</value>
      </block>`;
    }
    return xml;
  }

  /** Comparing with a remote's button: show its name instead of a bare number. */
  private irKey(left: string, right: string): string {
    const code = /^<block type="math_number"><field name="NUM">(\d+)<\/field><\/block>$/.exec(
      right,
    );
    if (!code || !IR_CODES.has(code[1]!)) return right;
    const name = /^<block type="variables_get">\s*<field name="VAR"[^>]*>([^<]+)</.exec(left)?.[1];
    if (!left.includes('arduino_ir_button') && !(name && this.irVariables.has(name))) return right;
    return `<block type="arduino_ir_key"><field name="KEY">${code[1]}</field></block>`;
  }

  private parseComparison(inExpression = false): string {
    let xml = this.parseAdditive(inExpression);
    while (
      this.check('OPERATOR', '<') ||
      this.check('OPERATOR', '<=') ||
      this.check('OPERATOR', '>') ||
      this.check('OPERATOR', '>=')
    ) {
      const op = this.advance().value;
      const rightXml = this.parseAdditive(inExpression);
      const OPS: Record<string, string> = {
        '<': 'LT',
        '<=': 'LTE',
        '>': 'GT',
        '>=': 'GTE',
      };
      xml = `<block type="logic_compare">
        <field name="OP">${OPS[op]}</field>
        <value name="A">${xml}</value>
        <value name="B">${rightXml}</value>
      </block>`;
    }
    return xml;
  }

  private parseAdditive(inExpression = false): string {
    let xml = this.parseMultiplicative(inExpression);
    while (this.check('OPERATOR', '+') || this.check('OPERATOR', '-')) {
      const op = this.advance().value;
      const rightXml = this.parseMultiplicative(inExpression);
      const blockOp = op === '+' ? 'ADD' : 'MINUS';
      xml = `<block type="math_arithmetic">
        <field name="OP">${blockOp}</field>
        <value name="A">${xml}</value>
        <value name="B">${rightXml}</value>
      </block>`;
    }
    return xml;
  }

  private parseMultiplicative(inExpression = false): string {
    let xml = this.parseUnary(inExpression);
    while (
      this.check('OPERATOR', '*') ||
      this.check('OPERATOR', '/') ||
      this.check('OPERATOR', '%')
    ) {
      const op = this.advance().value;
      const rightXml = this.parseUnary(inExpression);
      if (op === '%') {
        xml = `<block type="math_modulo">
          <value name="DIVIDEND">${xml}</value>
          <value name="DIVISOR">${rightXml}</value>
        </block>`;
      } else {
        const blockOp = op === '*' ? 'MULTIPLY' : 'DIVIDE';
        xml = `<block type="math_arithmetic">
          <field name="OP">${blockOp}</field>
          <value name="A">${xml}</value>
          <value name="B">${rightXml}</value>
        </block>`;
      }
    }
    return xml;
  }

  private parseUnary(inExpression = false): string {
    if (this.check('OPERATOR', '!')) {
      this.advance();
      const exprXml = this.parseUnary(inExpression);
      return `<block type="logic_negate">
        <value name="BOOL">${exprXml}</value>
      </block>`;
    }
    if (this.check('OPERATOR', '-')) {
      this.advance();
      const exprXml = this.parseUnary(inExpression);
      if (exprXml.includes('type="math_number"')) {
        return exprXml.replace(/<field name="NUM">/, '<field name="NUM">-');
      }
      return `<block type="math_arithmetic">
        <field name="OP">MINUS</field>
        <value name="A"><block type="math_number"><field name="NUM">0</field></block></value>
        <value name="B">${exprXml}</value>
      </block>`;
    }
    return this.parsePrimary(inExpression);
  }

  private parseInitializerList(): string {
    this.consume('PUNCTUATION', '{');
    const items: string[] = [];
    while (!this.check('PUNCTUATION', '}')) {
      items.push(this.parseExpression(true));
      if (this.check('PUNCTUATION', ',')) this.advance();
    }
    this.consume('PUNCTUATION', '}');
    return `<block type="lists_create_with">
      <mutation items="${items.length}"></mutation>
      ${items.map((item, idx) => `<value name="ADD${idx}">${item}</value>`).join('')}
    </block>`;
  }

  private parsePrimary(inExpression = false): string {
    const t = this.peek();

    if (t.type === 'NUMBER') {
      this.advance();
      const val = t.value.replace(/[uUlL]+$/, '');
      return `<block type="math_number"><field name="NUM">${escapeXml(val)}</field></block>`;
    }

    if (t.type === 'STRING') {
      this.advance();
      return `<block type="text"><field name="TEXT">${escapeXml(t.value)}</field></block>`;
    }

    if (t.type === 'CHAR') {
      this.advance();
      // Emit ASCII code so comparisons with Serial.read() (returns int) work
      // after convert-to-blocks. Escape sequences map to their C values.
      const escapeMap: Record<string, number> = {
        '\\n': 10,
        '\\r': 13,
        '\\t': 9,
        '\\0': 0,
        "\\'": 39,
        '\\\\': 92,
      };
      const codePoint =
        escapeMap[t.value] ??
        (t.value.length === 1 ? t.value.charCodeAt(0) : t.value.charCodeAt(0));
      return `<block type="math_number"><field name="NUM">${codePoint}</field></block>`;
    }

    if (t.type === 'KEYWORD' && (t.value === 'true' || t.value === 'false')) {
      this.advance();
      return `<block type="logic_boolean"><field name="BOOL">${escapeXml(t.value.toUpperCase())}</field></block>`;
    }

    if (t.type === 'KEYWORD' && t.value === 'String') {
      this.advance();
      if (this.check('PUNCTUATION', '(')) {
        this.advance();
        const innerXml = this.parseExpression(true);
        this.consume('PUNCTUATION', ')');
        return innerXml;
      }
      return `<block type="text"><field name="TEXT"></field></block>`;
    }

    if (t.type === 'PUNCTUATION' && t.value === '{') {
      return this.parseInitializerList();
    }

    if (t.type === 'IDENTIFIER') {
      let name = t.value;
      this.advance();

      const clock = this.clockRead(name);
      if (clock !== null) return clock;

      if (this.check('OPERATOR', '::')) {
        this.advance();
        const member = this.consume('IDENTIFIER', undefined, 'Expected a name after ::').value;
        if (this.check('PUNCTUATION', '(')) return this.parseMethodCall(name, member, inExpression);
        name = `${name}::${member}`;
      }

      if (this.check('PUNCTUATION', '.')) {
        this.advance(); // consume '.'
        const memberToken = this.consume('IDENTIFIER', undefined, 'Expected member name after dot');
        const memberName = memberToken.value;

        if (this.check('PUNCTUATION', '(')) {
          return this.parseMethodCall(name, memberName, inExpression);
        }

        name = `${name}.${memberName}`;
      }

      if (this.check('PUNCTUATION', '(')) {
        return this.parseFunctionCall(name, inExpression);
      }

      if (!ARDUINO_CONSTANTS.has(name)) {
        this.variables.add(name);
      }
      return `<block type="variables_get"><field name="VAR">${escapeXml(name)}</field></block>`;
    }

    if (t.type === 'PUNCTUATION' && t.value === '(') {
      this.advance();
      const exprXml = this.parseExpression(inExpression);
      this.consume('PUNCTUATION', ')');
      return exprXml;
    }

    throw new ParserError(`Unexpected token '${t.value}' in expression`, t.line, t.col);
  }

  private parseFunctionCall(name: string, inExpression = false): string {
    const start = this.current - 1;
    this.consume('PUNCTUATION', '(');
    const args: string[] = [];
    while (!this.check('PUNCTUATION', ')')) {
      args.push(this.parseExpression(true));
      if (this.check('PUNCTUATION', ',')) this.advance();
    }
    this.consume('PUNCTUATION', ')');

    const servoKind = this.servoHelpers.get(name);
    const servoObj = this.getLiteralValue(args[0]);
    const arity = servoKind === 'sweep' ? 5 : 3;
    if (
      servoKind &&
      servoObj &&
      this.servoPins.has(servoObj) &&
      args.length === arity &&
      !inExpression
    ) {
      const pin = this.pinName(this.getLiteralValue(args[1])) ?? this.servoPin(servoObj);
      if (pin) {
        if (servoKind === 'write') return this.servoBlock('write', pin, { ANGLE: args[2] ?? '' });
        if (servoKind === 'spin') return this.servoBlock('spin', pin, { SPEED: args[2] ?? '' });
        return this.servoBlock('sweep', pin, {
          FROM: args[2] ?? '',
          TO: args[3] ?? '',
          SECONDS: args[4] ?? '',
        });
      }
    }

    if (name === 'pinMode') {
      const pinVal = this.getLiteralValue(args[0]) || '13';
      const modeVal = this.getLiteralValue(args[1]) || 'OUTPUT';
      return `<block type="arduino_pin_mode">
        <field name="PIN">${escapeXml(pinVal)}</field>
        <field name="MODE">${escapeXml(modeVal)}</field>
      </block>`;
    }

    if (name === 'digitalWrite') {
      const pinVal = this.getLiteralValue(args[0]) || '13';
      const modeVal = this.getLiteralValue(args[1]) || 'HIGH';
      return `<block type="arduino_digital_write">
        <field name="PIN">${escapeXml(pinVal)}</field>
        <field name="VALUE">${escapeXml(modeVal)}</field>
      </block>`;
    }

    if (name === 'digitalRead') {
      const pinVal = this.getLiteralValue(args[0]) || '13';
      return `<block type="arduino_digital_read">
        <field name="PIN">${escapeXml(pinVal)}</field>
      </block>`;
    }

    if (name === 'analogRead') {
      const pinVal = this.getLiteralValue(args[0]) || 'A0';
      return `<block type="arduino_analog_read">
        <field name="PIN">${escapeXml(pinVal)}</field>
      </block>`;
    }

    if (name === 'analogWrite') {
      const pinVal = this.getLiteralValue(args[0]) || '3';
      const valXml = args[1] || `<block type="math_number"><field name="NUM">0</field></block>`;
      return `<block type="arduino_analog_write">
        <field name="PIN">${escapeXml(pinVal)}</field>
        <value name="VALUE">${valXml}</value>
      </block>`;
    }

    if (name === 'delay') {
      const valXml = args[0] || `<block type="math_number"><field name="NUM">0</field></block>`;
      let unit = 'milli';
      let cleanValXml = valXml;

      if (valXml.includes('OP">MULTIPLY') && valXml.includes('NUM">1000')) {
        unit = 'sec';
        const match = valXml.match(/<value name="A">([\s\S]+?)<\/value>/);
        if (match) {
          cleanValXml = match[1] ?? '';
        }
      }

      return `<block type="arduino_delay">
        <field name="TIME_UNIT">${escapeXml(unit)}</field>
        <value name="DELAY_TIME">${cleanValXml}</value>
      </block>`;
    }

    if (name === 'delayMicroseconds') {
      const valXml = args[0] || `<block type="math_number"><field name="NUM">0</field></block>`;
      return `<block type="arduino_delay">
        <field name="TIME_UNIT">micro</field>
        <value name="DELAY_TIME">${valXml}</value>
      </block>`;
    }

    if (name === 'millis') {
      return `<block type="arduino_millis"></block>`;
    }

    if (name === 'pulseIn') {
      const pinXml = args[0] || `<block type="math_number"><field name="NUM">0</field></block>`;
      const stateName = args[1]?.match(/<field name="VAR">(HIGH|LOW)<\/field>/)?.[1] ?? 'HIGH';
      return `<block type="arduino_pulse_in">
        <field name="STATE">${stateName}</field>
        <value name="PIN">${pinXml}</value>
      </block>`;
    }

    if (name === 'camInit') {
      const sizeMatch = args[0]?.match(/<field name="VAR">(FRAMESIZE_[A-Z0-9_]+)<\/field>/);
      const validSizes = new Set([
        'FRAMESIZE_QVGA',
        'FRAMESIZE_VGA',
        'FRAMESIZE_SVGA',
        'FRAMESIZE_HD',
      ]);
      const size = sizeMatch && validSizes.has(sizeMatch[1]!) ? sizeMatch[1]! : 'FRAMESIZE_QVGA';
      const quality = Math.max(4, Math.min(63, Number(this.getLiteralValue(args[1]) || 12) || 12));
      return `<block type="arduino_cam_init">
        <field name="SIZE">${size}</field>
        <field name="QUALITY">${quality}</field>
      </block>`;
    }

    if (name === 'camCaptureBytes') {
      return `<block type="arduino_cam_capture"></block>`;
    }

    if (name === 'camFlash') {
      const varState = args[0]?.match(/<field name="VAR">(HIGH|LOW)<\/field>/)?.[1];
      const litState = this.getLiteralValue(args[0]);
      const state = varState ?? (litState === '0' || litState === 'LOW' ? 'LOW' : 'HIGH');
      return `<block type="arduino_cam_flash"><field name="STATE">${state}</field></block>`;
    }

    if (name === 'esp_camera_deinit') {
      return `<block type="arduino_cam_deinit"></block>`;
    }

    if ((name === 'tone' || name === 'noTone') && !inExpression) {
      const pin = this.pinName(this.getLiteralValue(args[0]));
      if (pin && name === 'noTone') {
        return `<block type="arduino_no_tone"><field name="PIN">${escapeXml(pin)}</field></block>`;
      }
      if (pin && args[1]) {
        return `<block type="${args[2] ? 'arduino_tone_for' : 'arduino_tone'}">
          <field name="PIN">${escapeXml(pin)}</field>
          <value name="FREQ">${args[1]}</value>
          ${args[2] ? `<value name="MS">${args[2]}</value>` : ''}
        </block>`;
      }
    }

    const helper = this.clockOrSd(name, args, inExpression);
    if (helper !== null) return helper;

    if (name === 'irButton' && args.length === 0) {
      return `<block type="arduino_ir_button"></block>`;
    }

    // Something from Arduino or a library that has no block: keep the C++ itself.
    if (!this.ownFunctions.has(name)) {
      const text = escapeXml(this.textOf(start, this.current));
      return inExpression
        ? `<block type="arduino_expression"><field name="EXPR">${text}</field></block>`
        : `<block type="arduino_statement"><field name="CODE">${text}</field></block>`;
    }

    const standardFunctions = new Set([
      'pinMode',
      'digitalWrite',
      'digitalRead',
      'analogRead',
      'analogWrite',
      'delay',
      'delayMicroseconds',
      'millis',
      'pulseInLong',
      'shiftIn',
      'shiftOut',
    ]);
    if (!standardFunctions.has(name)) {
      this.calledProcedures.set(
        name,
        args.map((_, i) => `arg${i}`),
      );
    }

    const callType = inExpression ? 'procedures_callreturn' : 'procedures_callnoreturn';
    return `<block type="${callType}">
      <mutation name="${escapeXml(name)}">
        ${args.map((_, i) => `<arg name="arg${i}"></arg>`).join('')}
      </mutation>
      ${args.map((argXml, i) => `<value name="ARG${i}">${argXml}</value>`).join('')}
    </block>`;
  }

  private parseMethodCall(objName: string, methodName: string, inExpression = false): string {
    this.consume('PUNCTUATION', '(');
    const args: string[] = [];
    while (!this.check('PUNCTUATION', ')')) {
      args.push(this.parseExpression(true));
      if (this.check('PUNCTUATION', ',')) this.advance();
    }
    this.consume('PUNCTUATION', ')');

    if (objName === 'Serial') {
      if (methodName === 'begin') {
        const baudVal = this.getLiteralValue(args[0]) || '9600';
        return `<block type="arduino_serial_begin">
          <field name="BAUD">${escapeXml(baudVal)}</field>
        </block>`;
      }
      if (methodName === 'print') {
        const valXml = args[0] || `<block type="text"><field name="TEXT"></field></block>`;
        return `<block type="arduino_serial_print">
          <value name="VALUE">${valXml}</value>
        </block>`;
      }
      if (methodName === 'println') {
        const valXml = args[0] || `<block type="text"><field name="TEXT"></field></block>`;
        return `<block type="arduino_serial_println">
          <value name="VALUE">${valXml}</value>
        </block>`;
      }
      if (methodName === 'available') {
        return `<block type="arduino_serial_available"></block>`;
      }
      if (methodName === 'read') {
        return `<block type="arduino_serial_read"></block>`;
      }
    }

    const partXml = this.partMethod(objName, methodName, args, inExpression);
    if (partXml !== null) return partXml;

    if (this.servoPins.has(objName) && !inExpression) {
      if (methodName === 'attach') return '';
      const pin = this.servoPin(objName);
      if (pin && methodName === 'write')
        return this.servoBlock('write', pin, { ANGLE: args[0] ?? '' });
      if (pin && methodName === 'detach') return this.servoBlock('release', pin, {});
    }

    if ((this.lcdConfigs.has(objName) || objName === 'lcd') && !inExpression) {
      const cfg = this.lcdConfigs.get(objName) ?? { addr: '0x27', size: '16x2' };
      const num = (v: number) => `<block type="math_number"><field name="NUM">${v}</field></block>`;
      const emptyText = `<block type="text"><field name="TEXT"></field></block>`;
      if (methodName === 'init' || methodName === 'begin') {
        const size =
          methodName === 'begin' &&
          (this.getLiteralValue(args[0]) === '20' || this.getLiteralValue(args[1]) === '4')
            ? '20x4'
            : cfg.size;
        return `<block type="arduino_lcd_init">
          <field name="ADDR">${escapeXml(cfg.addr)}</field>
          <field name="SIZE">${escapeXml(size)}</field>
        </block>`;
      }
      if (methodName === 'clear') {
        return `<block type="arduino_lcd_clear"></block>`;
      }
      if (methodName === 'backlight') {
        return `<block type="arduino_lcd_backlight"><field name="STATE">ON</field></block>`;
      }
      if (methodName === 'noBacklight') {
        return `<block type="arduino_lcd_backlight"><field name="STATE">OFF</field></block>`;
      }
      if (methodName === 'setBacklight') {
        const state = this.getLiteralValue(args[0]) === '0' ? 'OFF' : 'ON';
        return `<block type="arduino_lcd_backlight"><field name="STATE">${state}</field></block>`;
      }
      if (methodName === 'setCursor') {
        return `<block type="arduino_lcd_set_cursor">
          <value name="COL">${args[0] || num(0)}</value>
          <value name="ROW">${args[1] || num(0)}</value>
        </block>`;
      }
      if (methodName === 'home') {
        return `<block type="arduino_lcd_set_cursor">
          <value name="COL">${num(0)}</value>
          <value name="ROW">${num(0)}</value>
        </block>`;
      }
      if (methodName === 'print') {
        return `<block type="arduino_lcd_print">
          <value name="TEXT">${args[0] || emptyText}</value>
        </block>`;
      }
    }

    if ((this.oledConfigs.has(objName) || objName === 'oled') && !inExpression) {
      const cfg = this.oledConfigs.get(objName) ?? { size: '128x64' };
      const num = (v: number) => `<block type="math_number"><field name="NUM">${v}</field></block>`;
      const emptyText = `<block type="text"><field name="TEXT"></field></block>`;
      if (methodName === 'begin') {
        const addrRaw = this.getLiteralValue(args[1]) || '0x3C';
        const addr = /^0x3d$/i.test(addrRaw) ? '0x3D' : '0x3C';
        return `<block type="arduino_oled_init">
          <field name="ADDR">${escapeXml(addr)}</field>
          <field name="SIZE">${escapeXml(cfg.size)}</field>
        </block>`;
      }
      if (methodName === 'setTextColor' || methodName === 'display') {
        return '';
      }
      if (methodName === 'clearDisplay') {
        return `<block type="arduino_oled_clear"></block>`;
      }
      if (methodName === 'invertDisplay') {
        const val = this.getLiteralValue(args[0]);
        const state = val === 'FALSE' || val === '0' ? 'OFF' : 'ON';
        return `<block type="arduino_oled_invert"><field name="STATE">${state}</field></block>`;
      }
      if (methodName === 'drawRect' || methodName === 'fillRect') {
        const mode = methodName === 'fillRect' ? 'FILL' : 'OUTLINE';
        return `<block type="arduino_oled_draw_rect">
          <field name="MODE">${mode}</field>
          <value name="X">${args[0] || num(0)}</value>
          <value name="Y">${args[1] || num(0)}</value>
          <value name="W">${args[2] || num(10)}</value>
          <value name="H">${args[3] || num(10)}</value>
        </block>`;
      }
      if (methodName === 'drawCircle' || methodName === 'fillCircle') {
        const mode = methodName === 'fillCircle' ? 'FILL' : 'OUTLINE';
        return `<block type="arduino_oled_draw_circle">
          <field name="MODE">${mode}</field>
          <value name="X">${args[0] || num(64)}</value>
          <value name="Y">${args[1] || num(32)}</value>
          <value name="R">${args[2] || num(10)}</value>
        </block>`;
      }
      if (methodName === 'setTextSize') {
        const sizeVal = this.getLiteralValue(args[0]) || '1';
        const clamped = ['1', '2', '3'].includes(sizeVal) ? sizeVal : '1';
        return `<block type="__oled_size"><field name="SIZE">${clamped}</field></block>`;
      }
      if (methodName === 'setCursor') {
        return `<block type="__oled_cursor">
          <value name="X">${args[0] || num(0)}</value>
          <value name="Y">${args[1] || num(0)}</value>
        </block>`;
      }
      if (methodName === 'print' || methodName === 'println') {
        return `<block type="__oled_print">
          <value name="TEXT">${args[0] || emptyText}</value>
        </block>`;
      }
    }

    const fullMethodName = `${objName}.${methodName}`;
    const callType = inExpression ? 'procedures_callreturn' : 'procedures_callnoreturn';
    return `<block type="${callType}">
      <mutation name="${escapeXml(fullMethodName)}">
        ${args.map((_, i) => `<arg name="arg${i}"></arg>`).join('')}
      </mutation>
      ${args.map((argXml, i) => `<value name="ARG${i}">${argXml}</value>`).join('')}
    </block>`;
  }

  /** The helper functions of the clock and SD card blocks. */
  private clockOrSd(name: string, args: string[], inExpression: boolean): string | null {
    if (!CLOCK_SD_HELPERS.includes(name)) return null;
    const file = /^<block type="text"><field name="TEXT">([^<]*)</.exec(args[0] ?? '')?.[1];
    const field = `<field name="FILE">${file}</field>`;
    if (inExpression) {
      if (name === 'clockText') {
        const date = (args[0] ?? '').includes('>TRUE<');
        return `<block type="arduino_clock_text"><field name="WHAT">${date}</field></block>`;
      }
      if (name === 'sdReadFile' && file) return `<block type="arduino_sd_read">${field}</block>`;
      return null;
    }
    if (name === 'clockSetup') {
      const chip = [...this.partObjects.values()].find((p) => p.type.startsWith('RTC_'))?.type;
      return `<block type="arduino_clock_setup"><field name="CHIP">${(chip ?? 'RTC_DS1307').slice(4)}</field></block>`;
    }
    if (name === 'sdDelete' && file) return `<block type="arduino_sd_delete">${field}</block>`;
    if (name === 'sdWriteLine' && file && args[1]) {
      return `<block type="arduino_sd_write">${field}<value name="VALUE">${args[1]}</value></block>`;
    }
    return null;
  }

  /** `rtc.now().hour()`, with `rtc` already read. */
  private clockRead(name: string): string | null {
    if (!this.partObjects.get(name)?.type.startsWith('RTC_')) return null;
    const next = this.tokens.slice(this.current, this.current + 8).map((t) => t.value);
    const part = next[5] ?? '';
    const fits = next.map((v, i) => (i === 5 ? '*' : v)).join('') === '.now().*()';
    if (!fits || !CLOCK_PARTS.includes(part)) return null;
    this.current += 8;
    return `<block type="arduino_clock_read"><field name="PART">${part}</field></block>`;
  }

  /** Calls on DHT, NeoPixel and IR objects. Null when there is no block for it. */
  private partMethod(
    obj: string,
    method: string,
    args: string[],
    inExpression: boolean,
  ): string | null {
    const part = this.partObjects.get(obj);

    if (obj === 'IrReceiver' && method === 'begin' && !inExpression) {
      const pin = this.pinName(this.getLiteralValue(args[0]));
      return pin && `<block type="arduino_ir_setup"><field name="PIN">${pin}</field></block>`;
    }

    if (obj === 'SD' && method === 'begin' && !inExpression && args.length < 2) {
      const pin = args[0] ? this.pinName(this.getLiteralValue(args[0])) : '10';
      return pin && `<block type="arduino_sd_setup"><field name="PIN">${pin}</field></block>`;
    }

    if (part?.type.startsWith('RTC_') && method === 'adjust' && !inExpression) {
      const at = /<field name="EXPR">DateTime\((\d+(?:, \d+){5})\)</.exec(args[0] ?? '');
      if (!at) return null;
      const v = at[1]!.split(', ');
      if (v[5] !== '0') return null;
      const names = ['YEAR', 'MONTH', 'DAY', 'HOUR', 'MINUTE'];
      return `<block type="arduino_clock_set">${names.map((n, i) => `<field name="${n}">${v[i]}</field>`).join('')}</block>`;
    }

    if (part?.type === 'DHT') {
      const pin = this.pinName(part.args[0] ?? null);
      const model = this.variableValues.get(part.args[1] ?? '') ?? part.args[1] ?? '';
      if (!pin || !/^DHT(11|22)$/.test(model)) return null;
      if (method === 'begin' && !inExpression) return ''; // the blocks do this
      const fahrenheit = args.length === 1 && args[0]!.includes('>TRUE<');
      const what =
        method === 'readHumidity' && args.length === 0
          ? 'H'
          : method === 'readTemperature' && (args.length === 0 || fahrenheit)
            ? fahrenheit
              ? 'F'
              : 'C'
            : null;
      return (
        what &&
        `<block type="arduino_dht_read"><field name="WHAT">${what}</field><field name="MODEL">${model}</field><field name="PIN">${pin}</field></block>`
      );
    }

    if (part?.type === 'Adafruit_NeoPixel' || obj === 'Adafruit_NeoPixel') {
      if (method === 'Color' && args.length === 3) return this.colourXml(args);
      if (method === 'ColorHSV' && args.length === 1) {
        // "x * 182" is what the block writes for degrees.
        const degrees =
          /^<block type="math_arithmetic">\s*<field name="OP">MULTIPLY<\/field>\s*<value name="A">([\s\S]*)<\/value>\s*<value name="B"><block type="math_number"><field name="NUM">182<\/field><\/block><\/value>\s*<\/block>$/.exec(
            args[0]!,
          );
        return `<block type="arduino_colour_hue"><field name="UNIT">${degrees ? 'DEG' : 'RAW'}</field><value name="HUE">${degrees ? degrees[1]! : args[0]!}</value></block>`;
      }
    }

    if (part?.type === 'Adafruit_NeoPixel' && !inExpression) {
      const pin = this.pinName(part.args[1] ?? null);
      const count = this.variableValues.get(part.args[0] ?? '') ?? part.args[0] ?? '';
      if (!pin || !/^\d+$/.test(count)) return null;
      const make = (kind: string, inner = '', shows = true) =>
        `<block type="arduino_neo_${kind}"><field name="PIN">${pin}</field>${shows ? '<field name="SHOW">FALSE</field>' : ''}${inner}</block>`;
      const value = (name: string, xml: string) => `<value name="${name}">${xml}</value>`;
      if (method === 'begin') return make('setup', `<field name="COUNT">${count}</field>`, false);
      if (method === 'show') return make('show', '', false);
      if (method === 'clear') return make('clear');
      if (method === 'setBrightness' && args[0]) {
        return make('brightness', value('LEVEL', args[0]), false);
      }
      if (method === 'fill' && args.length === 1) return make('fill', value('COLOUR', args[0]!));
      if (method === 'setPixelColor' && (args.length === 2 || args.length === 4)) {
        const colour = args.length === 2 ? args[1]! : this.colourXml(args.slice(1));
        return make('set', value('INDEX', args[0]!) + value('COLOUR', colour));
      }
    }
    return null;
  }

  private colourXml(rgb: string[]): string {
    const plain = rgb.map(
      (xml) => /^<block type="math_number"><field name="NUM">(\d+)</.exec(xml)?.[1],
    );
    const named = plain.join(', ');
    if (NAMED_COLOURS.has(named)) {
      return `<block type="arduino_colour"><field name="RGB">${named}</field></block>`;
    }
    return `<block type="arduino_colour_rgb">${['R', 'G', 'B'].map((n, i) => `<value name="${n}">${rgb[i]}</value>`).join('')}</block>`;
  }

  /** "Set a light" directly followed by "show" is one block with "show now" ticked. */
  private coalesceNeoBlocks(blocks: BlockXml[]): BlockXml[] {
    const out: BlockXml[] = [];
    for (const b of blocks) {
      const pin = /^<block type="arduino_neo_show"><field name="PIN">([^<]+)</.exec(b.rawXml ?? '');
      const before = out[out.length - 1];
      const waiting = `<field name="PIN">${pin?.[1]}</field><field name="SHOW">FALSE</field>`;
      if (pin && !b.comment && before?.rawXml?.includes(waiting)) {
        out[out.length - 1] = {
          ...before,
          rawXml: before.rawXml.replace(waiting, waiting.replace('FALSE', 'TRUE')),
        };
      } else out.push(b);
    }
    return out;
  }

  private getLiteralValue(xml: string | undefined): string | null {
    if (!xml) return null;
    let match = xml.match(/<field name="NUM">([^<]+)<\/field>/);
    if (match && match[1] !== undefined) return match[1];
    match = xml.match(/<field name="TEXT">([^<]+)<\/field>/);
    if (match && match[1] !== undefined) return match[1];
    match = xml.match(/<field name="BOOL">([^<]+)<\/field>/);
    if (match && match[1] !== undefined) return match[1];
    match = xml.match(/<field name="VAR">([^<]+)<\/field>/);
    if (match && match[1] !== undefined) {
      if (this.variableValues && this.variableValues.has(match[1])) {
        return this.variableValues.get(match[1]) || null;
      }
      return match[1];
    }
    return null;
  }

  private coalesceLcdBlocks(blocks: BlockXml[]): BlockXml[] {
    const out: BlockXml[] = [];
    for (let i = 0; i < blocks.length; i++) {
      const cur = blocks[i];
      if (!cur) continue;
      const next = blocks[i + 1];
      if (
        cur.rawXml?.includes('type="arduino_lcd_init"') &&
        next?.rawXml?.includes('type="arduino_lcd_backlight"') &&
        next.rawXml.includes('<field name="STATE">ON</field>')
      ) {
        out.push(cur);
        i++;
        continue;
      }
      if (
        cur.rawXml?.includes('type="arduino_oled_init"') &&
        next?.rawXml?.includes('type="arduino_oled_clear"')
      ) {
        out.push(cur);
        i++;
        continue;
      }
      if (
        cur.rawXml?.includes('type="__oled_size"') ||
        cur.rawXml?.includes('type="__oled_cursor"') ||
        cur.rawXml?.includes('type="__oled_print"')
      ) {
        let size = '1';
        let xXml = '<block type="math_number"><field name="NUM">0</field></block>';
        let yXml = '<block type="math_number"><field name="NUM">0</field></block>';
        let k = i;
        const comments: string[] = [];
        while (k < blocks.length) {
          const item = blocks[k];
          if (!item?.rawXml) break;
          if (item.rawXml.includes('type="__oled_size"')) {
            size = item.rawXml.match(/<field name="SIZE">([^<]+)<\/field>/)?.[1] || '1';
            if (item.comment) comments.push(item.comment);
            k++;
            continue;
          }
          if (item.rawXml.includes('type="__oled_cursor"')) {
            xXml = item.rawXml.match(/<value name="X">([\s\S]+?)<\/value>/)?.[1] || xXml;
            yXml = item.rawXml.match(/<value name="Y">([\s\S]+?)<\/value>/)?.[1] || yXml;
            if (item.comment) comments.push(item.comment);
            k++;
            continue;
          }
          if (item.rawXml.includes('type="__oled_print"')) {
            const textXml =
              item.rawXml.match(/<value name="TEXT">([\s\S]+?)<\/value>/)?.[1] ||
              '<block type="text"><field name="TEXT"></field></block>';
            if (item.comment) comments.push(item.comment);
            out.push({
              type: 'raw_expr',
              ...(comments.length ? { comment: comments.join(' ') } : {}),
              rawXml: `<block type="arduino_oled_print_at">
                <field name="SIZE">${escapeXml(size)}</field>
                <value name="TEXT">${textXml}</value>
                <value name="X">${xXml}</value>
                <value name="Y">${yXml}</value>
              </block>`,
            });
            i = k;
            break;
          }
          break;
        }
        if (i === k && blocks[k]?.rawXml?.includes('type="__oled_print"')) continue;
        if (k > i) {
          i = k - 1;
          continue;
        }
        continue;
      }
      if (
        cur.rawXml?.includes('type="arduino_lcd_set_cursor"') &&
        next?.rawXml?.includes('type="arduino_lcd_print"')
      ) {
        const colMatch = cur.rawXml.match(/<value name="COL">([\s\S]+?)<\/value>/);
        const rowMatch = cur.rawXml.match(/<value name="ROW">([\s\S]+?)<\/value>/);
        const textMatch = next.rawXml.match(/<value name="TEXT">([\s\S]+?)<\/value>/);
        if (colMatch?.[1] && rowMatch?.[1] && textMatch?.[1]) {
          out.push({
            type: 'raw_expr',
            ...(cur.comment || next.comment
              ? { comment: [cur.comment, next.comment].filter(Boolean).join(' ') }
              : {}),
            rawXml: `<block type="arduino_lcd_print_at">
              <value name="TEXT">${textMatch[1]}</value>
              <value name="COL">${colMatch[1]}</value>
              <value name="ROW">${rowMatch[1]}</value>
            </block>`,
          });
          i++;
          continue;
        }
      }
      out.push(cur);
    }
    return out;
  }

  private statementsToXml(blocks: BlockXml[]): string {
    const merged = this.coalesceNeoBlocks(this.coalesceLcdBlocks(blocks));
    if (merged.length === 0) return '';
    let xml = '';
    for (let i = merged.length - 1; i >= 0; i--) {
      const b = merged[i];
      if (!b) continue;
      if (b.rawXml) {
        let blockXml = b.rawXml;
        if (b.comment) {
          const idx = blockXml.indexOf('>');
          if (idx !== -1) {
            const commentTag = `<comment pinned="false" h="80" w="160">${escapeXml(b.comment)}</comment>`;
            blockXml = blockXml.substring(0, idx + 1) + commentTag + blockXml.substring(idx + 1);
          }
        }
        if (xml) {
          const idx = blockXml.lastIndexOf('</block>');
          if (idx !== -1) {
            xml = blockXml.substring(0, idx) + `<next>${xml}</next>` + blockXml.substring(idx);
          } else {
            xml = blockXml + xml;
          }
        } else {
          xml = blockXml;
        }
      } else {
        let blockStr = `<block type="${escapeXml(b.type)}">`;
        if (b.comment) {
          blockStr += `<comment pinned="false" h="80" w="160">${escapeXml(b.comment)}</comment>`;
        }
        if (b.mutation) {
          blockStr += b.mutation;
        }
        for (const [fName, fVal] of Object.entries(b.fields || {})) {
          blockStr += `<field name="${escapeXml(fName)}">${escapeXml(fVal)}</field>`;
        }
        for (const [vName, vXml] of Object.entries(b.values || {})) {
          blockStr += `<value name="${escapeXml(vName)}">${vXml}</value>`;
        }
        for (const [sName, sXml] of Object.entries(b.statements || {})) {
          blockStr += `<statement name="${escapeXml(sName)}">${sXml}</statement>`;
        }
        if (xml) {
          blockStr += `<next>${xml}</next>`;
        }
        blockStr += '</block>';
        xml = blockStr;
      }
    }
    return xml;
  }
}

// ─── Entry Point ─────────────────────────────────────────────────────────────

export function cppToBlocks(code: string): string {
  const { tokens, comments } = tokenize(code);
  const parser = new Parser(tokens, comments);
  const res = parser.parse();

  const varsXml = res.variables.map((v) => `<variable>${escapeXml(v)}</variable>`).join('\n');

  const functionsXml: string[] = [];
  let yOffset = 100;
  for (const fnXml of res.functions) {
    const withCoords = fnXml.replace('<block type="', `<block x="900" y="${yOffset}" type="`);
    functionsXml.push(withCoords);
    yOffset += 300;
  }

  const additionalDefs: string[] = [];
  for (const [procName, argNames] of parser.calledProcedures.entries()) {
    if (!parser.definedFunctions.has(procName)) {
      const defXml = `<block type="procedures_defnoreturn" x="900" y="${yOffset}">
        <field name="NAME">${escapeXml(procName)}</field>
        <mutation>
          ${argNames.map((arg) => `<arg name="${escapeXml(arg)}"></arg>`).join('')}
        </mutation>
      </block>`;
      additionalDefs.push(defXml);
      yOffset += 150;
    }
  }

  const rootBlockXml = `<block type="arduino_program" id="root_program" x="20" y="20">
    <field name="TITLE">Arduino Program</field>
    <statement name="SETUP">
      ${res.setupCode}
    </statement>
    <statement name="LOOP">
      ${res.loopCode}
    </statement>
  </block>`;

  return `<xml xmlns="https://developers.google.com/blockly/xml">
    <variables>
      ${varsXml}
    </variables>
    ${rootBlockXml}
    ${functionsXml.join('\n')}
    ${additionalDefs.join('\n')}
  </xml>`;
}

function escapeXml(unsafe: string): string {
  return unsafe.replace(/[<>&'"]/g, (c) => {
    switch (c) {
      case '<':
        return '&lt;';
      case '>':
        return '&gt;';
      case '&':
        return '&amp;';
      case "'":
        return '&apos;';
      case '"':
        return '&quot;';
      default:
        return c;
    }
  });
}
