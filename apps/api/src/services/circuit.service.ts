/**
 * circuit.service.ts — builds a sketch for the circuit simulator.
 *
 * Uses the same arduino-cli build as USB upload, plus a small memory of recent
 * builds: students press Start again and again while changing only the wiring,
 * and those runs should not queue for the compiler behind real uploads.
 */
import { createHash } from 'node:crypto';
import { CompileService, type CompileResult } from './compile.service';

export const CIRCUIT_BOARDS = ['arduino:avr:uno', 'arduino:avr:nano', 'arduino:avr:mega'] as const;
export type CircuitBoard = (typeof CIRCUIT_BOARDS)[number];

const MAX_ENTRIES = 200;
const TTL_MS = 30 * 60 * 1000;

const cache = new Map<string, { at: number; result: CompileResult }>();
/** Builds in progress, so a class pressing Start on the same code builds it once. */
const running = new Map<string, Promise<CompileResult>>();

export class CircuitService {
  static async compile(userId: string, code: string, board: CircuitBoard) {
    const key = createHash('sha256').update(`${board}\n${code}`).digest('hex');

    const hit = cache.get(key);
    if (hit && Date.now() - hit.at < TTL_MS) {
      // Re-insert: Map keeps insertion order, so the oldest-used entry is first.
      cache.delete(key);
      cache.set(key, hit);
      return { ...hit.result, cached: true };
    }

    const pending = running.get(key);
    if (pending) return { ...(await pending), cached: true };

    const build = CompileService.compile(userId, { code, board, target: 'firmware' });
    running.set(key, build);
    try {
      const result = await build;
      // Failed builds are not remembered: the cause may be the server, not the code.
      if (result.success && result.hexBase64) {
        cache.set(key, { at: Date.now(), result });
        const oldest = cache.keys().next().value;
        if (cache.size > MAX_ENTRIES && oldest) cache.delete(oldest);
      }
      return { ...result, cached: false };
    } finally {
      running.delete(key);
    }
  }
}
