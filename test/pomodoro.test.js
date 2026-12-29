import assert from 'node:assert/strict';
import { test } from 'node:test';
import { IDLE, advance, remainingMs, stop, toggle } from '../src/pomodoro.js';

const T = 1_800_000_000_000;
const MIN = 60_000;
const LENGTH = { focus: 25 * MIN, break: 5 * MIN };
const running = (kind, endsAt) => ({ status: 'running', kind, endsAt, length: LENGTH[kind] });
const paused = (kind, remaining) => ({ status: 'paused', kind, remaining, length: LENGTH[kind] });
const finished = (kind, finishedAt) => ({ status: 'finished', kind, finishedAt });

const TABLE = [
  ['idle', IDLE, running('focus', T + 25 * MIN)],
  ['running 集中', running('focus', T + 7 * MIN), paused('focus', 7 * MIN)],
  ['running 休憩', running('break', T + 2 * MIN), paused('break', 2 * MIN)],
  ['paused 集中', paused('focus', 7 * MIN), running('focus', T + 7 * MIN)],
  ['paused 休憩', paused('break', 2 * MIN), running('break', T + 2 * MIN)],
  ['finished 集中', finished('focus', T - 1), running('break', T + 5 * MIN)],
  ['finished 休憩', finished('break', T - 1), running('focus', T + 25 * MIN)],
];
for (const [name, state, afterToggle] of TABLE) {
  test(`${name}: 開始・一時停止`, () => assert.deepEqual(toggle(state, T), afterToggle));
  test(`${name}: 停止`, () => assert.deepEqual(stop(state), { status: 'idle' }));
}

test('終了時刻になるまでは進行中のまま', () => {
  const state = running('focus', T);
  assert.equal(advance(state, T - 1), state);
  assert.deepEqual(advance(state, T), finished('focus', T));
});

test('スリープで終了時刻を過ぎても、終わるはずだった時刻を残し、次は始めない', () => {
  const state = advance(running('focus', T), T + 3 * 60 * MIN);
  assert.deepEqual(state, finished('focus', T));
  assert.equal(advance(state, T + 9 * 60 * MIN), state);
});

test('終了の表示が出る前に押しても、次の区間は始まらない', () => {
  assert.deepEqual(toggle(running('focus', T), T + 500), finished('focus', T));
});

test('一時停止中は時間が進まない', () => {
  const state = paused('focus', 7 * MIN);
  assert.equal(advance(state, T + 99 * MIN), state);
  assert.equal(remainingMs(state, T + 99 * MIN), 7 * MIN);
});

test('一時停止と再開を繰り返しても、動かした時間だけ減る', () => {
  let now = T;
  let state = toggle(IDLE, now);
  for (let i = 0; i < 100; i++) {
    now += 1_234; // 動かす
    state = toggle(state, now);
    now += 98_765; // 止める
    state = toggle(state, now);
  }
  assert.equal(remainingMs(state, now), 1_500_000 - 123_400);
  assert.equal(advance(state, now + 1_376_599).status, 'running');
  assert.equal(advance(state, now + 1_376_600).status, 'finished');
});

test('PCの時計が戻されても、残りは区間の長さを超えない', () => {
  assert.equal(remainingMs(running('break', T + 60 * MIN), T), 5 * MIN);
});

test('分数を変えると、次に始める区間から使う', () => {
  const minutes = { focus: 50, break: 10 };
  const focus = toggle(IDLE, T, minutes);
  assert.deepEqual(focus, { status: 'running', kind: 'focus', endsAt: T + 50 * MIN, length: 50 * MIN });
  // 動いている区間は、一時停止と再開をしても長さが変わらない。
  const resumed = toggle(toggle(focus, T + MIN, { focus: 10, break: 1 }), T + 2 * MIN, { focus: 10, break: 1 });
  assert.deepEqual(resumed, { status: 'running', kind: 'focus', endsAt: T + 51 * MIN, length: 50 * MIN });
  assert.deepEqual(toggle(finished('focus', T), T, minutes),
    { status: 'running', kind: 'break', endsAt: T + 10 * MIN, length: 10 * MIN });
});
