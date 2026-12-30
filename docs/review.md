# AIの変更を人が確かめてからマージする

AIはブランチを作り、PRを出すところまで行う。マージは人がGitHubの画面で行う。

## マージするまで

1. PRを開き、`node` と `chrome` が緑になっているのを確かめる。
2. 「Files changed」で変更を全部見る。わからない行は、行の横の「+」から質問を書き、AIに答えさせる。
3. PRの本文にある「マージする前に人が確かめること」に、自分でチェックを付ける。
4. 「Merge pull request」を押す。

## 何が止めるか

| 仕組み | 止めること | 効く条件 |
| --- | --- | --- |
| [.claude/settings.json](../.claude/settings.json) | Claude Codeの、よくある形のマージと `main` へのプッシュ | このファイルがある場所で動くClaude Codeだけ |
| [test.yml](../.github/workflows/test.yml) | なし。PRごとにテストとChromeでの確認の結果を出す | いつでも |
| [ruleset-main.json](../.github/ruleset-main.json) | `main` への直接のプッシュ、強制プッシュ、削除、`node` か `chrome` が緑でないマージ、未解決のコメントが残るマージ | リポジトリを公開にするか、GitHub Proにして、下の手順で入れた後 |

`.claude/settings.json` はうっかりを防ぐもので、別の書き方のコマンドまでは止められない。AIが人と同じGitHubのログインを使う限り、GitHubは2者を区別できない。

承認の必要数は0にしてある。AIのPRも自分の名前で作られ、自分のPRは承認できないので、1にすると誰もマージできなくなる。承認を必須にするなら、AI専用のGitHubアカウントを作り、PRをそのアカウントから出す。

## mainを守るルールを入れる

公開かProへの変更が済んだら、人が自分のターミナルで1回だけ実行する。非公開の無料プランでは403になる。

```sh
gh api -X POST repos/{owner}/{repo}/rulesets --input .github/ruleset-main.json
```

入った後は、GitHubの「Settings」→「Rules」→「Rulesets」に「mainを守る」が出る。
