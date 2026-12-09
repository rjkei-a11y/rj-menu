'use strict';
const path = require('path');
const fs = require('fs');
const Database = require('better-sqlite3');

const DB_PATH = process.env.DB_PATH || path.join(__dirname, 'data', 'menu.db');
fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });
const db = new Database(DB_PATH);
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

function init() {
  db.exec(`
    CREATE TABLE IF NOT EXISTS stores (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      slug TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL DEFAULT '',
      subtitle TEXT NOT NULL DEFAULT '',
      title_image TEXT NOT NULL DEFAULT '',
      bg_image TEXT NOT NULL DEFAULT '',
      tax_rate REAL NOT NULL DEFAULT 1.1,
      sort INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS categories (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      parent_id INTEGER REFERENCES categories(id) ON DELETE CASCADE,
      slug TEXT NOT NULL DEFAULT '',
      name TEXT NOT NULL DEFAULT '',
      heading TEXT NOT NULL DEFAULT '',
      type TEXT NOT NULL DEFAULT 'image',          -- image | text
      text_style TEXT NOT NULL DEFAULT 'list',     -- list | columns | prices
      text_heading TEXT NOT NULL DEFAULT '',
      text_note TEXT NOT NULL DEFAULT '',
      cols INTEGER NOT NULL DEFAULT 3,
      width INTEGER NOT NULL DEFAULT 100,
      sort INTEGER NOT NULL DEFAULT 0,
      visible INTEGER NOT NULL DEFAULT 1,
      hidden_stores TEXT NOT NULL DEFAULT '[]'
    );
    CREATE TABLE IF NOT EXISTS items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      category_id INTEGER NOT NULL REFERENCES categories(id) ON DELETE CASCADE,
      image TEXT NOT NULL DEFAULT '',
      name TEXT NOT NULL DEFAULT '',
      note TEXT NOT NULL DEFAULT '',
      prices TEXT NOT NULL DEFAULT '[]',
      stores TEXT NOT NULL DEFAULT '[]',
      visible INTEGER NOT NULL DEFAULT 1,
      sort INTEGER NOT NULL DEFAULT 0
    );
  `);

  const empty = db.prepare('SELECT COUNT(*) AS n FROM stores').get().n === 0;
  const seedPath = path.join(__dirname, 'data', 'seed.json');
  if (empty && fs.existsSync(seedPath)) {
    copySeedImages();
    seed(JSON.parse(fs.readFileSync(seedPath, 'utf8')));
  }
}

// 初期画像（リポジトリ同梱の uploads/）を UPLOAD_DIR に複製（ディスクを別に用意する場合）
function copySeedImages() {
  const src = path.join(__dirname, 'uploads');
  const dest = process.env.UPLOAD_DIR;
  if (!dest || path.resolve(dest) === path.resolve(src) || !fs.existsSync(src)) return;
  fs.mkdirSync(dest, { recursive: true });
  for (const f of fs.readdirSync(src)) {
    if (!fs.existsSync(path.join(dest, f))) fs.copyFileSync(path.join(src, f), path.join(dest, f));
  }
}

function seed(data) {
  const insStore = db.prepare('INSERT INTO stores (slug,name,subtitle,title_image,bg_image,tax_rate,sort) VALUES (?,?,?,?,?,?,?)');
  const insCat = db.prepare(`INSERT INTO categories (parent_id,slug,name,heading,type,text_style,text_heading,text_note,cols,width,sort,hidden_stores)
    VALUES (@parent_id,@slug,@name,@heading,@type,@text_style,@text_heading,@text_note,@cols,@width,@sort,@hidden_stores)`);
  const insItem = db.prepare('INSERT INTO items (category_id,image,name,note,prices,sort) VALUES (?,?,?,?,?,?)');
  db.transaction(() => {
    data.stores.forEach((s, i) => insStore.run(s.slug, s.name, s.subtitle, s.title_image, s.bg_image, s.tax_rate, i + 1));
    data.categories.forEach((p, pi) => {
      const pid = insCat.run({
        parent_id: null, slug: p.slug, name: p.name, heading: '', type: 'image', text_style: 'list', text_heading: '', text_note: '',
        cols: 3, width: 100, sort: pi + 1, hidden_stores: JSON.stringify(p.hidden_stores || []),
      }).lastInsertRowid;
      p.children.forEach((c, ci) => {
        const cid = insCat.run({
          parent_id: pid, slug: c.slug, name: c.name, heading: c.heading || c.slug, type: c.type, text_style: c.text_style || 'list',
          text_heading: c.text_heading || '', text_note: c.text_note || '', cols: c.cols, width: c.width, sort: ci + 1, hidden_stores: '[]',
        }).lastInsertRowid;
        c.items.forEach((it, ii) => insItem.run(cid, it.image ? '/uploads/' + it.image : '', it.name || '', it.note || '', JSON.stringify(it.prices || []), ii + 1));
      });
    });
  })();
  console.log('[seed] 初期メニューデータを投入しました');
}

module.exports = { db, init };
