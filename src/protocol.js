// docs/monitor-usb.md のパケット。数値はリトルエンディアンで、u64はBigIntで受け取る。

const ascii = (text) => Uint8Array.from(text, (c) => c.charCodeAt(0));
const tag = (text) => ascii(text).reverse();

function concat(parts) {
  const result = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    result.set(part, offset);
    offset += part.length;
  }
  return result;
}

function number(size, write) {
  const bytes = new Uint8Array(size);
  write(new DataView(bytes.buffer));
  return bytes;
}
const u16 = (n) => number(2, (v) => v.setUint16(0, n, true));
const u32 = (n) => number(4, (v) => v.setUint32(0, n, true));
const u64 = (n) => number(8, (v) => v.setBigUint64(0, n, true));
const i64 = (n) => number(8, (v) => v.setBigInt64(0, n, true));
const f32 = (n) => number(4, (v) => v.setFloat32(0, n, true));
const f64 = (n) => number(8, (v) => v.setFloat64(0, n, true));

const withLength = (...parts) => {
  const body = concat(parts);
  return concat([u32(body.length + 4), body]);
};
const element = (name, ...parts) => withLength(tag(name), ...parts);

/* ---- 値と辞書 ---- */

const text = (value) => element('strv', ascii(value));
const bool = (value) => element('bulv', Uint8Array.of(value ? 1 : 0));
const data = (bytes) => element('datv', bytes);
const numU32 = (n) => element('nmbv', Uint8Array.of(3), u32(n));
const numU64 = (n) => element('nmbv', Uint8Array.of(4), u64(n));
const numF64 = (n) => element('nmbv', Uint8Array.of(6), f64(n));

const named = (key, value) => element('keyv', element('strk', ascii(key)), value);
const indexed = (key, value) => element('keyv', element('idxk', u16(key)), value);

const INVALID_TIME = new Uint8Array(24);
const time = (value, timescale) => concat([i64(value), u32(timescale), u32(1), i64(0n)]);

const timeDictionary = (value, timescale) => element('dict',
  named('flags', numU32(1)),
  named('value', numU64(value)),
  named('timescale', numU32(timescale)),
  named('epoch', numU64(0n)));

/* ---- パケットの外側 ---- */

const HOST_CLOCK = 1n;
const sync = (clockRef, kind, correlationId, ...body) =>
  withLength(tag('sync'), u64(clockRef), tag(kind), u64(correlationId), ...body);
const asyn = (target, kind, ...body) =>
  withLength(tag('asyn'), u64(target), tag(kind), ...body);

/* ---- 送るもの ---- */

export const ping = () => element('ping', u32(1), u32(1));

export const cwpa = (correlationId, audioClock) =>
  sync(HOST_CLOCK, 'cwpa', correlationId, u64(audioClock));

export function formatDescription({ width, height, avcC }) {
  return element('fdsc',
    element('mdia', tag('vide')),
    element('vdim', u32(width), u32(height)),
    element('codc', tag('avc1')),
    element('extn',
      indexed(80, text('ITU_R_709_2')),
      indexed(75, text('IEC_sRGB')),
      indexed(49, element('dict', indexed(105, data(avcC)))),
      indexed(52, text('H.264')),
      indexed(71, text('ITU_R_709_2')),
      indexed(84, bool(true))));
}

export const cvrp = (correlationId, videoClock, format) =>
  sync(HOST_CLOCK, 'cvrp', correlationId, u64(videoClock), element('dict',
    named('PreparedQueueHighWaterLevel', timeDictionary(5n, 30)),
    named('PreparedQueueLowWaterLevel', timeDictionary(3n, 30)),
    named('FormatDescription', formatDescription(format))));

export const setProperty = (videoRef, name, value) => asyn(videoRef, 'sprp', named(name, bool(value)));
export const clok = (videoRef, correlationId) => sync(videoRef, 'clok', correlationId);
export const requestTime = (clockRef, correlationId) => sync(clockRef, 'time', correlationId);
export const tbas = (videoRef, timebase) => asyn(videoRef, 'tbas', u64(timebase));
export const tjmp = (videoRef) => asyn(videoRef, 'tjmp', u64(0n), time(0n, 1), time(0n, 1));
export const srat = (videoRef) => asyn(videoRef, 'srat', f32(1), f32(1), time(0n, 1_000_000_000));

/**
 * 映像1枚。naluは4バイト長さ付きNALの並び、ptsは接続時を0とするナノ秒（BigInt）。
 * formatは、映像の形式を伝える1枚だけに渡す。
 */
export function feed(videoRef, { width, height, nalu, pts, fps = 1, format = null }) {
  const presentation = time(pts, 1_000_000_000);
  const size = (extra) => element('dict',
    indexed(46, numF64(width)), indexed(47, numF64(height)), ...extra);
  const origin = [indexed(45, numF64(0)), indexed(44, numF64(0))];
  return asyn(videoRef, 'feed', element('sbuf',
    element('opts', presentation),
    element('stia', time(1n, fps), presentation, INVALID_TIME),
    element('sdat', nalu),
    element('nsmp', u32(1)),
    element('ssiz', u32(nalu.length)),
    ...(format ? [formatDescription(format)] : []),
    element('satt',
      // 47も幅なのは、docs/monitor-usb.md の指定どおり。
      indexed(28, element('dict', indexed(46, numF64(width)), indexed(47, numF64(width)))),
      indexed(29, numU32(0)),
      indexed(26, size(origin)),
      indexed(27, size(origin))),
    element('sary', element('dict', indexed(4, bool(false))))));
}

/* ---- 受け取るもの ---- */

const MAX_PACKET = 1 << 20;

/** 転送の区切りと関係なく、先頭の長さでパケットを切り出す。 */
export class PacketSplitter {
  #buffer = new Uint8Array(0);

  push(chunk) {
    this.#buffer = concat([this.#buffer, chunk]);
    const packets = [];
    while (this.#buffer.length >= 4) {
      const length = new DataView(this.#buffer.buffer, this.#buffer.byteOffset).getUint32(0, true);
      if (length < 8 || length > MAX_PACKET) throw new Error(`パケットの長さがおかしい: ${length}`);
      if (this.#buffer.length < length) break;
      packets.push(this.#buffer.slice(0, length));
      this.#buffer = this.#buffer.slice(length);
    }
    return packets;
  }
}

/** 受信したパケットのうち、接続の手順で使う値だけを読む。 */
export function parsePacket(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
  const tagAt = (offset) => String.fromCharCode(...bytes.subarray(offset, offset + 4)).split('').reverse().join('');
  const type = tagAt(4);
  if (type === 'rply' && bytes.length >= 20) {
    return {
      type,
      correlationId: view.getBigUint64(8, true),
      clockRef: bytes.length === 28 ? view.getBigUint64(20, true) : null,
    };
  }
  if (type === 'asyn' && bytes.length >= 20) return { type, kind: tagAt(16) };
  return { type };
}
