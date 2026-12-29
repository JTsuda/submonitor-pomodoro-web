// Chromeでの確認に使う、置き場所だけの小さなサーバーとブラウザの起動。
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { extname, join, posix } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

export const ROOT = fileURLToPath(new URL('..', import.meta.url));
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.ttf': 'font/ttf', '.woff2': 'font/woff2', '.png': 'image/png',
};

/** replacements: パスごとに、ファイルの代わりに返す内容。クエリーが付いた要求は、いつも元のファイルを返す。 */
export async function serve(replacements = {}) {
  const server = createServer(async (request, response) => {
    const { pathname, search } = new URL(request.url, 'http://localhost');
    const path = pathname === '/' ? '/index.html' : posix.normalize(pathname);
    try {
      const body = (!search && replacements[path]) || await readFile(join(ROOT, path));
      response.writeHead(200, { 'content-type': TYPES[extname(path)] ?? 'application/octet-stream' });
      response.end(body);
    } catch {
      response.writeHead(404).end();
    }
  });
  await new Promise((resolve) => { server.listen(0, '127.0.0.1', resolve); });
  return { origin: `http://localhost:${server.address().port}`, close: () => server.close() };
}

/** CHROME_PATHがあればそれを、なければクラウドのChromium、インストール済みのChromeの順に使う。 */
export function launch() {
  const cloud = '/opt/pw-browsers/chromium';
  const executablePath = process.env.CHROME_PATH ?? (existsSync(cloud) ? cloud : undefined);
  return chromium.launch(executablePath ? { executablePath } : { channel: 'chrome' });
}
