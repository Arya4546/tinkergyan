/**
 * Canvas.tsx — where circuits are drawn: pan, zoom, move parts, pull wires.
 *
 * Works with a mouse, a pen and fingers. While a simulation runs the drawing
 * is locked and the parts themselves become clickable.
 */
import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import { TriangleAlert } from 'lucide-react';
import { bounds, connect, holeAt, pinPosition, toLocal, toWorld } from '../netlist';
import { isBreadboard, partDef, pinLabel } from '../parts/catalog';
import { probe, probeVolts, useSession, watchVolts } from '../session';
import {
  addWire,
  extent,
  isFlatCorner,
  move,
  snapToHoles,
  tidyCorner,
  useCircuit,
  withPlugged,
} from '../store';
import type { CircuitDoc, CircuitWire, PinRef } from '../types';
import { PartView } from './PartView';

type Point = { x: number; y: number };
interface View {
  x: number;
  y: number;
  k: number;
}
export interface CanvasHandle {
  fit: () => void;
  zoom: (factor: number) => void;
  center: () => Point;
}
interface Props {
  onAdd: (type: string, at: Point) => void;
  onLocked: () => void;
}

const MIN_ZOOM = 0.25;
const MAX_ZOOM = 5;
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** Visible shape of parts whose box is mostly empty, so holes beside it stay reachable. */
const BODY: Record<string, [number, number, number, number]> = {
  led: [8, 2, 32, 40],
  'rgb-led': [8, 2, 34, 42],
};

function partAt(doc: CircuitDoc, at: Point, boards = true): string | null {
  // Breadboards are drawn underneath everything else.
  for (const wantBoard of boards ? [false, true] : [false]) {
    for (let i = doc.parts.length - 1; i >= 0; i--) {
      const part = doc.parts[i]!;
      const def = partDef(part.type);
      if (!def || isBreadboard(part.type) !== wantBoard) continue;
      const p = toLocal(part, def, at);
      const [l, t, r, b] = BODY[part.type] ?? [0, 0, def.w, def.h];
      if (p.x >= l && p.x <= r && p.y >= t && p.y <= b) return part.id;
    }
  }
  return null;
}

function pinAt(doc: CircuitDoc, at: Point, reach: number): PinRef | null {
  let best: { ref: PinRef; d: number } | null = null;
  for (const part of doc.parts) {
    const def = partDef(part.type);
    if (!def || isBreadboard(part.type)) continue;
    const box = bounds(part, def);
    if (at.x < box.left - reach || at.x > box.right + reach) continue;
    if (at.y < box.top - reach || at.y > box.bottom + reach) continue;
    for (const pin of def.pins) {
      const p = toWorld(part, def, pin);
      const d = Math.hypot(p.x - at.x, p.y - at.y);
      if (d <= reach && (!best || d < best.d)) {
        // A leg in a breadboard: use the hole, so the wire survives if the part is removed.
        const hole = def.plugs ? holeAt(doc, p) : null;
        best = {
          d,
          ref: hole
            ? { part: hole.board.id, pin: hole.pin.name }
            : { part: part.id, pin: pin.name },
        };
      }
    }
  }
  if (best) return best.ref;
  if (partAt(doc, at, false)) return null;
  const hole = holeAt(doc, at, Math.max(5, reach));
  return hole ? { part: hole.board.id, pin: hole.pin.name } : null;
}

const same = (a: PinRef | null, b: PinRef | null) => a?.part === b?.part && a?.pin === b?.pin;

function wirePath(a: Point, b: Point, points: [number, number][]) {
  if (points.length > 0) {
    // Bends are rounded, like wire and unlike a folded strip.
    let d = `M${a.x} ${a.y}`;
    points.forEach(([x, y], i) => {
      const [px, py] = points[i - 1] ?? [a.x, a.y];
      const [nx, ny] = points[i + 1] ?? [b.x, b.y];
      const [before, after] = [Math.hypot(px - x, py - y), Math.hypot(nx - x, ny - y)];
      const r = Math.min(9, before / 2, after / 2);
      if (r < 1) d += `L${x} ${y}`;
      else {
        d += `L${x + ((px - x) / before) * r} ${y + ((py - y) / before) * r}`;
        d += `Q${x} ${y} ${x + ((nx - x) / after) * r} ${y + ((ny - y) / after) * r}`;
      }
    });
    return `${d}L${b.x} ${b.y}`;
  }
  // Hangs a little, like a real jumper wire.
  const sag = Math.min(36, Math.hypot(b.x - a.x, b.y - a.y) * 0.16);
  return `M${a.x} ${a.y}Q${(a.x + b.x) / 2} ${(a.y + b.y) / 2 + sag} ${b.x} ${b.y}`;
}

/** A wire as a list of points: its two ends with the bends between them. */
function lineOf(doc: CircuitDoc, id: string): Point[] | null {
  const w = doc.wires.find((q) => q.id === id);
  const [a, b] = [w && pinPosition(doc, w.from), w && pinPosition(doc, w.to)];
  return w && a && b ? [a, ...w.points.map(([x, y]) => ({ x, y })), b] : null;
}

/** The bend of a wire nearest to a point, if one is within reach. */
function cornerNear(wire: CircuitWire | undefined, at: Point, reach: number): number | null {
  let best: { i: number; d: number } | null = null;
  wire?.points.forEach(([x, y], i) => {
    const d = Math.hypot(x - at.x, y - at.y);
    if (d <= reach && (!best || d < best.d)) best = { i, d };
  });
  return (best as { i: number } | null)?.i ?? null;
}

/** Where along the wire a new corner belongs. */
function cornerIndex(line: Point[], at: Point) {
  let best = { i: 0, d: Infinity };
  for (let i = 0; i + 1 < line.length; i++) {
    const [a, b] = [line[i]!, line[i + 1]!];
    const len = (b.x - a.x) ** 2 + (b.y - a.y) ** 2 || 1;
    const t = clamp(((at.x - a.x) * (b.x - a.x) + (at.y - a.y) * (b.y - a.y)) / len, 0, 1);
    const d = Math.hypot(a.x + t * (b.x - a.x) - at.x, a.y + t * (b.y - a.y) - at.y);
    if (d < best.d) best = { i, d };
  }
  return best.i;
}

type Gesture =
  | { kind: 'pan'; at: Point; view: View; moved: boolean; clear: boolean }
  | { kind: 'move'; ids: string[]; from: Point; before: CircuitDoc; at: Point; moved: boolean }
  | { kind: 'marquee'; from: Point }
  | { kind: 'wire'; at: Point }
  | {
      kind: 'corner';
      wire: string;
      index: number | null;
      before: CircuitDoc;
      at: Point;
      from: Point;
      moved: boolean;
    }
  | { kind: 'pinch'; view: View; mid: Point; gap: number };

interface Draft {
  from: PinRef;
  points: [number, number][];
  at: Point;
}

export const Canvas = forwardRef<CanvasHandle, Props>(function Canvas({ onAdd, onLocked }, ref) {
  const box = useRef<HTMLDivElement>(null);
  const doc = useCircuit((s) => s.doc);
  const selection = useCircuit((s) => s.selection);
  const status = useSession((s) => s.status);
  const warnings = useSession((s) => s.warnings);
  const running = status === 'running' || status === 'paused';
  const locked = status !== 'idle';

  const [view, setView] = useState<View>({ x: 40, y: 40, k: 1 });
  const viewRef = useRef(view);
  viewRef.current = view;
  const [draft, setDraft] = useState<Draft | null>(null);
  const [hover, setHover] = useState<{ ref: PinRef; at: Point } | null>(null);
  const [marquee, setMarquee] = useState<{ a: Point; b: Point } | null>(null);
  const gesture = useRef<Gesture | null>(null);
  const pointers = useRef(new Map<number, Point>());
  const lastCorner = useRef({ wire: '', index: -1, time: 0 });
  /** The settings panel steps aside while something is dragged. */
  const dragging = (on: boolean) => box.current?.toggleAttribute('data-dragging', on);

  const local = useCallback((e: { clientX: number; clientY: number }): Point => {
    const r = box.current!.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  }, []);
  const world = useCallback((p: Point): Point => {
    const v = viewRef.current;
    return { x: (p.x - v.x) / v.k, y: (p.y - v.y) / v.k };
  }, []);

  const zoomAt = useCallback((p: Point, factor: number) => {
    setView((v) => {
      const k = clamp(v.k * factor, MIN_ZOOM, MAX_ZOOM);
      return { k, x: p.x - ((p.x - v.x) / v.k) * k, y: p.y - ((p.y - v.y) / v.k) * k };
    });
  }, []);

  const fit = useCallback(() => {
    const el = box.current;
    const e = extent(useCircuit.getState().doc);
    if (!el || !e || el.clientWidth === 0) return;
    const pad = Math.min(48, el.clientWidth * 0.06);
    const k = clamp(
      Math.min(
        (el.clientWidth - pad * 2) / (e.right - e.left),
        (el.clientHeight - pad * 2) / (e.bottom - e.top),
      ),
      MIN_ZOOM,
      1.6,
    );
    setView({
      k,
      x: (el.clientWidth - (e.left + e.right) * k) / 2,
      y: (el.clientHeight - (e.top + e.bottom) * k) / 2,
    });
  }, []);

  useImperativeHandle(ref, () => {
    const middle = () => ({ x: box.current!.clientWidth / 2, y: box.current!.clientHeight / 2 });
    return { fit, zoom: (f) => zoomAt(middle(), f), center: () => world(middle()) };
  }, [fit, zoomAt, world]);

  // Turning a phone or tablet moves the circuit out of sight: show all of it again.
  // The width tells a turn from the keyboard opening, which only takes height.
  useEffect(() => {
    let width = window.innerWidth;
    const watch = new ResizeObserver(() => {
      if (!box.current?.clientWidth || Math.abs(window.innerWidth - width) < width * 0.15) return;
      width = window.innerWidth;
      if (window.matchMedia('(pointer: coarse)').matches) fit();
    });
    watch.observe(box.current!);
    return () => watch.disconnect();
  }, [fit]);

  // React's wheel listener cannot stop the page from zooming, so add our own.
  useEffect(() => {
    const el = box.current!;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const wheel = e.deltaMode !== 0 || (e.deltaX === 0 && Math.abs(e.deltaY) >= 40);
      if (e.ctrlKey || e.metaKey) zoomAt(local(e), Math.exp(-clamp(e.deltaY, -50, 50) * 0.01));
      else if (wheel) zoomAt(local(e), e.deltaY < 0 ? 1.12 : 1 / 1.12);
      else setView((v) => ({ ...v, x: v.x - e.deltaX, y: v.y - e.deltaY }));
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [local, zoomAt]);

  // Half-drawn wires end when the simulation starts or Escape is pressed.
  useEffect(() => {
    if (locked) setDraft(null);
  }, [locked]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setDraft(null);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  // An undo may take away the part a wire was started from.
  useEffect(() => {
    if (draft && !pinPosition(doc, draft.from)) setDraft(null);
  }, [doc, draft]);

  const reach = (e: { pointerType: string }) =>
    clamp((e.pointerType === 'touch' ? 18 : 7) / view.k, 4, 14);

  /**
   * What a finger landed on. Fingers are wide and legs are close together, so the
   * body of a part means "move it" and only its ends mean "start a wire".
   */
  const fingerOn = (at: Point): { part: string; pin: PinRef | null; small: boolean } | null => {
    const small = (point: Point) => {
      const id = partAt(doc, point);
      const part = id ? doc.parts.find((q) => q.id === id) : undefined;
      return part && !isBreadboard(part.type) ? part : undefined;
    };
    let part = small(at);
    // Zoomed out, a part can be thinner than a fingertip.
    if (!part && view.k < 0.9) {
      const near = 8 / view.k;
      for (const [x, y] of [
        [0, -near],
        [-near, 0],
        [near, 0],
        [0, near],
      ] as const) {
        part ??= small({ x: at.x + x, y: at.y + y });
      }
    }
    const def = part && partDef(part.type);
    if (!part || !def) return null;
    const edges = bounds(part, def);
    const middle = { x: (edges.left + edges.right) / 2, y: (edges.top + edges.bottom) / 2 };
    let best = Math.min(
      reach({ pointerType: 'touch' }),
      Math.hypot(at.x - middle.x, at.y - middle.y),
    );
    let pin: PinRef | null = null;
    for (const { name } of def.pins) {
      const q = pinPosition(doc, { part: part.id, pin: name });
      const gap = q ? Math.hypot(at.x - q.x, at.y - q.y) : Infinity;
      if (gap < best) [best, pin] = [gap, { part: part.id, pin: name }];
    }
    // On a big part a wire lying across it can be meant; a small one is all finger.
    const width = Math.min(edges.right - edges.left, edges.bottom - edges.top) * view.k;
    return { part: part.id, pin, small: width < 44 };
  };

  /**
   * The wire that was pressed. Wires lie across breadboards, where there is a
   * hole under every point: a press right on a wire means the wire, not a hole
   * it covers. Its own ends and the pins of parts still start a new wire.
   */
  const wireOn = (e: ReactPointerEvent, at: Point, pin: PinRef | null) => {
    if (locked || draft) return null;
    const near = clamp((e.pointerType === 'touch' ? 16 : 11) / view.k, 4, 20);
    const isEnd = (w: CircuitWire) => same(pin, w.from) || same(pin, w.to);
    const picked = doc.wires.find((w) => w.id === selection.wires[0]);
    if (picked && selection.wires.length === 1 && !isEnd(picked)) {
      const index = cornerNear(picked, at, near);
      if (index !== null) return { wire: picked.id, index };
    }
    const el = e.target as Element;
    const id = el.closest('[data-wire]')?.getAttribute('data-wire');
    const wire = doc.wires.find((w) => w.id === id);
    if (!wire) return null;
    if (pin) {
      const onBoard = isBreadboard(doc.parts.find((q) => q.id === pin.part)?.type ?? '');
      if (!onBoard || isEnd(wire) || !el.hasAttribute('data-line')) return null;
    }
    return { wire: wire.id, index: cornerNear(wire, at, near) };
  };

  const hoverPin = (next: PinRef | null, at: Point) => {
    if (!same(next, hover?.ref ?? null)) probe(next);
    setHover(next ? { ref: next, at } : null);
  };

  const finishWire = (to: PinRef) => {
    if (!draft) return;
    const result = addWire(useCircuit.getState().doc, draft.from, to, draft.points);
    setDraft(null);
    if (!result) return;
    useCircuit.getState().commit(result.doc);
    useCircuit.getState().select({ wires: [result.id] });
  };

  const onPointerDown = (e: ReactPointerEvent) => {
    const p = local(e);
    pointers.current.set(e.pointerId, p);
    const store = useCircuit.getState();

    if (pointers.current.size === 2) {
      // A second finger: undo what the first one started and zoom instead.
      const g = gesture.current;
      if (g?.kind === 'move' || g?.kind === 'corner') store.preview(undoDoc.current ?? g.before);
      dragging(false);
      setMarquee(null);
      if (g?.kind === 'wire') setDraft(null);
      const [a, b] = [...pointers.current.values()] as [Point, Point];
      gesture.current = {
        kind: 'pinch',
        view: viewRef.current,
        mid: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 },
        gap: Math.hypot(a.x - b.x, a.y - b.y) || 1,
      };
      return;
    }
    if (pointers.current.size > 2) return;

    const at = world(p);
    const pan = (clear: boolean): Gesture => ({ kind: 'pan', at: p, view, moved: false, clear });

    if (e.button === 1) {
      gesture.current = pan(false);
      box.current!.setPointerCapture(e.pointerId);
      return;
    }
    if (e.button === 2) {
      setDraft(null);
      return;
    }

    if (running) {
      const id = partAt(doc, at);
      store.select(id ? { parts: [id] } : {});
      // Let the part itself have the press; empty space still pans.
      const onPart = id && !isBreadboard(doc.parts.find((q) => q.id === id)!.type);
      if (!onPart) {
        gesture.current = pan(false);
        box.current!.setPointerCapture(e.pointerId);
      }
      hoverPin(pinAt(doc, at, reach(e)), p);
      return;
    }

    box.current!.setPointerCapture(e.pointerId);
    // While a wire is being drawn, any pin under the finger may end it.
    const finger = e.pointerType === 'touch' && !draft ? fingerOn(at) : null;
    const pressed = locked ? null : finger ? finger.pin : pinAt(doc, at, reach(e));
    const grab = wireOn(e, at, pressed);
    const pin = grab ? null : pressed;

    if (draft) {
      if (pin && !same(pin, draft.from)) finishWire(pin);
      else if (!pin) {
        setDraft({ ...draft, points: [...draft.points, [Math.round(at.x), Math.round(at.y)]], at });
      }
      gesture.current = null;
      return;
    }
    if (pin) {
      setDraft({ from: pin, points: [], at });
      gesture.current = { kind: 'wire', at: p };
      return;
    }

    if (grab && !finger?.small) {
      const { wire, index } = grab;
      const last = lastCorner.current;
      const twice = last.wire === wire && last.index === index && e.timeStamp - last.time < 400;
      lastCorner.current = { wire, index: twice ? -1 : (index ?? -1), time: e.timeStamp };
      store.select({ wires: [wire] });
      if (twice && index !== null) {
        store.commit(
          editWire(doc, wire, (w) => ({ ...w, points: w.points.filter((_, i) => i !== index) })),
        );
        gesture.current = null;
        return;
      }
      gesture.current = {
        kind: 'corner',
        wire,
        index,
        before: doc,
        at: p,
        from: at,
        moved: false,
      };
      return;
    }

    const id = finger?.part ?? partAt(doc, at);
    if (id && !locked) {
      const chosen = selection.parts.includes(id)
        ? selection.parts
        : e.shiftKey
          ? [...selection.parts, id]
          : [id];
      if (e.shiftKey && selection.parts.includes(id)) {
        store.select({ parts: selection.parts.filter((s) => s !== id) });
        gesture.current = null;
        return;
      }
      store.select({ parts: chosen });
      gesture.current = {
        kind: 'move',
        ids: withPlugged(doc, chosen),
        from: at,
        before: doc,
        at: p,
        moved: false,
      };
      return;
    }
    if (e.shiftKey) {
      gesture.current = { kind: 'marquee', from: at };
      setMarquee({ a: at, b: at });
      return;
    }
    gesture.current = pan(true);
  };

  const onPointerMove = (e: ReactPointerEvent) => {
    const p = local(e);
    if (pointers.current.has(e.pointerId)) pointers.current.set(e.pointerId, p);
    const at = world(p);
    const g = gesture.current;
    const store = useCircuit.getState();

    if (draft) setDraft((d) => d && { ...d, at });
    if (!g || g.kind === 'wire') {
      const pin = pinAt(doc, at, reach(e));
      hoverPin(!g && wireOn(e, at, pin) ? null : pin, p);
    } else if (hover) hoverPin(null, p);
    if (!g) return;

    switch (g.kind) {
      case 'pinch': {
        const [a, b] = [...pointers.current.values()];
        if (!a || !b) return;
        const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
        const k = clamp((g.view.k * Math.hypot(a.x - b.x, a.y - b.y)) / g.gap, MIN_ZOOM, MAX_ZOOM);
        setView({
          k,
          x: mid.x - ((g.mid.x - g.view.x) / g.view.k) * k,
          y: mid.y - ((g.mid.y - g.view.y) / g.view.k) * k,
        });
        return;
      }
      case 'pan':
        if (!g.moved && Math.hypot(p.x - g.at.x, p.y - g.at.y) < 4) return;
        g.moved = true;
        setView({ ...g.view, x: g.view.x + p.x - g.at.x, y: g.view.y + p.y - g.at.y });
        return;
      case 'move': {
        if (!g.moved && Math.hypot(p.x - g.at.x, p.y - g.at.y) < 4) return;
        g.moved = true;
        dragging(true);
        let [dx, dy] = [Math.round(at.x - g.from.x), Math.round(at.y - g.from.y)];
        if (g.ids.length === 1) {
          const part = g.before.parts.find((q) => q.id === g.ids[0]);
          if (part) {
            const snapped = snapToHoles(g.before, { ...part, x: part.x + dx, y: part.y + dy });
            [dx, dy] = [snapped.x - part.x, snapped.y - part.y];
          }
        }
        store.preview(move(g.before, g.ids, dx, dy));
        return;
      }
      case 'corner': {
        if (!g.moved && Math.hypot(p.x - g.at.x, p.y - g.at.y) < 5) return;
        g.moved = true;
        lastCorner.current.index = -1;
        dragging(true);
        const line = lineOf(g.before, g.wire);
        if (!line) return;
        if (g.index === null) {
          g.index = cornerIndex(line, g.from);
          line.splice(g.index + 1, 0, g.from);
          g.before = editWire(g.before, g.wire, (q) => ({
            ...q,
            points: [
              ...q.points.slice(0, g.index!),
              [g.from.x, g.from.y],
              ...q.points.slice(g.index!),
            ],
          }));
        }
        const i = g.index;
        const spot = tidyCorner(
          [Math.round(at.x), Math.round(at.y)],
          [line[i], line[i + 2]].filter((q) => q !== undefined),
          6 / view.k,
        );
        store.preview(
          editWire(g.before, g.wire, (w) => ({
            ...w,
            points: w.points.map((q, n) => (n === i ? spot : q)),
          })),
        );
        return;
      }
      case 'marquee':
        setMarquee({ a: g.from, b: at });
        return;
    }
  };

  const undoDoc = useRef<CircuitDoc | null>(null);
  if (!gesture.current) undoDoc.current = doc;

  const onPointerUp = (e: ReactPointerEvent) => {
    pointers.current.delete(e.pointerId);
    dragging(false);
    const g = gesture.current;
    const store = useCircuit.getState();
    const p = local(e);
    const at = world(p);
    if (g?.kind === 'pinch') {
      if (pointers.current.size === 0) gesture.current = null;
      return;
    }
    gesture.current = null;
    if (!g) return;
    if (g.kind === 'wire') {
      // Dragged from pin to pin. A plain click leaves the wire on the pointer.
      const pin = pinAt(doc, at, reach(e));
      if (draft && pin && !same(pin, draft.from)) finishWire(pin);
      else if (Math.hypot(p.x - g.at.x, p.y - g.at.y) > 12) setDraft(null);
    } else if (g.kind === 'move' && g.moved) {
      store.settle(g.before);
    } else if (g.kind === 'move' && !e.shiftKey) {
      const id = (e.pointerType === 'touch' && fingerOn(at)?.part) || partAt(doc, at);
      if (id) store.select({ parts: [id] });
    } else if (g.kind === 'corner' && g.moved && undoDoc.current) {
      // A bend dropped back on the line is no longer a bend.
      const line = lineOf(store.doc, g.wire);
      if (line && g.index !== null && isFlatCorner(line, g.index, 4 / view.k)) {
        store.preview(
          editWire(store.doc, g.wire, (w) => ({
            ...w,
            points: w.points.filter((_, i) => i !== g.index),
          })),
        );
      }
      const points = (d: CircuitDoc) =>
        JSON.stringify(d.wires.find((w) => w.id === g.wire)?.points);
      if (points(useCircuit.getState().doc) === points(undoDoc.current)) {
        store.preview(undoDoc.current);
      } else store.settle(undoDoc.current);
    } else if (g.kind === 'pan' && g.clear && !g.moved) {
      if (locked) onLocked();
      store.select({});
    } else if (g.kind === 'marquee' && marquee) {
      const [l, r] = [Math.min(g.from.x, at.x), Math.max(g.from.x, at.x)];
      const [t, b] = [Math.min(g.from.y, at.y), Math.max(g.from.y, at.y)];
      const inside = doc.parts.filter((q) => {
        const box = bounds(q, partDef(q.type)!);
        return box.left >= l && box.right <= r && box.top >= t && box.bottom <= b;
      });
      const ids = new Set(inside.map((q) => q.id));
      store.select({
        parts: [...ids],
        wires: doc.wires.filter((w) => ids.has(w.from.part) && ids.has(w.to.part)).map((w) => w.id),
      });
      setMarquee(null);
    }
  };

  const onPointerCancel = (e: ReactPointerEvent) => {
    pointers.current.delete(e.pointerId);
    dragging(false);
    const g = gesture.current;
    if ((g?.kind === 'move' || g?.kind === 'corner') && undoDoc.current) {
      useCircuit.getState().preview(undoDoc.current);
    }
    gesture.current = null;
    setMarquee(null);
  };

  // ── What is joined to the pin under the pointer ──
  const joined = useMemo(() => connect(doc), [doc]);
  const lit = useMemo(() => {
    if (!hover || !pinPosition(doc, hover.ref)) return null;
    const root = joined.find(hover.ref);
    const dots: Point[] = [];
    for (const part of doc.parts) {
      const def = partDef(part.type);
      for (const pin of def?.pins ?? []) {
        if (joined.find({ part: part.id, pin: pin.name }) === root)
          dots.push(toWorld(part, def!, pin));
      }
    }
    const wires = new Set(doc.wires.filter((w) => joined.find(w.from) === root).map((w) => w.id));
    return { dots, wires };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [doc, joined, hover?.ref.part, hover?.ref.pin]);

  const boardsFirst = useMemo(
    () =>
      [...doc.parts].sort((a, b) => Number(isBreadboard(b.type)) - Number(isBreadboard(a.type))),
    [doc.parts],
  );
  const drawn = useMemo(
    () =>
      doc.wires.flatMap((w) => {
        const [a, b] = [pinPosition(doc, w.from), pinPosition(doc, w.to)];
        return a && b ? [{ w, a, b, d: wirePath(a, b, w.points) }] : [];
      }),
    [doc],
  );
  const warned = useMemo(() => new Map(warnings.map((w) => [w.part, w])), [warnings]);
  const hoverType = hover && doc.parts.find((p) => p.id === hover.ref.part)?.type;
  const draftFrom = draft && pinPosition(doc, draft.from);
  const target =
    hover && draft && !same(hover.ref, draft.from) ? pinPosition(doc, hover.ref) : null;

  return (
    <div
      ref={box}
      data-testid="circuit-canvas"
      className="peer absolute inset-0 overflow-hidden bg-ed-well select-none"
      style={{
        touchAction: 'none',
        cursor: draft || (hover && !locked) ? 'crosshair' : undefined,
        backgroundImage:
          'radial-gradient(var(--ed-grid-dot, rgba(120,120,140,.18)) 1px, transparent 1px)',
        backgroundSize: `${19.2 * view.k}px ${19.2 * view.k}px`,
        backgroundPosition: `${view.x}px ${view.y}px`,
      }}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerCancel}
      onPointerLeave={() => !gesture.current && hover && hoverPin(null, hover.at)}
      onContextMenu={(e) => e.preventDefault()}
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        e.preventDefault();
        const type = e.dataTransfer.getData('text/circuit-part');
        if (type) onAdd(type, world(local(e)));
      }}
    >
      <div
        style={{
          position: 'absolute',
          transform: `translate(${view.x}px, ${view.y}px) scale(${view.k})`,
          transformOrigin: '0 0',
        }}
      >
        {boardsFirst.map((part) => (
          <PartView key={part.id} part={part} running={running} />
        ))}

        <svg
          width={1}
          height={1}
          style={{
            position: 'absolute',
            left: 0,
            top: 0,
            overflow: 'visible',
            pointerEvents: 'none',
          }}
        >
          {drawn.map(({ w, a, b, d }) => {
            const picked = selection.wires.includes(w.id);
            const glow = lit?.wires.has(w.id);
            return (
              <g
                key={w.id}
                data-wire={w.id}
                style={{
                  pointerEvents: running ? 'none' : 'stroke',
                  cursor: draft || locked ? undefined : 'pointer',
                }}
              >
                <path d={d} fill="none" stroke="transparent" strokeWidth={12} />
                {(picked || glow) && (
                  <path
                    d={d}
                    fill="none"
                    stroke={picked ? 'var(--ed-accent)' : '#facc15'}
                    strokeWidth={9}
                    opacity={0.45}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                )}
                <path
                  data-line
                  d={d}
                  fill="none"
                  stroke="#0006"
                  strokeWidth={4.6}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
                <path
                  data-line
                  d={d}
                  fill="none"
                  stroke={w.color}
                  strokeWidth={3.2}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
                {[a, b].map((q, i) => (
                  <circle
                    key={i}
                    cx={q.x}
                    cy={q.y}
                    r={2.8}
                    fill={w.color}
                    stroke="#0008"
                    strokeWidth={0.8}
                  />
                ))}
                {picked &&
                  !locked &&
                  w.points.map(([x, y], i) => (
                    <circle
                      key={i}
                      data-corner={i}
                      cx={x}
                      cy={y}
                      r={5}
                      fill="#fff"
                      stroke="var(--ed-accent)"
                      strokeWidth={2}
                      style={{ pointerEvents: 'all', cursor: 'move' }}
                    />
                  ))}
              </g>
            );
          })}

          {selection.parts.map((id) => {
            const part = doc.parts.find((p) => p.id === id);
            const def = part && partDef(part.type);
            if (!part || !def) return null;
            const b = bounds(part, def);
            return (
              <rect
                key={id}
                x={b.left - 5}
                y={b.top - 5}
                width={b.right - b.left + 10}
                height={b.bottom - b.top + 10}
                rx={6}
                fill="none"
                stroke="var(--ed-accent)"
                strokeWidth={1.6 / view.k}
                strokeDasharray={`${5 / view.k} ${4 / view.k}`}
              />
            );
          })}

          {lit?.dots.map((p, i) => (
            <circle
              key={i}
              cx={p.x}
              cy={p.y}
              r={3.4}
              fill="none"
              stroke="#f59e0b"
              strokeWidth={1.6}
            />
          ))}

          {draft && draftFrom && (
            <path
              d={wirePath(draftFrom, target ?? draft.at, draft.points)}
              fill="none"
              stroke="var(--ed-accent)"
              strokeWidth={3.2}
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeDasharray={target ? undefined : '7 6'}
            />
          )}
          {target && <circle cx={target.x} cy={target.y} r={6} fill="var(--ed-go)" opacity={0.7} />}
          {marquee && (
            <rect
              x={Math.min(marquee.a.x, marquee.b.x)}
              y={Math.min(marquee.a.y, marquee.b.y)}
              width={Math.abs(marquee.a.x - marquee.b.x)}
              height={Math.abs(marquee.a.y - marquee.b.y)}
              fill="var(--ed-accent)"
              fillOpacity={0.12}
              stroke="var(--ed-accent)"
              strokeWidth={1 / view.k}
            />
          )}
        </svg>

        {doc.parts.map((part) => {
          const w = warned.get(part.id);
          const def = partDef(part.type);
          if (!w || !def) return null;
          const b = bounds(part, def);
          return (
            <span
              key={part.id}
              title={w.message}
              style={{ position: 'absolute', left: b.right - 8, top: b.top - 14 }}
              className={`grid place-items-center w-6 h-6 rounded-full shadow text-white ${
                w.level === 'danger'
                  ? 'bg-red-600'
                  : w.level === 'warning'
                    ? 'bg-amber-500'
                    : 'bg-sky-500'
              }`}
            >
              <TriangleAlert size={14} />
            </span>
          );
        })}
      </div>

      {hover && hoverType && (
        <PinTip at={hover.at} text={pinLabel(hoverType, hover.ref.pin)} running={running} />
      )}
    </div>
  );
});

function editWire(doc: CircuitDoc, id: string, fn: (w: CircuitWire) => CircuitWire): CircuitDoc {
  return { ...doc, wires: doc.wires.map((w) => (w.id === id ? fn(w) : w)) };
}

function PinTip({ at, text, running }: { at: Point; text: string; running: boolean }) {
  const volts = useSyncExternalStore(watchVolts, probeVolts);
  return (
    <div
      className="absolute z-20 pointer-events-none px-2 py-1 rounded-md bg-slate-900 text-white text-xs font-semibold whitespace-nowrap shadow-lg"
      style={{ left: at.x + 14, top: at.y - 34 }}
    >
      {text}
      {running && volts !== undefined && (
        <span className="ml-1.5 text-amber-300 tabular-nums">{volts.toFixed(2)} V</span>
      )}
    </div>
  );
}
