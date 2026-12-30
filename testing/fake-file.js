/** 予定ファイルのハンドルの代わり。 */
export class FakeFileHandle {
  permission = 'granted';
  /** getFileで投げるエラーの名前。 */
  failure = null;
  file = null;

  write(text, lastModified) {
    this.file = new File([text], 'plan.txt', { lastModified });
  }

  async queryPermission() { return this.permission; }

  async getFile() {
    if (this.failure) throw new DOMException('', this.failure);
    return this.file;
  }
}
