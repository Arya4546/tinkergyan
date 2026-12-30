/**
 * netlist.ts — works out which pins are joined, from positions and wires.
 * Pure functions: used by the simulator, the canvas and the tests.
 */
import {
  BREADBOARDS,
  PITCH,
  isBreadboard,
  partDef,
  stripOf,
  type PartDef,
  type PinDef,
} from './parts/catalog';
import { pinKey, type CircuitDoc, type CircuitPart, type PinRef, type SimInput } from './types';

type Point = { x: number; y: number };

/** Turn a point inside a part into canvas coordinates. */
export function toWorld(part: CircuitPart, def: PartDef, p: Point): Point {
  const cx = def.w / 2;
  const cy = def.h / 2;
  const dx = p.x - cx;
  const dy = p.y - cy;
  const [rx, ry] =
    part.rotation === 90
      ? [-dy, dx]
      : part.rotation === 180
        ? [-dx, -dy]
        : part.rotation === 270
          ? [dy, -dx]
          : [dx, dy];
  return { x: part.x + cx + rx, y: part.y + cy + ry };
}

export function toLocal(part: CircuitPart, def: PartDef, p: Point): Point {
  const back = { ...part, x: 0, y: 0, rotation: (360 - part.rotation) % 360 };
  return toWorld(back, def, { x: p.x - part.x, y: p.y - part.y });
}

/** Corners of a part on the canvas, after rotation. */
export function bounds(part: CircuitPart, def: PartDef) {
  const a = toWorld(part, def, { x: 0, y: 0 });
  const b = toWorld(part, def, { x: def.w, y: def.h });
  return {
    left: Math.min(a.x, b.x),
    top: Math.min(a.y, b.y),
    right: Math.max(a.x, b.x),
    bottom: Math.max(a.y, b.y),
  };
}

const PIN_MAPS = new WeakMap<PartDef, Map<string, PinDef>>();
export function findPin(def: PartDef, name: string): PinDef | undefined {
  let map = PIN_MAPS.get(def);
  if (!map) PIN_MAPS.set(def, (map = new Map(def.pins.map((p) => [p.name, p]))));
  return map.get(name);
}

export function pinPosition(doc: CircuitDoc, ref: PinRef): Point | null {
  const part = doc.parts.find((p) => p.id === ref.part);
  const def = part && partDef(part.type);
  const pin = def && findPin(def, ref.pin);
  return part && def && pin ? toWorld(part, def, pin) : null;
}

/** The breadboard hole at a canvas position, if there is one within `reach`. */
export function holeAt(doc: CircuitDoc, at: Point, reach = PITCH * 0.45) {
  // Topmost board first, as drawn.
  for (let i = doc.parts.length - 1; i >= 0; i--) {
    const board = doc.parts[i]!;
    const shape = BREADBOARDS[board.type];
    const def = partDef(board.type);
    if (!shape || !def) continue;
    const local = toLocal(board, def, at);
    const col = Math.round((local.x - shape.x0) / PITCH);
    const line = Math.round((local.y - shape.y0) / PITCH);
    const pin = findPin(def, holeName(col, line));
    if (!pin || Math.hypot(pin.x - local.x, pin.y - local.y) > reach) continue;
    return { board, pin, world: toWorld(board, def, pin) };
  }
  return null;
}

function holeName(col: number, line: number): string {
  const rail = ({ '-3': 't+', '-2': 't-', '13': 'b+', '14': 'b-' } as Record<string, string>)[line];
  if (rail) return `${rail}${col + 1}`;
  if (line >= 0 && line <= 4) return `${'abcde'[line]}${col + 1}`;
  if (line >= 7 && line <= 11) return `${'fghij'[line - 7]}${col + 1}`;
  return '';
}

/** Holes a part's legs are plugged into, by pin name. */
export function pluggedInto(doc: CircuitDoc, part: CircuitPart) {
  const def = partDef(part.type);
  const result = new Map<string, { board: CircuitPart; hole: string }>();
  if (!def?.plugs) return result;
  for (const pin of def.pins) {
    const hit = holeAt(doc, toWorld(part, def, pin));
    if (hit) result.set(pin.name, { board: hit.board, hole: hit.pin.name });
  }
  return result;
}

/** Joins everything that touches. `find` gives the same answer for joined pins. */
export function connect(doc: CircuitDoc) {
  const parent = new Map<string, string>();
  const find = (key: string): string => {
    let root = key;
    for (let next = parent.get(root); next !== undefined; next = parent.get(root)) root = next;
    while (key !== root) {
      const next = parent.get(key)!;
      parent.set(key, root);
      key = next;
    }
    return root;
  };
  const join = (a: string, b: string) => {
    const [ra, rb] = [find(a), find(b)];
    if (ra !== rb) parent.set(ra, rb);
  };
  const types = new Map(doc.parts.map((p) => [p.id, p.type]));
  /** One name per piece of metal: a whole breadboard strip, or a single pin. */
  const metal = (part: string, pin: string) =>
    pinKey(part, isBreadboard(types.get(part) ?? '') ? stripOf(pin) : pin);

  for (const part of doc.parts) {
    for (const group of partDef(part.type)?.ties ?? []) {
      for (const pin of group.slice(1)) join(pinKey(part.id, group[0]!), pinKey(part.id, pin));
    }
    for (const [pin, { board, hole }] of pluggedInto(doc, part)) {
      join(pinKey(part.id, pin), metal(board.id, hole));
    }
  }
  for (const w of doc.wires) join(metal(w.from.part, w.from.pin), metal(w.to.part, w.to.pin));
  return { find: (ref: PinRef) => find(metal(ref.part, ref.pin)) };
}

/** Everything the simulator needs to know about a drawing. */
export function toSimInput(
  doc: CircuitDoc,
  hex?: string,
): SimInput & { netOf: (ref: PinRef) => number | null } {
  const { find } = connect(doc);
  const numbers = new Map<string, number>();
  const nets: SimInput['nets'] = {};
  const parts: SimInput['parts'] = [];
  for (const part of doc.parts) {
    const def = partDef(part.type);
    if (!def || isBreadboard(part.type)) continue;
    parts.push({ id: part.id, type: part.type, props: { ...def.defaults, ...part.props } });
    const doubles = new Set(def.ties.flatMap((g) => g.slice(1)));
    for (const pin of def.pins) {
      if (doubles.has(pin.name)) continue;
      const root = find({ part: part.id, pin: pin.name });
      let n = numbers.get(root);
      if (n === undefined) numbers.set(root, (n = numbers.size));
      nets[pinKey(part.id, pin.name)] = n;
    }
  }
  return { parts, nets, netOf: (ref) => numbers.get(find(ref)) ?? null, ...(hex ? { hex } : {}) };
}
