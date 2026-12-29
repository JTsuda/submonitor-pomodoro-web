import { remainingMs } from './pomodoro.js';

export const WIDTH = 240;
export const HEIGHT = 296;

const THEMES = {
  light: {
    bg: '#f1f2f4', ink: '#16181b', dim: '#575f69', off: '#c6cbd1',
    over: '#d12a14', cup: '#00806b', line: '#b3b9c1',
  },
  dark: {
    bg: '#101216', ink: '#e6e9ee', dim: '#a3acb8', off: '#3a414b',
    over: '#ff5f42', cup: '#1fae8f', line: '#444b55',
    focus: '#6f8dff', break: '#1fae8f', breakInside: '#123a35',
  },
};

const CENTER = WIDTH / 2;
const TAU = Math.PI * 2;

export const themeName = (hour) => (hour >= 7 && hour < 18 ? 'light' : 'dark');

/** 真上を0、一周を1とした位置から、ライトの外周の色を選ぶ。 */
export function lightRimColor(position) {
  if (position < 2 / 5) return '#006ebb';
  if (position < 3 / 5) return '#009e41';
  if (position < 4 / 5) return '#d1db00';
  return '#dd552f';
}

const mix = (a, b, ratio) => {
  const channels = [1, 3, 5].map((i) => {
    const from = parseInt(a.slice(i, i + 2), 16);
    const to = parseInt(b.slice(i, i + 2), 16);
    return Math.round(from + (to - from) * ratio);
  });
  return `rgb(${channels.join(', ')})`;
};

/* ---- 外周の座標 ---- */

const RADIUS = 60;
// 角の長さは、バーの中ほど（縁から14px内側）で測る。縁で測ると、角のバーだけ短く見える。
const CORNER = ((RADIUS - 14) * Math.PI) / 2;
const SIDE_X = WIDTH - RADIUS * 2;
const SIDE_Y = HEIGHT - RADIUS * 2;
export const PERIMETER = CORNER * 4 + SIDE_X * 2 + SIDE_Y * 2;

const straight = (x, y, dx, dy, length) => ({
  length,
  at: (d, inset) => [x + dx * d - dy * inset, y + dy * d + dx * inset],
});
const corner = (cx, cy, from) => ({
  length: CORNER,
  at: (d, inset) => {
    const angle = from + (d / CORNER) * (Math.PI / 2);
    return [cx + (RADIUS - inset) * Math.cos(angle), cy + (RADIUS - inset) * Math.sin(angle)];
  },
});
const PATH = [
  straight(CENTER, 0, 1, 0, SIDE_X / 2),
  corner(WIDTH - RADIUS, RADIUS, -TAU / 4),
  straight(WIDTH, RADIUS, 0, 1, SIDE_Y),
  corner(WIDTH - RADIUS, HEIGHT - RADIUS, 0),
  straight(WIDTH - RADIUS, HEIGHT, -1, 0, SIDE_X),
  corner(RADIUS, HEIGHT - RADIUS, TAU / 4),
  straight(0, HEIGHT - RADIUS, 0, -1, SIDE_Y),
  corner(RADIUS, RADIUS, TAU / 2),
  straight(RADIUS, 0, 1, 0, SIDE_X / 2),
];

/** 真上から時計回りにdistance進み、縁からinsetだけ内側の点。 */
export function rimPoint(distance, inset) {
  let rest = Math.min(Math.max(distance, 0), PERIMETER);
  for (const part of PATH) {
    if (rest <= part.length) return part.at(rest, inset);
    rest -= part.length;
  }
  return [CENTER, inset];
}

function traceBand(ctx, from, to, outer, inner) {
  const steps = Math.max(1, Math.ceil((to - from) / 1.5));
  ctx.beginPath();
  for (let i = 0; i <= steps; i++) ctx.lineTo(...rimPoint(from + ((to - from) * i) / steps, outer));
  for (let i = steps; i >= 0; i--) ctx.lineTo(...rimPoint(from + ((to - from) * i) / steps, inner));
  ctx.closePath();
}

function fillBand(ctx, from, to, outer, inner, color) {
  traceBand(ctx, from, to, outer, inner);
  ctx.fillStyle = color;
  ctx.fill();
}

// 線の太さの分だけ内側に寄せ、塗ったときと同じ大きさに収める。
function outlineBand(ctx, from, to, outer, inner, width, color) {
  const half = width / 2;
  traceBand(ctx, from + half, to - half, outer + half, inner - half);
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.stroke();
}

function tick(ctx, index, inner, width, color) {
  const distance = (index / 60) * PERIMETER;
  ctx.beginPath();
  ctx.moveTo(...rimPoint(distance, 5));
  ctx.lineTo(...rimPoint(distance, inner));
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.stroke();
}

/** 残っている分と消えた分に分けた、1分1個のバー。長い区間は5分1個にする。 */
export function minuteBars(kind, length, remaining) {
  const minutes = length / 60_000;
  const isLong = minutes > (kind === 'focus' ? 60 : 30);
  // 予定の「次へ」の後は、長さが分で割り切れない。
  const count = Math.max(1, Math.floor(isLong ? minutes / 5 : minutes));
  const elapsed = (length - remaining) / (length / count);
  const current = Math.min(count - 1, Math.floor(elapsed));
  const allWide = isLong || kind === 'break';
  const halfGap = (i) => (allWide || i % 5 === 0 || i === count ? 10 : 3) / 2;
  return Array.from({ length: count }, (_, i) => {
    const from = (i / count) * PERIMETER + halfGap(i);
    const to = ((i + 1) / count) * PERIMETER - halfGap(i + 1);
    let edge = from;
    if (i < current) edge = to;
    // 最後の1秒まで見えるように、2pxは残す。
    else if (i === current) edge = Math.min(to - 2, from + (to - from) * (elapsed - current));
    return { from, to, edge, position: (i + 0.5) / count };
  });
}

function drawSeconds(ctx, theme, second) {
  for (let i = 0; i < 60; i++) {
    const isCurrent = i === second;
    const inner = isCurrent ? 21 : i % 5 === 0 ? 17 : 13;
    tick(ctx, i, inner, isCurrent ? 6 : 4, i <= second ? theme.ink : theme.off);
  }
}

function drawHatched(ctx, from, to, inner, color) {
  const outer = 5;
  const clamp = (d) => Math.max(from, Math.min(to, d));
  ctx.fillStyle = color;
  for (let d = from - 6; d < to; d += 6) {
    ctx.beginPath();
    ctx.moveTo(...rimPoint(clamp(d + 6), outer));
    ctx.lineTo(...rimPoint(clamp(d + 8.6), outer));
    ctx.lineTo(...rimPoint(clamp(d + 2.6), inner));
    ctx.lineTo(...rimPoint(clamp(d), inner));
    ctx.closePath();
    ctx.fill();
  }
  outlineBand(ctx, from, to, outer, inner, 1.4, color);
}

function drawProgress(ctx, theme, isLight, pomodoro, remaining) {
  const { kind, status, length } = pomodoro;
  const inner = remaining <= length / 5 ? 20 : 16;
  for (const { from, to, edge, position } of minuteBars(kind, length, remaining)) {
    if (edge > from + 1) fillBand(ctx, from, edge, 9.5, 11.5, theme.off);
    if (edge >= to) continue;
    if (status === 'paused') {
      drawHatched(ctx, edge, to, inner, theme.dim);
      continue;
    }
    const color = isLight ? lightRimColor(position) : theme[kind];
    fillBand(ctx, edge, to, 5, inner, color);
    // 縮んで8px以下になったバーは、中を抜くと枠がつぶれるので塗ったままにする。
    if (kind === 'break' && to - edge > 8) {
      const inside = isLight ? mix(color, theme.bg, 0.8) : theme.breakInside;
      fillBand(ctx, edge + 3, to - 3, 8, inner - 3, inside);
    }
  }
}

function drawFinishedRim(ctx, theme, isLight, pomodoro, now, second) {
  const blinking = now - pomodoro.finishedAt < 10_000;
  const shift = blinking ? second % 2 : 0;
  for (let i = 0; i < 10; i++) {
    const from = (i / 10) * PERIMETER + 4;
    const to = ((i + 1) / 10) * PERIMETER - 4;
    if ((i + shift) % 2 === 1) {
      fillBand(ctx, from, to, 9, 12, theme.off);
    } else {
      const color = isLight ? lightRimColor((i + 0.5) / 10) : theme[pomodoro.kind];
      fillBand(ctx, from, to, 5, blinking ? 20 : 16, color);
    }
  }
}

function drawDisconnectedRim(ctx, theme, pomodoro, remaining) {
  if (pomodoro.status !== 'running' && pomodoro.status !== 'paused') {
    for (let i = 0; i < 60; i++) tick(ctx, i, 12, 3, theme.line);
    return;
  }
  for (const { to, edge } of minuteBars(pomodoro.kind, pomodoro.length, remaining)) {
    if (edge < to) outlineBand(ctx, Math.min(edge, to - 3), to, 5, 16, 1.5, theme.line);
  }
}

/* ---- 文字 ---- */

const DIGIT = 0.55; // 数字の幅（em）
const COLON = 0.203; // 「:」の幅（em）

function digits(ctx, x, y, size, text, color) {
  ctx.font = `${size}px Questrial, sans-serif`;
  ctx.fillStyle = color;
  ctx.fillText(text, x, y);
  ctx.strokeStyle = color;
  ctx.lineWidth = size * 0.02;
  ctx.strokeText(text, x, y);
}

function japanese(ctx, x, y, size, text, color) {
  ctx.font = japaneseFont(size);
  ctx.fillStyle = color;
  ctx.fillText(text, x, y);
}

const japaneseFont = (size) => `700 ${size}px NotoJP, sans-serif`;

function japaneseWidth(ctx, size, text) {
  ctx.font = japaneseFont(size);
  return ctx.measureText(text).width;
}

const centered = (ctx, y, size, text, color) =>
  japanese(ctx, CENTER - japaneseWidth(ctx, size, text) / 2, y, size, text, color);

function drawClock(ctx, clock, color, showColon) {
  const size = 76;
  const y = 178;
  const left = CENTER - ((DIGIT * 4 + COLON) * size) / 2;
  digits(ctx, left, y, size, clock.hour, color);
  if (showColon) digits(ctx, left + DIGIT * 2 * size, y, size, ':', color);
  digits(ctx, left + (DIGIT * 2 + COLON) * size, y, size, clock.minute, color);
}

function drawCup(ctx, x, y, color) {
  const top = y - 14;
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(x, top + 1);
  ctx.lineTo(x + 14, top + 1);
  ctx.lineTo(x + 14, top + 8);
  ctx.arc(x + 8, top + 8, 6, 0, TAU / 4);
  ctx.arc(x + 6, top + 8, 6, TAU / 4, TAU / 2);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = color;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(x + 14, top + 3.5);
  ctx.arc(x + 15.8, top + 6.1, 2.6, -TAU / 4, TAU / 4);
  ctx.lineTo(x + 13.5, top + 8.7);
  ctx.stroke();
}

function drawPauseMark(ctx, x, y, color) {
  ctx.fillStyle = color;
  ctx.fillRect(x, y - 13, 4, 14);
  ctx.fillRect(x + 8, y - 13, 4, 14);
}

function drawRemaining(ctx, theme, isLight, pomodoro, remaining) {
  const y = 106;
  const numberSize = 40;
  const textSize = 20;
  const paused = pomodoro.status === 'paused';
  const minutes = String(Math.ceil(remaining / 60_000));
  const iconWidth = paused ? 18 : pomodoro.kind === 'break' ? 26 : 0; // 後ろのすき間6pxを含む
  const beforeWidth = japaneseWidth(ctx, textSize, 'あと') + 4;
  const numberWidth = minutes.length * DIGIT * numberSize + 3;
  const width = iconWidth + beforeWidth + numberWidth + japaneseWidth(ctx, textSize, '分');

  let x = CENTER - width / 2;
  if (paused) drawPauseMark(ctx, x, y, theme.dim);
  else if (pomodoro.kind === 'break') drawCup(ctx, x, y, theme.cup);
  x += iconWidth;
  japanese(ctx, x, y, textSize, 'あと', theme.dim);
  x += beforeWidth;
  const numberColor = isLight ? theme.ink : paused ? theme.dim : theme[pomodoro.kind];
  digits(ctx, x, y, numberSize, minutes, numberColor);
  japanese(ctx, x + numberWidth, y, textSize, '分', theme.dim);
}

// 同梱の日本語フォントは文字を絞ってあり、作業名に使えない。
const systemFont = (size) => `700 ${size}px "Yu Gothic UI", "BIZ UDPGothic", sans-serif`;
const NAME_WIDTH = 180;

/** 幅に入らなければ、末尾を「…」にする。絵文字などは途中で切らない。 */
function fitName(ctx, name) {
  if (ctx.measureText(name).width <= NAME_WIDTH) return name;
  const letters = Array.from(new Intl.Segmenter('ja').segment(name), ({ segment }) => segment);
  while (letters.length > 0 && ctx.measureText(`${letters.join('')}…`).width > NAME_WIDTH) letters.pop();
  return `${letters.join('')}…`;
}

function drawNote(ctx, theme, { name, time, active }) {
  const line = (text, y, color) => {
    ctx.fillStyle = color;
    ctx.fillText(text, CENTER - ctx.measureText(text).width / 2, y);
  };
  ctx.font = systemFont(22);
  line(fitName(ctx, name), 214, active ? theme.ink : theme.dim);
  ctx.font = systemFont(17);
  line(time, 240, theme.dim);
}

/* ---- 1枚 ---- */

function clockOf(now, theme) {
  const date = new Date(now);
  const two = (n) => String(n).padStart(2, '0');
  return {
    hour: two(date.getHours()),
    minute: two(date.getMinutes()),
    second: date.getSeconds(),
    theme: theme === 'auto' ? themeName(date.getHours()) : theme,
    date: `${date.getMonth() + 1}月${date.getDate()}日(${'日月火水木金土'[date.getDay()]})`,
  };
}

/**
 * 240×296の1枚を描く。nowはミリ秒。disconnectedなら、切り離すときに送る最後の1枚にする。
 * noteは予定のときに時計の下へ出す2行で、{ name, time, active }。activeは区間の途中ならtrue。
 * themeModeは auto（時刻で決める）、light、dark。
 */
export function drawScreen(ctx, { now, pomodoro, note = null, themeMode = 'auto', disconnected = false }) {
  const clock = clockOf(now, themeMode);
  const theme = THEMES[clock.theme];
  const isLight = clock.theme === 'light';
  const remaining = remainingMs(pomodoro, now);

  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.miterLimit = 4;
  ctx.fillStyle = theme.bg;
  ctx.fillRect(0, 0, WIDTH, HEIGHT);

  if (disconnected) {
    drawDisconnectedRim(ctx, theme, pomodoro, remaining);
    drawClock(ctx, clock, theme.ink, true);
    centered(ctx, 108, 18, clock.date, theme.dim);
    centered(ctx, 222, 28, '切断', theme.over);
    return;
  }

  drawClock(ctx, clock, theme.ink, clock.second % 2 === 0);
  if (pomodoro.status === 'idle') {
    drawSeconds(ctx, theme, clock.second);
    centered(ctx, 106, 20, clock.date, theme.dim);
  } else if (pomodoro.status === 'finished') {
    drawFinishedRim(ctx, theme, isLight, pomodoro, now, clock.second);
    centered(ctx, 106, 24, pomodoro.kind === 'focus' ? '集中おわり' : '休憩おわり', theme.ink);
  } else {
    drawProgress(ctx, theme, isLight, pomodoro, remaining);
    drawRemaining(ctx, theme, isLight, pomodoro, remaining);
  }
  if (note) drawNote(ctx, theme, note);
}

/** 画面で使うフォントを読み込む。fontSetは document.fonts か、Workerの self.fonts。 */
export async function loadFonts(fontSet) {
  const faces = [
    new FontFace('Questrial', `url(${new URL('../fonts/Questrial-Regular.ttf', import.meta.url)})`),
    new FontFace('NotoJP', `url(${new URL('../fonts/NotoSansJP-Bold-subset.woff2', import.meta.url)})`, { weight: '700' }),
  ];
  for (const face of await Promise.all(faces.map((face) => face.load()))) fontSet.add(face);
}
