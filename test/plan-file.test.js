import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { PlanFile } from '../src/plan-file.js';
import { parsePlan } from '../src/plan-text.js';
import { Session } from '../src/session.js';
import { FakeFileHandle } from '../testing/fake-file.js';

const on = (day, h, m, s = 0) => new Date(2026, 11, day, h, m, s).getTime();
const at = (h, m, s = 0) => on(28, h, m, s);
const PLAN = '10:00-10:50 作業\n10:50-11:00 休憩\n11:00-11:50 会議';

/** Workerと同じつなぎ方で、ファイルの確認とページの状態を動かす。 */
function open({ applied = null, handle = new FakeFileHandle(), entries = null, now = at(9, 0) } = {}) {
  const session = new Session(() => {});
  if (entries) session.startPlan(entries, now);
  const reports = [];
  const texts = [];
  let time = now;
  let version = applied;
  const planFile = new PlanFile({
    onApply(plan) {
      session.startPlan(plan.entries, time);
      texts.push(plan.text);
      version = plan.version;
    },
    onStatus: (report) => reports.push(report),
  });
  planFile.use(handle, applied);
  const check = (when) => {
    time = when;
    return planFile.check(when);
  };
  return { session, planFile, handle, check, reports, texts, version: () => version };
}
const names = (session) => session.state.entries.map(({ name }) => name);
const spans = (session) => session.state.entries.map(({ start, end }) => [start, end]);
const reasons = (reports) => reports.at(-1).problems.map(({ line, reason }) => `${line}: ${reason}`);

test('変更あり: 予定を全部入れ替え、文を渡す', async () => {
  const { session, handle, check, reports, texts } = open();
  handle.write(PLAN, at(9, 0));
  await check(at(9, 1));
  assert.deepEqual(names(session), ['作業', '休憩', '会議']);
  handle.write('10:00-10:30 別の作業', at(10, 5));
  await check(at(10, 6));
  assert.deepEqual(names(session), ['別の作業']);
  assert.deepEqual(texts, [PLAN, '10:00-10:30 別の作業']);
  assert.deepEqual(reports, [{ status: 'applied', problems: [] }]); // 同じ結果は2回伝えない
});

test('変更あり: ポモドーロの途中なら、その場で終える', async () => {
  const { session, handle, check } = open();
  session.toggle(at(10, 0));
  handle.write(PLAN, at(10, 5));
  await check(at(10, 5));
  assert.equal(session.state.status, 'plan');
});

test('更新時刻とサイズのどちらかが違えば、変更とみなす', async () => {
  const { handle, check, texts } = open();
  handle.write('10:00-10:50 作業', at(9, 0));
  await check(at(9, 1));
  handle.write('10:00-10:50 会議', at(9, 1)); // サイズは同じ
  await check(at(9, 2));
  handle.write('10:00-10:50 会議室', at(9, 1)); // 更新時刻は同じ
  await check(at(9, 3));
  assert.equal(texts.length, 3);
});

test('変更なし: 停止、+5分、次への後に、もう一度反映しない。変わったら反映する', async () => {
  for (const action of ['stop', 'extend', 'skip']) {
    const { session, handle, check, texts } = open();
    handle.write(PLAN, at(10, 0));
    await check(at(10, 0));
    session[action](at(10, 10));
    const after = session.state;
    await check(at(10, 11));
    assert.equal(session.state, after, action);
    assert.equal(texts.length, 1);

    handle.write(PLAN, at(10, 12));
    await check(at(10, 12));
    assert.deepEqual(spans(session)[0], [at(10, 0), at(10, 50)], action);
    assert.equal(spans(session)[1][0], at(10, 50), action);
  }
});

test('変更なし: 開き直した後も反映しない。変わったら反映する', async () => {
  const first = open();
  first.handle.write(PLAN, at(10, 0));
  await first.check(at(10, 0));
  first.session.extend(at(10, 10));
  const saved = JSON.parse(JSON.stringify({ applied: first.version(), entries: first.session.state.entries }));

  const again = open({ ...saved, handle: first.handle, now: at(10, 20) });
  await again.check(at(10, 20));
  assert.deepEqual(again.session.state, first.session.state);
  assert.deepEqual(again.reports, [{ status: 'unchanged', problems: [] }]);
  again.handle.write('10:00-10:30 別の作業', at(10, 21));
  await again.check(at(10, 21));
  assert.deepEqual(names(again.session), ['別の作業']);

  const stopped = open({ applied: saved.applied, handle: first.handle, now: at(10, 25) });
  first.handle.write(PLAN, at(10, 0));
  await stopped.check(at(10, 25));
  assert.equal(stopped.session.state.status, 'idle');
});

test('反映した版が翌日になっても、変わっていなければ何も言わない', async () => {
  const { handle, check, reports } = open();
  handle.write('23:30-0:30 作業', at(23, 0));
  await check(at(23, 0));
  await check(on(29, 0, 10));
  assert.deepEqual(reports.map((r) => r.status), ['applied', 'unchanged']);
});

for (const [name, text, modified, expected] of [
  ['昨日のファイル', PLAN, on(27, 23, 59), [/^null: 更新日が今日ではない/]],
  ['間違い', '10:00-10:50 作業\n\n0分 休憩\n会議', at(9, 50), [/^3: 長さが0/, /^4: /]],
  ['空', '', at(9, 50), [/^null: 予定が書かれていません/]],
  ['空の行と囲みだけ', '```\n\n```\n', at(9, 50), [/^null: 予定が書かれていません/]],
  ['全部過ぎている', '8:00-9:00 作業', at(7, 0), [/^null: 全部の区間が過ぎています/]],
  ['更新時刻から数えると全部過ぎている', '50分 作業', at(9, 0), [/^null: 全部の区間が過ぎています/]],
]) {
  test(`反映しない: ${name}。今の状態を続け、直ったら反映する`, async () => {
    const running = parsePlan('9:00-12:00 今の作業', at(9, 0)).entries;
    for (const entries of [null, running]) {
      const { session, handle, check, reports, texts } = open({ entries });
      const before = session.state;
      handle.write(text, modified);
      await check(at(10, 0));
      await check(at(10, 0, 3));
      assert.equal(session.state, before);
      assert.deepEqual(texts, []);
      assert.equal(reports.length, 1);
      assert.equal(reports[0].status, 'rejected');
      assert.equal(reasons(reports).length, expected.length);
      reasons(reports).forEach((reason, i) => assert.match(reason, expected[i]));

      handle.write(PLAN, at(10, 1));
      await check(at(10, 1));
      assert.deepEqual(names(session), ['作業', '休憩', '会議']);
      assert.deepEqual(reports.at(-1), { status: 'applied', problems: [] });
    }
  });
}

test('読めない: 今の状態を続け、次に読めたら反映する', async () => {
  for (const [failure, reason] of [['NotFoundError', /見つかりません/], ['NotReadableError', /読めません/]]) {
    const { session, handle, check, reports } = open();
    session.toggle(at(9, 0));
    const before = session.state;
    handle.write(PLAN, at(9, 1));
    handle.failure = failure;
    await check(at(9, 1));
    assert.equal(session.state, before);
    assert.match(reasons(reports)[0], reason);
    handle.failure = null;
    await check(at(9, 1, 3));
    assert.equal(session.state.status, 'plan');
  }
});

test('読めない: 開けても中身を読む前に書き換えられた場合', async () => {
  const { session, handle, check, reports } = open();
  handle.write(PLAN, at(9, 1));
  handle.file.text = async () => { throw new DOMException('', 'NotReadableError'); };
  await check(at(9, 1));
  assert.equal(session.state.status, 'idle');
  assert.match(reasons(reports)[0], /読めません/);
  handle.write(PLAN, at(9, 1));
  await check(at(9, 1, 3));
  assert.equal(session.state.status, 'plan');
});

test('許可が切れている間は今の状態を続け、許可されたら変わった版だけを反映する', async () => {
  const { session, handle, check, reports } = open();
  handle.write(PLAN, at(9, 0));
  handle.permission = 'prompt';
  await check(at(9, 1));
  assert.equal(session.state.status, 'idle');
  assert.deepEqual(reports, [{ status: 'permission', problems: [] }]);
  handle.permission = 'granted';
  await check(at(9, 2));
  assert.equal(session.state.status, 'plan');
});

test('先頭が長さだけなら、更新時刻から始まる', async () => {
  const { session, handle, check } = open();
  handle.write('50分 作業\n10分 休憩', at(9, 30, 40));
  await check(at(10, 0));
  assert.deepEqual(spans(session), [[at(9, 30), at(10, 20)], [at(10, 20), at(10, 30)]]);
  assert.equal(session.currentEntry(at(10, 0)), 0);
});

test('0時を過ぎて書いたファイルは、書いた時刻が予定の途中なら前日から始まる', async () => {
  const { session, handle, check, reports } = open();
  handle.write('23:30-0:30 作業', on(29, 0, 5));
  await check(on(29, 0, 10));
  assert.deepEqual(spans(session), [[at(23, 30), on(29, 0, 30)]]);
  // 後で開いても、今夜の予定と取り違えない。
  const late = open({ handle });
  await late.check(on(29, 0, 40));
  assert.equal(late.session.state.status, 'idle');
  assert.match(reasons(late.reports)[0], /全部の区間が過ぎています/);
  assert.equal(reports.length, 1);
});

test('使うのをやめると、読んでいる途中でも反映しない', async () => {
  const { session, planFile, handle, check, reports } = open();
  handle.write(PLAN, at(9, 0));
  const reading = check(at(9, 0));
  planFile.use(null);
  await reading;
  await check(at(9, 1));
  assert.equal(session.state.status, 'idle');
  assert.deepEqual(reports, []);
});

test('同じファイルを選び直すと、もう一度反映する', async () => {
  const { session, planFile, handle, check, texts } = open();
  handle.write(PLAN, at(9, 0));
  await check(at(9, 0));
  session.stop();
  planFile.use(handle);
  await check(at(9, 1));
  assert.equal(session.state.status, 'plan');
  assert.equal(texts.length, 2);
});

test('前の確認が終わるまで、次の確認を始めない', async () => {
  const { handle, check, texts } = open();
  handle.write(PLAN, at(9, 0));
  await Promise.all([check(at(9, 0)), check(at(9, 0))]);
  assert.equal(texts.length, 1);
});

test('書き方の文書にある例を読める', async () => {
  const text = await readFile(new URL('../docs/plan-file.md', import.meta.url), 'utf8');
  const { entries, errors } = parsePlan(text.match(/```\r?\n([^]*?)```/)[1], at(9, 0));
  assert.deepEqual(errors, []);
  assert.equal(entries.length, 4);
});
