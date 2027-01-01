/**
 * Fills {{placeholders}} in a Word (.docx) or Excel (.xlsx) file, which are zip files of XML, with the browser's own
 * inflate, so no library is needed. The filled file is written back uncompressed, which Word and Excel open as usual.
 */
export async function fillTemplate(file: Uint8Array, values: Record<string, string>): Promise<Blob> {
  const entries = await unzip(file);
  const out = entries.map((e) =>
    /\.(xml|rels)$/.test(e.name) ? { ...e, data: encoder.encode(fill(decoder.decode(e.data), values)) } : e,
  );
  return new Blob([zip(out) as Uint8Array<ArrayBuffer>], { type: 'application/octet-stream' });
}

const encoder = new TextEncoder();
const decoder = new TextDecoder();
const escape = (text: string) =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** Word often splits a typed {{name}} across runs of text, so tags inside the braces are dropped before matching. */
export const fill = (xml: string, values: Record<string, string>) =>
  xml.replace(/\{\{((?:[^{}<]|<[^>]*>)*?)\}\}/g, (whole, inner: string) => {
    const key = inner
      .replace(/<[^>]*>/g, '')
      .trim()
      .toLowerCase();
    return key in values ? escape(values[key]!) : whole;
  });

interface Entry {
  name: string;
  data: Uint8Array;
}

async function unzip(file: Uint8Array): Promise<Entry[]> {
  const view = new DataView(file.buffer, file.byteOffset, file.byteLength);
  let end = file.length - 22;
  while (end >= 0 && view.getUint32(end, true) !== 0x06054b50) end--;
  if (end < 0) throw new Error('That is not a Word or Excel file.');
  const count = view.getUint16(end + 10, true);
  let at = view.getUint32(end + 16, true);
  const entries: Entry[] = [];
  for (let i = 0; i < count; i++) {
    const method = view.getUint16(at + 10, true);
    const size = view.getUint32(at + 20, true);
    const nameLength = view.getUint16(at + 28, true);
    const skip = nameLength + view.getUint16(at + 30, true) + view.getUint16(at + 32, true);
    const local = view.getUint32(at + 42, true);
    const name = decoder.decode(file.subarray(at + 46, at + 46 + nameLength));
    const start = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true);
    const raw = file.subarray(start, start + size);
    const data = method === 8 ? await inflate(raw) : raw;
    entries.push({ name, data });
    at += 46 + skip;
  }
  return entries;
}

async function inflate(raw: Uint8Array) {
  const stream = new Blob([raw as Uint8Array<ArrayBuffer>])
    .stream()
    .pipeThrough(new DecompressionStream('deflate-raw'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

const CRC = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
export const crc32 = (data: Uint8Array) => {
  let c = 0xffffffff;
  for (const b of data) c = CRC[(c ^ b) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};

/** Stored, not compressed: simple, and every zip reader takes it. */
function zip(entries: Entry[]): Uint8Array {
  const parts: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  for (const e of entries) {
    const name = encoder.encode(e.name);
    const crc = crc32(e.data);
    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true);
    local.setUint16(4, 20, true);
    local.setUint16(6, 0x0800, true); // names are UTF-8
    local.setUint32(14, crc, true);
    local.setUint32(18, e.data.length, true);
    local.setUint32(22, e.data.length, true);
    local.setUint16(26, name.length, true);
    const head = new DataView(new ArrayBuffer(46));
    head.setUint32(0, 0x02014b50, true);
    head.setUint16(4, 20, true);
    head.setUint16(6, 20, true);
    head.setUint16(8, 0x0800, true);
    head.setUint32(16, crc, true);
    head.setUint32(20, e.data.length, true);
    head.setUint32(24, e.data.length, true);
    head.setUint16(28, name.length, true);
    head.setUint32(42, offset, true);
    parts.push(new Uint8Array(local.buffer), name, e.data);
    central.push(new Uint8Array(head.buffer), name);
    offset += 30 + name.length + e.data.length;
  }
  const size = central.reduce((n, p) => n + p.length, 0);
  const tail = new DataView(new ArrayBuffer(22));
  tail.setUint32(0, 0x06054b50, true);
  tail.setUint16(8, entries.length, true);
  tail.setUint16(10, entries.length, true);
  tail.setUint32(12, size, true);
  tail.setUint32(16, offset, true);
  const all = [...parts, ...central, new Uint8Array(tail.buffer)];
  const out = new Uint8Array(all.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of all) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}
