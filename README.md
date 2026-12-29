# submonitor-pomodoro-web

3COINSの「スマホ用サブモニター」（240×296）に、時計とポモドーロを表示するWebページ。

**実機で、表示、隠したタブからの送信、抜き差しと本体スイッチのOFF/ONからの復帰、「切断」の画面まで確かめた。** 終了の通知、ライトの色の見え方、スリープからの復帰は、まだ確かめていない。

- 画面の仕様: [screen.md](docs/screen.md)
- 通信の仕様: [monitor-usb.md](docs/monitor-usb.md)
- 依頼文: [web.md](docs/tasks/web.md)（済み）、[plan.md](docs/tasks/plan.md)（予定の機能。これから作る）

## 開き方

`index.html` は、httpsか `localhost` で開く。ファイルを直接開くと動かない。手元では、たとえば次のようにする。

```sh
python -m http.server 8000 --bind 127.0.0.1
```

Chromeで `http://localhost:8000/` を開く。

### スリープを使うPCでの設定

このモニターは、PCのスリープ中に自分で初期化される。Windowsがそれに気づかないので、復帰しても表示が戻らないことがある。`submonitor-dashboard` では、管理者のターミナルで次を実行してモニターを挿し直すと、復帰後に表示が戻った。このページではまだ確かめていない。

```sh
reg add "HKLM\SYSTEM\CurrentControlSet\Control\usbflags\05AC12AD0407" /v ResetOnResume /t REG_BINARY /d 0100 /f
```

元に戻すときは、次を実行する。

```sh
reg delete "HKLM\SYSTEM\CurrentControlSet\Control\usbflags\05AC12AD0407" /v ResetOnResume /f
```

## テスト

```sh
node --test          # タイマー、パケット、接続の手順、描画
npm ci               # ここから下はChromeを使う確認。最初に1回
npm run check:page   # ページのボタンを順に押す
npm run compare      # 見本と並べた画像を docs/images/compare.png に作る
```

## 作るもの

Chromeでページを開き、USBでつないだサブモニターに時計とポモドーロを映す。ページ上のボタンで開始、一時停止、停止を行う。

- 映すのは時計、日付、ポモドーロだけ。CPU、CO2、Claudeの使用量はブラウザから読めないので扱わない。それらは別プロジェクトの `submonitor-dashboard`（C#）が受け持つ。
- PCに入れるソフトはChromeだけ。サーバーは使わず、静的なファイルだけで動かす。GitHub Pagesなど、httpsの場所に置ける。
- 使うPCでは、最初の1回だけWinUSBの割り当てが必要。管理者権限がいる。

## 先に進めていること

`submonitor-dashboard` の試作を待たずに始めた。自分で書いたコードからモニターへ送れることは、実機で確かめた。

## 確認できていること

- Windows 11のChromeから、WebUSBとWebCodecsでこのモニターに映せた。elf-monitorのWeb版で、H.264、240×296、30fps。
- モニターは `VID 05ac / PID 12ad`、製品名 `Elfcast`。本体のスイッチがOFFだと、PCからは見えない。
- Windowsでは、デバイスマネージャーで標準の「WinUsb Device」を割り当てると、Chromeの選択画面に出る。
- 一度許可したモニターは、ページを開き直しても「ペア設定済み」と出た。
- このページから約19分送り続けて、送信の間隔の最大値は1.44秒、エラーはなかった。
- USBを抜いても本体のスイッチをOFFにしても、戻せば自動でつながった。
- 「切断」を押すと、赤い `切断` の画面が出る。USBを抜いたときは画面が消え、最後の画像は残らない。

## 決まっている画面と動き

見本は [mockup-round5.html](docs/mockup-round5.html) の **A（横一行）**。ブラウザで開くと動く。細かい位置と色は [screen.md](docs/screen.md) にある。

- 時計の `:` は偶数秒だけ出す。数字の位置は変えない。
- 動かしていないときの外周は、秒の目盛り60本（黒）。
- ポモドーロ中の外周は1分1個のバー。真上から時計回りに消えていく。集中25分は塗りつぶしの25個、休憩5分は中を抜いた5個。
- 日付の場所に「あと18分」と出す。
- ライトの外周はA1の4色。真上から時計回りに `#006ebb`（2/5まで）、`#009e41`（3/5まで）、`#d1db00`（4/5まで）、`#dd552f`。
- ダークの外周は、集中が `#6f8dff`、休憩が `#1fae8f`。
- 配色は「自動」「ライト」「ダーク」から選ぶ。最初は「自動」で、7時から18時はライト、それ以外はダーク。
- 終わったら知らせ、次の区間は自動で始めない。

外周と色は [mockup-round4.html](docs/mockup-round4.html) までに決めたものを引き継いだ。第4回にあったClaude、CO2、CPU、メモリの欄は、このページでは使わない。

## 作るときの注意

- **コードを写さない。** elf-monitorにはライセンスの記載がない。通信の仕様は [monitor-usb.md](docs/monitor-usb.md) から自分で書く。
- **隠れたタブは遅くなる。** タイマーは毎秒1回になり、5分を超えると毎分1回まで減ることがある。対策の候補は、専用のWorkerから送ること。最初に小さな試作で、10分以上隠しても毎秒更新できるかを確かめる。
- **残り時間は終了時刻から計算する。** 1秒ずつ引くと、遅れたときにずれる。
- **最初の接続にはクリックが必要。** 2回目からは `navigator.usb.getDevices()` で自動でつなげる見込み。
- **使えるのは一度に1つ。** elf-monitorや `submonitor-dashboard` が動いていると、つながらない。
- **最後の画像はモニターに残る。** 「切断」ボタンでは「切断」の画面を送ってから閉じる。「停止」はポモドーロだけを終える（仮）。タブを急に閉じたときは送れないことがある。
- フォントを同梱するなら、再配布できるものを使う。`fonts/` にQuestrialとNoto Sans JP（どちらもSIL OFL）を入れてある。

## 始める順番

1. 時計とポモドーロだけの画面案を作り、選ぶ（済み。A案）
2. クラウドでページを作る。抜き差しのあとに自動でつなぎ直せるようにする（済み）
3. 実機で、自分で書いたコードから画面を映す（済み）
4. タブを10分以上隠しても、毎秒更新できるか確かめる（済み）
5. 公開するか決める。公開するならライセンスを付ける

## 参考

- [elf-monitor](https://github.com/msonrm/elf-monitor)：同じモニターにブラウザから映す先行例
- [Chromeのタイマーの間引き](https://developer.chrome.com/blog/timer-throttling-in-chrome-88)
- [キングジム VBT20](https://www.kingjim.co.jp/sp/visual-bar-timer/vbt20/)：外周の配色と動きの参考
