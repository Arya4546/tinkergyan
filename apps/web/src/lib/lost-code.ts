/** lost-code.ts — did turning code into blocks lose something? */

// Words blocks may write differently without changing what the program does.
const SAME = new Set(
  'void const constexpr static volatile unsigned signed long short int float double bool boolean byte char word String size_t int8_t int16_t int32_t uint8_t uint16_t uint32_t true false HIGH LOW F Arduino'.split(
    ' ',
  ),
);

const strip = (code: string) =>
  code.replace(/\/\/.*|\/\*[\s\S]*?\*\/|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])+'/g, ' ');
const words = (code: string) => new Set(code.match(/\b[A-Za-z_]\w*/g) ?? []);

/**
 * Names used in `before` that are missing from `after`, the code the blocks make.
 * The converter drops what it has no block for, and that must never go unnoticed.
 */
export function lostNames(before: string, after: string): string[] {
  const [was, now] = [strip(before), strip(after)];
  // Blocks put a constant's value where its name was, and add their own #includes.
  const renamed = new Set(
    [...was.matchAll(/^\s*#define\s+(\w+)\s+-?\w[\w.]*\s*$/gm)].map((m) => m[1]!),
  );
  // These blocks choose their own names for the parts they control.
  for (const m of was.matchAll(
    /\b(?:Servo|DHT|Adafruit_NeoPixel|RTC_DS1307|RTC_DS3231)\s+([^;(=]+)/g,
  )) {
    for (const name of m[1]!.split(',')) renamed.add(name.trim());
  }
  const body = was.replace(/^\s*#.*$/gm, ' ');
  // A set-up call is added by the block itself, wherever the part is used.
  const automatic = new Set(['begin', 'attach', 'attached']);
  const kept = words(now);
  const lost = [...words(body)].filter(
    (w) => !kept.has(w) && !SAME.has(w) && !renamed.has(w) && !automatic.has(w),
  );
  // Used, but its declaration is gone: `strip.show()` without `Strip strip(…)`.
  for (const m of body.matchAll(/^\s*([A-Z]\w+)\s+(\w+)\s*[(;=]/gm)) {
    const [, type, name] = m as unknown as [string, string, string];
    if (SAME.has(type) || lost.includes(type)) continue;
    const used = new RegExp(`\\b${name}\\s*\\.`).test(now);
    if (used && !new RegExp(`\\b[A-Z]\\w*\\s+${name}\\b`).test(now)) lost.push(name);
  }
  return lost;
}
