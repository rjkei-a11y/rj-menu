# rj-menu 作業ルール

R&J（RAIN GROUP）の店舗サイト（トップ・料金システム・スタッフ一覧・スタッフ詳細・ドリンク／フードメニュー）と管理画面。GitHub Pages で公開している。詳しい仕組みは README.md。

## 進め方（オーナーとの約束）

- **やりとりは日本語で行う。**
- **仕様を変えるときは、作業に入る前に「こう変えます」と一言確認する。** 対象は表示、動き方、画面の流れ、卓管理アプリとの連動の扱いなど。誤字や崩れの修正など、仕様が変わらないものは確認なしで進めてよい。
- **元サイトに合わせて更新する依頼のとき：**
  - 元サイトは次の2つ。
    - ドリンク・フード：https://www.rain-group.jp/menu/randj/ と https://www.rain-group.jp/menu/menu/?store=randj
    - スタッフ・料金：https://mens-collection.jp/rain-group/randj/
  - 手順
    1. 元サイトを読み、こちらとの差分を一覧にして見せる。
    2. 確認をもらってから反映する。
    3. 管理画面で独自に変えた箇所を上書きしてよいかも、その一覧の段階で確認する。
  - **スタッフ一覧を対象に含めるかは毎回確認する。** 将来、スタッフ一覧は外注せず自分たちで管理するようになる可能性がある。
  - スタッフを元サイトに合わせる場合も、こちらにしかない設定は残す。
    - `table_name`（卓管理アプリでの名前）
    - `photo_history`（写真の変更履歴。写真指名の分析に使う）。元サイトに合わせて写真を変えた場合は、変更日時を `photo_history` に追記する
    - 売上順の並び替え設定
    - 卓管理アプリとの連動設定
  - 料金システム・トップ設定・デザイン（`data/site.json` の shop / system）は、指示がない限り触らない。

## 技術メモ

- `data/site.json` と `data/menu.json` は管理画面からも直接コミットされる。
  - push の前に必ず `git fetch` と `git rebase origin/main` をする。
  - JSON は `indent=1`、`ensure_ascii=False` で書く（差分を小さく保つため）。
- 管理画面は、開いた時点の data ファイルの版を覚えておき、保存の直前に他で更新されていたら保存を止める（古い画面からの上書き防止。2026-12-14 に古い画面からの保存でインペリアルタブや写真の変更履歴が消えたため）。
- 管理画面が `usedImages()` に含めない画像は公開時に送られない。新しい画像の項目を足したら `usedImages()` にも足す。
- 卓管理アプリ（rjkei-a11y/rj-table）とは Firebase RTDB 経由で連動している。
  - 使っているデータ：`staff`、`staffDayStatus`、`staffShiftStart`、`publicReadyTime`、`staffShiftOverride`。
  - 出勤の60分前までは写真を少し暗くする（初回60分制のため）。
  - 半休は時間を出さない。
  - 出勤時間未定（`staffShiftOverride` の `undetermined`）は時間を出さず、出勤済みになるまで写真を少し暗くする。シートの時間で代わりに表示しない。
  - 同伴は出勤時間として表示する。
  - rj-table 側を変えるときは、その repo の CLAUDE.md に従い、オーナーの許可を得てから main に push する。
- デザインは `assets/themes/{key}.css`、`{key}.jpg`、`themes.json`。ドリンクメニュー用のルールは `body[data-page="menu"]` の下に書く。
- 見た目の変更は、Playwright でスマホ幅・タブレット（横）の両方を確認してから公開する。
- CSS・JS を変えたら、各 HTML の `?v=日付` を新しくする（スマホのブラウザが古いファイルを最大10分ほど使い続けるため）。
- コミットは `-c user.name=rjkei-a11y -c user.email=rjkei-a11y@users.noreply.github.com` で行う。
