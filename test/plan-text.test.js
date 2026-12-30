import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parsePlan, promptForAi } from '../src/plan-text.js';

const at = (day, h, m, s = 0) => new Date(2026, 11, day, h, m, s).getTime();
const MORNING = at(28, 9, 0);
const entry = (kind, name, start, end) => ({ kind, name, start, end });
const read = (text, now = MORNING) => {
  const { entries, errors } = parsePlan(text, now);
  assert.deepEqual(errors, []);
  return entries;
};
const times = (text, now) => read(text, now).map(({ start, end }) => [start, end]);
const errorsOf = (text, now = MORNING) => parsePlan(text, now).errors;
const EXAMPLE = '10:00-10:50 資料作成\n10:50-11:00 休憩\n50分 メール返信\n10分 休憩 コーヒー';

test('依頼文の例を読む', () => {
  assert.deepEqual(read(EXAMPLE), [
    entry('focus', '資料作成', at(28, 10, 0), at(28, 10, 50)),
    entry('break', '休憩', at(28, 10, 50), at(28, 11, 0)),
    entry('focus', 'メール返信', at(28, 11, 0), at(28, 11, 50)),
    entry('break', '休憩 コーヒー', at(28, 11, 50), at(28, 12, 0)),
  ]);
});

test('先頭が長さだけなら、確定した時刻の分から始まり、次の行の時刻と重ならない', () => {
  assert.deepEqual(times('50分 作業\n9:50-10:00 休憩', at(28, 9, 0, 42)),
    [[at(28, 9, 0), at(28, 9, 50)], [at(28, 9, 50), at(28, 10, 0)]]);
});

test('全角の数字と記号を読み、名前はそのまま残す', () => {
  for (const line of ['１０：００－１０：５０', '10:00〜10:50', '10:00～10:50', '10:00–10:50', '10:00 - 10:50']) {
    assert.deepEqual(read(`${line}　Ａ社１号`), [entry('focus', 'Ａ社１号', at(28, 10, 0), at(28, 10, 50))]);
  }
  assert.deepEqual(times('５０分　作業'), [[MORNING, at(28, 9, 50)]]);
});

test('空の行とコードの囲みを飛ばし、行番号は元の文で数える', () => {
  const text = '```text\r\n10:00-10:50 作業\r\n\r\n　\r\n10分 休憩\r\n```';
  assert.equal(read(text).length, 2);
  assert.deepEqual(errorsOf(text.replace('10分 休憩', '休憩')).map((e) => e.line), [5]);
});

test('何も書いていなければ、間違いも区間もない', () => {
  assert.deepEqual(parsePlan('\n \n', MORNING), { entries: [], errors: [] });
});

test('休憩は名前の始まりだけで決める', () => {
  assert.deepEqual(read('10分 休憩室の予約\n10分 昼休憩').map((e) => e.kind), ['break', 'focus']);
});

test('日付をまたぐ', () => {
  assert.deepEqual(times('23:30-00:30 作業\n0:30-1:00 休憩\n30分 作業', at(28, 22, 0)), [
    [at(28, 23, 30), at(29, 0, 30)], [at(29, 0, 30), at(29, 1, 0)], [at(29, 1, 0), at(29, 1, 30)],
  ]);
  assert.deepEqual(times('23:00-23:50 作業\n0:10-1:00 作業', at(28, 22, 0))[1], [at(29, 0, 10), at(29, 1, 0)]);
  // 年もまたぐ。
  assert.equal(times('23:30-0:30 作業', at(31, 22, 0))[0][1], new Date(2027, 0, 1, 0, 30).getTime());
});

test('翌日とみなすのは、前の行の終了から12時間まで', () => {
  assert.deepEqual(times('20:00-21:00 作業\n9:00-10:00 作業', at(28, 19, 0))[1], [at(29, 9, 0), at(29, 10, 0)]);
  assert.match(errorsOf('20:00-21:00 作業\n9:01-10:00 作業', at(28, 19, 0))[0].reason, /12時間/);
  // 前の行より後なら、12時間を超えて空いてもよい。
  assert.deepEqual(times('8:00-9:00 作業\n22:00-23:00 作業', at(28, 8, 0))[1], [at(28, 22, 0), at(28, 23, 0)]);
});

test('0時を過ぎて貼ると、今が予定の途中に入るときだけ前日から始まる', () => {
  assert.deepEqual(times('23:30-00:30 作業', at(29, 0, 5)), [[at(28, 23, 30), at(29, 0, 30)]]);
  assert.deepEqual(times('22:00-23:00 作業\n23:00-0:30 作業', at(29, 0, 5))[0], [at(28, 22, 0), at(28, 23, 0)]);
  // 前日とみなしても終わっている予定と、まだ始まらない予定は、今日のまま。
  assert.deepEqual(times('23:30-00:30 作業', at(29, 0, 30)), [[at(29, 23, 30), at(30, 0, 30)]]);
  assert.deepEqual(times('10:00-11:00 作業', at(29, 0, 5)), [[at(29, 10, 0), at(29, 11, 0)]]);
  assert.deepEqual(times('0:00-0:30 作業', at(29, 0, 5)), [[at(29, 0, 0), at(29, 0, 30)]]);
});

for (const [name, text, line, reason] of [
  ['形が違う', '10:00 作業', 1, /形で/],
  ['名前と時刻の間が空いていない', '10:00-10:50作業', 1, /形で/],
  ['箇条書き', '- 10:00-10:50 作業', 1, /形で/],
  ['名前がない（時刻）', '10:00-10:50', 1, /名前/],
  ['名前がない（長さ）', '50分　', 1, /名前/],
  ['重なり', '10:00-10:50 作業\n10:49-11:00 休憩', 2, /重な/],
  ['翌日になった前の行との重なり', '23:30-0:30 作業\n0:20-1:00 作業', 2, /重な/],
  ['長さが0（時刻）', '10:00-10:00 作業', 1, /長さが0/],
  ['長さが0（長さ）', '0分 作業', 1, /長さが0/],
  ['存在しない時', '24:00-24:30 作業', 1, /24:00/],
  ['存在しない分', '10:00-10:60 作業', 1, /10:60/],
  ['長すぎる', '1441分 作業', 1, /24時間/],
]) {
  test(`間違い: ${name}`, () => {
    const errors = errorsOf(text);
    assert.deepEqual(errors.map((e) => e.line), [line]);
    assert.match(errors[0].reason, reason);
  });
}

test('間違いが複数あれば、全部の行を返す', () => {
  assert.deepEqual(errorsOf('作業\n10:00-10:50 作業\n25:00-26:00 作業\n10分 休憩').map((e) => e.line), [1, 3]);
});

test('全部の区間が過ぎていれば確定できない。1つでも残っていればできる', () => {
  assert.deepEqual(errorsOf(EXAMPLE, at(28, 12, 0)), [{ line: null, reason: '全部の区間が過ぎています' }]);
  assert.equal(read(EXAMPLE, at(28, 11, 59)).length, 4);
});

test('書かれた時刻と今が違えば、日付と始まりは書かれた時刻、過ぎたかは今で決める', () => {
  const { entries, errors } = parsePlan('50分 作業', at(28, 9, 0), at(28, 9, 49));
  assert.deepEqual([entries[0].start, errors], [at(28, 9, 0), []]);
  assert.match(parsePlan('50分 作業', at(28, 9, 0), at(28, 9, 50)).errors[0].reason, /過ぎて/);
});

test('AIへの頼み方: 日時、8文字以内、読める例が入る', () => {
  const text = promptForAi(at(28, 9, 5));
  assert.match(text, /2026年12月28日\(月\) 09:05/);
  assert.match(text, /作業名は全角8文字以内/);
  assert.match(text, /予定だけを返して/);
  assert.equal(read(text.match(/```\n([^]*?)```/)[1]).length, 4);
});
