/**
 * Minimal PackStream (the binary format used by the Bolt protocol) encoder/decoder.
 * TEST SUPPORT ONLY: used by fake-server.ts. Covers exactly the types the app's
 * queries need: null, bool, int, float, string, list, map, struct.
 */

export class Struct {
  constructor(public tag: number, public fields: unknown[]) {}
}

export function encode(value: unknown): Buffer {
  const out: number[] = [];
  write(value, out);
  return Buffer.from(out);
}

function writeSize(size: number, tiny: number, b8: number, b16: number, b32: number, out: number[]) {
  if (size < 16 && tiny !== -1) out.push(tiny + size);
  else if (size < 256 && b8 !== -1) out.push(b8, size);
  else if (size < 65536) out.push(b16, size >> 8, size & 0xff);
  else out.push(b32, (size >>> 24) & 0xff, (size >> 16) & 0xff, (size >> 8) & 0xff, size & 0xff);
}

function write(v: unknown, out: number[]): void {
  if (v === null || v === undefined) out.push(0xc0);
  else if (typeof v === 'boolean') out.push(v ? 0xc3 : 0xc2);
  else if (typeof v === 'number' || typeof v === 'bigint') {
    if (typeof v === 'number' && !Number.isInteger(v)) {
      const b = Buffer.alloc(8);
      b.writeDoubleBE(v);
      out.push(0xc1, ...b);
    } else {
      const n = BigInt(v);
      if (n >= -16n && n <= 127n) out.push(Number(n) & 0xff);
      else if (n >= -128n && n <= 127n) out.push(0xc8, Number(n) & 0xff);
      else if (n >= -32768n && n <= 32767n) { const b = Buffer.alloc(2); b.writeInt16BE(Number(n)); out.push(0xc9, ...b); }
      else if (n >= -2147483648n && n <= 2147483647n) { const b = Buffer.alloc(4); b.writeInt32BE(Number(n)); out.push(0xca, ...b); }
      else { const b = Buffer.alloc(8); b.writeBigInt64BE(n); out.push(0xcb, ...b); }
    }
  } else if (typeof v === 'string') {
    const b = Buffer.from(v, 'utf8');
    if (b.length < 16) out.push(0x80 + b.length);
    else if (b.length < 256) out.push(0xd0, b.length);
    else if (b.length < 65536) out.push(0xd1, b.length >> 8, b.length & 0xff);
    else out.push(0xd2, (b.length >>> 24) & 0xff, (b.length >> 16) & 0xff, (b.length >> 8) & 0xff, b.length & 0xff);
    out.push(...b);
  } else if (Array.isArray(v)) {
    writeSize(v.length, 0x90, 0xd4, 0xd5, 0xd6, out);
    v.forEach((x) => write(x, out));
  } else if (v instanceof Struct) {
    out.push(0xb0 + v.fields.length, v.tag);
    v.fields.forEach((x) => write(x, out));
  } else if (typeof v === 'object') {
    const entries = Object.entries(v as Record<string, unknown>);
    writeSize(entries.length, 0xa0, 0xd8, 0xd9, 0xda, out);
    for (const [k, x] of entries) { write(k, out); write(x, out); }
  } else {
    throw new Error(`packstream: cannot encode ${typeof v}`);
  }
}

export function decode(buf: Buffer): unknown {
  const r = { buf, pos: 0 };
  return read(r);
}

type Reader = { buf: Buffer; pos: number };

function read(r: Reader): unknown {
  const m = r.buf[r.pos++];
  if (m <= 0x7f) return m;
  if (m >= 0xf0) return m - 256;
  const hi = m & 0xf0, lo = m & 0x0f;
  if (hi === 0x80) return str(r, lo);
  if (hi === 0x90) return list(r, lo);
  if (hi === 0xa0) return map(r, lo);
  if (hi === 0xb0) { const tag = r.buf[r.pos++]; return new Struct(tag, list(r, lo)); }
  switch (m) {
    case 0xc0: return null;
    case 0xc2: return false;
    case 0xc3: return true;
    case 0xc1: { const v = r.buf.readDoubleBE(r.pos); r.pos += 8; return v; }
    case 0xc8: return r.buf.readInt8(r.pos++);
    case 0xc9: { const v = r.buf.readInt16BE(r.pos); r.pos += 2; return v; }
    case 0xca: { const v = r.buf.readInt32BE(r.pos); r.pos += 4; return v; }
    case 0xcb: { const v = Number(r.buf.readBigInt64BE(r.pos)); r.pos += 8; return v; }
    case 0xd0: return str(r, r.buf[r.pos++]);
    case 0xd1: { const n = r.buf.readUInt16BE(r.pos); r.pos += 2; return str(r, n); }
    case 0xd2: { const n = r.buf.readUInt32BE(r.pos); r.pos += 4; return str(r, n); }
    case 0xd4: return list(r, r.buf[r.pos++]);
    case 0xd5: { const n = r.buf.readUInt16BE(r.pos); r.pos += 2; return list(r, n); }
    case 0xd8: return map(r, r.buf[r.pos++]);
    case 0xd9: { const n = r.buf.readUInt16BE(r.pos); r.pos += 2; return map(r, n); }
    default: throw new Error(`packstream: unsupported marker 0x${m.toString(16)}`);
  }
}
function str(r: Reader, n: number) { const s = r.buf.toString('utf8', r.pos, r.pos + n); r.pos += n; return s; }
function list(r: Reader, n: number) { const a: unknown[] = []; for (let i = 0; i < n; i++) a.push(read(r)); return a; }
function map(r: Reader, n: number) { const o: Record<string, unknown> = {}; for (let i = 0; i < n; i++) { const k = read(r) as string; o[k] = read(r); } return o; }
