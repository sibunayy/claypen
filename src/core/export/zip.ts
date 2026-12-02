// Tiny spec-compliant ZIP writer (store-only) + reader, with optional data-offset alignment.
// Zero imports from three, react, or DOM APIs.
//
// USDZ requires every file's DATA to start on a 64-byte boundary of the archive, uncompressed.
// `alignment` pads each local header's extra field so the data lands exactly there.

export interface ZipEntry {
  readonly name: string;
  readonly data: Uint8Array;
}

export interface ZipOptions {
  /** Align each entry's data offset to this many bytes (e.g. 64 for USDZ). Default: none. */
  readonly alignment?: number;
}

export interface ReadZipEntry {
  readonly name: string;
  readonly data: Uint8Array;
  /** Absolute offset of the entry's data inside the archive. */
  readonly dataOffset: number;
  readonly method: number;
  readonly crc32: number;
}

const SIG_LOCAL = 0x04034b50;
const SIG_CENTRAL = 0x02014b50;
const SIG_EOCD = 0x06054b50;
const LOCAL_HEADER_SIZE = 30;
const CENTRAL_HEADER_SIZE = 46;
const EOCD_SIZE = 22;
/** Extra-field header id used purely as alignment padding (ignored by every reader). */
const PAD_FIELD_ID = 0xcafe;
/** 1980-01-01 00:00:00 — fixed so the archive bytes are deterministic. */
const DOS_TIME = 0;
const DOS_DATE = 0x0021;
const UTF8_FLAG = 0x0800;

let crcTable: Uint32Array | null = null;

function getCrcTable(): Uint32Array {
  if (crcTable) return crcTable;
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  crcTable = t;
  return t;
}

/** Standard CRC-32 (IEEE 802.3, as used by ZIP / PNG). */
export function crc32(bytes: Uint8Array): number {
  const table = getCrcTable();
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    c = (table[(c ^ (bytes[i] ?? 0)) & 0xff] ?? 0) ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

/** Builds a store-only ZIP archive. */
export function createZip(entries: readonly ZipEntry[], options: ZipOptions = {}): Uint8Array {
  const alignment = options.alignment ?? 0;
  const encoder = new TextEncoder();
  if (entries.length > 0xffff) throw new Error('Too many files for a ZIP archive');

  interface Planned {
    nameBytes: Uint8Array;
    extraLen: number;
    crc: number;
    offset: number;
    data: Uint8Array;
  }
  const planned: Planned[] = [];
  let cursor = 0;
  for (const e of entries) {
    const nameBytes = encoder.encode(e.name);
    if (e.data.length > 0xfffffffe) throw new Error(`"${e.name}" is too large for a ZIP archive`);
    let extraLen = 0;
    if (alignment > 1) {
      const dataStart = cursor + LOCAL_HEADER_SIZE + nameBytes.length;
      let pad = (alignment - (dataStart % alignment)) % alignment;
      // An extra field needs a 4-byte header; if the gap is smaller, skip to the next boundary.
      if (pad > 0 && pad < 4) pad += alignment;
      extraLen = pad;
    }
    planned.push({ nameBytes, extraLen, crc: crc32(e.data), offset: cursor, data: e.data });
    cursor += LOCAL_HEADER_SIZE + nameBytes.length + extraLen + e.data.length;
  }

  const centralStart = cursor;
  let centralSize = 0;
  for (const p of planned) centralSize += CENTRAL_HEADER_SIZE + p.nameBytes.length;
  const total = centralStart + centralSize + EOCD_SIZE;
  if (total > 0xfffffffe) throw new Error('Archive is too large (ZIP64 is not supported)');

  const out = new Uint8Array(total);
  const view = new DataView(out.buffer);
  let o = 0;
  for (const p of planned) {
    view.setUint32(o, SIG_LOCAL, true);
    view.setUint16(o + 4, 20, true); // version needed
    view.setUint16(o + 6, UTF8_FLAG, true);
    view.setUint16(o + 8, 0, true); // method: stored
    view.setUint16(o + 10, DOS_TIME, true);
    view.setUint16(o + 12, DOS_DATE, true);
    view.setUint32(o + 14, p.crc, true);
    view.setUint32(o + 18, p.data.length, true);
    view.setUint32(o + 22, p.data.length, true);
    view.setUint16(o + 26, p.nameBytes.length, true);
    view.setUint16(o + 28, p.extraLen, true);
    o += LOCAL_HEADER_SIZE;
    out.set(p.nameBytes, o);
    o += p.nameBytes.length;
    if (p.extraLen > 0) {
      view.setUint16(o, PAD_FIELD_ID, true);
      view.setUint16(o + 2, p.extraLen - 4, true);
      o += p.extraLen; // payload bytes stay zero
    }
    out.set(p.data, o);
    o += p.data.length;
  }

  for (const p of planned) {
    view.setUint32(o, SIG_CENTRAL, true);
    view.setUint16(o + 4, 20, true); // version made by
    view.setUint16(o + 6, 20, true); // version needed
    view.setUint16(o + 8, UTF8_FLAG, true);
    view.setUint16(o + 10, 0, true);
    view.setUint16(o + 12, DOS_TIME, true);
    view.setUint16(o + 14, DOS_DATE, true);
    view.setUint32(o + 16, p.crc, true);
    view.setUint32(o + 20, p.data.length, true);
    view.setUint32(o + 24, p.data.length, true);
    view.setUint16(o + 28, p.nameBytes.length, true);
    view.setUint16(o + 30, 0, true); // extra
    view.setUint16(o + 32, 0, true); // comment
    view.setUint16(o + 34, 0, true); // disk number
    view.setUint16(o + 36, 0, true); // internal attrs
    view.setUint32(o + 38, 0, true); // external attrs
    view.setUint32(o + 42, p.offset, true);
    o += CENTRAL_HEADER_SIZE;
    out.set(p.nameBytes, o);
    o += p.nameBytes.length;
  }

  view.setUint32(o, SIG_EOCD, true);
  view.setUint16(o + 4, 0, true);
  view.setUint16(o + 6, 0, true);
  view.setUint16(o + 8, planned.length, true);
  view.setUint16(o + 10, planned.length, true);
  view.setUint32(o + 12, centralSize, true);
  view.setUint32(o + 16, centralStart, true);
  view.setUint16(o + 20, 0, true);
  return out;
}

/** Reads a store-only ZIP via its central directory (used by tests and project import). */
export function readZip(bytes: Uint8Array): ReadZipEntry[] {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let eocd = -1;
  for (let i = bytes.length - EOCD_SIZE; i >= Math.max(0, bytes.length - EOCD_SIZE - 0xffff); i--) {
    if (view.getUint32(i, true) === SIG_EOCD) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error('Not a ZIP archive (no end-of-central-directory record)');
  const count = view.getUint16(eocd + 10, true);
  let c = view.getUint32(eocd + 16, true);
  const decoder = new TextDecoder();
  const entries: ReadZipEntry[] = [];
  for (let n = 0; n < count; n++) {
    if (view.getUint32(c, true) !== SIG_CENTRAL) throw new Error('Corrupt ZIP central directory');
    const method = view.getUint16(c + 10, true);
    const crc = view.getUint32(c + 16, true);
    const size = view.getUint32(c + 24, true);
    const nameLen = view.getUint16(c + 28, true);
    const extraLen = view.getUint16(c + 30, true);
    const commentLen = view.getUint16(c + 32, true);
    const localOffset = view.getUint32(c + 42, true);
    const name = decoder.decode(bytes.subarray(c + CENTRAL_HEADER_SIZE, c + CENTRAL_HEADER_SIZE + nameLen));
    if (view.getUint32(localOffset, true) !== SIG_LOCAL) throw new Error('Corrupt ZIP local header');
    const localName = view.getUint16(localOffset + 26, true);
    const localExtra = view.getUint16(localOffset + 28, true);
    const dataOffset = localOffset + LOCAL_HEADER_SIZE + localName + localExtra;
    entries.push({
      name,
      data: bytes.subarray(dataOffset, dataOffset + size),
      dataOffset,
      method,
      crc32: crc,
    });
    c += CENTRAL_HEADER_SIZE + nameLen + extraLen + commentLen;
  }
  return entries;
}
