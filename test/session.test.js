import assert from 'node:assert/strict';
import { test } from 'node:test';
import { screenOf } from '../src/plan.js';
import { Session } from '../src/session.js';

const at = (h, m, s = 0) => new Date(2026, 11, 28, h, m, s).getTime();
const entry = (name, start, end) => ({ kind: name.startsWith('休憩') ? 'break' : 'focus', name, start, end });
const A = entry('A', at(10, 0), at(10, 50));
const REST = entry('休憩', at(10, 50), at(11, 0));
const B = entry('B', at(11, 0), at(11, 50));

function open(entries, now) {
  const notices = [];
  const session = new Session((notice) => notices.push(notice));
  if (entries) session.startPlan(entries, now);
  return { session, notices };
}
const spans = (session) => session.state.entries.map(({ start, end }) => [start, end]);

test('状態の表: 時計から、開始でポモドーロ、確定で予定', () => {
  const { session } = open();
  assert.equal(session.state.status, 'idle');
  session.toggle(at(10, 0));
  assert.equal(session.state.status, 'running');
  const other = open().session;
  other.startPlan([A], at(10, 0));
  assert.equal(other.state.status, 'plan');
});

test('状態の表: ポモドーロは、確定でその場で終わり、停止で時計に戻る', () => {
  const { session, notices } = open();
  session.toggle(at(10, 0));
  session.startPlan([A], at(10, 5));
  assert.equal(session.state.status, 'plan');
  session.advance(at(10, 30));
  assert.deepEqual(notices, []); // 元のポモドーロの終わりは知らせない
  session.stop();
  session.toggle(at(10, 31));
  session.stop();
  assert.deepEqual(session.state, { status: 'idle' });
});

test('状態の表: 予定は、停止か最後の区間の終わりで時計に戻る', () => {
  const { session } = open([A], at(10, 0));
  session.stop();
  assert.deepEqual(session.state, { status: 'idle' });
  const other = open([A], at(10, 0));
  other.session.advance(at(10, 49, 59));
  assert.equal(other.session.state.status, 'plan');
  other.session.advance(at(10, 50));
  assert.deepEqual(other.session.state, { status: 'idle' });
  assert.deepEqual(other.notices, [{ title: 'Aおわり', body: '予定は全部終わりました。' }]);
});

test('予定の途中と空き時間では、ポモドーロを始められない', () => {
  const { session } = open([A, B], at(10, 0));
  for (const now of [at(10, 10), at(10, 55)]) {
    session.advance(now);
    session.toggle(now);
    assert.equal(session.state.status, 'plan');
  }
});

test('時計とポモドーロでは、+5分と次へは何もしない', () => {
  const { session } = open();
  session.extend(at(10, 0));
  session.skip(at(10, 0));
  assert.equal(session.state.status, 'idle');
});

test('途中で確定すると、今の区間から始まり、終わった区間は知らせない', () => {
  const { session, notices } = open([A, REST, B], at(10, 55));
  session.advance(at(10, 55, 1));
  assert.equal(session.currentEntry(at(10, 55, 1)), 1);
  assert.deepEqual(notices, []);
});

test('時刻が来たら次の区間に進み、1回だけ知らせる', () => {
  const { session, notices } = open([A, REST, B], at(10, 0));
  session.advance(at(10, 49, 59));
  assert.equal(session.currentEntry(at(10, 49, 59)), 0);
  session.advance(at(10, 50));
  session.advance(at(10, 50, 1));
  assert.equal(session.currentEntry(at(10, 50, 1)), 1);
  assert.deepEqual(notices, [{ title: 'Aおわり', body: '次は「休憩」、11:00まで。' }]);
});

test('空き時間の始まりと終わりを知らせる', () => {
  const { session, notices } = open([A, B], at(10, 0));
  session.advance(at(10, 50));
  assert.equal(session.currentEntry(at(10, 50)), -1);
  session.advance(at(11, 0));
  assert.deepEqual(notices, [
    { title: 'Aおわり', body: '次は「B」、11:00から11:50まで。' },
    { title: '「B」の時間です', body: '11:50まで。' },
  ]);
});

test('スリープで複数の区間を過ぎたら、今の区間に直接進み、1回だけ知らせる', () => {
  const { session, notices } = open([A, REST, B], at(10, 0));
  session.advance(at(11, 10));
  assert.equal(session.currentEntry(at(11, 10)), 2);
  assert.deepEqual(notices, [{ title: '休憩おわり', body: '次は「B」、11:50まで。' }]);
});

test('スリープで全部の区間を過ぎたら、時計に戻り、1回だけ知らせる', () => {
  const { session, notices } = open([A, REST, B], at(10, 0));
  session.advance(at(20, 0));
  assert.equal(session.state.status, 'idle');
  assert.deepEqual(notices, [{ title: 'Bおわり', body: '予定は全部終わりました。' }]);
});

test('+5分: 空きがなければ、後ろを全部5分ずらす', () => {
  const { session } = open([A, REST, B], at(10, 0));
  session.extend(at(10, 30));
  assert.deepEqual(spans(session),
    [[at(10, 0), at(10, 55)], [at(10, 55), at(11, 5)], [at(11, 5), at(11, 55)]]);
});

test('+5分: 5分より短い空きは詰め、足りない分だけずらす', () => {
  const next = entry('次', at(10, 53), at(11, 0));
  const last = entry('最後', at(11, 1), at(11, 30));
  const { session } = open([A, next, last], at(10, 0));
  session.extend(at(10, 30));
  assert.deepEqual(spans(session),
    [[at(10, 0), at(10, 55)], [at(10, 55), at(11, 2)], [at(11, 2), at(11, 31)]]);
});

test('+5分: 5分以上の空きがあれば、後ろは動かさない', () => {
  for (const start of [at(10, 55), at(11, 0)]) {
    const next = entry('次', start, at(11, 50));
    const { session } = open([A, next], at(10, 0));
    session.extend(at(10, 30));
    assert.deepEqual(spans(session), [[at(10, 0), at(10, 55)], [start, at(11, 50)]]);
  }
});

test('+5分: 空き時間には何もしない', () => {
  const { session } = open([A, B], at(10, 55));
  const before = session.state;
  session.extend(at(10, 55));
  assert.equal(session.state, before);
});

test('次へ: 途中で押すと次を今から始め、その終了と後ろは変えない', () => {
  const { session, notices } = open([A, REST, B], at(10, 0));
  session.skip(at(10, 40, 20));
  assert.deepEqual(spans(session),
    [[at(10, 0), at(10, 40, 20)], [at(10, 40, 20), at(11, 0)], [at(11, 0), at(11, 50)]]);
  session.advance(at(10, 40, 20));
  assert.equal(session.currentEntry(at(10, 40, 20)), 1);
  assert.deepEqual(notices, []); // 自分で押したので知らせない
});

test('次へ: 空き時間にも使える', () => {
  const { session } = open([A, B], at(10, 0));
  session.advance(at(10, 52));
  session.skip(at(10, 52));
  assert.deepEqual(spans(session), [[at(10, 0), at(10, 50)], [at(10, 52), at(11, 50)]]);
});

test('次へ: 最後の区間で押すと時計に戻る', () => {
  const { session } = open([A, B], at(11, 10));
  session.skip(at(11, 10));
  assert.deepEqual(session.state, { status: 'idle' });
});

test('画面が進む前に押しても、次の区間を延ばしたり飛ばしたりしない', () => {
  for (const action of ['extend', 'skip']) {
    const { session, notices } = open([A, REST, B], at(10, 0));
    session.advance(at(10, 49, 59));
    session[action](at(10, 50));
    assert.deepEqual(spans(session), [A, REST, B].map(({ start, end }) => [start, end]));
    assert.equal(notices.length, 1);
  }
});

test('開き直すと、+5分と次へを含めて続きから動く。最後の区間が過ぎていたら消える', () => {
  const { session } = open([A, REST, B], at(10, 0));
  session.extend(at(10, 10));
  session.skip(at(10, 20));
  const saved = JSON.parse(JSON.stringify(session.state.entries));
  const again = open(saved, at(11, 10));
  assert.deepEqual(again.session.state, session.state);
  again.session.advance(at(11, 10, 1));
  assert.equal(again.session.currentEntry(at(11, 10, 1)), 2);
  assert.deepEqual(again.notices, []);
  const late = open(saved, at(11, 55));
  assert.deepEqual(late.session.state, { status: 'idle' });
  assert.deepEqual(late.notices, []);
});

test('日付が変わっただけでは、開き直しても消えない', () => {
  const night = entry('夜', at(23, 30), at(24, 30));
  assert.equal(open([night], at(24, 10)).session.state.status, 'plan');
});

test('ポモドーロの通知は、設定した分数にする', () => {
  const { session, notices } = open();
  session.minutes = { focus: 50, break: 10 };
  session.toggle(at(10, 0));
  session.advance(at(10, 50));
  session.toggle(at(10, 50));
  session.advance(at(11, 0));
  assert.deepEqual(notices.map(({ title, body }) => [title, body.split('。')[0]]),
    [['集中おわり', '次は休憩10分です'], ['休憩おわり', '次は集中50分です']]);
});

test('画面: 区間の途中は進行中の外周、空き時間は動かしていないときの外周にする', () => {
  const { session } = open([A, B], at(10, 0));
  assert.deepEqual(screenOf(session.state, at(10, 10)), {
    pomodoro: { status: 'running', kind: 'focus', endsAt: at(10, 50), length: 50 * 60_000 },
    note: { name: 'A', time: '10:50まで', active: true },
  });
  assert.deepEqual(screenOf(session.state, at(10, 55)), {
    pomodoro: { status: 'idle' }, note: { name: 'B', time: '11:00から', active: false },
  });
  session.stop();
  assert.deepEqual(screenOf(session.state, at(10, 55)), { pomodoro: { status: 'idle' } });
});
