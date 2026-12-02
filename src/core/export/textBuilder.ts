// Chunked UTF-8 text accumulator: builds multi-megabyte XML / USDA documents without ever holding
// one giant JS string. Zero imports from three, react, or DOM APIs (TextEncoder is a standard
// global in Web Workers and Node).

const FLUSH_CHARS = 1 << 16;

export class TextBuilder {
  private readonly encoder = new TextEncoder();
  private readonly chunks: Uint8Array[] = [];
  private pending = '';
  private byteLength = 0;

  push(text: string): this {
    this.pending += text;
    if (this.pending.length >= FLUSH_CHARS) this.flush();
    return this;
  }

  private flush(): void {
    if (this.pending.length === 0) return;
    const bytes = this.encoder.encode(this.pending);
    this.chunks.push(bytes);
    this.byteLength += bytes.length;
    this.pending = '';
  }

  toBytes(): Uint8Array {
    this.flush();
    const out = new Uint8Array(this.byteLength);
    let o = 0;
    for (const c of this.chunks) {
      out.set(c, o);
      o += c.length;
    }
    return out;
  }
}

/** Fixed-decimal number without trailing zeros ("1.2500" → "1.25", "-0" → "0"). */
export function fmtNum(v: number, decimals: number): string {
  if (!Number.isFinite(v)) return '0';
  const s = v.toFixed(decimals);
  if (s.indexOf('.') < 0) return s === '-0' ? '0' : s;
  let end = s.length;
  while (end > 0 && s.charCodeAt(end - 1) === 48) end--;
  if (s.charCodeAt(end - 1) === 46) end--;
  const t = s.slice(0, end);
  return t === '-0' || t === '' ? '0' : t;
}

export function escapeXml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}
