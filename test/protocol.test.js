// 期待値は docs/monitor-usb.md を読んで手で書いた。src/protocol.js からは作らない。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as protocol from '../src/protocol.js';
import { bytes, hex } from '../testing/bytes.js';

const ID = 0x1122334455667788n;
const REF = 0x0102030405060708n;
const ID_HEX = '88 77 66 55 44 33 22 11';
const REF_HEX = '08 07 06 05 04 03 02 01';
const FORMAT = { width: 240, height: 296, avcC: Uint8Array.of(0xaa, 0xbb, 0xcc) };

function same(actual, length, notation) {
  const expected = bytes(notation);
  assert.equal(expected.length, length, '手で書いた期待値の長さ');
  assert.equal(hex(actual), hex(expected));
}

test('ping', () => same(protocol.ping(), 16, `10000000 'gnip' 01000000 01000000`));

test('cwpa', () => same(protocol.cwpa(ID, 0x1001n), 36,
  `24000000 'cnys' 0100000000000000 'apwc' ${ID_HEX} 0110000000000000`));

test('sprp', () => {
  same(protocol.setProperty(REF, 'ObeyEmptyMediaMarkers', true), 66,
    `42000000 'nysa' ${REF_HEX} 'prps' 2e000000 'vyek' 1d000000 'krts' 'ObeyEmptyMediaMarkers' 09000000 'vlub' 01`);
  same(protocol.setProperty(REF, 'RenderEmptyMedia', false), 61,
    `3d000000 'nysa' ${REF_HEX} 'prps' 29000000 'vyek' 18000000 'krts' 'RenderEmptyMedia' 09000000 'vlub' 00`);
});

test('clok と time', () => {
  same(protocol.clok(REF, ID), 28, `1c000000 'cnys' ${REF_HEX} 'kolc' ${ID_HEX}`);
  same(protocol.requestTime(REF, ID), 28, `1c000000 'cnys' ${REF_HEX} 'emit' ${ID_HEX}`);
});

test('tbas、tjmp、srat', () => {
  same(protocol.tbas(REF, 0x1003n), 28, `1c000000 'nysa' ${REF_HEX} 'sabt' 0310000000000000`);
  same(protocol.tjmp(REF), 76, `4c000000 'nysa' ${REF_HEX} 'pmjt' 0000000000000000
    0000000000000000 01000000 01000000 0000000000000000
    0000000000000000 01000000 01000000 0000000000000000`);
  same(protocol.srat(REF), 52, `34000000 'nysa' ${REF_HEX} 'tars' 0000803f 0000803f
    0000000000000000 00ca9a3b 01000000 0000000000000000`);
});

const FDSC = `15010000 'csdf'
  0c000000 'aidm' 'ediv'
  10000000 'midv' f0000000 28010000
  0c000000 'cdoc' '1cva'
  e5000000 'ntxe'
    25000000 'vyek' 0a000000 'kxdi' 5000 13000000 'vrts' 'ITU_R_709_2'
    22000000 'vyek' 0a000000 'kxdi' 4b00 10000000 'vrts' 'IEC_sRGB'
    37000000 'vyek' 0a000000 'kxdi' 3100
      25000000 'tcid' 1d000000 'vyek' 0a000000 'kxdi' 6900 0b000000 'vtad' aabbcc
    1f000000 'vyek' 0a000000 'kxdi' 3400 0d000000 'vrts' 'H.264'
    25000000 'vyek' 0a000000 'kxdi' 4700 13000000 'vrts' 'ITU_R_709_2'
    1b000000 'vyek' 0a000000 'kxdi' 5400 09000000 'vlub' 01`;

test('fdsc', () => same(protocol.formatDescription(FORMAT), 277, FDSC));

test('cvrp', () => {
  const waterLevel = (value) => `9c000000 'tcid'
    22000000 'vyek' 0d000000 'krts' 'flags' 0d000000 'vbmn' 03 01000000
    26000000 'vyek' 0d000000 'krts' 'value' 11000000 'vbmn' 04 ${value}00000000000000
    26000000 'vyek' 11000000 'krts' 'timescale' 0d000000 'vbmn' 03 1e000000
    26000000 'vyek' 0d000000 'krts' 'epoch' 11000000 'vbmn' 04 0000000000000000`;
  same(protocol.cvrp(ID, 0x1002n, FORMAT), 751, `ef020000 'cnys' 0100000000000000 'prvc' ${ID_HEX}
    0210000000000000
    cb020000 'tcid'
      c7000000 'vyek' 23000000 'krts' 'PreparedQueueHighWaterLevel' ${waterLevel('05')}
      c6000000 'vyek' 22000000 'krts' 'PreparedQueueLowWaterLevel' ${waterLevel('03')}
      36010000 'vyek' 19000000 'krts' 'FormatDescription' ${FDSC}`);
});

const WIDTH_HEX = '0000000000006e40'; // 240.0
const HEIGHT_HEX = '0000000000807240'; // 296.0
const ZERO_HEX = '0000000000000000';
const float = (key, value) => `23000000 'vyek' 0a000000 'kxdi' ${key}00 11000000 'vbmn' 06 ${value}`;
const PTS = '002f685900000000 00ca9a3b 01000000 0000000000000000'; // 1.5秒
const SIZE = `94000000 'tcid' ${float('2e', WIDTH_HEX)} ${float('2f', HEIGHT_HEX)} ${float('2d', ZERO_HEX)} ${float('2c', ZERO_HEX)}`;
const sbufBeforeFormat = `
  20000000 'stpo' ${PTS}
  50000000 'aits' 0100000000000000 01000000 01000000 0000000000000000 ${PTS}
    0000000000000000 00000000 00000000 0000000000000000
  0d000000 'tads' 00000001 65
  0c000000 'pmsn' 01000000
  0c000000 'ziss' 05000000`;
const sbufAfterFormat = `
  d3010000 'ttas'
    60000000 'vyek' 0a000000 'kxdi' 1c00 4e000000 'tcid' ${float('2e', WIDTH_HEX)} ${float('2f', WIDTH_HEX)}
    1f000000 'vyek' 0a000000 'kxdi' 1d00 0d000000 'vbmn' 03 00000000
    a6000000 'vyek' 0a000000 'kxdi' 1a00 ${SIZE}
    a6000000 'vyek' 0a000000 'kxdi' 1b00 ${SIZE}
  2b000000 'yras' 23000000 'tcid' 1b000000 'vyek' 0a000000 'kxdi' 0400 09000000 'vlub' 00`;
const FRAME = { width: 240, height: 296, nalu: Uint8Array.of(0, 0, 0, 1, 0x65), pts: 1_500_000_000n };

test('feed: 接続後の最初の1枚', () => same(protocol.feed(REF, { ...FRAME, format: FORMAT }), 964,
  `c4030000 'nysa' ${REF_HEX} 'deef' b0030000 'fubs' ${sbufBeforeFormat} ${FDSC} ${sbufAfterFormat}`));

test('feed: 2枚目から', () => same(protocol.feed(REF, FRAME), 687,
  `af020000 'nysa' ${REF_HEX} 'deef' 9b020000 'fubs' ${sbufBeforeFormat} ${sbufAfterFormat}`));

const RPLY = bytes(`1c000000 'ylpr' ${ID_HEX} 00000000 ${REF_HEX}`);
const NEED = bytes(`14000000 'nysa' ${REF_HEX} 'deen'`);

test('受信: まとまって届いても、1バイトずつ届いても、同じパケットになる', () => {
  const stream = Uint8Array.of(...RPLY, ...NEED, ...RPLY);
  const expected = [RPLY, NEED, RPLY].map(hex);
  assert.deepEqual(new protocol.PacketSplitter().push(stream).map(hex), expected);
  const splitter = new protocol.PacketSplitter();
  assert.deepEqual([...stream].flatMap((b) => splitter.push(Uint8Array.of(b))).map(hex), expected);
});

test('受信: ありえない長さは失敗にする', () => {
  assert.throws(() => new protocol.PacketSplitter().push(bytes('00000000')));
  assert.throws(() => new protocol.PacketSplitter().push(bytes('ffffffff')));
});

test('受信: 返事とasynを読む', () => {
  assert.deepEqual(protocol.parsePacket(RPLY), { type: 'rply', correlationId: ID, clockRef: REF });
  assert.deepEqual(protocol.parsePacket(NEED), { type: 'asyn', kind: 'need' });
  const withTime = bytes(`2c000000 'ylpr' ${ID_HEX} 00000000 ${PTS}`);
  assert.deepEqual(protocol.parsePacket(withTime), { type: 'rply', correlationId: ID, clockRef: null });
});
