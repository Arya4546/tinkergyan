/**
 * sim.worker.ts — runs the circuit away from the page, so blocks, scrolling and
 * typing stay smooth even while the Arduino is busy.
 */
import type { FromWorker, ToWorker } from '../types';
import { CPU_HZ } from './avr';
import { CircuitError, Simulator } from './simulator';

const FRAME_MS = 1000 / 40;
/** Longest stretch of work before looking at messages again. */
const BUDGET_MS = 22;

let sim: Simulator | null = null;
let paused = false;
let rate = 1;
let timer: ReturnType<typeof setTimeout> | undefined;
let serial: number[] = [];
let lastTick = 0;
let speed = 1;
let probe: number | null = null;

const post = (m: FromWorker) => postMessage(m);
// Keeps characters that arrive in two halves (°, é, हिन्दी) in one piece.
let decoder = new TextDecoder();

function flushSerial() {
  if (serial.length === 0) return;
  const text = decoder.decode(new Uint8Array(serial), { stream: true });
  serial = [];
  if (text) post({ type: 'serial', text });
}

function stopWith(error: unknown) {
  sim = null;
  clearTimeout(timer);
  const message =
    error instanceof CircuitError
      ? error.message
      : 'The simulator stopped because of an unexpected problem. Please press Start again.';
  if (!(error instanceof CircuitError)) console.error(error);
  post({ type: 'error', message });
}

function tick() {
  if (!sim) return;
  try {
    const now = performance.now();
    // After a hidden tab or a slow moment, carry on from here: no fast-forward.
    const elapsed = Math.min(now - lastTick, 100);
    lastTick = now;
    if (!paused) {
      const wanted = (elapsed / 1000) * CPU_HZ * rate;
      const from = sim.now();
      const target = from + wanted;
      const slice = 40_000;
      while (sim.now() < target && performance.now() - now < BUDGET_MS) {
        sim.advance(Math.min(target, sim.now() + slice));
      }
      const done = (sim.now() - from) / Math.max(1, wanted);
      speed = speed * 0.9 + Math.min(1, done) * 0.1;
    }
    post({
      type: 'frame',
      states: sim.frame(),
      timeMs: sim.timeMs,
      speed: speed * rate,
      ...(probe !== null && { volts: sim.volts(probe) ?? 0 }),
    });
    flushSerial();
    timer = setTimeout(tick, Math.max(0, FRAME_MS - (performance.now() - now)));
  } catch (error) {
    stopWith(error);
  }
}

onmessage = ({ data }: MessageEvent<ToWorker>) => {
  try {
    switch (data.type) {
      case 'start':
        clearTimeout(timer);
        serial = [];
        decoder = new TextDecoder();
        paused = false;
        speed = 1;
        probe = null;
        sim = new Simulator(data.input);
        sim.onSerial = (byte) => {
          // A sketch printing non-stop must not fill the memory between frames.
          if (serial.length < 20_000) serial.push(byte);
        };
        sim.onWarning = (warning) => post({ type: 'warning', warning });
        sim.replayWarnings();
        lastTick = performance.now();
        tick();
        break;
      case 'input':
        sim?.input(data.part, data.name, data.value);
        break;
      case 'serial':
        sim?.sendSerial(data.text);
        break;
      case 'pause':
        paused = data.paused;
        break;
      case 'rate':
        rate = data.rate;
        break;
      case 'probe':
        probe = data.net;
        break;
      case 'reset':
        sim?.reset();
        break;
    }
  } catch (error) {
    stopWith(error);
  }
};
