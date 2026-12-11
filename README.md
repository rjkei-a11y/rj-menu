# 店舗サイト（スタッフ一覧・料金システム・ドリンクメニュー／管理画面付き）

お店のタブレットで表示するサイトと、ブラウザから内容を編集できる管理画面です。
サーバーは使わず、**GitHub Pages（無料）だけで動きます**。

| ページ | URL |
|---|---|
| トップ | `https://rjkei-a11y.github.io/rj-menu/` |
| 料金システム | `…/rj-menu/system/` |
| スタッフ一覧 | `…/rj-menu/staff/` |
| スタッフ詳細 | `…/rj-menu/staff/profile.html?id=スタッフID` |
| ドリンク・フードメニュー | `…/rj-menu/menu/?store=randj` |
| 管理画面 | `…/rj-menu/admin/` |

## 仕組み

- 内容はすべて `data/` の JSON ファイルに入っています。
  - `data/site.json`：トップ設定・料金システム・スタッフ
  - `data/menu.json`：ドリンク・フードメニュー
- 画像は `uploads/`（スタッフ写真は `uploads/staff/`）に入っています。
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

**スタッフ**
- 追加・削除・並び替え（一覧ページの表示順）・一時的な非公開
- 名前、英字表記、役職、誕生日、年齢（空欄なら誕生日から自動計算）、身長、血液型、出身地、趣味・特技、メッセージ
- 一覧用の写真、詳細ページのスライド写真（複数・並び替え可）、Instagram QRコード画像

**料金システム**
- 「見出し（例：営業時間）」と「内容（改行可）」の行を追加・編集・並び替え・削除
- 表の上に表示する文章

**ドリンク・フード**
- タブ（大分類・小分類）の追加・並び替え・削除・非公開
- 画像メニュー（ドラッグ＆ドロップで追加）、文字メニュー（税抜価格を入れると税込価格を自動計算）

**トップ設定**
- 店名、トップのボタン名（空欄でボタン非表示）、ロゴ・背景・代替画像

**メニュー店舗設定**
- ドリンクメニューの店舗名・税込倍率（現在 1.507 ＝ サービス料37%＋消費税10%）・ロゴ・背景

変更の履歴はすべて GitHub に残るので、元に戻すこともできます。
大きな写真は保存時に自動で縮小されます。

## ファイル構成

```
index.html            トップ
system/index.html     料金システム
staff/index.html      スタッフ一覧
staff/profile.html    スタッフ詳細
menu/index.html       ドリンク・フードメニュー
admin/index.html      管理画面
assets/               CSS・JS・ロゴ・背景・フォント
data/                 サイトの内容（JSON）
uploads/              画像
```

サーバー版（Node.js、ドリンクメニューのみ）は `server-version` ブランチに残してあります。
