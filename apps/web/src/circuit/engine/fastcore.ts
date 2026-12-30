/**
 * fastcore.ts — runs the chip's instructions quickly, so circuits keep up with
 * real time on phones too.
 *
 * avr8js finds out what each instruction is every time it runs, by trying up to
 * a hundred patterns. Here the program is sorted out once, before it starts.
 * Everything that touches the hardware (pins, timers, serial, interrupts) and
 * every rare instruction still goes to avr8js, so there is one truth for those.
 * tests/circuit/fastcore.test.mjs runs both side by side and compares them.
 *
 * The flag arithmetic follows avr8js (MIT, © Uri Shaked and contributors).
 */
import { avrInstruction, type CPU } from 'avr8js';

const enum Op {
  Slow,
  Wrap,
  Nop,
  Add,
  Adc,
  Sub,
  Sbc,
  Subi,
  Sbci,
  Cp,
  Cpc,
  Cpi,
  Cpse,
  And,
  Andi,
  Or,
  Ori,
  Eor,
  Mov,
  Movw,
  Ldi,
  Adiw,
  Sbiw,
  Inc,
  Dec,
  Com,
  Swap,
  Asr,
  Lsr,
  Ror,
  Mul,
  Brbs,
  Brbc,
  Jump,
  Call,
  Ijmp,
  Icall,
  Ret,
  Push,
  Pop,
  Sbrc,
  Sbrs,
  Sbic,
  Sbis,
  Bst,
  Bld,
  Flags1,
  Flags0,
  In,
  InSreg,
  Out,
  OutSreg,
  Lds,
  Sts,
  Ldd,
  LdInc,
  LdDec,
  Std,
  StInc,
  StDec,
  Lpm,
  LpmInc,
}

const SREG = 95;
const SP = 93;
const Z = 30;

/** Zero, negative and sign flags of a result, for the and/or/xor family. */
const LOGIC = Uint8Array.from({ length: 256 }, (_, r) => (r ? 0 : 2) | (r & 128 ? 0x14 : 0));

const twoWords = (o: number) =>
  (o & 0xfe0f) === 0x9000 ||
  (o & 0xfe0f) === 0x9200 ||
  (o & 0xfe0e) === 0x940e ||
  (o & 0xfe0e) === 0x940c;

export class FastCore {
  private readonly cpu: CPU;
  private readonly op: Uint8Array;
  /** First detail of each instruction: mostly the register it changes. */
  private readonly a: Uint8Array;
  /** Second detail: the other register, a number, or where to jump. */
  private readonly b: Int32Array;
  /** Addresses below this belong to registers and hardware. */
  private readonly ram: number;

  /** Make it after all the chip's hardware is attached to `cpu`. */
  constructor(cpu: CPU, ram: number) {
    this.cpu = cpu;
    this.ram = ram;
    const size = cpu.progMem.length;
    // A few extra places, for a program that runs past the end of memory.
    this.op = new Uint8Array(size + 3).fill(Op.Wrap);
    this.a = new Uint8Array(size + 3);
    this.b = new Int32Array(size + 3);
    for (let pc = 0; pc < size; pc++) this.decode(pc, size);
  }

  private decode(pc: number, size: number) {
    const { cpu } = this;
    const o = cpu.progMem[pc]!;
    const next = cpu.progMem[pc + 1] ?? 0;
    const d = (o & 0x1f0) >> 4;
    const r = (o & 0xf) | ((o & 0x200) >> 5);
    const high = ((o & 0xf0) >> 4) + 16;
    const k = (o & 0xf) | ((o & 0xf00) >> 4);
    const io = ((o & 0xf) | ((o & 0x600) >> 5)) + 32;
    const lowIo = ((o & 0xf8) >> 3) + 32;
    const q = (o & 7) | ((o & 0xc00) >> 7) | ((o & 0x2000) >> 8);
    const bit = 1 << (o & 7);
    const skip = twoWords(next) ? 2 : 1;
    const wide = (cpu.progMem[pc + 1] ?? 0) | ((o & 1) << 16) | ((o & 0x1f0) << 13);
    const set = (op: Op, a = 0, b = 0) => {
      this.op[pc] = op;
      this.a[pc] = a;
      this.b[pc] = b;
    };
    const jump = (op: Op, a: number, to: number) => {
      if (to < 0) set(Op.Slow);
      else set(op, a, to % size);
    };

    if (o === 0) return set(Op.Nop);
    switch (o & 0xfc00) {
      case 0x0400:
        return set(Op.Cpc, d, r);
      case 0x0800:
        return set(Op.Sbc, d, r);
      case 0x0c00:
        return set(Op.Add, d, r);
      case 0x1000:
        return set(Op.Cpse, d, r | (skip << 8));
      case 0x1400:
        return set(Op.Cp, d, r);
      case 0x1800:
        return set(Op.Sub, d, r);
      case 0x1c00:
        return set(Op.Adc, d, r);
      case 0x2000:
        return set(Op.And, d, r);
      case 0x2400:
        return set(Op.Eor, d, r);
      case 0x2800:
        return set(Op.Or, d, r);
      case 0x2c00:
        return set(Op.Mov, d, r);
      case 0x9c00:
        return set(Op.Mul, d, r);
      case 0xf000:
      case 0xf400: {
        const away = ((o & 0x1f8) >> 3) - (o & 0x200 ? 64 : 0);
        return jump((o & 0x400) === 0 ? Op.Brbs : Op.Brbc, bit, pc + 1 + away);
      }
    }
    switch (o & 0xf000) {
      case 0x3000:
        return set(Op.Cpi, high, k);
      case 0x4000:
        return set(Op.Sbci, high, k);
      case 0x5000:
        return set(Op.Subi, high, k);
      case 0x6000:
        return set(Op.Ori, high, k);
      case 0x7000:
        return set(Op.Andi, high, k);
      case 0xe000:
        return set(Op.Ldi, high, k);
      case 0xc000:
        return jump(Op.Jump, 1, pc + 1 + (o & 0x7ff) - (o & 0x800 ? 0x800 : 0));
      case 0xd000:
        return jump(Op.Call, 1, pc + 1 + (o & 0x7ff) - (o & 0x800 ? 0x800 : 0));
      case 0xb000:
        if ((o & 0x800) === 0) {
          if (io === SREG) return set(Op.InSreg, d);
          return cpu.readHooks[io] ? set(Op.Slow) : set(Op.In, d, io);
        }
        if (io === SREG) return set(Op.OutSreg, d);
        return cpu.writeHooks[io] ? set(Op.Slow) : set(Op.Out, d, io);
    }
    if ((o & 0xff00) === 0x0100) return set(Op.Movw, 2 * ((o & 0xf0) >> 4), 2 * (o & 0xf));
    if ((o & 0xff00) === 0x9600 || (o & 0xff00) === 0x9700) {
      const at = 2 * ((o & 0x30) >> 4) + 24;
      return set(o & 0x100 ? Op.Sbiw : Op.Adiw, at, (o & 0xf) | ((o & 0xc0) >> 2));
    }
    if ((o & 0xfd00) === 0x9900) {
      if (cpu.readHooks[lowIo] || lowIo === SREG) return set(Op.Slow);
      return set(o & 0x200 ? Op.Sbis : Op.Sbic, bit, lowIo | (skip << 8));
    }
    if ((o & 0xfc08) === 0xfc00) return set(o & 0x200 ? Op.Sbrs : Op.Sbrc, d, bit | (skip << 8));
    if ((o & 0xfe08) === 0xf800) return set(Op.Bld, d, o & 7);
    if ((o & 0xfe08) === 0xfa00) return set(Op.Bst, d, o & 7);
    // LD and ST through Y or Z, with a distance.
    if ((o & 0xd000) === 0x8000) {
      return set(o & 0x200 ? Op.Std : Op.Ldd, d, (o & 8 ? 28 : Z) | (q << 8));
    }
    if ((o & 0xfe0e) === 0x940c) return jump(Op.Jump, 2, wide);
    if ((o & 0xfe0e) === 0x940e) return jump(Op.Call, 2, wide);
    if ((o & 0xfc00) === 0x9000) {
      const store = (o & 0x200) > 0;
      const pair = [Z, 0, 28, 26][(o >> 2) & 3]!;
      switch (o & 0xf) {
        case 0x0:
          return set(store ? Op.Sts : Op.Lds, d, next);
        case 0x1:
        case 0x9:
        case 0xd:
          return set(store ? Op.StInc : Op.LdInc, d, pair);
        case 0x2:
        case 0xa:
        case 0xe:
          return set(store ? Op.StDec : Op.LdDec, d, pair);
        case 0xc:
          return set(store ? Op.Std : Op.Ldd, d, 26);
        case 0xf:
          return set(store ? Op.Push : Op.Pop, d);
        case 0x4:
          return set(store ? Op.Slow : Op.Lpm, d);
        case 0x5:
          return set(store ? Op.Slow : Op.LpmInc, d);
      }
      return set(Op.Slow);
    }
    if (o === 0x9508) return set(Op.Ret);
    if (o === 0x9409) return set(Op.Ijmp);
    if (o === 0x9509) return set(Op.Icall);
    if (o === 0x95c8) return set(Op.Lpm, 0);
    // Switching interrupts on has to be noticed at once: that stays slow.
    if ((o & 0xff8f) === 0x9408 && o !== 0x9478) return set(Op.Flags1, 1 << ((o & 0x70) >> 4));
    if ((o & 0xff8f) === 0x9488) return set(Op.Flags0, 255 & ~(1 << ((o & 0x70) >> 4)));
    if ((o & 0xfe00) === 0x9400) {
      const op = [Op.Com, Op.Slow, Op.Swap, Op.Inc, Op.Slow, Op.Asr, Op.Lsr, Op.Ror][o & 0xf];
      if (op !== undefined) return set(op, d);
      if ((o & 0xf) === 0xa) return set(Op.Dec, d);
    }
    set(Op.Slow);
  }

  /**
   * Runs at least one instruction, and on until `stop` (in clock cycles) or until
   * one that touched the hardware. Call cpu.tick() after it.
   */
  step(stop: number) {
    const { cpu, op, a, b, ram } = this;
    const { data, progBytes: flash } = cpu;
    const size = op.length - 3;
    const three = cpu.pc22Bits;
    let { pc, cycles } = cpu;
    let s = data[SREG]!;
    do {
      const at = pc++;
      cycles++;
      const x = a[at]!;
      const y = b[at]!;
      // `continue` = done; `break` = let avr8js do this one.
      switch (op[at]! as Op) {
        case Op.Slow:
          break;
        case Op.Wrap:
          pc = at - size;
          cycles--;
          if (cycles >= stop) stop = cycles + 1;
          continue;
        case Op.Nop:
          continue;
        case Op.Add:
        case Op.Adc: {
          const d = data[x]!;
          const r = data[y]!;
          const sum = d + r + (op[at] === Op.Adc ? s & 1 : 0);
          const R = sum & 255;
          data[x] = R;
          const n = R >> 7;
          const v = ((R ^ r) & (d ^ R) & 128) >> 7;
          s =
            (s & 0xc0) |
            (R ? 0 : 2) |
            (n << 2) |
            (v << 3) |
            ((n ^ v) << 4) |
            (sum >> 8) |
            (((d & r) | (r & ~R) | (~R & d)) & 1 ? 0x20 : 0);
          continue;
        }
        case Op.Sub:
        case Op.Subi:
        case Op.Cp:
        case Op.Cpi: {
          const kind = op[at]! as Op;
          const d = data[x]!;
          const r = kind === Op.Subi || kind === Op.Cpi ? y : data[y]!;
          const R = d - r;
          if (kind === Op.Sub || kind === Op.Subi) data[x] = R;
          const n = (R >> 7) & 1;
          const v = ((d ^ r) & (d ^ R) & 128) >> 7;
          s =
            (s & 0xc0) |
            (R ? 0 : 2) |
            (n << 2) |
            (v << 3) |
            ((n ^ v) << 4) |
            (r > d ? 1 : 0) |
            (((~d & r) | (r & R) | (R & ~d)) & 1 ? 0x20 : 0);
          continue;
        }
        case Op.Sbc:
        case Op.Sbci:
        case Op.Cpc: {
          const kind = op[at]! as Op;
          const d = data[x]!;
          const r = kind === Op.Sbci ? y : data[y]!;
          const c = s & 1;
          const R = d - r - c;
          if (kind !== Op.Cpc) data[x] = R;
          const n = (R >> 7) & 1;
          const v = ((d ^ r) & (d ^ R) & 128) >> 7;
          s =
            (s & 0xc0) |
            (R ? 0 : s & 2) |
            (n << 2) |
            (v << 3) |
            ((n ^ v) << 4) |
            (r + c > d ? 1 : 0) |
            (((~d & r) | (r & R) | (R & ~d)) & 1 ? 0x20 : 0);
          continue;
        }
        case Op.And:
          s = (s & 0xe1) | LOGIC[(data[x] = data[x]! & data[y]!)]!;
          continue;
        case Op.Andi:
          s = (s & 0xe1) | LOGIC[(data[x] = data[x]! & y)]!;
          continue;
        case Op.Or:
          s = (s & 0xe1) | LOGIC[(data[x] = data[x]! | data[y]!)]!;
          continue;
        case Op.Ori:
          s = (s & 0xe1) | LOGIC[(data[x] = data[x]! | y)]!;
          continue;
        case Op.Eor:
          s = (s & 0xe1) | LOGIC[(data[x] = data[x]! ^ data[y]!)]!;
          continue;
        case Op.Mov:
          data[x] = data[y]!;
          continue;
        case Op.Movw:
          data[x] = data[y]!;
          data[x + 1] = data[y + 1]!;
          continue;
        case Op.Ldi:
          data[x] = y;
          continue;
        case Op.Adiw: {
          const d = data[x]! | (data[x + 1]! << 8);
          const R = (d + y) & 0xffff;
          data[x] = R;
          data[x + 1] = R >> 8;
          const n = R >> 15;
          const v = (~d & R & 0x8000) >> 15;
          const c = (~R & d & 0x8000) >> 15;
          s = (s & 0xe0) | (R ? 0 : 2) | (n << 2) | (v << 3) | ((n ^ v) << 4) | c;
          cycles++;
          continue;
        }
        case Op.Sbiw: {
          const d = data[x]! | (data[x + 1]! << 8);
          const R = d - y;
          data[x] = R;
          data[x + 1] = R >> 8;
          const n = (R >> 15) & 1;
          const v = (d & ~R & 0x8000) >> 15;
          s =
            (s & 0xc0) |
            (R ? 0 : 2) |
            (n << 2) |
            (v << 3) |
            ((n ^ v) << 4) |
            (y > d ? 1 : 0) |
            (((~d & y) | (y & R) | (R & ~d)) & 1 ? 0x20 : 0);
          cycles++;
          continue;
        }
        case Op.Inc: {
          const R = (data[x]! + 1) & 255;
          data[x] = R;
          s = (s & 0xe1) | (R === 128 ? 0x0c : LOGIC[R]!);
          continue;
        }
        case Op.Dec: {
          const R = (data[x]! - 1) & 255;
          data[x] = R;
          s = (s & 0xe1) | (R === 127 ? 0x18 : LOGIC[R]!);
          continue;
        }
        case Op.Com:
          s = (s & 0xe1) | 1 | LOGIC[(data[x] = 255 - data[x]!)]!;
          continue;
        case Op.Swap: {
          const d = data[x]!;
          data[x] = ((d & 15) << 4) | (d >> 4);
          continue;
        }
        case Op.Asr:
        case Op.Lsr:
        case Op.Ror: {
          const kind = op[at]! as Op;
          const d = data[x]!;
          const top = kind === Op.Asr ? d & 128 : kind === Op.Ror ? (s & 1) << 7 : 0;
          const R = (d >> 1) | top;
          data[x] = R;
          const n = R >> 7;
          const c = d & 1;
          const v = n ^ c;
          s = (s & 0xe0) | (R ? 0 : 2) | (n << 2) | c | (v << 3) | ((n ^ v) << 4);
          continue;
        }
        case Op.Mul: {
          const R = data[x]! * data[y]!;
          data[0] = R;
          data[1] = R >> 8;
          s = (s & 0xfc) | (R ? 0 : 2) | (R >> 15);
          cycles++;
          continue;
        }
        case Op.Brbs:
          if (s & x) {
            pc = y;
            cycles++;
          }
          continue;
        case Op.Brbc:
          if (!(s & x)) {
            pc = y;
            cycles++;
          }
          continue;
        case Op.Jump:
          pc = y;
          cycles += x;
          continue;
        case Op.Call:
        case Op.Icall: {
          const sp = data[SP]! | (data[SP + 1]! << 8);
          if (sp < ram + 3) break;
          const direct = op[at] === Op.Call;
          const back = at + (direct ? x : 1);
          data[sp] = back;
          data[sp - 1] = back >> 8;
          if (three) data[sp - 2] = back >> 16;
          const left = sp - (three ? 3 : 2);
          data[SP] = left;
          data[SP + 1] = left >> 8;
          pc = direct ? y : (data[Z]! | (data[Z + 1]! << 8)) % size;
          cycles += (direct ? x : 1) + (three ? 2 : 1);
          continue;
        }
        case Op.Ijmp:
          pc = (data[Z]! | (data[Z + 1]! << 8)) % size;
          cycles++;
          continue;
        case Op.Ret: {
          const sp = (data[SP]! | (data[SP + 1]! << 8)) + (three ? 3 : 2);
          if (sp < ram + 3 || sp >= data.length) break;
          data[SP] = sp;
          data[SP + 1] = sp >> 8;
          pc = (data[sp]! | (data[sp - 1]! << 8) | (three ? data[sp - 2]! << 16 : 0)) % size;
          cycles += three ? 4 : 3;
          continue;
        }
        case Op.Push: {
          const sp = data[SP]! | (data[SP + 1]! << 8);
          if (sp < ram) break;
          data[sp] = data[x]!;
          data[SP] = sp - 1;
          data[SP + 1] = (sp - 1) >> 8;
          cycles++;
          continue;
        }
        case Op.Pop: {
          const sp = (data[SP]! | (data[SP + 1]! << 8)) + 1;
          if (sp < ram || sp >= data.length) break;
          data[SP] = sp;
          data[SP + 1] = sp >> 8;
          data[x] = data[sp]!;
          cycles++;
          continue;
        }
        case Op.Cpse:
          if (data[x] === data[y & 255]) {
            pc += y >> 8;
            cycles += y >> 8;
          }
          continue;
        case Op.Sbrc:
          if (!(data[x]! & y & 255)) {
            pc += y >> 8;
            cycles += y >> 8;
          }
          continue;
        case Op.Sbrs:
          if (data[x]! & y & 255) {
            pc += y >> 8;
            cycles += y >> 8;
          }
          continue;
        case Op.Sbic:
          if (!(data[y & 255]! & x)) {
            pc += y >> 8;
            cycles += y >> 8;
          }
          continue;
        case Op.Sbis:
          if (data[y & 255]! & x) {
            pc += y >> 8;
            cycles += y >> 8;
          }
          continue;
        case Op.Bst:
          s = (s & 0xbf) | (((data[x]! >> y) & 1) << 6);
          continue;
        case Op.Bld:
          data[x] = (data[x]! & ~(1 << y)) | (((s >> 6) & 1) << y);
          continue;
        case Op.Flags1:
          s |= x;
          continue;
        case Op.Flags0:
          s &= x;
          continue;
        case Op.In:
          data[x] = data[y]!;
          continue;
        case Op.InSreg:
          data[x] = s;
          continue;
        case Op.Out:
          data[y] = data[x]!;
          continue;
        case Op.OutSreg:
          s = data[x]!;
          if (s & 128) stop = 0; // an interrupt may have been waiting for this
          continue;
        case Op.Lds:
          if (y < ram) break;
          data[x] = data[y]!;
          pc++;
          cycles++;
          continue;
        case Op.Sts:
          if (y < ram) break;
          data[y] = data[x]!;
          pc++;
          cycles++;
          continue;
        case Op.Ldd: {
          const from = (data[y & 255]! | (data[(y & 255) + 1]! << 8)) + (y >> 8);
          if (from < ram) break;
          data[x] = data[from]!;
          cycles++;
          continue;
        }
        case Op.Std: {
          const to = (data[y & 255]! | (data[(y & 255) + 1]! << 8)) + (y >> 8);
          if (to < ram) break;
          data[to] = data[x]!;
          cycles++;
          continue;
        }
        case Op.LdInc: {
          const from = data[y]! | (data[y + 1]! << 8);
          if (from < ram) break;
          data[x] = data[from]!;
          data[y] = from + 1;
          data[y + 1] = (from + 1) >> 8;
          cycles++;
          continue;
        }
        case Op.LdDec: {
          const from = (data[y]! | (data[y + 1]! << 8)) - 1;
          if (from < ram) break;
          data[y] = from;
          data[y + 1] = from >> 8;
          data[x] = data[from]!;
          cycles++;
          continue;
        }
        case Op.StInc: {
          const to = data[y]! | (data[y + 1]! << 8);
          if (to < ram) break;
          data[to] = data[x]!;
          data[y] = to + 1;
          data[y + 1] = (to + 1) >> 8;
          cycles++;
          continue;
        }
        case Op.StDec: {
          const to = (data[y]! | (data[y + 1]! << 8)) - 1;
          if (to < ram) break;
          const value = data[x]!;
          data[y] = to;
          data[y + 1] = to >> 8;
          data[to] = value;
          cycles++;
          continue;
        }
        case Op.Lpm:
        case Op.LpmInc: {
          const from = data[Z]! | (data[Z + 1]! << 8);
          data[x] = flash[from]!;
          if (op[at] === Op.LpmInc) {
            data[Z] = from + 1;
            data[Z + 1] = (from + 1) >> 8;
          }
          cycles += 2;
          continue;
        }
      }
      cpu.pc = at;
      cpu.cycles = cycles - 1;
      data[SREG] = s;
      avrInstruction(cpu);
      return;
    } while (cycles < stop);
    cpu.pc = pc;
    cpu.cycles = cycles;
    data[SREG] = s;
  }
}
