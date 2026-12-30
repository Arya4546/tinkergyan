/**
 * sdcard.ts — an SD card as the Arduino sees it: commands over SPI, and behind
 * them a small FAT16 disk, so the ordinary SD library works unchanged.
 */

const SECTOR = 512;
/** 32 MB: cards of this size really used FAT16. */
const SECTORS = 65_536;
const CLUSTER = 4;
const RESERVED = 1;
const FAT_SECTORS = 64;
const ROOT_ENTRIES = 512;
const ROOT = RESERVED + 2 * FAT_SECTORS;
const DATA = ROOT + (ROOT_ENTRIES * 32) / SECTOR;

export interface CardFile {
  name: string;
  size: number;
  text: string;
}

/** Only sectors that were written take up memory. */
export class Disk {
  private readonly sectors = new Map<number, Uint8Array>();
  /** Goes up with each write, so the page only redraws the list when needed. */
  version = 0;

  constructor(files: { name: string; text: string }[] = []) {
    const boot = new Uint8Array(SECTOR);
    const v = new DataView(boot.buffer);
    boot.set([0xeb, 0x3c, 0x90]);
    boot.set(ascii('MSDOS5.0', 8), 3);
    v.setUint16(11, SECTOR, true);
    boot[13] = CLUSTER;
    v.setUint16(14, RESERVED, true);
    boot[16] = 2;
    v.setUint16(17, ROOT_ENTRIES, true);
    v.setUint16(19, 0, true);
    boot[21] = 0xf8;
    v.setUint16(22, FAT_SECTORS, true);
    v.setUint16(24, 63, true);
    v.setUint16(26, 255, true);
    v.setUint32(32, SECTORS, true);
    boot[36] = 0x80;
    boot[38] = 0x29;
    v.setUint32(39, 0x54474e31, true);
    boot.set(ascii('SD CARD', 11), 43);
    boot.set(ascii('FAT16', 8), 54);
    v.setUint16(510, 0xaa55, true);
    this.sectors.set(0, boot);
    this.setFat(0, 0xfff8);
    this.setFat(1, 0xffff);

    let cluster = 2;
    files.forEach(({ name, text }, i) => {
      const bytes = new TextEncoder().encode(text);
      const count = Math.ceil(bytes.length / (SECTOR * CLUSTER));
      const entry = this.edit(ROOT).subarray(i * 32, i * 32 + 32);
      entry.set(shortName(name));
      entry[11] = 0x20;
      const e = new DataView(entry.buffer, entry.byteOffset);
      e.setUint16(24, 0x5c21, true); // a valid date
      e.setUint16(26, count ? cluster : 0, true);
      e.setUint32(28, bytes.length, true);
      for (let at = 0; at < bytes.length; at += SECTOR) {
        this.edit(DATA + (cluster - 2) * CLUSTER + at / SECTOR).set(
          bytes.subarray(at, at + SECTOR),
        );
      }
      for (let c = 0; c < count; c++) {
        this.setFat(cluster, c === count - 1 ? 0xffff : cluster + 1);
        cluster++;
      }
    });
    this.version = 0;
  }

  read(sector: number): Uint8Array {
    return this.sectors.get(sector) ?? new Uint8Array(SECTOR);
  }

  write(sector: number, data: Uint8Array) {
    if (sector >= SECTORS) return;
    this.sectors.set(sector, data.slice());
    this.version++;
  }

  private edit(sector: number) {
    let s = this.sectors.get(sector);
    if (!s) this.sectors.set(sector, (s = new Uint8Array(SECTOR)));
    return s;
  }

  private setFat(cluster: number, value: number) {
    for (const copy of [0, FAT_SECTORS]) {
      const sector = this.edit(RESERVED + copy + (cluster >> 8));
      sector[(cluster & 255) * 2] = value & 255;
      sector[(cluster & 255) * 2 + 1] = value >> 8;
    }
  }

  /** The files in the top folder, with the beginning of what they hold. */
  files(limit = 1500): CardFile[] {
    const out: CardFile[] = [];
    for (let i = 0; i < ROOT_ENTRIES; i++) {
      const entry = this.read(ROOT + (i >> 4)).subarray((i & 15) * 32, (i & 15) * 32 + 32);
      if (entry[0] === 0) break;
      // Deleted, long-name helper, disk label or folder.
      if (entry[0] === 0xe5 || entry[11]! & 0x18) continue;
      const part = (a: number, b: number) => String.fromCharCode(...entry.subarray(a, b)).trimEnd();
      const ext = part(8, 11);
      const e = new DataView(entry.buffer, entry.byteOffset);
      const size = e.getUint32(28, true);
      const bytes = new Uint8Array(Math.min(size, limit));
      let cluster = e.getUint16(26, true);
      for (let at = 0; at < bytes.length && cluster >= 2 && cluster < 0xfff0; ) {
        for (let s = 0; s < CLUSTER && at < bytes.length; s++, at += SECTOR) {
          const data = this.read(DATA + (cluster - 2) * CLUSTER + s);
          bytes.set(data.subarray(0, Math.min(SECTOR, bytes.length - at)), at);
        }
        const fat = this.read(RESERVED + (cluster >> 8));
        cluster = fat[(cluster & 255) * 2]! | (fat[(cluster & 255) * 2 + 1]! << 8);
      }
      out.push({
        name: ext ? `${part(0, 8)}.${ext}` : part(0, 8),
        size,
        text: new TextDecoder().decode(bytes),
      });
    }
    return out;
  }
}

const ascii = (text: string, length: number) =>
  Uint8Array.from({ length }, (_, i) => (text.charCodeAt(i) || 32) & 127);

/** "readme.txt" → "README  TXT": cards of this kind have 8 + 3 letters. */
export function shortName(name: string): Uint8Array {
  const clean = name.toUpperCase().replace(/[^A-Z0-9._-]/g, '');
  const dot = clean.lastIndexOf('.');
  const [base, ext] = dot > 0 ? [clean.slice(0, dot), clean.slice(dot + 1)] : [clean, ''];
  const out = ascii('', 11);
  out.set(ascii(base.replace(/\./g, '').slice(0, 8) || 'FILE', 8));
  out.set(ascii(ext.slice(0, 3), 3), 8);
  return out;
}

/** Answers SPI bytes the way a card does. One byte in, one byte out. */
export class SdCard {
  private readonly disk: Disk;
  private command: number[] = [];
  private out: number[] = [];
  private idle = true;
  private appNext = false;
  /** Sector being received, and its bytes so far. */
  private writing: { sector: number; data: number[]; many: boolean } | null = null;
  private reading: number | null = null;
  private eraseFrom = 0;
  private eraseTo = 0;

  constructor(disk: Disk) {
    this.disk = disk;
  }

  /** Power went away: the card has to be started again. */
  reset() {
    this.idle = true;
    this.deselect();
  }

  deselect() {
    this.command = [];
    this.out = [];
    this.reading = null;
  }

  /** The byte the card sends while the next one arrives. */
  next(): number {
    if (this.out.length === 0 && this.reading !== null) this.sendSector(this.reading++);
    return this.out.shift() ?? 0xff;
  }

  receive(byte: number) {
    const w = this.writing;
    if (w && this.command.length === 0) {
      if (w.data.length > 0) {
        w.data.push(byte);
        // Token, 512 bytes and a checksum of two.
        if (w.data.length === SECTOR + 3) {
          this.disk.write(w.sector++, Uint8Array.from(w.data.slice(1, SECTOR + 1)));
          w.data = [];
          this.out.push(0x05, 0x00, 0x00);
          if (!w.many) this.writing = null;
        }
        return;
      }
      if (byte === 0xfe || byte === 0xfc) return void w.data.push(byte);
      if (byte === 0xfd) {
        this.out.push(0xff, 0x00);
        this.writing = null;
        return;
      }
    }
    if (this.command.length === 0 && (byte & 0xc0) !== 0x40) return;
    this.command.push(byte);
    if (this.command.length < 6) return;
    const [first = 0, a = 0, b = 0, c = 0, d = 0] = this.command;
    this.command = [];
    this.out = [0xff];
    this.answer(first & 63, ((a << 24) | (b << 16) | (c << 8) | d) >>> 0);
  }

  private sendSector(sector: number) {
    this.out.push(0xff, 0xfe, ...this.disk.read(sector), 0, 0);
  }

  private answer(command: number, value: number) {
    const app = this.appNext;
    this.appNext = false;
    const status = this.idle ? 1 : 0;
    const say = (...bytes: number[]) => this.out.push(...bytes);
    if (app && command === 41) {
      this.idle = false;
      return say(0);
    }
    if (app && command === 13) return say(0, 0, 0xfe, ...new Array<number>(64).fill(0), 0, 0);
    if (app && command === 23) return say(0);
    switch (command) {
      case 0:
        this.idle = true;
        this.writing = null;
        return say(1);
      case 1:
        this.idle = false;
        return say(0);
      case 8:
        return say(status, 0, 0, (value >> 8) & 15, value & 255);
      case 9: {
        // A large card (block addresses), its size in steps of 512 KB.
        const csd = new Uint8Array(16);
        csd.set([0x40, 0x0e, 0x00, 0x32, 0x5b, 0x59, 0x00]);
        csd[9] = SECTORS / 1024 - 1;
        csd.set([0x7f, 0x80, 0x0a, 0x40, 0x00, 0x01], 10);
        return say(status, 0xfe, ...csd, 0, 0);
      }
      case 10:
        return say(status, 0xfe, ...ascii('TGSDSIM', 16), 0, 0);
      case 12:
        this.reading = null;
        return say(0, 0xff);
      case 13:
        return say(status, 0);
      case 16:
        return say(value === SECTOR ? status : 0x40);
      case 17:
        say(0);
        return this.sendSector(value);
      case 18:
        say(0);
        this.reading = value;
        return;
      case 24:
      case 25:
        this.writing = { sector: value, data: [], many: command === 25 };
        return say(0);
      case 32:
        this.eraseFrom = value;
        return say(0);
      case 33:
        this.eraseTo = value;
        return say(0);
      case 38: {
        const last = Math.min(this.eraseTo, this.eraseFrom + 4096);
        for (let s = this.eraseFrom; s <= last; s++) this.disk.write(s, new Uint8Array(SECTOR));
        return say(0, 0);
      }
      case 55:
        this.appNext = true;
        return say(status);
      case 58:
        return say(status, this.idle ? 0x40 : 0xc0, 0xff, 0x80, 0x00);
      case 59:
        return say(status);
      default:
        return say(status | 4);
    }
  }
}
