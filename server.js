'use strict';
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const express = require('express');
const multer = require('multer');
const cookieSession = require('cookie-session');
const { db, init } = require('./db');

const PORT = process.env.PORT || 3000;
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'admin';
const SESSION_SECRET = process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex');
const UPLOAD_DIR = process.env.UPLOAD_DIR || path.join(__dirname, 'uploads');

if (!process.env.ADMIN_PASSWORD) {
  console.warn('[warn] ADMIN_PASSWORD 未設定のため初期パスワード "admin" で起動しています。本番では必ず設定してください。');
}

init();
fs.mkdirSync(UPLOAD_DIR, { recursive: true });

const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '1mb' }));
app.use(cookieSession({ name: 'menu_admin', secret: SESSION_SECRET, httpOnly: true, sameSite: 'lax', maxAge: 1000 * 60 * 60 * 12 }));

// ---------- 静的ファイル ----------
app.use('/uploads', express.static(UPLOAD_DIR, { maxAge: '7d' }));
app.use(express.static(path.join(__dirname, 'public'), { extensions: ['html'] }));
app.get(['/menu', '/menu/menu'], (req, res, next) => {
  if (req.path.endsWith('/')) return next();
  const q = req.url.includes('?') ? req.url.slice(req.url.indexOf('?')) : '';
  res.redirect(301, '/menu/menu/' + q);
});
app.get('/menu/menu/', (req, res) => res.sendFile(path.join(__dirname, 'public', 'menu.html')));
app.get('/', (req, res) => {
  const first = db.prepare('SELECT slug FROM stores ORDER BY sort, id LIMIT 1').get();
  res.redirect('/menu/menu/' + (first ? '?store=' + encodeURIComponent(first.slug) : ''));
});

// ---------- 公開API ----------
const parseItem = (i) => ({ ...i, prices: JSON.parse(i.prices || '[]'), stores: JSON.parse(i.stores || '[]') });

function buildMenu(store, { includeHidden = false } = {}) {
  const cats = db.prepare('SELECT * FROM categories ORDER BY sort, id').all();
  const items = db.prepare('SELECT * FROM items ORDER BY sort, id').all().map(parseItem);
  const visibleFor = (row) => {
    if (includeHidden) return true;
    if (!row.visible) return false;
    const hidden = JSON.parse(row.hidden_stores || '[]');
    return !(store && hidden.includes(store.slug));
  };
  const itemVisible = (i) => includeHidden || (i.visible && (!i.stores.length || (store && i.stores.includes(store.slug))));
  const toCat = (c) => ({ ...c, hidden_stores: JSON.parse(c.hidden_stores || '[]') });
  return cats
    .filter((c) => c.parent_id == null && visibleFor(c))
    .map((p) => ({
      ...toCat(p),
      children: cats
        .filter((c) => c.parent_id === p.id && visibleFor(c))
        .map((c) => ({ ...toCat(c), items: items.filter((i) => i.category_id === c.id && itemVisible(i)) })),
    }));
}

app.get('/api/menu', (req, res) => {
  const slug = String(req.query.store || '');
  let store = slug ? db.prepare('SELECT * FROM stores WHERE slug = ?').get(slug) : null;
  if (!store) store = db.prepare('SELECT * FROM stores ORDER BY sort, id LIMIT 1').get() || null;
  res.set('Cache-Control', 'no-store');
  res.json({ store, categories: buildMenu(store) });
});

// ---------- 認証 ----------
function safeEqual(a, b) {
  const ha = crypto.createHash('sha256').update(String(a)).digest();
  const hb = crypto.createHash('sha256').update(String(b)).digest();
  return crypto.timingSafeEqual(ha, hb);
}
app.post('/api/admin/login', (req, res) => {
  if (safeEqual(req.body?.password || '', ADMIN_PASSWORD)) {
    req.session.admin = true;
    return res.json({ ok: true });
  }
  res.status(401).json({ error: 'パスワードが違います' });
});
app.post('/api/admin/logout', (req, res) => { req.session = null; res.json({ ok: true }); });
app.get('/api/admin/me', (req, res) => res.json({ admin: !!req.session?.admin }));

const admin = express.Router();
admin.use((req, res, next) => (req.session?.admin ? next() : res.status(401).json({ error: 'ログインが必要です' })));
app.use('/api/admin', admin);

// ---------- 画像アップロード ----------
const upload = multer({
  storage: multer.diskStorage({
    destination: UPLOAD_DIR,
    filename: (req, file, cb) => {
      const ext = (path.extname(file.originalname) || '').toLowerCase().replace(/[^.a-z0-9]/g, '');
      cb(null, `${Date.now()}-${crypto.randomBytes(4).toString('hex')}${ext}`);
    },
  }),
  limits: { fileSize: 15 * 1024 * 1024 },
  fileFilter: (req, file, cb) => cb(null, /^image\/(png|jpe?g|gif|webp)$/.test(file.mimetype)),
});
admin.post('/upload', upload.single('file'), (req, res) => {
  if (!req.file) return res.status(400).json({ error: '画像ファイル(png/jpg/gif/webp)を選択してください' });
  res.json({ filename: req.file.filename, url: '/uploads/' + req.file.filename });
});

// ---------- 店舗 ----------
const STORE_FIELDS = ['slug', 'name', 'subtitle', 'title_image', 'bg_image', 'tax_rate', 'sort'];
admin.get('/stores', (req, res) => res.json(db.prepare('SELECT * FROM stores ORDER BY sort, id').all()));
admin.post('/stores', (req, res) => {
  const b = pick(req.body, STORE_FIELDS);
  if (!b.slug || !/^[a-z0-9_-]+$/.test(b.slug)) return res.status(400).json({ error: 'スラッグは半角英数字・_・- で入力してください' });
  try {
    const r = db.prepare(`INSERT INTO stores (slug,name,subtitle,title_image,bg_image,tax_rate,sort) VALUES (@slug,@name,@subtitle,@title_image,@bg_image,@tax_rate,@sort)`)
      .run({ name: '', subtitle: '', title_image: '', bg_image: '', tax_rate: 1.1, sort: 0, ...b });
    res.json(db.prepare('SELECT * FROM stores WHERE id=?').get(r.lastInsertRowid));
  } catch (e) { res.status(400).json({ error: 'そのスラッグは既に使われています' }); }
});
admin.put('/stores/:id', (req, res) => {
  const b = pick(req.body, STORE_FIELDS);
  if (b.slug !== undefined && !/^[a-z0-9_-]+$/.test(b.slug)) return res.status(400).json({ error: 'スラッグは半角英数字・_・- で入力してください' });
  try { update('stores', req.params.id, b); } catch (e) { return res.status(400).json({ error: 'そのスラッグは既に使われています' }); }
  res.json(db.prepare('SELECT * FROM stores WHERE id=?').get(req.params.id));
});
admin.delete('/stores/:id', (req, res) => { db.prepare('DELETE FROM stores WHERE id=?').run(req.params.id); res.json({ ok: true }); });

// ---------- カテゴリ ----------
const CAT_FIELDS = ['parent_id', 'slug', 'name', 'heading', 'type', 'text_style', 'text_heading', 'text_note', 'cols', 'width', 'sort', 'visible', 'hidden_stores'];
admin.get('/menu', (req, res) => res.json({ categories: buildMenu(null, { includeHidden: true }) }));
admin.post('/categories', (req, res) => {
  const b = normCat(pick(req.body, CAT_FIELDS));
  const maxSort = db.prepare('SELECT COALESCE(MAX(sort),0)+1 AS s FROM categories WHERE parent_id IS ?').get(b.parent_id ?? null).s;
  const r = db.prepare(`INSERT INTO categories (parent_id,slug,name,heading,type,text_style,text_heading,text_note,cols,width,sort,visible,hidden_stores)
    VALUES (@parent_id,@slug,@name,@heading,@type,@text_style,@text_heading,@text_note,@cols,@width,@sort,@visible,@hidden_stores)`).run({
    parent_id: null, slug: '', name: '新しいカテゴリ', heading: '', type: 'image', text_style: 'list', text_heading: '', text_note: '',
    cols: 3, width: 100, visible: 1, hidden_stores: '[]', ...b, sort: maxSort,
  });
  res.json({ id: r.lastInsertRowid });
});
admin.put('/categories/:id', (req, res) => { update('categories', req.params.id, normCat(pick(req.body, CAT_FIELDS))); res.json({ ok: true }); });
admin.delete('/categories/:id', (req, res) => {
  const tx = db.transaction((id) => {
    const ids = [Number(id), ...db.prepare('SELECT id FROM categories WHERE parent_id=?').all(id).map((r) => r.id)];
    for (const cid of ids) db.prepare('DELETE FROM items WHERE category_id=?').run(cid);
    for (const cid of ids) db.prepare('DELETE FROM categories WHERE id=?').run(cid);
  });
  tx(req.params.id);
  res.json({ ok: true });
});
admin.post('/categories/reorder', (req, res) => { reorder('categories', req.body?.ids); res.json({ ok: true }); });

// ---------- 商品 ----------
const ITEM_FIELDS = ['category_id', 'image', 'name', 'note', 'prices', 'stores', 'visible', 'sort'];
admin.post('/items', (req, res) => {
  const b = normItem(pick(req.body, ITEM_FIELDS));
  if (!b.category_id) return res.status(400).json({ error: 'category_id が必要です' });
  const maxSort = db.prepare('SELECT COALESCE(MAX(sort),0)+1 AS s FROM items WHERE category_id=?').get(b.category_id).s;
  const r = db.prepare(`INSERT INTO items (category_id,image,name,note,prices,stores,visible,sort) VALUES (@category_id,@image,@name,@note,@prices,@stores,@visible,@sort)`)
    .run({ image: '', name: '', note: '', prices: '[]', stores: '[]', visible: 1, ...b, sort: maxSort });
  res.json(parseItem(db.prepare('SELECT * FROM items WHERE id=?').get(r.lastInsertRowid)));
});
admin.put('/items/:id', (req, res) => { update('items', req.params.id, normItem(pick(req.body, ITEM_FIELDS))); res.json({ ok: true }); });
admin.delete('/items/:id', (req, res) => { db.prepare('DELETE FROM items WHERE id=?').run(req.params.id); res.json({ ok: true }); });
admin.post('/items/reorder', (req, res) => { reorder('items', req.body?.ids); res.json({ ok: true }); });

// ---------- バックアップ ----------
admin.get('/export', (req, res) => {
  res.set('Content-Disposition', `attachment; filename="menu-backup-${new Date().toISOString().slice(0, 10)}.json"`);
  res.json({
    stores: db.prepare('SELECT * FROM stores').all(),
    categories: db.prepare('SELECT * FROM categories').all(),
    items: db.prepare('SELECT * FROM items').all(),
  });
});

// ---------- helpers ----------
function pick(obj, keys) {
  const out = {};
  for (const k of keys) if (obj && obj[k] !== undefined) out[k] = obj[k];
  return out;
}
function normCat(b) {
  if (b.hidden_stores !== undefined) b.hidden_stores = JSON.stringify(Array.isArray(b.hidden_stores) ? b.hidden_stores : []);
  if (b.visible !== undefined) b.visible = b.visible ? 1 : 0;
  for (const k of ['cols', 'width']) if (b[k] !== undefined) b[k] = Math.max(1, Number(b[k]) || 1);
  return b;
}
function normItem(b) {
  if (b.prices !== undefined) b.prices = JSON.stringify((Array.isArray(b.prices) ? b.prices : []).map(Number).filter((n) => Number.isFinite(n)));
  if (b.stores !== undefined) b.stores = JSON.stringify(Array.isArray(b.stores) ? b.stores : []);
  if (b.visible !== undefined) b.visible = b.visible ? 1 : 0;
  return b;
}
function update(table, id, fields) {
  const keys = Object.keys(fields);
  if (!keys.length) return;
  db.prepare(`UPDATE ${table} SET ${keys.map((k) => `${k}=@${k}`).join(',')} WHERE id=@__id`).run({ ...fields, __id: id });
}
function reorder(table, ids) {
  if (!Array.isArray(ids)) return;
  const st = db.prepare(`UPDATE ${table} SET sort=? WHERE id=?`);
  db.transaction(() => ids.forEach((id, i) => st.run(i + 1, id)))();
}

app.listen(PORT, () => console.log(`Menu app: http://localhost:${PORT}/  (管理画面: /admin)`));
