/** store.ts — the drawing being edited: parts, wires, selection, undo. */
import { create } from 'zustand';
import { PITCH, isBreadboard, partDef } from './parts/catalog';
import { BOARDS, isArduino } from './engine/chips';
import { bounds, findPin, holeAt, pluggedInto, toWorld } from './netlist';
import type { CircuitDoc, CircuitPart, CircuitWire, PinRef, PropValue } from './types';

export const EMPTY: CircuitDoc = { version: 1, parts: [], wires: [] };
const HISTORY = 100;
/** Enough for any class project, and keeps the saved file small. */
export const MAX_PARTS = 150;
export const WIRE_COLOURS = [
  '#e5484d',
  '#1f2937',
  '#f5a524',
  '#22a06b',
  '#3b82f6',
  '#a855f7',
  '#f97316',
  '#ec4899',
  '#94a3b8',
  '#f8fafc',
];

export interface Selection {
  parts: string[];
  wires: string[];
}
const NOTHING: Selection = { parts: [], wires: [] };

interface CircuitStore {
  doc: CircuitDoc;
  selection: Selection;
  past: CircuitDoc[];
  future: CircuitDoc[];
  /** Grows with each change worth saving. */
  revision: number;
  load: (doc: CircuitDoc) => void;
  /** Replace the drawing as one undo step. */
  commit: (doc: CircuitDoc, mergeKey?: string) => void;
  /** Show a drawing without an undo step (during a drag). */
  preview: (doc: CircuitDoc) => void;
  /** End a drag: `before` becomes the undo step. */
  settle: (before: CircuitDoc) => void;
  undo: () => void;
  redo: () => void;
  select: (s: Partial<Selection>) => void;
  setProp: (id: string, name: string, value: PropValue) => void;
}

let lastMerge = { key: '', at: 0 };

export const useCircuit = create<CircuitStore>()((set, get) => ({
  doc: EMPTY,
  selection: NOTHING,
  past: [],
  future: [],
  revision: 0,

  load: (doc) => {
    lastMerge = { key: '', at: 0 };
    set({ doc, selection: NOTHING, past: [], future: [], revision: 0 });
  },

  commit: (doc, mergeKey) => {
    const { doc: before, past, revision } = get();
    if (doc === before) return;
    // Dragging a slider is one step, not fifty.
    const merge = !!mergeKey && lastMerge.key === mergeKey && Date.now() - lastMerge.at < 1500;
    lastMerge = { key: mergeKey ?? '', at: Date.now() };
    set({
      doc,
      past: merge ? past : [...past.slice(-HISTORY + 1), before],
      future: [],
      revision: revision + 1,
      selection: keepExisting(get().selection, doc),
    });
  },

  preview: (doc) => set({ doc }),
  settle: (before) => {
    const { doc, past, revision } = get();
    if (doc === before) return;
    set({ past: [...past.slice(-HISTORY + 1), before], future: [], revision: revision + 1 });
  },

  undo: () => {
    const { past, future, doc, revision, selection } = get();
    const before = past.at(-1);
    if (!before) return;
    lastMerge = { key: '', at: 0 };
    set({
      doc: before,
      past: past.slice(0, -1),
      future: [doc, ...future],
      revision: revision + 1,
      selection: keepExisting(selection, before),
    });
  },
  redo: () => {
    const { past, future, doc, revision, selection } = get();
    const next = future[0];
    if (!next) return;
    lastMerge = { key: '', at: 0 };
    set({
      doc: next,
      past: [...past, doc],
      future: future.slice(1),
      revision: revision + 1,
      selection: keepExisting(selection, next),
    });
  },

  select: (s) => set({ selection: { ...NOTHING, ...s } }),

  setProp: (id, name, value) => {
    const { doc, commit } = get();
    commit(
      {
        ...doc,
        parts: doc.parts.map((p) =>
          p.id === id ? { ...p, props: { ...p.props, [name]: value } } : p,
        ),
      },
      `${id}.${name}`,
    );
  },
}));

function keepExisting(s: Selection, doc: CircuitDoc): Selection {
  const parts = new Set(doc.parts.map((p) => p.id));
  const wires = new Set(doc.wires.map((w) => w.id));
  return {
    parts: s.parts.filter((id) => parts.has(id)),
    wires: s.wires.filter((id) => wires.has(id)),
  };
}

// ── Drawing operations (pure) ───────────────────────────────────────────────

const newId = () => Math.random().toString(36).slice(2, 9);

export const boardOf = (doc: CircuitDoc) => doc.parts.find((p) => isArduino(p.type));
/** The board's name for the compiler; an Uno until one is placed. */
export const fqbnOf = (doc: CircuitDoc) => BOARDS[boardOf(doc)?.type ?? 'uno']!.fqbn;

export const propsOf = (part: CircuitPart) => ({ ...partDef(part.type)?.defaults, ...part.props });

/** Move a part so its legs sit exactly in the nearest breadboard holes. */
export function snapToHoles(doc: CircuitDoc, part: CircuitPart): CircuitPart {
  const def = partDef(part.type);
  if (!def?.plugs) return part;
  let best: { dx: number; dy: number; d: number } | null = null;
  for (const pin of def.pins) {
    const at = toWorld(part, def, pin);
    const hole = holeAt(doc, at, PITCH * 0.75);
    if (!hole) continue;
    const dx = hole.world.x - at.x;
    const dy = hole.world.y - at.y;
    const d = Math.hypot(dx, dy);
    if (!best || d < best.d) best = { dx, dy, d };
  }
  return best ? { ...part, x: part.x + best.dx, y: part.y + best.dy } : part;
}

export function addPart(
  doc: CircuitDoc,
  type: string,
  center: { x: number; y: number },
): { doc: CircuitDoc; id: string } | { error: string } {
  const def = partDef(type);
  if (!def) return { error: 'This part is not available.' };
  if (isArduino(type) && boardOf(doc)) {
    return { error: 'A circuit can have one Arduino. Delete the other one first.' };
  }
  if (doc.parts.length >= MAX_PARTS) {
    return { error: `A circuit can have up to ${MAX_PARTS} parts.` };
  }
  let part: CircuitPart = {
    id: newId(),
    type,
    x: Math.round(center.x - def.w / 2),
    y: Math.round(center.y - def.h / 2),
    rotation: def.turn ?? 0,
    props: { ...def.defaults },
  };
  // Clicking the same part twice must not stack them exactly on each other.
  while (doc.parts.some((p) => Math.abs(p.x - part.x) < 6 && Math.abs(p.y - part.y) < 6)) {
    part = { ...part, x: part.x + PITCH * 2, y: part.y + PITCH * 2 };
  }
  part = snapToHoles(doc, part);
  return { doc: { ...doc, parts: [...doc.parts, part] }, id: part.id };
}

const samePin = (a: PinRef, b: PinRef) => a.part === b.part && a.pin === b.pin;

export function addWire(
  doc: CircuitDoc,
  from: PinRef,
  to: PinRef,
  points: [number, number][],
  color = suggestColour(doc, from, to),
): { doc: CircuitDoc; id: string } | null {
  if (samePin(from, to)) return null;
  const exists = doc.wires.some(
    (w) =>
      (samePin(w.from, from) && samePin(w.to, to)) || (samePin(w.from, to) && samePin(w.to, from)),
  );
  if (exists) return null;
  const wire: CircuitWire = { id: newId(), from, to, color, points };
  return { doc: { ...doc, wires: [...doc.wires, wire] }, id: wire.id };
}

/** Red for power and black for ground, as electricians expect. */
function suggestColour(doc: CircuitDoc, ...ends: PinRef[]): string {
  const types = new Map(doc.parts.map((p) => [p.id, p.type]));
  for (const { part, pin } of ends) {
    if (/^(GND|VSS|b-|t-|-$)/.test(pin)) return WIRE_COLOURS[1]!;
    if (/^(5V|3\.3V|VCC|VDD|V\+|VIN|12V|b\+|t\+|\+$)/.test(pin) && types.has(part)) {
      return WIRE_COLOURS[0]!;
    }
  }
  const signal = WIRE_COLOURS.slice(2, 8);
  return signal[doc.wires.length % signal.length]!;
}

export function remove(doc: CircuitDoc, s: Selection): CircuitDoc {
  const parts = new Set(s.parts);
  const wires = new Set(s.wires);
  if (parts.size + wires.size === 0) return doc;
  return {
    ...doc,
    parts: doc.parts.filter((p) => !parts.has(p.id)),
    wires: doc.wires.filter(
      (w) => !wires.has(w.id) && !parts.has(w.from.part) && !parts.has(w.to.part),
    ),
  };
}

export function rotate(doc: CircuitDoc, ids: string[]): CircuitDoc {
  const boards = doc.parts.filter((p) => ids.includes(p.id) && isBreadboard(p.type));
  if (boards.length > 0) return rotateTogether(doc, withPlugged(doc, ids), boards);
  const turn = new Set(ids);
  return {
    ...doc,
    parts: doc.parts.map((p) => {
      if (!turn.has(p.id)) return p;
      const turned = { ...p, rotation: (p.rotation + 90) % 360 };
      return snapToHoles({ ...doc, parts: doc.parts.filter((o) => o.id !== p.id) }, turned);
    }),
  };
}

/** A breadboard turns with everything plugged into it, so no leg leaves its hole. */
function rotateTogether(doc: CircuitDoc, ids: string[], boards: CircuitPart[]): CircuitDoc {
  const turn = new Set(ids);
  const middle = extent({ ...doc, parts: boards, wires: [] })!;
  const cx = (middle.left + middle.right) / 2;
  const cy = (middle.top + middle.bottom) / 2;
  const quarter = (x: number, y: number): [number, number] => [cx - (y - cy), cy + (x - cx)];
  return {
    ...doc,
    parts: doc.parts.map((p) => {
      const def = partDef(p.type);
      if (!turn.has(p.id) || !def) return p;
      const [x, y] = quarter(p.x + def.w / 2, p.y + def.h / 2);
      return { ...p, x: x - def.w / 2, y: y - def.h / 2, rotation: (p.rotation + 90) % 360 };
    }),
    wires: doc.wires.map((w) =>
      w.points.length > 0 && turn.has(w.from.part) && turn.has(w.to.part)
        ? { ...w, points: w.points.map(([x, y]) => quarter(x, y)) }
        : w,
    ),
  };
}

type Corner = [number, number];

/** Line a bend up with its neighbours when it is almost level with them. */
export function tidyCorner(at: Corner, neighbours: { x: number; y: number }[], near: number) {
  let [x, y] = at;
  for (const n of neighbours) {
    if (Math.abs(at[0] - n.x) <= near) x = n.x;
    if (Math.abs(at[1] - n.y) <= near) y = n.y;
  }
  return [x, y] as Corner;
}

/**
 * Whether a bend does nothing: it lies on the line between its neighbours. The
 * only bend of a wire always counts, as it is what makes the wire straight.
 */
export function isFlatCorner(
  line: { x: number; y: number }[],
  index: number,
  near: number,
): boolean {
  const [a, p, b] = [line[index], line[index + 1], line[index + 2]];
  if (!a || !p || !b || line.length < 4) return false;
  const [dx, dy] = [b.x - a.x, b.y - a.y];
  const t = ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy || 1);
  const on = Math.min(1, Math.max(0, t));
  return Math.hypot(a.x + on * dx - p.x, a.y + on * dy - p.y) <= near;
}

/** Parts plugged into the given breadboards travel with them. */
export function withPlugged(doc: CircuitDoc, ids: string[]): string[] {
  const all = new Set(ids);
  if (!doc.parts.some((p) => all.has(p.id) && isBreadboard(p.type))) return ids;
  for (const p of doc.parts) {
    if (all.has(p.id)) continue;
    for (const { board } of pluggedInto(doc, p).values()) {
      if (ids.includes(board.id)) {
        all.add(p.id);
        break;
      }
    }
  }
  return [...all];
}

export function move(doc: CircuitDoc, ids: string[], dx: number, dy: number): CircuitDoc {
  const moving = new Set(ids);
  return {
    ...doc,
    parts: doc.parts.map((p) => (moving.has(p.id) ? { ...p, x: p.x + dx, y: p.y + dy } : p)),
    // Corners follow when both ends move.
    wires: doc.wires.map((w) =>
      w.points.length > 0 && moving.has(w.from.part) && moving.has(w.to.part)
        ? { ...w, points: w.points.map(([x, y]) => [x + dx, y + dy] as [number, number]) }
        : w,
    ),
  };
}

let clipboard: CircuitDoc | null = null;

export function copy(doc: CircuitDoc, ids: string[]) {
  const picked = new Set(ids);
  const parts = doc.parts.filter((p) => picked.has(p.id));
  if (parts.length === 0) return false;
  clipboard = {
    version: 1,
    parts,
    wires: doc.wires.filter((w) => picked.has(w.from.part) && picked.has(w.to.part)),
  };
  return true;
}

export function paste(
  doc: CircuitDoc,
): { doc: CircuitDoc; ids: string[]; skipped: boolean } | null {
  if (!clipboard) return null;
  const hasBoard = !!boardOf(doc);
  const room = MAX_PARTS - doc.parts.length;
  const parts = clipboard.parts.filter((p) => !(hasBoard && isArduino(p.type))).slice(0, room);
  const skipped = parts.length < clipboard.parts.length;
  const ids = new Map(parts.map((p) => [p.id, newId()]));
  const shift = PITCH * 3;
  // Pasting again steps further away instead of stacking up.
  clipboard = move(
    clipboard,
    clipboard.parts.map((p) => p.id),
    shift,
    shift,
  );
  return {
    ids: [...ids.values()],
    skipped,
    doc: {
      ...doc,
      parts: [
        ...doc.parts,
        ...parts.map((p) => ({ ...p, id: ids.get(p.id)!, x: p.x + shift, y: p.y + shift })),
      ],
      wires: [
        ...doc.wires,
        ...clipboard.wires.flatMap((w) => {
          const [a, b] = [ids.get(w.from.part), ids.get(w.to.part)];
          return a && b
            ? [{ ...w, id: newId(), from: { ...w.from, part: a }, to: { ...w.to, part: b } }]
            : [];
        }),
      ],
    },
  };
}

export function extent(doc: CircuitDoc) {
  if (doc.parts.length === 0) return null;
  const boxes = doc.parts.flatMap((p) => {
    const def = partDef(p.type);
    return def ? [bounds(p, def)] : [];
  });
  for (const w of doc.wires) {
    for (const [x, y] of w.points) boxes.push({ left: x, top: y, right: x, bottom: y });
  }
  return {
    left: Math.min(...boxes.map((b) => b.left)),
    top: Math.min(...boxes.map((b) => b.top)),
    right: Math.max(...boxes.map((b) => b.right)),
    bottom: Math.max(...boxes.map((b) => b.bottom)),
  };
}

/**
 * Accept a saved drawing. Anything unknown or broken is dropped rather than
 * crashing the page: a project may come from a newer version, or be damaged.
 */
export function readDoc(raw: unknown): CircuitDoc {
  const input = raw as Partial<CircuitDoc> | null;
  if (!input || !Array.isArray(input.parts) || !Array.isArray(input.wires)) return EMPTY;
  const finite = (...v: unknown[]) => v.every((n) => typeof n === 'number' && Number.isFinite(n));
  const seen = new Set<string>();
  let arduino = false;
  const parts = input.parts.filter((p) => {
    const def = p && partDef(p.type);
    if (!def || typeof p.id !== 'string' || seen.has(p.id) || !finite(p.x, p.y)) return false;
    if (isArduino(p.type)) {
      if (arduino) return false;
      arduino = true;
    }
    seen.add(p.id);
    return true;
  });
  const types = new Map(parts.map((p) => [p.id, p.type]));
  const pinOk = (r: PinRef | undefined) => {
    const def = r && partDef(types.get(r.part) ?? '');
    return !!def && !!findPin(def, r.pin);
  };
  return {
    version: 1,
    parts: parts.slice(0, MAX_PARTS).map((p) => ({
      id: p.id,
      type: p.type,
      x: p.x,
      y: p.y,
      rotation: [0, 90, 180, 270].includes(p.rotation) ? p.rotation : 0,
      props: { ...partDef(p.type)!.defaults, ...p.props },
    })),
    wires: input.wires
      .filter((w) => w && typeof w.id === 'string' && pinOk(w.from) && pinOk(w.to))
      .map((w) => ({
        id: w.id,
        from: w.from,
        to: w.to,
        color: /^#[0-9a-f]{6}$/i.test(w.color) ? w.color : WIRE_COLOURS[2]!,
        points: Array.isArray(w.points)
          ? w.points.filter((p) => Array.isArray(p) && finite(...p))
          : [],
      })),
  };
}
