import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PERIMETER, drawScreen, lightRimColor, minuteBars, rimPoint } from '../src/screen.js';

// 呼ばれた順に、文字と塗りと線を記録するだけの描画先。
function record(options) {
  const calls = [];
  const ctx = {
    fillText(text, x, y) { calls.push({ op: 'text', text, x, y, font: this.font, color: this.fillStyle }); },
    fill() { calls.push({ op: 'fill', color: this.fillStyle }); },
    stroke() { calls.push({ op: 'stroke', color: this.strokeStyle, width: this.lineWidth }); },
    fillRect(x, y, w, h) { calls.push({ op: 'rect', x, y, w, h, color: this.fillStyle }); },
    measureText(text) { return { width: text.length * parseInt(this.font.match(/(\d+)px/)[1], 10) }; },
  };
  for (const name of ['strokeText', 'beginPath', 'moveTo', 'lineTo', 'arc', 'closePath']) ctx[name] = () => {};
  drawScreen(ctx, options);
  return calls;
}
const at = (h, m, s) => new Date(2026, 11, 28, h, m, s).getTime();
const texts = (calls) => calls.filter((c) => c.op === 'text').map((c) => c.text);
const find = (calls, text) => calls.find((c) => c.text === text);
const count = (calls, op, color) => calls.filter((c) => c.op === op && c.color === color).length;
const running = (kind, now, left) => ({ status: 'running', kind, endsAt: now + left * 1000 });
const DAY = at(14, 5, 30);
const NIGHT = at(20, 8, 30);

test('動かしていないとき: 日付、時計、秒の目盛り', () => {
  const calls = record({ now: DAY, pomodoro: { status: 'idle' } });
  assert.deepEqual(texts(calls).sort(), ['14', ':', '05', '12月28日(月)'].sort());
  const date = find(calls, '12月28日(月)');
  assert.equal(date.y, 106);
  assert.match(date.font, /20px/);
  assert.equal(date.color, '#575f69');
  assert.equal(find(calls, '14').y, 178);
  assert.match(find(calls, '14').font, /76px/);
  assert.equal(count(calls, 'stroke', '#16181b'), 31); // 0秒から30秒まで
  assert.equal(count(calls, 'stroke', '#c6cbd1'), 29);
  assert.equal(calls.filter((c) => c.width === 6).length, 1);
});

test('「:」は偶数秒だけ出し、数字の位置は変えない', () => {
  const even = record({ now: DAY, pomodoro: { status: 'idle' } });
  const odd = record({ now: DAY + 1000, pomodoro: { status: 'idle' } });
  assert.ok(find(even, ':'));
  assert.equal(find(odd, ':'), undefined);
  for (const text of ['14', '05']) assert.equal(find(even, text).x, find(odd, text).x);
});

test('時も分も2桁にする', () => {
  assert.ok(find(record({ now: at(3, 7, 0), pomodoro: { status: 'idle' } }), '03'));
});

test('7時から18時の前まではライト、それ以外はダーク', () => {
  const background = (now) => record({ now, pomodoro: { status: 'idle' } })[0].color;
  assert.equal(background(at(6, 59, 59)), '#101216');
  assert.equal(background(at(7, 0, 0)), '#f1f2f4');
  assert.equal(background(at(17, 59, 59)), '#f1f2f4');
  assert.equal(background(at(18, 0, 0)), '#101216');
});

test('配色を選ぶと、時刻に関係なくその色になる', () => {
  const background = (now, themeMode, disconnected) =>
    record({ now, pomodoro: { status: 'idle' }, themeMode, disconnected })[0].color;
  for (const now of [DAY, NIGHT]) {
    for (const disconnected of [false, true]) {
      assert.equal(background(now, 'light', disconnected), '#f1f2f4');
      assert.equal(background(now, 'dark', disconnected), '#101216');
    }
  }
  assert.equal(background(DAY, 'auto'), '#f1f2f4');
  assert.equal(background(NIGHT, 'auto'), '#101216');
});

test('残りの分数は切り上げ、日付は出さない', () => {
  const shown = (left) => texts(record({ now: DAY, pomodoro: running('focus', DAY, left) }));
  assert.ok(shown(1500).includes('25'));
  assert.ok(shown(1081).includes('19'));
  assert.ok(shown(1080).includes('18'));
  assert.ok(shown(0.5).includes('1'));
  assert.ok(!shown(1080).some((t) => t.includes('月')));
});

test('残りの数字の色', () => {
  const color = (now, pomodoro, text) => find(record({ now, pomodoro }), text).color;
  assert.equal(color(DAY, running('break', DAY, 180), '3'), '#16181b');
  assert.equal(color(NIGHT, running('focus', NIGHT, 180), '3'), '#6f8dff');
  assert.equal(color(NIGHT, running('break', NIGHT, 180), '3'), '#1fae8f');
  assert.equal(color(NIGHT, { status: 'paused', kind: 'focus', remaining: 180_000 }, '3'), '#a3acb8');
});

test('一時停止: 縦棒2本を付け、4色を使わない', () => {
  const calls = record({ now: DAY, pomodoro: { status: 'paused', kind: 'focus', remaining: 700_000 } });
  assert.equal(calls.filter((c) => c.op === 'rect' && c.w === 4).length, 2);
  for (const color of ['#006ebb', '#009e41', '#d1db00', '#dd552f']) assert.equal(count(calls, 'fill', color), 0);
});

test('終了: 10個を1秒ごとに入れ替え、10秒で止める', () => {
  const rim = (elapsed) => record({
    now: DAY + elapsed, pomodoro: { status: 'finished', kind: 'focus', finishedAt: DAY },
  }).filter((c) => c.op === 'fill').map((c) => c.color);
  assert.equal(rim(0).length, 10);
  assert.notDeepEqual(rim(0), rim(1000));
  assert.deepEqual(rim(0), rim(2000));
  assert.notDeepEqual(rim(8000), rim(9000));
  assert.deepEqual(rim(10_000), rim(11_000));
  const calls = record({ now: DAY, pomodoro: { status: 'finished', kind: 'break', finishedAt: DAY } });
  assert.equal(find(calls, '休憩おわり').y, 106);
});

test('切断: 奇数秒でも「:」、日付、赤い「切断」を出し、「あと」は出さない', () => {
  const now = DAY + 1000;
  const calls = record({ now, pomodoro: running('focus', now, 1044), disconnected: true });
  assert.deepEqual(texts(calls).sort(), ['14', ':', '05', '12月28日(月)', '切断'].sort());
  assert.equal(find(calls, '12月28日(月)').y, 108);
  assert.match(find(calls, '12月28日(月)').font, /18px/);
  assert.deepEqual([find(calls, '切断').y, find(calls, '切断').color], [222, '#d12a14']);
  assert.equal(count(calls, 'fill', '#006ebb'), 0);
  assert.equal(count(calls, 'stroke', '#b3b9c1'), 18); // 7分経過の途中なので、残りは18個
  const idle = record({ now, pomodoro: { status: 'idle' }, disconnected: true });
  assert.equal(count(idle, 'stroke', '#b3b9c1'), 60);
});

test('外周: 1個が1分で、真上から時計回りに縮む', () => {
  assert.equal(minuteBars('break', 300_000).length, 5);
  const bars = minuteBars('focus', 1_044_000); // 7分36秒経過
  assert.equal(bars.length, 25);
  assert.ok(bars.slice(0, 7).every((b) => b.edge === b.to));
  assert.ok(Math.abs((bars[7].edge - bars[7].from) / (bars[7].to - bars[7].from) - 0.6) < 1e-9);
  assert.ok(bars.slice(8).every((b) => b.edge === b.from));
});

test('外周: すき間は3px、5分ごとに10px。休憩はすべて10px', () => {
  const gaps = (kind, ms) => minuteBars(kind, ms).slice(1)
    .map((bar, i) => Math.round((bar.from - minuteBars(kind, ms)[i].to) * 1000) / 1000);
  assert.deepEqual(gaps('focus', 1_500_000).slice(0, 5), [3, 3, 3, 3, 10]);
  assert.deepEqual(gaps('break', 300_000), [10, 10, 10, 10]);
});

test('外周: 四方の辺の位置と向き', () => {
  const near = ([x, y], [ex, ey]) => assert.ok(Math.hypot(x - ex, y - ey) < 1e-6, `${x},${y}`);
  near(rimPoint(0, 5), [120, 5]);
  near(rimPoint(PERIMETER / 4, 5), [235, 148]);
  near(rimPoint(PERIMETER / 2, 5), [120, 291]);
  near(rimPoint((PERIMETER * 3) / 4, 5), [5, 148]);
});

test('ライトの4色は位置で決まる', () => {
  assert.deepEqual([0, 0.39, 0.4, 0.59, 0.6, 0.79, 0.8, 0.99].map(lightRimColor), [
    '#006ebb', '#006ebb', '#009e41', '#009e41', '#d1db00', '#d1db00', '#dd552f', '#dd552f']);
});
