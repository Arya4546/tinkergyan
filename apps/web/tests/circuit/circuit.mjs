// Loads the circuit simulator through Vite, and builds small circuits for tests.
import fs from 'node:fs';
import { runnerImport } from 'vite';
const root = new URL('../..', import.meta.url).pathname;
export const load = async (file) =>
  (await runnerImport(`${root}src/circuit/${file}`, { root, configFile: false, logLevel: 'error' }))
    .module;

export const [{ Simulator, CircuitError }, netlist, catalog] = await Promise.all(
  ['engine/simulator.ts', 'netlist.ts', 'parts/catalog.ts'].map(load),
);

export const hex = (name) =>
  fs.readFileSync(new URL(`./fixtures/${name}.hex`, import.meta.url), 'utf8');

/** parts: { id: 'type' | ['type', props] }, wires: 'u.13 r.1' (first dot splits). */
export function doc(parts, wires = []) {
  const ref = (s) => ({ part: s.slice(0, s.indexOf('.')), pin: s.slice(s.indexOf('.') + 1) });
  return {
    version: 1,
    parts: Object.entries(parts).map(([id, p], i) => {
      const [type, props = {}] = Array.isArray(p) ? p : [p];
      return { id, type, x: i * 1000, y: 0, rotation: 0, props };
    }),
    wires: wires.map((w, i) => {
      const [from, to] = w.split(' ').map(ref);
      return { id: `w${i}`, from, to, color: 'red', points: [] };
    }),
  };
}

export function simulate(d, sketch) {
  const sim = new Simulator(netlist.toSimInput(d, sketch && hex(sketch)));
  const run = { sim, serial: '', warnings: [], states: {} };
  sim.onSerial = (b) => (run.serial += String.fromCharCode(b));
  sim.onWarning = (w) => run.warnings.push(w);
  sim.replayWarnings();
  /** Run for some milliseconds, drawing 40 frames a second like the page does. */
  run.ms = (ms) => {
    const end = sim.now() + ms * 16000;
    while (sim.now() < end) {
      sim.advance(Math.min(end, sim.now() + 400_000));
      for (const [id, s] of Object.entries(sim.frame()))
        run.states[id] = { ...run.states[id], ...s };
    }
    return run;
  };
  return run;
}
