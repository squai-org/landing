import { utf8 } from './crypto.ts';

const CRC_TABLE = Array.from({ length: 256 }, (_, index) => {
  let value = index;
  for (let bit = 0; bit < 8; bit += 1) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
  return value >>> 0;
});

const crc32 = (bytes: Uint8Array): number => {
  let crc = 0xffffffff;
  for (const byte of bytes) crc = (CRC_TABLE[(crc ^ byte) & 0xff] ?? 0) ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
};

const deflateRaw = async (bytes: Uint8Array<ArrayBuffer>): Promise<Uint8Array> =>
  new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(new CompressionStream('deflate-raw'))).arrayBuffer());

export interface ZipTimestamp {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
}

const DEFLATE = 8;
const VERSION = 20;
const UTF8_NAMES = 0x0800;

export interface ZipFile {
  name: string;
  content: string | Uint8Array<ArrayBuffer>;
}

const concat = (parts: Uint8Array[]): Uint8Array => {
  const total = new Uint8Array(parts.reduce((size, part) => size + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    total.set(part, offset);
    offset += part.length;
  }
  return total;
};

export const zipFiles = async (files: ZipFile[], at: ZipTimestamp): Promise<Uint8Array> => {
  const dosTime = (at.hour << 11) | (at.minute << 5) | Math.floor(at.second / 2);
  const dosDate = ((at.year - 1980) << 9) | (at.month << 5) | at.day;
  const locals: Uint8Array[] = [];
  const centrals: Uint8Array[] = [];
  let localOffset = 0;

  for (const file of files) {
    const nameBytes = utf8(file.name);
    const data = typeof file.content === 'string' ? utf8(file.content) : file.content;
    const compressed = await deflateRaw(data);
    const checksum = crc32(data);

    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true);
    local.setUint16(4, VERSION, true);
    local.setUint16(6, UTF8_NAMES, true);
    local.setUint16(8, DEFLATE, true);
    local.setUint16(10, dosTime, true);
    local.setUint16(12, dosDate, true);
    local.setUint32(14, checksum, true);
    local.setUint32(18, compressed.length, true);
    local.setUint32(22, data.length, true);
    local.setUint16(26, nameBytes.length, true);

    const central = new DataView(new ArrayBuffer(46));
    central.setUint32(0, 0x02014b50, true);
    central.setUint16(4, VERSION, true);
    central.setUint16(6, VERSION, true);
    central.setUint16(8, UTF8_NAMES, true);
    central.setUint16(10, DEFLATE, true);
    central.setUint16(12, dosTime, true);
    central.setUint16(14, dosDate, true);
    central.setUint32(16, checksum, true);
    central.setUint32(20, compressed.length, true);
    central.setUint32(24, data.length, true);
    central.setUint16(28, nameBytes.length, true);
    central.setUint32(42, localOffset, true);

    const localEntry = concat([new Uint8Array(local.buffer), nameBytes, compressed]);
    locals.push(localEntry);
    centrals.push(concat([new Uint8Array(central.buffer), nameBytes]));
    localOffset += localEntry.length;
  }

  const centralDirectory = concat(centrals);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, files.length, true);
  end.setUint16(10, files.length, true);
  end.setUint32(12, centralDirectory.length, true);
  end.setUint32(16, localOffset, true);

  return concat([...locals, centralDirectory, new Uint8Array(end.buffer)]);
};

export const zipSingleFile = (name: string, content: string, at: ZipTimestamp): Promise<Uint8Array> =>
  zipFiles([{ name, content }], at);
