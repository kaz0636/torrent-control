# CLAUDE.md — 自分用フォークの作業メモ

Firefoxアドオン「Torrent Control」の自分用フォーク。本家は mika-si/torrent-control。
**本家への Issue / PR は作らない。** 会話は日本語で。

## ブランチ
- `master` … 本家と同じ状態に保つ（直接コミットしない）
- `fix-fetch-fallback` … 自分用の修正はすべてここ。作業の基準ブランチ

## 入っている修正
1. `src/content-script.js` / `src/index.js`
   本家 0.2.52（コミット cbc2ddb「fix: fetch in page context」）以降、.torrent をページ内の
   `content.fetch` で取得するため CORS に縛られ、別ドメインの .torrent（例: ehtracker.org）が取れない。
   さらに失敗時に `fetchTorrent()` のコールバック内で例外が出て Promise が解決せず、通知も出なかった。
   → ページ内 fetch が失敗したら拡張側 fetch（credentials: 'include'）にフォールバック。
     失敗時は `{error}` を返し、無応答・runtime.lastError も reject する。
2. `src/lib/rutorrent.js`
   ruTorrent の `$enableCSRFCheck` 対策。拡張が出すリクエスト（tabId -1）だけ
   Origin / Referer を ruTorrent 自身のものに書き換える。
3. 登録の高速化（`src/content-script.js` / `src/index.js`）
   - .torrent がページと別オリジンなら、ページ内 fetch（CORS で必ず失敗し1往復ムダ）を飛ばして最初から拡張側 fetch。
   - クライアントへのログインを .torrent の取得と並行して行う。
   - ruTorrent（HTTP Auth）は拡張が出すリクエストに最初から `Authorization: Basic` を付け、401→再送の往復をなくす。
     ブラウザが既に Authorization を付けていれば触らない。401 が来た場合は従来どおり onAuthRequired で対応。
   - `fetchTorrent()` のコールバック全体を try/catch し、想定外の応答でも必ず reject して通知を出す
     （別チャットの通知修正 `claude/eloquent-bohr-gx690t` のうち、未導入だった部分を移植）。
4. `src/manifest.json`
   独自ID `torrent-control-csrf-fix@local`、`data_collection_permissions: { required: ["none"] }`、
   バージョンは本家番号＋4桁目（例 0.2.52.2）。
   ※ 0.2.53 は誤って本家ベースのまま AMO に上げてしまい使用済み（修正1〜3が抜けた版）。
     そのため次は 0.2.53.1。本家が 0.2.53 以下のうちは「0.2.53.x」で上げていく。
5. `src/index.js` 連続登録時の通知まとめ
   1.5秒以内に続いた通知を1つにまとめる（タイトルに件数、❌ のエラーを先頭に）。
   `notification()` は溜めるだけで、実際の表示は `flushNotifications()`。

6. `src/lib/rutorrent.js` / `src/util.js` / `src/content-script.js` 長いファイル名で「Failed to add torrent. Failed」（0.2.53.2）
   ruTorrent はアップロードされた .torrent をサイトから来たファイル名のまま保存するため、
   E-Hentai などの長い日本語タイトル（255バイト超）だと保存に失敗し、素の "Failed" が返る（addurl では起きない）。
   → `safeTorrentFilename()` で `/` `\` 制御文字を `_` にし、UTF-8 で200バイト以内に切り詰める。
     それでも "Failed" ならファイル名 `temp.torrent` で1回だけ再送。filename= の %XX はデコードする。

**作業ブランチを切るときは必ず `fix-fetch-fallback` を基準にする**（master 基準だと修正1〜3が消える）。

## 配布（AMO）
- AMO に「自分で配布（unlisted）」で登録済み。署名は AMO の Web 画面でユーザーが手動で行う。
- **同じバージョン番号は再アップロード不可**。xpi を作り直すたびに manifest の version を上げる。
- strict_min_version 68 による data_collection_permissions の警告2件は無視してよい（エラーではない）。
- xpi の作り方: `cd src && zip -r ../torrent-control-fix-<version>.xpi .`
- ソースコード提出は不要（ビルド・難読化なし）。

## 本家の更新を取り込む手順
1. ユーザーに GitHub で「Sync fork」して master を最新にしてもらう（または upstream を fetch）
2. `fix-fetch-fallback` を最新 master に rebase（自分のコミットだけを載せ直す）
3. 本家側でフォールバック不具合が直っていれば、該当コミットを外すか、フォーク不要と報告する
4. `npm ci && npm test` が全件通ることを確認
5. manifest の version を「本家番号.1」などに上げて xpi を作成し、ユーザーに渡す

## 利用環境
- ruTorrent 5.3.23 / rTorrent 0.16.28（seedbox、HTTP Basic 認証）
- Torrent Control の認証設定は「HTTP Auth」
