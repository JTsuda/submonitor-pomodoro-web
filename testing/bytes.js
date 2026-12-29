// 期待するバイト列を手で書くための記法。'...' の中はASCII、外は16進。空白と改行は無視する。
export function bytes(notation) {
  const out = [];
  for (const [, quoted, hex] of notation.matchAll(/'([^']*)'|([0-9a-f]{2})|\S/gi)) {
    if (quoted !== undefined) out.push(...Buffer.from(quoted, 'ascii'));
    else if (hex) out.push(parseInt(hex, 16));
    else throw new Error('記法の誤り');
  }
  return Uint8Array.from(out);
}
export const hex = (data) => Buffer.from(data).toString('hex');
