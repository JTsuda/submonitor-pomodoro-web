// 予定ファイルを読み、反映するかどうかを決める。ファイルには書き込まない。

import { parsePlan } from './plan-text.js';

const versionOf = (file) => ({ modified: file.lastModified, size: file.size });
const sameVersion = (a, b) => a?.modified === b?.modified && a?.size === b?.size;
const sameDay = (a, b) => new Date(a).toDateString() === new Date(b).toDateString();
const reject = (reason) => ({ status: 'rejected', problems: [{ line: null, reason }] });

/**
 * 結果のstatusは4つ。appliedは、前に反映した版の { modified, size } か null。
 *   'applied'    反映する。{ entries, text, version } が付く
 *   'unchanged'  反映した版から変わっていない
 *   'rejected'   使わない。problemsは { line, reason } の配列で、形はparsePlanのerrorsと同じ
 *   'permission' 読み取りの許可がない
 */
async function inspect(handle, applied, now) {
  try {
    if (await handle.queryPermission({ mode: 'read' }) !== 'granted') return { status: 'permission' };
    const file = await handle.getFile();
    const version = versionOf(file);
    if (sameVersion(version, applied)) return { status: 'unchanged' };
    if (!sameDay(file.lastModified, now)) return reject('更新日が今日ではないので、使いませんでした');
    const text = await file.text();
    const { entries, errors } = parsePlan(text, file.lastModified, now);
    if (errors.length > 0) return { status: 'rejected', problems: errors };
    if (entries.length === 0) return reject('予定が書かれていません');
    return { status: 'applied', entries, text, version };
  } catch (error) {
    return reject(error.name === 'NotFoundError' ? 'ファイルが見つかりません' : 'ファイルを読めません');
  }
}

export class PlanFile {
  #handle = null;
  #applied = null;
  #checking = null;
  #reported = '';
  #onApply;
  #onStatus;

  /** onApplyは反映するときに { entries, text, version } で、onStatusは結果が変わったときに { status, problems } で呼ぶ。 */
  constructor({ onApply, onStatus }) {
    this.#onApply = onApply;
    this.#onStatus = onStatus;
  }

  /** 確かめるファイルを替える。やめるときはhandleをnullにする。 */
  use(handle, applied = null) {
    this.#handle = handle;
    this.#applied = applied;
    this.#reported = '';
  }

  async check(now) {
    const handle = this.#handle;
    // 同時に2つ読むと、後から終わった古い版を反映することがある。
    if (!handle || this.#checking === handle) return;
    this.#checking = handle;
    const { status, problems = [], ...plan } = await inspect(handle, this.#applied, now);
    if (this.#checking === handle) this.#checking = null;
    if (this.#handle !== handle) return; // 読んでいる間に、替えたかやめた
    if (status === 'applied') {
      this.#applied = plan.version;
      this.#onApply(plan);
    }
    const report = JSON.stringify([status, problems]);
    if (report === this.#reported) return;
    this.#reported = report;
    this.#onStatus({ status, problems });
  }
}
