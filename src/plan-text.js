// 予定の文を読む。時刻はPCの現地時刻として扱う。

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const MAX_LENGTH = 24 * 60;

const DIGIT = '[0-9０-９]';
const TIME = `(${DIGIT}{1,2})[:：](${DIGIT}{2})`;
const DASH = '[-－‐‑–—−〜～~]';
const RANGE = new RegExp(`^${TIME}\\s*${DASH}\\s*${TIME}(?:\\s+(.*))?$`);
const LENGTH = new RegExp(`^(${DIGIT}+)\\s*分(?:\\s+(.*))?$`);

const number = (text) => Number(text.normalize('NFKC'));

function timeOnDay(base, dayOffset, { hour, minute }) {
  const day = new Date(base);
  return new Date(day.getFullYear(), day.getMonth(), day.getDate() + dayOffset, hour, minute).getTime();
}

/** 1行を、時刻の行か長さの行に分ける。読めなければ理由を投げる。 */
function readLine(line) {
  const range = line.match(RANGE);
  const length = range ? null : line.match(LENGTH);
  if (!range && !length) throw new Error('「10:00-10:50 名前」か「50分 名前」の形で書いてください');
  const name = range ? range[5] : length[2];
  if (!name) throw new Error('名前がありません');
  const kind = name.startsWith('休憩') ? 'break' : 'focus';
  if (length) {
    const minutes = number(length[1]);
    if (minutes === 0) throw new Error('長さが0です');
    if (minutes > MAX_LENGTH) throw new Error('長さは24時間（1440分）までです');
    return { kind, name, length: minutes * MINUTE };
  }
  const [from, to] = [[1, 2], [3, 4]].map(([h, m]) => ({ hour: number(range[h]), minute: number(range[m]) }));
  for (const { hour, minute } of [from, to]) {
    if (hour > 23 || minute > 59) {
      throw new Error(`${hour}:${String(minute).padStart(2, '0')} という時刻はありません`);
    }
  }
  if (from.hour === to.hour && from.minute === to.minute) throw new Error('長さが0です');
  return { kind, name, from, to };
}

/** 読んだ行に日付を付ける。previousは前の行、firstDayは先頭の行の日（今日が0、前日が-1）。 */
function place(row, previous, now, firstDay) {
  const { kind, name } = row;
  if (row.length) {
    // 次の行の「10:50-」と秒の差で重ならないように、分の始まりにそろえる。
    const start = previous ? previous.end : Math.floor(now / MINUTE) * MINUTE;
    return { kind, name, start, end: start + row.length };
  }
  let start = previous ? timeOnDay(previous.start, 0, row.from) : timeOnDay(now, firstDay, row.from);
  if (previous && start < previous.start) {
    start = timeOnDay(previous.start, 1, row.from);
    if (start > previous.end + 12 * HOUR) {
      throw new Error('開始が前の行より前です。翌日とみなすと、前の行の終了から12時間より先になります');
    }
  }
  if (previous && start < previous.end) throw new Error('前の行と時刻が重なっています');
  let end = timeOnDay(start, 0, row.to);
  if (end < start) end = timeOnDay(start, 1, row.to);
  return { kind, name, start, end };
}

function read(text, now, firstDay) {
  const entries = [];
  const errors = [];
  text.split(/\r\n|\r|\n/).forEach((raw, index) => {
    const line = raw.trim();
    if (!line || line.startsWith('```')) return;
    try {
      entries.push(place(readLine(line), entries.at(-1), now, firstDay));
    } catch (error) {
      errors.push({ line: index + 1, reason: error.message });
    }
  });
  return { entries, errors };
}

/**
 * 予定の文を { entries, errors } にする。entriesは { kind, name, start, end }（ミリ秒）。
 * errorsは { line, reason }。lineは1から数える。予定全体の間違いではnull。
 * 日付と先頭の長さだけの行はwrittenAt（書かれた時刻）から、全部過ぎているかはnowから決める。
 */
export function parsePlan(text, writtenAt, now = writtenAt) {
  let result = read(text, writtenAt, 0);
  if (result.entries.length > 0 && result.entries[0].start > writtenAt) {
    const yesterday = read(text, writtenAt, -1);
    if (yesterday.entries[0].start <= writtenAt && writtenAt < yesterday.entries.at(-1).end) result = yesterday;
  }
  const { entries, errors } = result;
  if (errors.length === 0 && entries.length > 0 && entries.at(-1).end <= now) {
    errors.push({ line: null, reason: '全部の区間が過ぎています' });
  }
  return result;
}

/** AIに予定を書いてもらうための文。 */
export function promptForAi(now) {
  const date = new Date(now);
  const two = (n) => String(n).padStart(2, '0');
  const today = `${date.getFullYear()}年${date.getMonth() + 1}月${date.getDate()}日(${'日月火水木金土'[date.getDay()]})`;
  return `作業と休憩の予定を作ってください。今は${today} ${two(date.getHours())}:${two(date.getMinutes())}です。

書き方:
- 1行に1区間。「開始-終了 名前」か「長さ 名前」で書く。
- 時刻は0:00から23:59までの24時間表記、長さは「50分」のように分で書く。
- 長さだけの行は、前の行が終わった時刻から始まる。先頭の行なら、今から始まる。
- 時刻の順に並べ、重ならないようにする。日付をまたいでもよい。
- 休憩の行は、名前を「休憩」で始める。
- 作業名は全角8文字以内。

例:
\`\`\`
10:00-10:50 資料作成
10:50-11:00 休憩
50分 メール返信
10分 休憩 コーヒー
\`\`\`

説明や前置きは付けず、予定だけを返してください。

予定に入れたいこと:
`;
}
