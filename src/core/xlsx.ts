import { t } from './i18n.ts';

/**
 * Reading and writing Excel workbooks (.xlsx) without a library: a workbook is a ZIP archive of
 * XML files. Only cell values are read (as text); formats, formulas and styles are ignored.
 */

export interface Sheet {
  name: string;
  /** Rows of cell texts; missing cells are empty strings. */
  rows: string[][];
}

const u16 = (b: Uint8Array, at: number) => b[at] | (b[at + 1] << 8);
const u32 = (b: Uint8Array, at: number) => (b[at] | (b[at + 1] << 8) | (b[at + 2] << 16) | (b[at + 3] << 24)) >>> 0;

/** Limits of an archive that is read: a workbook of table definitions is small, a "zip bomb" is not. */
export const ZIP_LIMITS = { files: 5000, fileBytes: 100 * 1024 * 1024, totalBytes: 300 * 1024 * 1024 };

/** Inflates one entry, giving up as soon as it grows over the limit (whatever size the archive claims). */
async function inflate(data: Uint8Array, limit: number): Promise<Uint8Array> {
  const reader = new Blob([data as BlobPart]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > limit) {
      await reader.cancel().catch(() => undefined);
      throw new Error(t('Soubor v archivu je po rozbalení příliš velký.'));
    }
    chunks.push(value);
  }
  const out = new Uint8Array(size);
  let at = 0;
  for (const chunk of chunks) {
    out.set(chunk, at);
    at += chunk.length;
  }
  return out;
}

/** Files of a ZIP archive: path → content. */
export async function unzip(data: Uint8Array): Promise<Map<string, Uint8Array>> {
  // The end of central directory record is at the very end, followed only by an optional comment.
  let end = data.length - 22;
  while (end >= 0 && u32(data, end) !== 0x06054b50) end--;
  if (end < 0) throw new Error(t('Soubor není archiv ZIP (.xlsx).'));
  const count = u16(data, end + 10);
  let at = u32(data, end + 16);
  if (at === 0xffffffff) throw new Error(t('Příliš velký soubor (ZIP64 není podporován).'));
  if (count > ZIP_LIMITS.files) throw new Error(t('Archiv obsahuje příliš mnoho souborů.'));
  const files = new Map<string, Uint8Array>();
  const decoder = new TextDecoder();
  let total = 0;
  for (let i = 0; i < count; i++) {
    if (u32(data, at) !== 0x02014b50) throw new Error(t('Poškozený archiv ZIP.'));
    const method = u16(data, at + 10);
    const size = u32(data, at + 20);
    const nameLength = u16(data, at + 28);
    const local = u32(data, at + 42);
    const name = decoder.decode(data.subarray(at + 46, at + 46 + nameLength));
    at += 46 + nameLength + u16(data, at + 30) + u16(data, at + 32);
    const start = local + 30 + u16(data, local + 26) + u16(data, local + 28);
    const body = data.subarray(start, start + size);
    const content = method === 0 ? body : method === 8 ? await inflate(body, Math.min(ZIP_LIMITS.fileBytes, ZIP_LIMITS.totalBytes - total)) : undefined;
    if (content && content.length > ZIP_LIMITS.fileBytes) throw new Error(t('Soubor v archivu je po rozbalení příliš velký.'));
    total += content?.length ?? 0;
    if (total > ZIP_LIMITS.totalBytes) throw new Error(t('Soubor v archivu je po rozbalení příliš velký.'));
    if (content) files.set(name, content);
    else throw new Error(t('Nepodporovaná komprese v archivu ({method}).', { method }));
  }
  return files;
}

const CRC = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(data: Uint8Array): number {
  let c = 0xffffffff;
  for (const b of data) c = CRC[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** A ZIP archive with the files stored without compression. */
export function zip(files: [path: string, content: Uint8Array][]): Uint8Array {
  const encoder = new TextEncoder();
  const parts: Uint8Array[] = [];
  const directory: Uint8Array[] = [];
  let offset = 0;
  for (const [path, content] of files) {
    const name = encoder.encode(path);
    // Shared by the local header (from byte 4) and the central directory (from byte 6).
    const meta = new DataView(new ArrayBuffer(26));
    meta.setUint16(0, 20, true); // version needed
    meta.setUint16(2, 0x0800, true); // UTF-8 names
    meta.setUint16(4, 0, true); // stored
    meta.setUint16(6, 0, true); // time
    meta.setUint16(8, 0x21, true); // date 1980-01-01
    meta.setUint32(10, crc32(content), true);
    meta.setUint32(14, content.length, true);
    meta.setUint32(18, content.length, true);
    meta.setUint16(22, name.length, true);
    meta.setUint16(24, 0, true);
    const local = new Uint8Array(30 + name.length);
    local.set([0x50, 0x4b, 0x03, 0x04]);
    local.set(new Uint8Array(meta.buffer), 4);
    local.set(name, 30);
    const central = new Uint8Array(46 + name.length);
    central.set([0x50, 0x4b, 0x01, 0x02, 20, 0]);
    central.set(new Uint8Array(meta.buffer), 6);
    new DataView(central.buffer).setUint32(42, offset, true);
    central.set(name, 46);
    parts.push(local, content);
    directory.push(central);
    offset += local.length + content.length;
  }
  const directorySize = directory.reduce((n, d) => n + d.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, files.length, true);
  end.setUint16(10, files.length, true);
  end.setUint32(12, directorySize, true);
  end.setUint32(16, offset, true);
  const all = [...parts, ...directory, new Uint8Array(end.buffer)];
  const out = new Uint8Array(all.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of all) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

function decodeXml(text: string): string {
  return text
    .replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (all, e: string) =>
      e[0] === '#' ? String.fromCodePoint(e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : Number(e.slice(1))) : (ENTITIES[e] ?? all),
    )
    // Excel writes control characters (a line break inside a cell) as _x000D_.
    .replace(/_x([0-9a-f]{4})_/gi, (_, hex: string) => String.fromCharCode(parseInt(hex, 16)))
    .replace(/\r\n?/g, '\n');
}

const escapeXml = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** Value of an attribute of an opening tag. */
function attr(tag: string, name: string): string | undefined {
  const m = new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`).exec(tag);
  return m ? decodeXml(m[1] ?? m[2]) : undefined;
}

/** Text of all <t> elements of a string item; phonetic guides (<rPh>) are not a part of the text. */
function richText(xml: string): string {
  const plain = xml.replace(/<(?:\w+:)?rPh\b[\s\S]*?<\/(?:\w+:)?rPh>/g, '');
  return [...plain.matchAll(/<(?:\w+:)?t\b[^>]*?(?:\/>|>([\s\S]*?)<\/(?:\w+:)?t>)/g)].map((m) => decodeXml(m[1] ?? '')).join('');
}

/** "AB12" → zero-based column index 27. */
function columnIndex(ref: string): number {
  let n = 0;
  for (const ch of ref.toUpperCase()) {
    if (ch < 'A' || ch > 'Z') break;
    n = n * 26 + ch.charCodeAt(0) - 64;
  }
  return n - 1;
}

function columnLetters(index: number): string {
  let s = '';
  for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
}

function sheetRows(xml: string, shared: string[]): string[][] {
  const rows: string[][] = [];
  let next = 0;
  for (const row of xml.matchAll(/<(?:\w+:)?row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/(?:\w+:)?row>)/g)) {
    const r = Number(attr(row[1], 'r'));
    const index = r > 0 ? r - 1 : next;
    next = index + 1;
    const cells: string[] = [];
    let column = 0;
    for (const cell of (row[2] ?? '').matchAll(/<(?:\w+:)?c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/(?:\w+:)?c>)/g)) {
      const ref = attr(cell[1], 'r');
      if (ref) column = columnIndex(ref);
      const type = attr(cell[1], 't');
      const body = cell[2] ?? '';
      const v = /<(?:\w+:)?v\b[^>]*>([\s\S]*?)<\/(?:\w+:)?v>/.exec(body)?.[1];
      let value = '';
      if (type === 'inlineStr') value = richText(body);
      else if (v !== undefined) value = type === 's' ? (shared[Number(v)] ?? '') : type === 'b' ? (v === '1' ? 'TRUE' : 'FALSE') : decodeXml(v);
      if (value !== '') cells[column] = value;
      column++;
    }
    rows[index] = Array.from(cells, (c) => c ?? '');
  }
  return Array.from(rows, (r) => r ?? []);
}

/** Sheets of an .xlsx workbook in the order of their tabs. */
export async function readXlsx(data: Uint8Array): Promise<Sheet[]> {
  const files = await unzip(data);
  const decoder = new TextDecoder();
  const text = (path: string) => {
    const file = files.get(path);
    return file ? decoder.decode(file) : undefined;
  };
  const workbook = text('xl/workbook.xml');
  if (!workbook) throw new Error(t('Soubor není sešit Excelu (.xlsx).'));
  const targets = new Map<string, string>();
  for (const m of (text('xl/_rels/workbook.xml.rels') ?? '').matchAll(/<(?:\w+:)?Relationship\b([^>]*)>/g)) {
    const target = attr(m[1], 'Target') ?? '';
    targets.set(attr(m[1], 'Id') ?? '', target.startsWith('/') ? target.slice(1) : `xl/${target}`);
  }
  const shared = [...(text('xl/sharedStrings.xml') ?? '').matchAll(/<(?:\w+:)?si\b[^>]*?(?:\/>|>([\s\S]*?)<\/(?:\w+:)?si>)/g)].map((m) => richText(m[1] ?? ''));
  const sheets: Sheet[] = [];
  for (const m of workbook.matchAll(/<(?:\w+:)?sheet\b([^>]*)>/g)) {
    const xml = text(targets.get(attr(m[1], '\\w+:id') ?? '') ?? '');
    if (xml !== undefined) sheets.push({ name: attr(m[1], 'name') ?? '', rows: sheetRows(xml, shared) });
  }
  return sheets;
}

/** A workbook with plain text cells; the first row of every sheet is frozen as its header. */
export function writeXlsx(sheets: Sheet[]): Uint8Array {
  const encoder = new TextEncoder();
  const head = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
  const main = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
  const rels = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  const pkg = 'http://schemas.openxmlformats.org/package/2006';
  const files: [string, string][] = [
    [
      '[Content_Types].xml',
      `<Types xmlns="${pkg}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>` +
        `<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>` +
        sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('') +
        '</Types>',
    ],
    ['_rels/.rels', `<Relationships xmlns="${pkg}/relationships"><Relationship Id="rId1" Type="${rels}/officeDocument" Target="xl/workbook.xml"/></Relationships>`],
    [
      'xl/workbook.xml',
      `<workbook xmlns="${main}" xmlns:r="${rels}"><bookViews><workbookView/></bookViews><sheets>${sheets.map((s, i) => `<sheet name="${escapeXml(s.name.slice(0, 31))}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets></workbook>`,
    ],
    [
      'xl/_rels/workbook.xml.rels',
      `<Relationships xmlns="${pkg}/relationships">${sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="${rels}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}</Relationships>`,
    ],
  ];
  sheets.forEach((sheet, i) => {
    const width = Math.max(1, ...sheet.rows.map((r) => r.length));
    const rows = sheet.rows
      .map((row, r) => {
        const cells = row.map((value, c) => (value === '' ? '' : `<c r="${columnLetters(c)}${r + 1}" t="inlineStr"><is><t xml:space="preserve">${escapeXml(value)}</t></is></c>`));
        return `<row r="${r + 1}">${cells.join('')}</row>`;
      })
      .join('');
    files.push([
      `xl/worksheets/sheet${i + 1}.xml`,
      `<worksheet xmlns="${main}"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>` +
        `<cols><col min="1" max="${width}" width="24" customWidth="1"/></cols><sheetData>${rows}</sheetData></worksheet>`,
    ]);
  });
  return zip(files.map(([path, xml]) => [path, encoder.encode(head + xml)]));
}
