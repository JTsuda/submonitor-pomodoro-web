import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Monitor, SendStats } from '../src/monitor.js';
import { hex } from '../testing/bytes.js';
import { CLOCK_REF, FakeDevice, VIDEO_REF } from '../testing/fake-device.js';
import { FakeTimers, settle } from '../testing/fake-timers.js';

const HANDSHAKE = ['ping', 'cwpa', 'cvrp', 'sprp', 'sprp', 'clok', 'time', 'tbas', 'tjmp', 'srat'];
const FORMAT = { width: 240, height: 296, avcC: Uint8Array.of(1, 2, 3) };
const frame = (timers, mark) => ({
  ...FORMAT, timeMs: timers.now(), nalu: Uint8Array.of(0, 0, 0, 2, 0x65, mark),
});

function setup(devices) {
  const timers = new FakeTimers();
  const statuses = [];
  const searches = [];
  const sent = [];
  const env = { device: devices, timers, statuses, searches, sent };
  env.monitor = new Monitor({
    findDevice: async () => {
      searches.push(timers.now());
      return env.device;
    },
    getFormat: async () => FORMAT,
    timers,
    onStatus: (status) => statuses.push(status),
    onSent: (now) => sent.push(now),
    firstCorrelationId: 100n,
  });
  return env;
}
async function connected(device) {
  const env = setup(device);
  env.monitor.connect();
  await env.timers.advance(300);
  assert.equal(env.monitor.status, 'connected');
  return env;
}
const u64 = (bytes, offset) => new DataView(bytes.buffer).getBigUint64(offset, true);
const feeds = (device) => device.packets.filter((p) => p.kind === 'feed').map((p) => hex(p.bytes));
const hasFormat = (feed) => feed.includes(Buffer.from('csdf').toString('hex'));
const hasMark = (feed, mark) => feed.includes(`0000000265${mark.toString(16).padStart(2, '0')}`);

for (const [delivery, name] of [['whole', '1つずつ'], ['split', '1バイトずつ分かれて'], ['merged', 'まとまって']]) {
  test(`接続の手順: 返事が${name}届く`, async () => {
    const device = new FakeDevice({ delivery });
    const { statuses } = await connected(device);
    assert.deepEqual(device.log, ['open', ...HANDSHAKE]);
    assert.deepEqual(statuses, ['connecting', 'connected']);
  });
}

test('接続の手順: 返事のclockRefを、次のパケットの宛先に使う', async () => {
  const device = new FakeDevice();
  await connected(device);
  const target = Object.fromEntries(device.packets.slice(1).map((p) => [p.kind, u64(p.bytes, 8)]));
  assert.deepEqual(target, {
    cwpa: 1n, cvrp: 1n, sprp: VIDEO_REF, clok: VIDEO_REF, time: CLOCK_REF,
    tbas: VIDEO_REF, tjmp: VIDEO_REF, srat: VIDEO_REF,
  });
});

test('接続の手順: cwpaの後、0.3秒待つ', async () => {
  const device = new FakeDevice();
  const { monitor, timers } = setup(device);
  monitor.connect();
  await timers.advance(299);
  assert.deepEqual(device.log, ['open', 'ping', 'cwpa']);
  await timers.advance(1);
  assert.equal(monitor.status, 'connected');
});

test('返事が来なければ閉じて、2秒あけて手順の1からやり直す', async () => {
  const device = new FakeDevice({ silent: ['clok'] });
  const { monitor, timers } = setup(device);
  monitor.connect();
  await timers.advance(3300);
  assert.equal(monitor.status, 'reconnecting');
  assert.equal(device.log.at(-1), 'close');
  device.silent = [];
  device.log.length = 0;
  await timers.advance(1999);
  assert.deepEqual(device.log, []);
  await timers.advance(301);
  assert.deepEqual(device.log, ['open', ...HANDSHAKE]);
  assert.equal(monitor.status, 'connected');
});

test('映像の形式は、最初の1枚だけに付ける', async () => {
  const device = new FakeDevice();
  const { monitor, timers, sent } = await connected(device);
  for (const mark of [1, 2]) {
    await timers.advance(1000);
    monitor.send(frame(timers, mark));
    await settle();
  }
  assert.deepEqual(feeds(device).map(hasFormat), [true, false]);
  assert.deepEqual(sent, [2300, 3300]);
  // 表示時刻は、接続時を0とするナノ秒。20（asyn）＋8（sbuf）＋8（opts）バイト目から。
  const times = device.packets.filter((p) => p.kind === 'feed').map((p) => u64(p.bytes, 36));
  assert.deepEqual(times, [1_000_000_000n, 2_000_000_000n]);
});

test('送信が遅れたら古い画像を捨て、最新の1枚だけを送る', async () => {
  const device = new FakeDevice();
  const { monitor, timers } = await connected(device);
  const release = device.hold();
  for (const mark of [1, 2, 3, 4]) monitor.send(frame(timers, mark));
  await settle();
  assert.equal(feeds(device).length, 1);
  release();
  await settle();
  assert.equal(feeds(device).length, 2);
  assert.ok(hasMark(feeds(device)[1], 4));
});

test('抜けたら閉じ、挿し直すと新しい機器で手順の1からやり直す', async () => {
  const first = new FakeDevice();
  const env = await connected(first);
  env.monitor.send(frame(env.timers, 1));
  await settle();
  const unpluggedAt = env.timers.now();
  env.device = null;
  first.unplug();
  await settle();
  assert.equal(first.log.at(-1), 'close');
  assert.equal(env.monitor.status, 'reconnecting');
  env.monitor.send(frame(env.timers, 2)); // つながっていない間の画像は捨てる
  await env.timers.advance(10_000);
  assert.equal(env.monitor.status, 'reconnecting');

  const gaps = [unpluggedAt, ...env.searches.slice(1)].map((t, i, all) => t - all[i - 1]).slice(1);
  assert.ok(gaps.length >= 4 && gaps.every((gap) => gap >= 2000), `間隔: ${gaps}`);

  const second = new FakeDevice();
  env.device = second;
  await env.timers.advance(2300);
  assert.equal(env.monitor.status, 'connected');
  assert.deepEqual(second.log, ['open', ...HANDSHAKE]);
  env.monitor.send(frame(env.timers, 3));
  await settle();
  assert.equal(feeds(second).length, 1);
  assert.ok(hasFormat(feeds(second)[0]));
});

test('送信の途中で抜けても、つなぎ直す', async () => {
  const first = new FakeDevice();
  const env = await connected(first);
  first.hold();
  env.monitor.send(frame(env.timers, 1));
  await settle();
  env.device = new FakeDevice();
  first.unplug();
  await env.timers.advance(2300);
  assert.equal(env.monitor.status, 'connected');
});

test('送信が終わらないままなら、閉じてつなぎ直す', async () => {
  const device = new FakeDevice();
  const env = await connected(device);
  const release = device.hold();
  env.monitor.send(frame(env.timers, 1));
  await env.timers.advance(5000);
  assert.equal(env.monitor.status, 'reconnecting');
  release();
  await env.timers.advance(2300);
  assert.equal(env.monitor.status, 'connected');
});

test('切断: 送りかけの1枚の後に切断の画面を送り終えてから閉じる', async () => {
  const device = new FakeDevice();
  const { monitor, timers, searches } = await connected(device);
  const release = device.hold();
  monitor.send(frame(timers, 1));
  monitor.send(frame(timers, 2));
  const done = monitor.disconnect(frame(timers, 9));
  monitor.send(frame(timers, 3)); // 切断の画面を上書きしない
  await settle();
  assert.equal(monitor.status, 'disconnecting');
  assert.ok(device.opened);
  release();
  await done;
  assert.deepEqual(device.log.slice(-3), ['feed', 'feed', 'close']);
  assert.ok(hasMark(feeds(device)[0], 1));
  assert.ok(hasMark(feeds(device)[1], 9));
  assert.equal(monitor.status, 'disconnected');

  await timers.advance(60_000);
  assert.equal(searches.length, 1, '切断の後は、自動でつなぎ直さない');
  monitor.connect();
  await timers.advance(300);
  assert.equal(monitor.status, 'connected');
});

test('切断: 接続の途中や、機器を探している間でも終わる', async () => {
  const device = new FakeDevice();
  const env = setup(device);
  env.monitor.connect();
  await env.timers.advance(100);
  await env.monitor.disconnect(null);
  assert.equal(device.log.at(-1), 'close');
  assert.equal(env.monitor.status, 'disconnected');

  env.device = null;
  env.monitor.connect();
  await env.timers.advance(100);
  assert.equal(env.monitor.status, 'not-found');
  await env.monitor.disconnect(null);
  assert.equal(env.monitor.status, 'disconnected');
});

test('切断の途中で「つなぐ」と、閉じ終えてからつなぐ', async () => {
  const device = new FakeDevice();
  const { monitor, timers } = await connected(device);
  const done = monitor.disconnect(frame(timers, 9));
  monitor.connect();
  await done;
  await timers.advance(300);
  assert.equal(monitor.status, 'connected');
  assert.deepEqual(device.log.slice(11), ['feed', 'close', 'open', ...HANDSHAKE]);
});

test('使用中なら、そう伝えて試し続ける', async () => {
  const device = new FakeDevice({ inUse: true });
  const { monitor, timers, statuses } = setup(device);
  monitor.connect();
  await timers.advance(5000);
  assert.deepEqual(statuses, ['connecting', 'busy']);
  device.inUse = false;
  await timers.advance(2300);
  assert.equal(monitor.status, 'connected');
});

test('見つからないときに機器を選ぶと、次の探し直しを待たずにつなぐ', async () => {
  const env = setup(null);
  env.monitor.connect();
  await env.timers.advance(100);
  env.device = new FakeDevice();
  env.monitor.connect();
  await env.timers.advance(300);
  assert.equal(env.monitor.status, 'connected');
});

test('送信の記録: 間隔の最大値は、つなぎ直すたびに測り直す', () => {
  const stats = new SendStats();
  for (const now of [0, 1000, 2500, 3500]) stats.add(now);
  assert.deepEqual([stats.sent, stats.maxGapMs], [4, 1500]);
  stats.restart();
  for (const now of [90_000, 91_000]) stats.add(now);
  assert.deepEqual([stats.sent, stats.maxGapMs], [6, 1000]);
});
