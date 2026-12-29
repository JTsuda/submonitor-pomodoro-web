import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildAvcC, keepSlices, parseAvcC, rgbaToI420 } from '../src/h264.js';
import { bytes, hex } from '../testing/bytes.js';

test('avcC: Highプロファイルの追加の欄を除き、仕様の形にする', () => {
  const fromBrowser = bytes('01 64 00 28 ff e1 0005 67640028ac 01 0004 68ee3cb0 fd f8 f8 00');
  assert.equal(hex(buildAvcC(parseAvcC(fromBrowser))),
    hex(bytes('01 64 00 28 ff e1 0005 67640028ac 01 0004 68ee3cb0')));
});

test('NAL: 種類1と5だけを残す', () => {
  const all = bytes(`00000002 0910  00000003 676400  00000002 68ee  00000002 0605
    00000003 65aabb  00000002 41cc  00000002 0cff`);
  assert.equal(hex(keepSlices(all)), hex(bytes('00000003 65aabb 00000002 41cc')));
  assert.throws(() => keepSlices(bytes('00000005 65aa')));
});

test('YUV: BT.709の限定範囲になる', () => {
  // 期待値は、BT.709のカラーバー（100%）としてよく知られた値。
  const cases = [
    [[0, 0, 0], [16, 128, 128]],
    [[255, 255, 255], [235, 128, 128]],
    [[255, 0, 0], [63, 102, 240]],
    [[0, 255, 0], [173, 42, 26]],
    [[0, 0, 255], [32, 240, 118]],
  ];
  for (const [rgb, [y, u, v]] of cases) {
    const rgba = Uint8ClampedArray.from({ length: 16 }, (_, i) => [...rgb, 255][i % 4]);
    assert.deepEqual([...rgbaToI420(rgba, 2, 2)], [y, y, y, y, u, v]);
  }
});

test('YUV: 色は2×2の平均になり、面の並びはY、U、V', () => {
  const pixels = [[255, 0, 0], [255, 0, 0], [0, 0, 255], [0, 0, 255]];
  const row = pixels.flatMap((p) => [...p, 255]);
  assert.deepEqual([...rgbaToI420(Uint8ClampedArray.from([...row, ...row]), 4, 2)],
    [63, 63, 32, 32, 63, 63, 32, 32, 102, 240, 240, 118]);
});
