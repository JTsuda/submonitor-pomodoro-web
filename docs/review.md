# AIの変更を人が確かめてからマージする

AIはブランチを作り、PRを出すところまで行う。マージは人がGitHubの画面で行う。

## マージするまで

1. PRを開き、`node` と `chrome` が緑になっているのを確かめる。
2. 「Files changed」で変更を全部見る。わからない行は、行の横の「+」から質問を書き、AIに答えさせる。
3. PRの本文にある「マージする前に人が確かめること」に、自分でチェックを付ける。
4. 作成者が `JTsuda-ai` なのを確かめ、「Submit review」から「Approve」で承認する。
5. 「Merge pull request」を押す。

## 何が止めるか

| 仕組み | 止めること | 効く条件 |
| --- | --- | --- |
| [.claude/settings.json](../.claude/settings.json) | Claude Codeの、よくある形のマージと `main` へのプッシュ | このファイルがある場所で動くClaude Codeだけ |
| [test.yml](../.github/workflows/test.yml) | なし。PRごとにテストとChromeでの確認の結果を出す | いつでも |
| [ruleset-main.json](../.github/ruleset-main.json) | `main` への直接のプッシュ、強制プッシュ、削除、承認のないマージ、`node` か `chrome` が緑でないマージ、未解決のコメントが残るマージ | 入れてある |

`.claude/settings.json` はうっかりを防ぐもので、別の書き方のコマンドまでは止められない。AIが人と同じGitHubのログインを使う限り、GitHubは2者を区別できない。

PRはAI専用のアカウント（`JTsuda-ai`）から出し、人が `JTsuda` で承認してからマージする。GitHubでは自分のPRを自分で承認できないので、AIが人のアカウントでPRを出すと、人が承認できなくなる。承認した後に変更が加わると、承認は取り消される。

クラウドのClaude Codeは、GitHubの接続が `JTsuda-ai` になっている。手元のAIは、[ai-env.sh](../tools/ai-env.sh) を読み込んでからプッシュし、PRを作る。

## mainを守るルールを入れる

このリポジトリには入れてある。別のリポジトリで使うときは、公開かProへの変更が済んだ後に1回だけ実行する。非公開の無料プランでは403になる。

```sh
gh api -X POST repos/{owner}/{repo}/rulesets --input .github/ruleset-main.json
```

入った後は、GitHubの「Settings」→「Rules」→「Rulesets」に「mainを守る」が出る。
