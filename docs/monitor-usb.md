# サブモニターへ画像を送る

3COINSのスマホ用サブモニターは、USBでH.264の映像を受け取る。Pythonから PyUSB、libusb-package、PyAV で直接送る。

## P1の結果

> **未実施。** この欄に実機の結果が書かれるまで、p6を始めない。書くこと: PyUSBで開けたか、画像の向きと色、強制終了後の再接続、1枚の変換と送信の時間、下の仕様と違った点。

以下のうち「実機で確認」と書いた項目のほかは、公開されている資料と参照データからわかったこと。

## 機器

| 項目 | 値 |
|---|---|
| USB ID | VID `05ac`、PID `12ad`、製品名 `Elfcast`（実機で確認） |
| インターフェース | Class `FF`、SubClass `2A`、Protocol `FF`（実機で確認） |
| パネル | 240×296。四隅は大きく丸い |
| ドライバー | Windows標準のWinUSB（実機で確認）。機器を開いてよいのは同時に1プログラムだけ |

- バルク転送の入口と出口は、インターフェースの記述子から探す。番号を決め打ちしない。
- `set_configuration()` は呼ばない。
- libusbの場所は `libusb_package.get_libusb1_backend()` でPyUSBに渡す。
- 本体スイッチがOFFだと、USB機器として見えない（実機で確認）。

## パケットの形

資料は [quicktime_video_hack](https://github.com/danielpaulus/quicktime_video_hack/blob/main/doc/technical_documentation.md)（MIT、以下qvh）。qvhは受信側なので、qvhが受け取るものをこちらが送る。

- 数値はリトルエンディアン。先頭の長さ `u32` は、長さ欄自身を含む全バイト数。
- 4文字タグは逆順に並ぶ。`ping` は `gnip` になる。
- 要素: `長さ u32 | タグ 4 | 中身`
- sync: `長さ | sync | clockRef u64 | 種別 4 | 相関ID u64 | 中身`。中身は28バイト目から
- asyn: `長さ | asyn | 宛先 u64 | 種別 4 | 中身`。中身は20バイト目から
- rply: `長さ | rply | 相関ID u64 | 0 u32 | 中身`。全長28のとき、20バイト目からの `u64` が clockRef
- CMTime（24バイト）: `value i64 | timescale u32 | flags u32 | epoch i64`

## 送る順番

| # | 送るもの | 全長 | 中身 | 待つもの |
|---|---|---|---|---|
| 1 | `ping` | 16 | `u32` が2つ、`1, 1` | なし |
| 2 | `sync/cwpa` | 36 | clockRef=1、自分で決めた音声時計ID `u64` | `rply`、続いて `asyn/hpd1` |
| 3 | `sync/cvrp` | 可変 | clockRef=1、映像時計ID `u64` と辞書 | `rply` の clockRef。これを videoRef とする |
| 4 | `asyn/sprp` ×2 | 66と61 | 宛先videoRef。`ObeyEmptyMediaMarkers=true`、`RenderEmptyMedia=false`。`dict` で包まず `keyv` を直接置く | なし |
| 5 | `sync/clok` | 28 | clockRef=videoRef、中身なし | `rply` の clockRef |
| 6 | `sync/time` | 28 | clockRef=手順5の値、中身なし | `rply`。qvhの文書では全長44でCMTime入り |
| 7 | `asyn/tbas` | 28 | 宛先videoRef、時間軸ID `u64` | なし |
| 8 | `asyn/tjmp` | 76 | 宛先videoRef、0が8バイト、CMTime(0, 1) ×2 | なし |
| 9 | `asyn/srat` | 52 | 宛先videoRef、`f32` の1.0 ×2、CMTime(0, 10^9) | なし |
| 10 | `asyn/feed` | 可変 | 宛先videoRef、`sbuf` | `asyn/need` が毎秒約70回届く |

- 自分で決めるIDは任意の値でよい。モニターは返事にそのまま使う。
- 手順2の後、0.3秒待って `hpd1` を受け取る。`hpd1` が示す画面サイズは1728×972で、パネルの大きさとは違う（実機で確認）。無視して240×296を送る。
- `cvrp` の辞書は `PreparedQueueHighWaterLevel`（5/30秒）、`PreparedQueueLowWaterLevel`（3/30秒）、`FormatDescription`（下の `fdsc`）。

### fdsc（映像の形式）

- `mdia` は `vide`、`vdim` は幅 `u32` と高さ `u32`、`codc` は `avc1`、`extn` は番号キーの辞書。
- `extn` の中身: 80=`ITU_R_709_2`、75=`IEC_sRGB`、49={105: avcCのバイト列}、52=`H.264`、71=`ITU_R_709_2`、84=true
- 番号キー（`idxk`）は `u16`。qvhの文書は4バイトと書いているが、qvhのコードと参照データは2バイト。
- 数値（`nmbv`）は型1バイトと値。型3が `u32`、4が `u64`、6が `f64`。qvhの文書にある「型は4バイト」も参照データと合わない。

### sbuf（1枚）

並び順は `opts`、`stia`、`sdat`、`nsmp`、`ssiz`、`fdsc`、`satt`、`sary`。

- `opts`: 表示時刻のCMTime
- `stia`: 1枚の長さ CMTime(1, fps)、表示時刻、無効なCMTime（全部0）
- `sdat`: 4バイト長さ付きNALの並び。この長さだけビッグエンディアン
- `nsmp`: `u32` の1。`ssiz`: `sdat` の中身のバイト数
- `fdsc`: 接続後の最初の1枚に付ける
- `satt`: 28={46:幅, 47:幅}、29=`u32` の0、26と27={46:幅, 47:高さ, 45:0, 44:0}。数は `f64`
- `sary`: 辞書1つ。キーフレームは {4:false}

一部を省いて表示できたという報告もあるが、省かずに全部送る。

## H.264

- PyAVのlibx264。240×296、YUV 4:2:0、BT.709の限定範囲、Bフレームなし、`tune=zerolatency`、`threads=1`。`threads` を既定にすると1枚が複数のスライスに分かれる。
- 毎秒1枚、全部キーフレームにする。1枚入れたらすぐ1枚出る。1枚は約8KB。
- avcC: `01 | SPS[1..3] | FF | E1 | SPS長 u16BE | SPS | 01 | PPS長 u16BE | PPS`
- `sdat` には種類1と5のNALだけを入れる。種類6、7、8、9は除く。
- Highプロファイル、レベル4.0の映像が映った（実機で確認。送信はWebブラウザから）。

## 動かし方

- 受信は別スレッドで読み続ける。転送の区切りとパケットの区切りは一致しないので、先頭の長さで切り出す。
- 表示時刻は、接続時を0とする単調時計の値にする。
- 送信が遅れたら古い画像を捨て、最新の1枚だけを送る。
- 最後に送った画像は、通信を閉じてもモニターに残る。終了の命令はない。USBを抜くと画面は消える（実機で確認）。PCのスリープ中は、モニターが初期画面に戻る（`submonitor-dashboard` で確認）。
- `send` は `watch_power` のスレッドからも呼ばれる。同時に呼ばれても、パケットが混ざらないようにする。

### 再接続

1. 読み書きが失敗したら、受信スレッドを止めて機器を解放する。`send` は例外を外に出さない。
2. その後の `send` で、2秒以上の間隔をあけて機器を探す。
3. 見つかったら開き直し、手順1からやり直す。videoRefは使い回さない。
4. 最初の1枚に `fdsc` を付ける。

ほかのプログラムが使用中で開けないときも、記録を残して同じように再試行する。

### 終了とスリープ

「切断」の画像は `render(..., disconnected=True)` が作り、p7が `send` と `close` を呼ぶ。`sender.py` の役目は2つある。

- `send` が戻った時点で、その画像を送り終えている。
- `watch_power` が、スリープの直前と復帰後に関数を呼ぶ。Windowsの `PowerRegisterSuspendResumeNotification`（`powrprof.dll`）を `ctypes` で使う。スリープ前に使える時間は短いので、待ち時間を入れない。

## わかっていないこと

- 標準のWinUSBのままPyUSBで開けるか
- 強制終了の後、挿し直さずに再接続できるか。パケットの途中で止まると、モニターが残りを待ち続けるおそれがある
- 長時間の安定性
