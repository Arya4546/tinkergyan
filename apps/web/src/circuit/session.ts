/** session.ts — starts, stops and talks to a running simulation. */
import { create } from 'zustand';
import type { CompileError } from '../stores/editor.store';
import { api } from '../services/api';
import { isFeatureOff } from '../lib/features';
import { SoundBoard } from './sound';
import { boardOf, fqbnOf } from './store';
import { toSimInput } from './netlist';
import { partDef } from './parts/catalog';
import type { CircuitDoc, FromWorker, PartState, PinRef, SimWarning, ToWorker } from './types';

const SERIAL_LIMIT = 30_000;

export type Status = 'idle' | 'building' | 'running' | 'paused';

interface Session {
  status: Status;
  timeMs: number;
  speed: number;
  rate: number;
  serial: string;
  warnings: SimWarning[];
  errors: CompileError[];
  /** Why the last start failed, in words for students. */
  problem: string | null;
  /** The compiler's own output, for those who want it. */
  details: string | null;
  muted: boolean;
  /** The admin switched the simulator off while the page was open. */
  switchedOff: boolean;
}

const IDLE: Session = {
  status: 'idle',
  timeMs: 0,
  speed: 1,
  rate: 1,
  serial: '',
  warnings: [],
  errors: [],
  problem: null,
  details: null,
  muted: false,
  switchedOff: false,
};
export const useSession = create<Session>()(() => IDLE);
const set = useSession.setState;

// Part states change up to 40 times a second. They live outside React; each
// part on screen subscribes only to its own.
const states = new Map<string, PartState>();
const watchers = new Map<string, Set<() => void>>();
export const partState = (id: string) => states.get(id);
export function watchPart(id: string, fn: () => void) {
  let list = watchers.get(id);
  if (!list) watchers.set(id, (list = new Set()));
  list.add(fn);
  return () => void list.delete(fn);
}
const notify = (id: string) => watchers.get(id)?.forEach((fn) => fn());

let volts: number | undefined;
const voltWatchers = new Set<() => void>();
export const probeVolts = () => volts;
export function watchVolts(fn: () => void) {
  voltWatchers.add(fn);
  return () => void voltWatchers.delete(fn);
}

let worker: Worker | null = null;
let netOf: (ref: PinRef) => number | null = () => null;
const sound = new SoundBoard();
/** Goes up on every start and stop, so a late compile result is ignored. */
let run = 0;
let built: { key: string; hex: string } | null = null;

const send = (m: ToWorker) => worker?.postMessage(m);

interface BuildResult {
  success: boolean;
  hexBase64?: string;
  stderr?: string;
  errors?: CompileError[];
}

export async function start(doc: CircuitDoc, code: string): Promise<void> {
  end();
  const mine = ++run;
  set({ errors: [], problem: null, details: null, warnings: [], serial: '', timeMs: 0, speed: 1 });
  if (doc.parts.length === 0) {
    set({ problem: 'Your circuit is empty. Add some parts first.' });
    return;
  }
  // Must happen inside the click, or browsers keep the sound off.
  sound.unlock();

  let hex: string | undefined;
  const board = boardOf(doc);
  if (board) {
    if (!code.trim()) {
      set({ problem: 'There is no code yet. Open Code and add some blocks.' });
      return;
    }
    const fqbn = fqbnOf(doc);
    const key = `${fqbn}\n${code}`;
    if (built?.key === key) hex = built.hex;
    else {
      set({ status: 'building' });
      try {
        const { data } = await api.post(
          '/circuits/compile',
          { code, board: fqbn },
          { timeout: 120_000 },
        );
        if (mine !== run) return;
        const result = data.data.result as BuildResult;
        if (!result.success || !result.hexBase64) {
          const errors = (result.errors ?? []).filter((e) => e.severity === 'error');
          set({
            status: 'idle',
            errors: result.errors ?? [],
            details: result.stderr?.trim() || null,
            problem: errors.length
              ? `Your code has ${errors.length === 1 ? 'a mistake' : `${errors.length} mistakes`}. Line ${errors[0]!.line}: ${errors[0]!.message}`
              : 'Your code could not be built. Check it and try again.',
          });
          return;
        }
        hex = atob(result.hexBase64);
        built = { key, hex };
      } catch (err) {
        if (mine !== run) return;
        set({
          status: 'idle',
          problem: describe(err),
          ...(isFeatureOff(err) && { switchedOff: true }),
        });
        return;
      }
    }
  }

  const { netOf: lookup, ...input } = toSimInput(doc, hex);
  netOf = lookup;
  const w = new Worker(new URL('./engine/sim.worker.ts', import.meta.url), { type: 'module' });
  worker = w;
  w.onmessage = ({ data }: MessageEvent<FromWorker>) => mine === run && receive(data);
  w.onerror = () => {
    if (mine !== run) return;
    stop();
    set({ problem: 'The simulator could not start. Please reload the page and try again.' });
  };
  send({ type: 'start', input });
  // Sliders and switches start where the student left them.
  for (const part of doc.parts) {
    for (const c of partDef(part.type)?.controls ?? []) {
      const value = part.props[c.name];
      if (c.kind !== 'button' && value !== undefined) touch(part.id, c.name, value);
    }
  }
  const { rate } = useSession.getState();
  if (rate !== 1) send({ type: 'rate', rate });
  set({ status: 'running' });
}

function receive(m: FromWorker) {
  switch (m.type) {
    case 'frame':
      for (const [id, state] of Object.entries(m.states)) {
        states.set(id, state);
        if (typeof state.frequency === 'number') sound.play(id, state.frequency);
        notify(id);
      }
      if (m.volts !== volts) {
        volts = m.volts;
        voltWatchers.forEach((fn) => fn());
      }
      // The clock shows tenths of a second: no need to redraw it more often.
      if (Math.floor(m.timeMs / 100) !== Math.floor(useSession.getState().timeMs / 100)) {
        set({ timeMs: m.timeMs, speed: m.speed });
      }
      break;
    case 'serial':
      set((s) => ({ serial: (s.serial + m.text).slice(-SERIAL_LIMIT) }));
      break;
    case 'warning':
      set((s) => ({ warnings: [...s.warnings, m.warning] }));
      break;
    case 'error':
      stop();
      set({ problem: m.message });
      break;
  }
}

function describe(err: unknown): string {
  const e = err as {
    response?: { status?: number; data?: { error?: { message?: string } } };
    code?: string;
  };
  if (e.response?.data?.error?.message) return e.response.data.error.message;
  if (e.code === 'ECONNABORTED') return 'Building the code took too long. Please try again.';
  if (!e.response) return 'No internet connection. Building your code needs the internet.';
  return 'The server could not build your code. Please try again in a moment.';
}

function end() {
  worker?.terminate();
  worker = null;
  sound.silence();
  volts = undefined;
  const ids = [...states.keys()];
  states.clear();
  ids.forEach(notify);
}

/** Stop and return every part to rest. */
export function stop() {
  run++;
  end();
  set({ status: 'idle' });
}

/** Forget everything, when leaving the page. */
export function closeSession() {
  stop();
  const { muted } = useSession.getState();
  set({ ...IDLE, muted });
}

export function pause(paused: boolean) {
  send({ type: 'pause', paused });
  if (paused) sound.silence();
  set({ status: paused ? 'paused' : 'running' });
}

export const pressReset = () => send({ type: 'reset' });

export function setRate(rate: number) {
  set({ rate });
  send({ type: 'rate', rate });
}

export function setMuted(muted: boolean) {
  set({ muted });
  sound.mute(muted);
}

export const touch = (part: string, name: string, value: number | string | boolean) =>
  send({ type: 'input', part, name, value });

export function sendSerial(text: string) {
  send({ type: 'serial', text });
}

export const clearSerial = () => set({ serial: '' });

export function probe(ref: PinRef | null) {
  if (!worker) return;
  const net = ref && netOf(ref);
  volts = undefined;
  send({ type: 'probe', net });
}
