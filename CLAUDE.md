# submonitor-pomodoro-web の共通ルール

3COINSのサブモニター（240×296）に、時計とポモドーロを映すWebページ。動かす先はWindows 11のChrome。クラウドのセッションはLinuxで動き、モニターには触れない。

- 作業の依頼文は [docs/tasks/web.md](docs/tasks/web.md)（ページ。済み）と [docs/tasks/plan.md](docs/tasks/plan.md)（予定。済み）、画面は [docs/screen.md](docs/screen.md)、通信は [docs/monitor-usb.md](docs/monitor-usb.md)。

## 守ること

- 静的なファイルだけで動かす。サーバー、ビルド、実行時の外部ライブラリを使わない。テストは `node --test` で動かし、開発用の道具だけを `devDependencies` に入れてよい。
- elf-monitor、codex-elfcast-monitor、ElfDisplay、3COINS-Elfcast-Player のコードは開かない。通信は `docs/monitor-usb.md` から自分で書く。
- 時刻は引数で受け取る。テストに待ち時間を入れない。
- 個人情報を入れない。ユーザー名、`C:\Users\` で始まるパス、メールアドレス、機器のシリアル番号が対象になる。
- コメントは日本語で、コードからわからないことだけを書く。
- 実機で確かめていないことを「動く」と書かない。
- PRのマージと `main` への直接のプッシュをしない。マージは人がGitHubの画面で行う。手順は [docs/review.md](docs/review.md)。PRの本文は [テンプレート](.github/pull_request_template.md) に沿って書き、人が確かめる欄にはチェックを付けない。
- 手元のAIは、コミット、プッシュ、PRの作成を `JTsuda-ai` で行う。同じコマンドの中で先に `. tools/ai-env.sh` を読み込む。人のログイン（`JTsuda`）でPRを作ったり、承認したりしない。クラウドは接続が `JTsuda-ai` なので、読み込まない。

## 終わり方

クラウドのセッションで実装するときのルール。手元のセッションでの相談（grill-meなど）には当てはめず、必要な質問はする。

1. 質問しない。迷ったら仕様に近いほうを選び、仮の判断として記録して進める。
2. テストを通し、コミットしてブランチをプッシュする。途中で止まるときも、プッシュしてから終える。
3. PRを下書きではない状態で作る。本文に、仮の判断、クラウドで確認した結果、実機に残る確認を書く。PRを作れなければ、同じ内容を最後のコミットメッセージに書く。
