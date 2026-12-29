// H.264とYUVの変換のうち、ブラウザの機能を使わない部分。

/** avcCのバイト列から、最初のSPSとPPSを取り出す。 */
export function parseAvcC(bytes) {
  const u16 = (i) => (bytes[i] << 8) | bytes[i + 1];
  if (bytes[0] !== 1 || (bytes[4] & 3) !== 3 || (bytes[5] & 31) < 1) throw new Error('avcCを読めない');
  let offset = 6;
  const spsCount = bytes[5] & 31;
  let sps;
  for (let i = 0; i < spsCount; i++) {
    const length = u16(offset);
    sps ??= bytes.slice(offset + 2, offset + 2 + length);
    offset += 2 + length;
  }
  if (!(bytes[offset] >= 1)) throw new Error('avcCにPPSがない');
  const ppsLength = u16(offset + 1);
  return { sps, pps: bytes.slice(offset + 3, offset + 3 + ppsLength) };
}

/** ブラウザが作るavcCには、Highプロファイルの追加の欄が付くことがある。仕様の形に作り直す。 */
export function buildAvcC({ sps, pps }) {
  return Uint8Array.of(
    1, sps[1], sps[2], sps[3], 0xff, 0xe1,
    sps.length >> 8, sps.length & 255, ...sps,
    1, pps.length >> 8, pps.length & 255, ...pps);
}

/** 4バイト長さ付きNALの並びから、種類1と5だけを残す。 */
export function keepSlices(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
  const kept = [];
  for (let offset = 0; offset < bytes.length;) {
    if (offset + 5 > bytes.length) throw new Error('NALが途中で切れている');
    const end = offset + 4 + view.getUint32(offset);
    if (end > bytes.length) throw new Error('NALが途中で切れている');
    const type = bytes[offset + 4] & 31;
    if (type === 1 || type === 5) kept.push(bytes.subarray(offset, end));
    offset = end;
  }
  const result = new Uint8Array(kept.reduce((sum, nal) => sum + nal.length, 0));
  let offset = 0;
  for (const nal of kept) {
    result.set(nal, offset);
    offset += nal.length;
  }
  return result;
}

/**
 * RGBAを、BT.709の限定範囲のI420にする。幅と高さは偶数。
 * ブラウザに任せるとBT.601で変換されることがあり、色がずれるので自分で行う。
 */
export function rgbaToI420(rgba, width, height) {
  const ySize = width * height;
  const chromaWidth = width / 2;
  const out = new Uint8Array((ySize * 3) / 2);
  const uStart = ySize;
  const vStart = ySize + ySize / 4;
  for (let i = 0, p = 0; i < ySize; i++, p += 4) {
    const luma = 0.2126 * rgba[p] + 0.7152 * rgba[p + 1] + 0.0722 * rgba[p + 2];
    out[i] = Math.round(16 + (luma * 219) / 255);
  }
  for (let y = 0; y < height; y += 2) {
    for (let x = 0; x < width; x += 2) {
      const a = (y * width + x) * 4;
      const b = a + width * 4;
      const average = (c) => (rgba[a + c] + rgba[a + 4 + c] + rgba[b + c] + rgba[b + 4 + c]) / 4;
      const red = average(0);
      const blue = average(2);
      const luma = 0.2126 * red + 0.7152 * average(1) + 0.0722 * blue;
      const i = (y / 2) * chromaWidth + x / 2;
      out[uStart + i] = Math.round(128 + (((blue - luma) / 1.8556) * 224) / 255);
      out[vStart + i] = Math.round(128 + (((red - luma) / 1.5748) * 224) / 255);
    }
  }
  return out;
}
