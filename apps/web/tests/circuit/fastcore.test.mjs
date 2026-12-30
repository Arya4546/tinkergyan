// The fast instruction loop against avr8js itself: every compiled sketch runs on
// both, and registers, memory, position and time must agree all the way.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { avrInstruction } from 'avr8js';
import { load } from './circuit.mjs';

const [{ Avr }, { FastCore }, { BOARDS }] = await Promise.all(
  ['engine/avr.ts', 'engine/fastcore.ts', 'engine/chips.ts'].map(load),
);
const { CPU } = await import('avr8js');
const folder = new URL('./fixtures/', import.meta.url);

/** The loop as avr8js documents it. */
class Slow extends Avr {
  run(until) {
    this.limit = until;
    while (this.cpu.cycles < this.limit) {
      avrInstruction(this.cpu);
      this.cpu.tick();
    }
  }
}

const random = (seed) => () => (seed = (seed * 48271) % 2147483647) / 2147483647;

for (const file of fs.readdirSync(folder).filter((f) => f.endsWith('.hex'))) {
  test(`same as avr8js: ${file}`, () => {
    const hex = fs.readFileSync(new URL(file, folder), 'utf8');
    const chips = [Avr, Slow].map((Kind) => {
      const chip = new Kind(hex, file.startsWith('mega') ? BOARDS.mega.chip : BOARDS.uno.chip);
      const log = [];
      const dice = random(7);
      chip.onPin = (pin, drive) => log.push(`${pin}${drive}@${chip.cpu?.cycles}`);
      chip.onSerial = (byte) => log.push(byte);
      chip.readAnalog = () => dice() * 5;
      chip.reset();
      return { chip, log };
    });
    const dice = random(11);
    let until = 0;
    for (let i = 0; i < 900; i++) {
      until += Math.floor(dice() * 20_000) + 1;
      const [pin, high] = [2 + Math.floor(dice() * 12), dice() < 0.5];
      for (const { chip } of chips) {
        chip.run(until);
        // Inputs change at odd moments, so interrupts arrive in the middle of things.
        chip.setInput(pin, high);
        if (i % 50 === 0) chip.sendSerial('5a\n');
      }
      const [a, b] = chips.map(({ chip }) => chip.cpu);
      if (a.pc !== b.pc || a.cycles !== b.cycles || Buffer.compare(a.data, b.data) !== 0) {
        assert.fail(
          `differs after ${until} cycles: pc ${a.pc}/${b.pc}, time ${a.cycles}/${b.cycles}`,
        );
      }
    }
    assert.deepEqual(chips[0].log, chips[1].log);
  });
}

test('every possible instruction, with random registers', () => {
  const dice = random(23);
  const any = (n) => Math.floor(dice() * n);
  const seen = new Map();
  for (const { bytes, ram, size } of [
    { bytes: 32_768, ram: 0x100, size: 0x8a0 },
    { bytes: 262_144, ram: 0x200, size: 0x2100 },
  ]) {
    const cpus = [0, 1].map(() => new CPU(new Uint16Array(bytes / 2), size));
    const words = bytes / 2;
    for (let round = 0; round < 2; round++) {
      const flash = Uint16Array.from({ length: words }, () => any(65536));
      for (let i = 0; i < 65536 && i < words; i++) flash[i] = (i * 40503 + round * 16384) & 65535;
      for (const cpu of cpus) cpu.progMem.set(flash);
      const core = new FastCore(cpus[0], ram);
      for (let pc = 0; pc < Math.min(words - 4, 65536); pc++) {
        const data = Uint8Array.from({ length: 32 }, () =>
          any(6) ? any(256) : [0, 1, 127, 128, 255][any(5)],
        );
        // Pointers mostly into memory, sometimes at the hardware or outside.
        for (const at of [26, 28, 30])
          if (any(5)) data[at + 1] = 1 + any((cpus[0].data.length >> 8) - 1);
        const [flags, sp] = [any(256), any(20) ? ram + any(1500) : any(ram)];
        for (const cpu of cpus) {
          cpu.data.set(data);
          cpu.data[95] = flags;
          cpu.data[93] = sp;
          cpu.data[94] = sp >> 8;
          cpu.pc = pc;
          cpu.cycles = 100;
        }
        core.step(0);
        avrInstruction(cpus[1]);
        const [a, b] = cpus;
        const same =
          a.pc % words === b.pc % words &&
          a.cycles === b.cycles &&
          Buffer.compare(a.data, b.data) === 0;
        if (!same) {
          seen.set(flash[pc].toString(16), `pc ${a.pc}/${b.pc} cycles ${a.cycles}/${b.cycles}`);
          b.data.set(a.data);
        }
      }
    }
  }
  assert.deepEqual([...seen].slice(0, 10), []);
});
