# 店舗メニュー（管理画面付き・GitHub Pages版）

お店のタブレットで表示するメニューページと、ブラウザからメニューを編集できる管理画面です。
サーバーは使わず、**GitHub Pages（無料）だけで動きます**。

- メニュー: `https://rjkei-a11y.github.io/rj-menu/?store=randj`
- 管理画面: `https://rjkei-a11y.github.io/rj-menu/admin/`

## 仕組み

- メニューの内容はすべて `data/menu.json`、画像は `uploads/` に入っています。
- メニューページ（`index.html`）は `data/menu.json` を読み込んで表示します。
- 管理画面で「保存して公開」を押すと、変更内容と追加した画像がこのリポジトリに直接保存（コミット）されます。
  1〜2分後に GitHub Pages に反映されます。

## 管理画面のログイン（アクセストークン）

管理画面はパスワードの代わりに、GitHub の「アクセストークン」でログインします。
一度入力すると、その端末のブラウザに記憶されます。

### トークンの作り方
1. https://github.com/settings/personal-access-tokens/new を開く
2. **Token name**：`menu-admin` など
3. **Expiration**：有効期限（例：1年。切れたら作り直します）
4. **Repository access**：「Only select repositories」→ `rj-menu` を選ぶ
5. **Permissions** → Repository permissions → **Contents** を「**Read and write**」にする
6. 「Generate token」→ 表示された `github_pat_…` をコピーして管理画面に貼り付け

※ トークンは `rj-menu` の中身だけを書き換えられる権限です。他人に教えないでください。
  紛失・流出した場合は同じページから削除（Revoke）できます。

## 管理画面でできること

- 大分類・小分類タブの追加、名前変更、並び替え、削除、公開／非公開、店舗ごとの非表示
- 画像メニュー：画像の追加（ドラッグ＆ドロップ・複数可、大きい画像は自動縮小）、差し替え、並び替え、非公開、削除、列数・表示幅
- 文字メニュー：品名・補足・税抜価格の編集（税込価格は自動計算）。形式は「一覧」「2段組み」「中央寄せ（複数価格）」
- 店舗設定：店舗の追加、店舗名・サブタイトル・ロゴ・背景画像・税込倍率
- 変更の履歴はすべて GitHub に残るので、元に戻すこともできます

## ファイル構成

```
index.html          メニューページ（?store=店舗スラッグ）
admin/index.html    管理画面
assets/             CSS・JS・背景／ロゴ画像・フォント
data/menu.json      メニューデータ
uploads/            メニュー画像
```

サーバー版（Node.js + 管理画面パスワード方式）は `server-version` ブランチに残してあります。
