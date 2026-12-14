(function () {
  'use strict';

  // ===== 設定 =====
  const REPO = 'rjkei-a11y/rj-menu'; // 保存先リポジトリ
  const BRANCH = 'main';
  const DATA_PATH = 'data/menu.json'; // ドリンク・フードメニュー
  const SITE_PATH = 'data/site.json'; // トップ・料金システム・スタッフ
  const MAX_IMAGE_SIDE = 1800; // これより大きい画像は縮小して保存

  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const yen = (n) => '¥' + Number(n).toLocaleString('ja-JP');

  const state = {
    data: null,        // menu.json の中身
    site: null,        // site.json の中身
    staffSel: null,    // 選択中スタッフID
    selected: null,    // 選択中カテゴリID
    pending: new Map(),// 未保存の画像: path -> { base64, url }
    baseSha: {},       // 読み込んだ時点の data ファイルの版: path -> blob sha
    dirty: false,
  };

  // ---------- GitHub API ----------
  const token = () => localStorage.getItem('menu_gh_token') || '';
  async function gh(method, path, body) {
    const res = await fetch('https://api.github.com/repos/' + REPO + path, {
      method,
      headers: { Authorization: 'Bearer ' + token(), Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    const data = await res.json().catch(() => ({}));
    if (res.status === 401) throw new Error('トークンが無効です。発行し直してください。');
    if (res.status === 403 || res.status === 404) throw new Error('このトークンには ' + REPO + ' への書き込み権限がありません。');
    if (!res.ok) throw new Error('GitHubエラー: ' + (data.message || res.status));
    return data;
  }
  const b64utf8 = (str) => btoa(unescape(encodeURIComponent(str)));
  const utf8b64 = (b64) => decodeURIComponent(escape(atob(b64.replace(/\n/g, ''))));

  async function loadJson(path) {
    const f = await gh('GET', `/contents/${path}?ref=${BRANCH}&t=${Date.now()}`);
    state.baseSha[path] = f.sha; // 読み込んだ時点の版（保存前に、他で更新されていないかの確認に使う）
    return JSON.parse(utf8b64(f.content));
  }

  // 画面を開いたあとに、別の画面・別の人・Claude がデータを更新していないか確かめる。
  // 古い画面のまま保存すると、その更新を消してしまうため（2026-12-14 に実際に起きた）
  class StaleError extends Error {}
  async function assertNotStale(commitSha) {
    for (const path of [DATA_PATH, SITE_PATH]) {
      const f = await gh('GET', `/contents/${path}?ref=${commitSha}`);
      if (f.sha !== state.baseSha[path]) {
        throw new StaleError('この画面を開いたあとに、別の画面からサイトが更新されています。このまま保存するとその更新を消してしまうため、保存を止めました。');
      }
    }
  }

  // ---------- 写真の変更履歴 ----------
  // 読み込んだ時点（＝前回公開した状態）の写真を覚えておき、「保存して公開」の時に差があれば履歴に残す。
  // 写真指名の増減を写真の変更前後で比べる分析に使う（スタッフごとの photo_history）
  const photoKey = (s) => String(s.id);
  function photoSnapshot() {
    const m = new Map();
    for (const s of state.site.staff) m.set(photoKey(s), { thumb: s.thumb || '', photos: (s.photos || []).slice() });
    return m;
  }
  function jstStamp() {
    const d = new Date(Date.now() + 9 * 3600000);
    return d.toISOString().slice(0, 19) + '+09:00';
  }
  function stampPhotoHistory() {
    const base = state.photoBase || new Map();
    const at = jstStamp();
    const added = [];
    for (const s of state.site.staff) {
      const b = base.get(photoKey(s));
      const now = { thumb: s.thumb || '', photos: s.photos || [] };
      const entries = [];
      if (!b) {
        if (now.thumb || now.photos.length) entries.push({ at, kind: 'new', to: now.thumb || now.photos[0] || '' });
      } else {
        if (b.thumb !== now.thumb) entries.push({ at, kind: 'thumb', from: b.thumb, to: now.thumb });
        if (b.photos.join('\n') !== now.photos.join('\n')) entries.push({ at, kind: 'photos', from: b.photos.slice(), to: now.photos.slice() });
      }
      if (!entries.length) continue;
      s.photo_history = (s.photo_history || []).concat(entries);
      added.push([s, entries.length]);
    }
    return added;
  }
  function unstampPhotoHistory(added) {
    for (const [s, n] of added) s.photo_history.splice(s.photo_history.length - n, n);
  }

  async function publish() {
    const added = stampPhotoHistory();
    try {
      await publishFiles();
    } catch (e) {
      unstampPhotoHistory(added); // 保存に失敗したら記録も取り消す（やり直した時に二重にならないように）
      throw e;
    }
    state.photoBase = photoSnapshot();
  }

  async function publishFiles() {
    const ref = await gh('GET', `/git/ref/heads/${BRANCH}`);
    await assertNotStale(ref.object.sha);
    const head = await gh('GET', `/git/commits/${ref.object.sha}`);
    const tree = [];
    const newSha = {};
    for (const [path, p] of state.pending) {
      if (!usedImages().has(path)) continue; // 追加後に削除された画像は送らない
      const blob = await gh('POST', '/git/blobs', { content: p.base64, encoding: 'base64' });
      tree.push({ path, mode: '100644', type: 'blob', sha: blob.sha });
    }
    for (const [path, obj] of [[DATA_PATH, state.data], [SITE_PATH, state.site]]) {
      const json = JSON.stringify(obj, null, 1) + '\n';
      const blob = await gh('POST', '/git/blobs', { content: b64utf8(json), encoding: 'base64' });
      tree.push({ path, mode: '100644', type: 'blob', sha: blob.sha });
      newSha[path] = blob.sha;
    }
    const newTree = await gh('POST', '/git/trees', { base_tree: head.tree.sha, tree });
    const commit = await gh('POST', '/git/commits', { message: 'サイトを更新（管理画面）', tree: newTree.sha, parents: [ref.object.sha] });
    await gh('PATCH', `/git/refs/heads/${BRANCH}`, { sha: commit.sha });
    Object.assign(state.baseSha, newSha); // 続けて保存するときは、今保存した版が基準
  }

  function usedImages() {
    const s = new Set();
    for (const st of state.data.stores) { s.add(st.title_image); s.add(st.bg_image); (st.top_slides || []).forEach((x) => s.add(x)); }
    for (const p of state.data.categories) for (const c of p.children) for (const i of c.items) if (i.image) s.add(i.image);
    const sh = state.site.shop;
    [sh.header_logo, sh.center_logo, sh.bg_image, sh.default_photo].forEach((x) => s.add(x));
    for (const st of state.site.staff) { s.add(st.thumb); s.add(st.instagram_qr); st.photos.forEach((x) => s.add(x)); }
    return s;
  }

  // ---------- 共通UI ----------
  let toastTimer;
  function toast(msg, isErr, ms) {
    const t = $('#toast');
    t.textContent = msg;
    t.className = 'toast' + (isErr ? ' is-err' : '');
    t.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => (t.hidden = true), ms || (isErr ? 5000 : 1600));
  }
  const run = (fn) => async (...a) => { try { await fn(...a); } catch (e) { console.error(e); toast(e.message, true); } };

  function markDirty() {
    state.dirty = true;
    $('#dirty').hidden = false;
    $('#publish').disabled = false;
  }
  window.addEventListener('beforeunload', (e) => { if (state.dirty) { e.preventDefault(); e.returnValue = ''; } });

  const imgSrc = (path) => (state.pending.get(path)?.url) || (path ? '../' + path : '');

  // 画像を読み込み（大きければ縮小）→ 保存待ちに登録してパスを返す
  async function addImage(file) {
    if (!/^image\/(png|jpe?g|gif|webp)$/.test(file.type)) throw new Error('画像ファイル(png/jpg/gif/webp)を選択してください');
    let blob = file;
    let ext = (file.name.match(/\.[a-z0-9]+$/i)?.[0] || '.jpg').toLowerCase();
    if (file.type !== 'image/gif') {
      const bmp = await createImageBitmap(file);
      const scale = Math.min(1, MAX_IMAGE_SIDE / Math.max(bmp.width, bmp.height));
      if (scale < 1) {
        const cv = document.createElement('canvas');
        cv.width = Math.round(bmp.width * scale);
        cv.height = Math.round(bmp.height * scale);
        cv.getContext('2d').drawImage(bmp, 0, 0, cv.width, cv.height);
        const type = file.type === 'image/png' ? 'image/png' : 'image/jpeg';
        blob = await new Promise((r) => cv.toBlob(r, type, 0.9));
        ext = type === 'image/png' ? '.png' : '.jpg';
      }
    }
    const base64 = await new Promise((resolve, reject) => {
      const fr = new FileReader();
      fr.onload = () => resolve(String(fr.result).split(',')[1]);
      fr.onerror = reject;
      fr.readAsDataURL(blob);
    });
    const path = `uploads/${Date.now()}-${Math.random().toString(36).slice(2, 8)}${ext}`;
    state.pending.set(path, { base64, url: URL.createObjectURL(blob) });
    return path;
  }

  function pickFile(multiple) {
    return new Promise((resolve) => {
      const inp = document.createElement('input');
      inp.type = 'file';
      inp.accept = 'image/*';
      inp.multiple = !!multiple;
      inp.onchange = () => resolve(Array.from(inp.files));
      inp.click();
    });
  }

  const nextId = () => {
    let max = 0;
    for (const p of state.data.categories) {
      max = Math.max(max, p.id);
      for (const c of p.children) { max = Math.max(max, c.id); for (const i of c.items) max = Math.max(max, i.id); }
    }
    return max + 1;
  };
  const move = (arr, i, d) => { const j = i + d; if (j < 0 || j >= arr.length) return; [arr[i], arr[j]] = [arr[j], arr[i]]; };

  // ---------- ログイン ----------
  $('#repo-name').textContent = REPO;
  function showLogin(msg) { $('#app').hidden = true; $('#login').hidden = false; $('#login-err').textContent = msg || ''; }
  $('#login-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    localStorage.setItem('menu_gh_token', e.target.token.value.trim());
    start();
  });
  $('#logout').addEventListener('click', () => {
    if (state.dirty && !confirm('保存していない変更は失われます。ログアウトしますか？')) return;
    state.dirty = false;
    localStorage.removeItem('menu_gh_token');
    location.reload();
  });

  async function start() {
    if (!token()) return showLogin();
    try {
      $('#login-err').textContent = '読み込み中…';
      [state.data, state.site] = await Promise.all([loadJson(DATA_PATH), loadJson(SITE_PATH)]);
      state.photoBase = photoSnapshot();
    } catch (e) {
      localStorage.removeItem('menu_gh_token');
      return showLogin(e.message);
    }
    $('#login').hidden = true;
    $('#app').hidden = false;
    renderAll();
  }
  start();

  $('#publish').addEventListener('click', run(async () => {
    const btn = $('#publish');
    btn.disabled = true;
    btn.textContent = '保存中…';
    try {
      await publish();
      state.pending.clear();
      state.dirty = false;
      $('#dirty').hidden = true;
      toast('保存しました。1〜2分ほどで公開ページに反映されます。', false, 5000);
    } catch (e) {
      btn.disabled = false;
      if (e instanceof StaleError) {
        toast(e.message, true, 15000);
        if (confirm(e.message + '\n\n最新の内容を読み込み直しますか？\n（この画面で編集した内容は消えるので、必要ならメモしてから OK を押してください）')) {
          state.dirty = false;
          location.reload();
        }
        return;
      }
      throw e;
    } finally {
      btn.textContent = '保存して公開';
    }
  }));

  // ---------- 画面 ----------
  const VIEWS = {
    staff: () => { renderStaffList(); renderStaffEditor(); },
    system: () => renderSystem(),
    menu: () => { renderTree(); renderEditor(); },
    shop: () => renderShop(),
    stores: () => renderStores(),
  };
  let currentView = 'staff';
  function renderAll() {
    renderPreviewSelect();
    VIEWS[currentView]();
  }
  function changed() { markDirty(); renderAll(); }

  $$('.tab').forEach((b) => b.addEventListener('click', () => {
    currentView = b.dataset.view;
    $$('.tab').forEach((x) => x.classList.toggle('is-active', x === b));
    Object.keys(VIEWS).forEach((v) => ($('#view-' + v).hidden = v !== currentView));
    renderAll();
  }));
  function renderPreviewSelect() {
    const sel = $('#preview-store');
    const cur = sel.value;
    sel.innerHTML = state.data.stores.map((s) => `<option value="${esc(s.slug)}">${esc(s.name || s.slug)}</option>`).join('');
    if (cur && state.data.stores.some((s) => s.slug === cur)) sel.value = cur;
    updatePreviewLink();
  }
  function updatePreviewLink() {
    const menu = '../menu/?store=' + encodeURIComponent($('#preview-store').value);
    const paths = { staff: '../staff/', system: '../system/', menu, shop: '../', stores: menu };
    $('#preview-link').href = paths[currentView] || '../';
  }
  $('#preview-store').addEventListener('change', () => { updatePreviewLink(); renderEditor(); });

  // ---------- カテゴリツリー ----------
  function findCat(id) {
    for (const p of state.data.categories) {
      if (p.id === id) return { cat: p, parent: null };
      for (const c of p.children) if (c.id === id) return { cat: c, parent: p };
    }
    return null;
  }

  function renderTree() {
    const tree = $('#tree');
    tree.innerHTML = state.data.categories.map((p) => `
      <li>
        <div class="node node--parent ${state.selected === p.id ? 'is-active' : ''} ${p.visible !== false ? '' : 'is-hidden'}" data-id="${p.id}">
          <span class="node__name">${esc(p.name)}</span>${(p.hidden_stores || []).length ? `<span class="badge" title="非表示の店舗: ${esc(p.hidden_stores.join(', '))}">一部店舗で非表示</span>` : ''}<span class="badge">${p.children.length}</span>
        </div>
        <ul>
          ${p.children.map((c) => `
            <li><div class="node ${state.selected === c.id ? 'is-active' : ''} ${c.visible !== false ? '' : 'is-hidden'}" data-id="${c.id}">
              <span class="node__name">${esc(c.name)}</span>
              <span class="badge">${c.type === 'text' ? '文字' : '画像'} ${c.items.length}</span>
            </div></li>`).join('')}
          <li><button class="add-child" data-parent="${p.id}">＋ 小分類を追加</button></li>
        </ul>
      </li>`).join('');
    $$('.node', tree).forEach((n) => n.addEventListener('click', () => { state.selected = Number(n.dataset.id); renderTree(); renderEditor(); }));
    $$('.add-child', tree).forEach((b) => b.addEventListener('click', () => {
      const name = prompt('小分類の名前（タブに表示されます）');
      if (!name) return;
      const type = confirm('画像で表示するカテゴリですか？\n［OK］画像メニュー　［キャンセル］文字メニュー（品名・価格）') ? 'image' : 'text';
      const parent = findCat(Number(b.dataset.parent)).cat;
      const id = nextId();
      parent.children.push({ id, slug: '', name, heading: name, type, cols: 3, width: 100, text_style: 'list', text_heading: '', text_note: '', visible: true, hidden_stores: [], items: [] });
      state.selected = id;
      changed();
    }));
  }

  $('#add-parent').addEventListener('click', () => {
    const name = prompt('大分類の名前（例：シャンパン）');
    if (!name) return;
    const id = nextId();
    state.data.categories.push({ id, slug: '', name, visible: true, hidden_stores: [], children: [] });
    state.selected = id;
    changed();
  });

  // ---------- エディタ ----------
  function storeChecks(name, selected, label) {
    return `<div class="help">${label}</div><div class="checks">${state.data.stores.map((s) =>
      `<label><input type="checkbox" name="${name}" value="${esc(s.slug)}" ${(selected || []).includes(s.slug) ? 'checked' : ''}>${esc(s.name || s.slug)}</label>`).join('')}</div>`;
  }

  function renderEditor() {
    const ed = $('#editor');
    const found = state.selected != null && findCat(state.selected);
    if (!found) { ed.innerHTML = '<p class="muted">左のカテゴリを選択してください。</p>'; return; }
    const { cat, parent } = found;
    const siblings = parent ? parent.children : state.data.categories;
    const idx = siblings.indexOf(cat);

    ed.innerHTML = `
      <div class="card">
        <h2>${parent ? `${esc(parent.name)} › ` : '大分類：'}${esc(cat.name)}
          <span class="spacer"></span>
          <button class="btn btn--sm" data-move="-1" ${idx === 0 ? 'disabled' : ''}>↑ 前へ</button>
          <button class="btn btn--sm" data-move="1" ${idx === siblings.length - 1 ? 'disabled' : ''}>↓ 後へ</button>
          <button class="btn btn--sm btn--danger" id="del-cat">削除</button>
        </h2>
        <form id="cat-form">
          <div class="grid2">
            <label>タブ名<input type="text" name="name" value="${esc(cat.name)}" required></label>
            <label>スラッグ（英数字・管理用）<input type="text" name="slug" value="${esc(cat.slug)}"></label>
          </div>
          ${parent ? `
          <div class="grid2">
            <label>見出し（ページ上部の大きな文字）<input type="text" name="heading" value="${esc(cat.heading)}"></label>
            <label>表示タイプ
              <select name="type">
                <option value="image" ${cat.type === 'image' ? 'selected' : ''}>画像メニュー（画像を並べる）</option>
                <option value="text" ${cat.type === 'text' ? 'selected' : ''}>文字メニュー（品名・価格）</option>
              </select>
            </label>
          </div>
          ${cat.type === 'image' ? `
          <div class="grid4">
            <label>列数<input type="number" name="cols" min="1" max="8" value="${cat.cols}"></label>
            <label>幅（%）<input type="number" name="width" min="10" max="100" value="${cat.width}"></label>
          </div>` : `
          <div class="grid2">
            <label>文字メニューの形式
              <select name="text_style">
                <option value="list" ${cat.text_style === 'list' ? 'selected' : ''}>一覧（品名 ＋ 税抜・税込価格）</option>
                <option value="columns" ${cat.text_style === 'columns' ? 'selected' : ''}>2段組み（見出し ＋ 品名）</option>
                <option value="prices" ${cat.text_style === 'prices' ? 'selected' : ''}>中央寄せ（複数価格）</option>
              </select>
            </label>
            <label>セクション見出し（例：1000円メニュー（税込¥1,507））<input type="text" name="text_heading" value="${esc(cat.text_heading)}"></label>
          </div>
          <label>注記（改行可）<textarea name="text_note">${esc(cat.text_note)}</textarea></label>`}` : ''}
          <div class="checks"><label><input type="checkbox" name="visible" ${cat.visible !== false ? 'checked' : ''}>公開する</label></div>
          ${storeChecks('hidden_stores', cat.hidden_stores, 'この店舗では非表示にする：')}
          <button class="btn btn--primary" type="submit">変更を反映</button>
        </form>
      </div>
      ${parent ? (cat.type === 'image' ? imageItemsHtml(cat) : textItemsHtml(cat)) : `
      <div class="card"><h2>小分類</h2>
        ${cat.children.length ? `<ul>${cat.children.map((c) => `<li>${esc(c.name)}（${c.items.length}件）</li>`).join('')}</ul>` : '<p class="muted">まだありません。左の「＋ 小分類を追加」から追加できます。</p>'}
      </div>`}
    `;

    $('#cat-form').addEventListener('submit', (e) => {
      e.preventDefault();
      const f = e.target;
      cat.name = f.name.value;
      cat.slug = f.slug.value;
      cat.visible = f.visible.checked;
      cat.hidden_stores = $$('input[name=hidden_stores]:checked', f).map((x) => x.value);
      for (const k of ['heading', 'type', 'text_style', 'text_heading', 'text_note']) if (f[k]) cat[k] = f[k].value;
      for (const k of ['cols', 'width']) if (f[k]) cat[k] = Math.max(1, Number(f[k].value) || 1);
      changed();
      toast('反映しました（「保存して公開」で公開されます）');
    });
    $$('[data-move]', ed).forEach((b) => b.addEventListener('click', () => { move(siblings, idx, Number(b.dataset.move)); changed(); }));
    $('#del-cat').addEventListener('click', () => {
      const n = parent ? cat.items.length : cat.children.length;
      if (!confirm(`「${cat.name}」を削除します。${parent ? `中の商品${n}件` : `中の小分類${n}件と商品`}も削除されます。よろしいですか？`)) return;
      siblings.splice(idx, 1);
      state.selected = null;
      changed();
    });

    if (parent) (cat.type === 'image' ? bindImageItems : bindTextItems)(cat);
  }

  // ---------- 商品（共通） ----------
  function itemStoresHtml(it) {
    if (state.data.stores.length < 2) return '';
    return `<details><summary class="muted" style="font-size:12px">表示店舗${(it.stores || []).length ? '（限定）' : '（全店）'}</summary>
      <div class="checks">${state.data.stores.map((s) => `<label><input type="checkbox" data-store value="${esc(s.slug)}" ${(it.stores || []).includes(s.slug) ? 'checked' : ''}>${esc(s.name || s.slug)}</label>`).join('')}</div>
      <div class="help">未選択なら全店舗に表示</div></details>`;
  }

  function bindItemCommon(cat, rowSel) {
    $$(rowSel).forEach((row) => {
      const it = cat.items.find((x) => x.id === Number(row.dataset.id));
      const i = cat.items.indexOf(it);
      $$('[data-f]', row).forEach((inp) => inp.addEventListener('change', () => {
        const f = inp.dataset.f;
        it[f] = f === 'prices' ? inp.value.split(/[,、\s]+/).map((s) => s.replace(/[^\d.]/g, '')).filter(Boolean).map(Number) : inp.value;
        if (f === 'prices') { const t = $('.taxed', row); if (t) t.textContent = taxedText(it.prices); }
        markDirty();
      }));
      $$('[data-store]', row).forEach((cb) => cb.addEventListener('change', () => {
        it.stores = $$('[data-store]:checked', row).map((x) => x.value);
        changed();
      }));
      $$('[data-act]', row).forEach((b) => b.addEventListener('click', run(async () => {
        const act = b.dataset.act;
        if (act === 'up') move(cat.items, i, -1);
        else if (act === 'down') move(cat.items, i, 1);
        else if (act === 'toggle') it.visible = it.visible === false;
        else if (act === 'del') {
          if (!confirm(`「${it.name || 'この商品'}」を削除しますか？`)) return;
          cat.items.splice(i, 1);
        } else if (act === 'replace') {
          const [file] = await pickFile(false);
          if (!file) return;
          it.image = await addImage(file);
        }
        changed();
      })));
    });
  }

  // ---------- 画像メニュー ----------
  function imageItemsHtml(cat) {
    return `
      <div class="card">
        <h2>画像（${cat.items.length}件）</h2>
        <div class="drop" id="drop">ここに画像をドラッグ＆ドロップ、またはクリックして選択（複数可）</div>
        <div class="imgs">
          ${cat.items.map((it, i) => `
            <div class="imgcard ${it.visible !== false ? '' : 'is-hidden'}" data-id="${it.id}">
              <img src="${esc(imgSrc(it.image))}" alt="" loading="lazy">
              <input type="text" data-f="name" value="${esc(it.name)}" placeholder="商品名（管理用）">
              <div class="row-actions">
                <button class="btn btn--sm" data-act="up" ${i === 0 ? 'disabled' : ''}>←</button>
                <button class="btn btn--sm" data-act="down" ${i === cat.items.length - 1 ? 'disabled' : ''}>→</button>
                <button class="btn btn--sm" data-act="replace">差替</button>
                <button class="btn btn--sm" data-act="toggle">${it.visible !== false ? '非公開に' : '公開に'}</button>
                <button class="btn btn--sm btn--danger" data-act="del">削除</button>
              </div>
              ${itemStoresHtml(it)}
            </div>`).join('')}
        </div>
      </div>`;
  }

  function bindImageItems(cat) {
    const drop = $('#drop');
    const addFiles = run(async (files) => {
      files = Array.from(files).filter((f) => f.type.startsWith('image/'));
      if (!files.length) return;
      for (const f of files) {
        const path = await addImage(f);
        cat.items.push({ id: nextId(), image: path, name: f.name.replace(/\.[^.]+$/, ''), note: '', prices: [], stores: [], visible: true });
      }
      changed();
      toast(`${files.length}件追加しました（「保存して公開」で公開されます）`, false, 3000);
    });
    drop.addEventListener('click', async () => addFiles(await pickFile(true)));
    drop.addEventListener('dragover', (e) => { e.preventDefault(); drop.classList.add('is-over'); });
    drop.addEventListener('dragleave', () => drop.classList.remove('is-over'));
    drop.addEventListener('drop', (e) => { e.preventDefault(); drop.classList.remove('is-over'); addFiles(e.dataTransfer.files); });
    bindItemCommon(cat, '.imgcard');
  }

  // ---------- 文字メニュー ----------
  function taxedText(prices) {
    const st = state.data.stores.find((s) => s.slug === $('#preview-store').value) || state.data.stores[0];
    const rate = st ? Number(st.tax_rate) : 1;
    return prices.length ? '税込 ' + prices.map((p) => yen(Math.round(p * rate))).join(' / ') : '';
  }

  function textItemsHtml(cat) {
    return `
      <div class="card">
        <h2>品目（${cat.items.length}件）<span class="spacer"></span><button class="btn btn--sm btn--primary" id="add-item">＋ 品目を追加</button></h2>
        <div class="help">価格は税抜で入力してください。複数ある場合はカンマ区切り（例：5000,10000,15000）。税込価格は店舗設定の倍率で自動計算されます。</div>
        <table class="items">
          <thead><tr><th>品名</th><th>補足（例：（和風可））</th><th style="width:170px">価格（税抜）</th><th></th><th></th></tr></thead>
          <tbody>
          ${cat.items.map((it, i) => `
            <tr class="trow ${it.visible !== false ? '' : 'is-hidden'}" data-id="${it.id}">
              <td><input type="text" data-f="name" value="${esc(it.name)}"></td>
              <td><input type="text" data-f="note" value="${esc(it.note)}"></td>
              <td><input type="text" data-f="prices" value="${esc((it.prices || []).join(','))}" inputmode="numeric"><div class="taxed">${esc(taxedText(it.prices || []))}</div></td>
              <td class="row-actions">
                <button class="btn btn--sm" data-act="up" ${i === 0 ? 'disabled' : ''}>↑</button>
                <button class="btn btn--sm" data-act="down" ${i === cat.items.length - 1 ? 'disabled' : ''}>↓</button>
                <button class="btn btn--sm" data-act="toggle">${it.visible !== false ? '非公開に' : '公開に'}</button>
                <button class="btn btn--sm btn--danger" data-act="del">削除</button>
              </td>
              <td>${itemStoresHtml(it)}</td>
            </tr>`).join('')}
          </tbody>
        </table>
        ${cat.items.length ? '' : '<p class="muted">まだ品目がありません。</p>'}
      </div>`;
  }

  function bindTextItems(cat) {
    $('#add-item').addEventListener('click', () => {
      cat.items.push({ id: nextId(), image: '', name: '新しい品目', note: '', prices: [], stores: [], visible: true });
      changed();
      const inputs = $$('.trow [data-f=name]');
      const last = inputs[inputs.length - 1];
      if (last) { last.focus(); last.select(); }
    });
    bindItemCommon(cat, '.trow');
  }

  // ---------- 店舗設定 ----------
  function renderStores() {
    const v = $('#view-stores');
    v.innerHTML = state.data.stores.map((s, si) => `
      <div class="card store" data-i="${si}">
        <h2>${esc(s.name || s.slug)}<span class="spacer"></span>
          <a class="btn btn--sm" href="../menu/?store=${encodeURIComponent(s.slug)}" target="_blank" rel="noopener">公開ページ ↗</a>
          <button class="btn btn--sm btn--danger" data-del ${state.data.stores.length < 2 ? 'disabled' : ''}>削除</button></h2>
        <form>
          <div class="grid2">
            <label>店舗名<input type="text" name="name" value="${esc(s.name)}"></label>
            <label>スラッグ（URLの ?store= の値）<input type="text" name="slug" value="${esc(s.slug)}" pattern="[a-z0-9_\\-]+" required></label>
            <label>サブタイトル<input type="text" name="subtitle" value="${esc(s.subtitle)}"></label>
            <label>税込倍率（税抜価格 × この値 ＝ 表示する税込価格）<input type="number" name="tax_rate" step="0.001" min="1" value="${esc(s.tax_rate)}"></label>
          </div>
          <div class="help">例：消費税10%のみ → 1.1 ／ サービス料37%＋消費税10% → 1.507</div>
          <div class="grid2">
            <label>ロゴ画像（見出し下）<img class="thumb" src="${esc(imgSrc(s.title_image))}" alt="">
              <button type="button" class="btn btn--sm" data-upload="title_image">画像を変更</button></label>
            <label>背景画像<img class="thumb" src="${esc(imgSrc(s.bg_image))}" alt="">
              <button type="button" class="btn btn--sm" data-upload="bg_image">画像を変更</button></label>
          </div>
          <button class="btn btn--primary" type="submit">変更を反映</button>
        </form>
        <h3 class="slides-ttl">DRINK-TOP のスライド画像<span class="spacer"></span>
          <a class="btn btn--sm" href="../menu/top/?store=${encodeURIComponent(s.slug)}" target="_blank" rel="noopener">表示を確認 ↗</a></h3>
        <div class="help">トップの「ドリンク・フードメニュー」を押すと最初に出る画面です（3秒ごとに自動で切り替わります）。横長の画像（元サイトは 1000×500）がおすすめ。1枚もない場合は、この画面を飛ばして各種ドリンクのページを直接開きます。</div>
        <div class="slides">${(s.top_slides || []).map((x, k, arr) => `
          <div class="slide" data-k="${k}">
            <img src="${esc(imgSrc(x))}" alt="">
            <div class="slide__ops">
              <span>${k + 1}枚目</span><span class="spacer"></span>
              <button type="button" class="btn btn--sm" data-mv="-1" ${k === 0 ? 'disabled' : ''} title="前へ">←</button>
              <button type="button" class="btn btn--sm" data-mv="1" ${k === arr.length - 1 ? 'disabled' : ''} title="後ろへ">→</button>
              <button type="button" class="btn btn--sm" data-rep title="画像を差し替え">差替</button>
              <button type="button" class="btn btn--sm btn--danger" data-rm title="削除">削除</button>
            </div>
          </div>`).join('')}
        </div>
        <button type="button" class="btn btn--sm" data-add-slide>＋ スライド画像を追加</button>
      </div>`).join('') + `<button class="btn" id="add-store">＋ 店舗を追加</button>`;

    $$('.store', v).forEach((card) => {
      const s = state.data.stores[Number(card.dataset.i)];
      const form = $('form', card);
      form.addEventListener('submit', (e) => {
        e.preventDefault();
        const slug = form.slug.value.trim();
        if (state.data.stores.some((x) => x !== s && x.slug === slug)) return toast('そのスラッグは既に使われています', true);
        if (slug !== s.slug) renameStoreSlug(s.slug, slug);
        Object.assign(s, { name: form.name.value, slug, subtitle: form.subtitle.value, tax_rate: Number(form.tax_rate.value) || 1 });
        changed();
        toast('反映しました（「保存して公開」で公開されます）');
      });
      $$('[data-upload]', card).forEach((b) => b.addEventListener('click', run(async () => {
        const [file] = await pickFile(false);
        if (!file) return;
        s[b.dataset.upload] = await addImage(file);
        changed();
      })));
      // DRINK-TOP のスライド：追加・差し替え・並べ替え・削除
      const slidesChanged = () => { changed(); renderStores(); };
      $('[data-add-slide]', card).addEventListener('click', run(async () => {
        const files = await pickFile(true);
        if (!files.length) return;
        const added = [];
        for (const f of files) added.push(await addImage(f));
        s.top_slides = (s.top_slides || []).concat(added);
        slidesChanged();
      }));
      $$('.slide', card).forEach((row) => {
        const k = Number(row.dataset.k);
        $$('[data-mv]', row).forEach((b) => b.addEventListener('click', () => {
          const j = k + Number(b.dataset.mv);
          const a = s.top_slides;
          if (j < 0 || j >= a.length) return;
          [a[k], a[j]] = [a[j], a[k]];
          slidesChanged();
        }));
        $('[data-rep]', row).addEventListener('click', run(async () => {
          const [file] = await pickFile(false);
          if (!file) return;
          s.top_slides[k] = await addImage(file);
          slidesChanged();
        }));
        $('[data-rm]', row).addEventListener('click', () => {
          if (!confirm(`${k + 1}枚目のスライドを削除しますか？`)) return;
          s.top_slides.splice(k, 1);
          slidesChanged();
        });
      });
      $('[data-del]', card).addEventListener('click', () => {
        if (!confirm(`店舗「${s.name || s.slug}」を削除しますか？（メニューデータは残ります）`)) return;
        state.data.stores.splice(state.data.stores.indexOf(s), 1);
        changed();
      });
    });
    $('#add-store').addEventListener('click', () => {
      const slug = (prompt('新しい店舗のスラッグ（半角英数字。URLの ?store= に使います）') || '').trim();
      if (!slug) return;
      if (!/^[a-z0-9_-]+$/.test(slug)) return toast('スラッグは半角英小文字・数字・_・- で入力してください', true);
      if (state.data.stores.some((x) => x.slug === slug)) return toast('そのスラッグは既に使われています', true);
      const base = state.data.stores[0] || {};
      state.data.stores.push({ slug, name: slug, subtitle: base.subtitle || '', title_image: base.title_image || '', bg_image: base.bg_image || '', tax_rate: base.tax_rate || 1.1, top_slides: (base.top_slides || []).slice() });
      changed();
    });
  }

  // =====================================================================
  //  スタッフ
  // =====================================================================
  const STAFF_FIELDS = [
    ['name', '名前（一覧・詳細に表示）', 'text'],
    ['name_en', '名前の英字表記（名前の横に小さく表示・任意）', 'text'],
    ['position', '役職（名前の上に表示・任意）', 'text'],
    ['slug', 'ID（半角英数字・URLに使用）', 'text'],
    ['birthday', '誕生日（例：2002-05-25 / 12-01）', 'text'],
    ['age', '年齢（数字。空欄なら誕生日から自動計算）', 'text'],
    ['height', '身長（cm・数字）', 'text'],
    ['blood', '血液型（例：O型）', 'text'],
    ['birthplace', '出身地', 'text'],
    ['hobby', '趣味・特技', 'text'],
    ['message', 'メッセージ', 'textarea'],
  ];

  // 卓管理アプリのスタッフ名一覧（名前の候補表示用）
  let tableNames = null;
  async function loadTableNames() {
    if (tableNames) return tableNames;
    const db = (state.site.shop.table_link || {}).db_url;
    if (!db) return [];
    try {
      const r = await fetch(db.replace(/\/+$/, '') + '/staff.json', { cache: 'no-store' });
      const j = await r.json();
      tableNames = (Array.isArray(j) ? j : Object.values(j || {})).filter((x) => typeof x === 'string' && x);
    } catch (e) { tableNames = []; }
    return tableNames;
  }

  const nextStaffId = () => state.site.staff.reduce((m, s) => Math.max(m, s.id || 0), 0) + 1;
  const findStaff = (id) => state.site.staff.find((s) => s.id === id);

  function renderStaffList() {
    const ul = $('#staff-list');
    ul.innerHTML = state.site.staff.map((s) => `
      <li class="snode ${state.staffSel === s.id ? 'is-active' : ''} ${s.visible !== false ? '' : 'is-hidden'}" data-id="${s.id}">
        <img src="${esc(imgSrc(s.thumb || s.photos[0] || state.site.shop.default_photo))}" alt="" loading="lazy">
        <span class="node__name">${esc(s.name)}</span>
        ${s.visible === false ? '<span class="badge">非公開</span>' : ''}
      </li>`).join('');
    $$('.snode', ul).forEach((n) => n.addEventListener('click', () => {
      state.staffSel = Number(n.dataset.id);
      renderStaffList();
      renderStaffEditor();
    }));
  }

  $('#add-staff').addEventListener('click', () => {
    const name = prompt('スタッフの名前');
    if (!name) return;
    const id = nextStaffId();
    state.site.staff.push({
      id, slug: 'staff' + id, name, name_en: '', position: '', thumb: '', photos: [],
      birthday: '', age: '', height: '', blood: '', birthplace: '', hobby: '', message: '', instagram_qr: '', visible: true, table_name: name,
    });
    state.staffSel = id;
    changed();
    toast('追加しました。写真とプロフィールを入力してください。', false, 3000);
  });

  // 写真の変更履歴（新しい順）。「保存して公開」した時に自動で記録される
  function photoHistoryCard(s) {
    const fmt = (at) => {
      const m = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2}))?/.exec(at || '');
      return m ? `${m[1]}/${m[2]}/${m[3]}${m[4] ? ` ${m[4]}:${m[5]}` : ''}` : esc(at);
    };
    const img = (x) => (x ? `<img src="${esc(imgSrc(x))}" alt="" loading="lazy">` : '<span class="ph-none">なし</span>');
    const LABEL = { thumb: '一覧用の写真', photos: '詳細ページの写真', new: '登録' };
    const rows = (s.photo_history || []).slice().reverse().map((h) => {
      let body;
      if (h.kind === 'photos') {
        const from = h.from || []; const to = h.to || [];
        const add = to.filter((x) => !from.includes(x)); const del = from.filter((x) => !to.includes(x));
        const what = [add.length ? `追加 ${add.length}枚` : '', del.length ? `削除 ${del.length}枚` : '', !add.length && !del.length ? '並び替え' : ''].filter(Boolean).join('・');
        body = `<span class="ph-what">${what}（${from.length}枚 → ${to.length}枚）</span><span class="ph-imgs">${add.map(img).join('')}</span>`;
      } else if (h.kind === 'thumb' && h.estimated && !h.from) {
        body = `<span class="ph-imgs">${img(h.to)}</span><span class="ph-what">元サイトに掲載（それ以前の写真は不明）</span>`;
      } else if (h.kind === 'thumb') {
        body = `<span class="ph-imgs">${img(h.from)}<span class="ph-arrow">→</span>${img(h.to)}</span>`;
      } else {
        body = `<span class="ph-imgs">${img(h.to)}</span>`;
      }
      const note = h.estimated ? '<span class="ph-est" title="元サイトの画像ファイル名の日付から推定">目安</span>' : '';
      return `<li><span class="ph-date">${fmt(h.at)}${note}</span><span class="ph-kind">${LABEL[h.kind] || esc(h.kind)}</span>${body}</li>`;
    }).join('');
    const base = state.photoBase && state.photoBase.get(photoKey(s));
    const pending = base && (base.thumb !== (s.thumb || '') || base.photos.join('\n') !== (s.photos || []).join('\n'));
    return `<div class="card">
        <h2>写真の変更履歴</h2>
        <p class="help">写真を変えて「保存して公開」すると、日時が自動で記録されます（写真指名の増減を、写真の変更前後で比べる時に使います）。「目安」は、元サイトの画像ファイル名の日付から推定した日です。</p>
        ${pending ? '<p class="ph-pending">未保存の写真の変更があります。「保存して公開」した日時で記録されます。</p>' : ''}
        ${rows ? `<ul class="ph-list">${rows}</ul>` : '<p class="muted">記録はまだありません。</p>'}
      </div>`;
  }

  function renderStaffEditor() {
    const ed = $('#staff-editor');
    const s = state.staffSel != null && findStaff(state.staffSel);
    if (!s) {
      ed.innerHTML = `<div class="card"><h2>スタッフ一覧</h2>
        <p class="help">左の一覧からスタッフを選ぶと編集できます。「↑」「↓」で一覧ページの並び順を変えられます。</p>
        ${(state.site.shop.sales_sort || {}).enabled ? '<p class="help">※ 現在、一覧ページは出勤確認票の「先月度売上」順に自動で並びます（トップ設定で変更）。ここの並び順は、売上が空欄の人の順番と、シートを読み込めない時に使われます。</p>' : ''}
        <p class="muted">登録数：${state.site.staff.length}人（公開中 ${state.site.staff.filter((x) => x.visible !== false).length}人）</p></div>`;
      return;
    }
    const list = state.site.staff;
    const idx = list.indexOf(s);
    ed.innerHTML = `
      <div class="card">
        <h2>${esc(s.name)}
          <span class="spacer"></span>
          <a class="btn btn--sm" href="../staff/profile.html?id=${encodeURIComponent(s.slug)}" target="_blank" rel="noopener">詳細ページ ↗</a>
          <button class="btn btn--sm" data-move="-1" ${idx === 0 ? 'disabled' : ''}>↑ 前へ</button>
          <button class="btn btn--sm" data-move="1" ${idx === list.length - 1 ? 'disabled' : ''}>↓ 後へ</button>
          <button class="btn btn--sm btn--danger" id="del-staff">削除</button>
        </h2>
        <form id="staff-form">
          <div class="grid2">
            ${STAFF_FIELDS.map(([k, label, type]) => type === 'textarea'
              ? `<label style="grid-column:1/-1">${label}<textarea name="${k}">${esc(s[k])}</textarea></label>`
              : `<label>${label}<input type="text" name="${k}" value="${esc(s[k])}"></label>`).join('')}
          </div>
          <label>卓管理アプリでの名前（休み・出勤時間の連動用）<input type="text" name="table_name" list="table-names" value="${esc(s.table_name)}" placeholder="例：${esc(s.name)}"></label>
          <datalist id="table-names"></datalist>
          <p class="help" id="table-name-help">卓管理アプリのスタッフ名と同じ表記にしてください。空欄なら連動しません。</p>
          <div class="checks"><label><input type="checkbox" name="visible" ${s.visible !== false ? 'checked' : ''}>一覧に公開する</label></div>
          <button class="btn btn--primary" type="submit">変更を反映</button>
        </form>
      </div>

      <div class="card">
        <h2>一覧用の写真</h2>
        <div class="photo-row">
          <div class="imgcard" style="width:160px">
            <img src="${esc(imgSrc(s.thumb || state.site.shop.default_photo))}" alt="">
            <div class="row-actions"><button class="btn btn--sm" data-thumb="set">${s.thumb ? '差替' : '設定'}</button>
            ${s.thumb ? '<button class="btn btn--sm btn--danger" data-thumb="del">削除</button>' : ''}</div>
          </div>
          <p class="help">スタッフ一覧ページに表示される写真です（縦長 2:3 推奨）。未設定なら詳細写真の1枚目を使います。</p>
        </div>
      </div>

      <div class="card">
        <h2>詳細ページの写真（スライド表示・${s.photos.length}枚）</h2>
        <div class="drop" id="staff-drop">ここに写真をドラッグ＆ドロップ、またはクリックして選択（複数可）</div>
        <div class="imgs">
          ${s.photos.map((ph, i) => `
            <div class="imgcard" data-i="${i}">
              <img src="${esc(imgSrc(ph))}" alt="" loading="lazy">
              <div class="row-actions">
                <button class="btn btn--sm" data-ph="up" ${i === 0 ? 'disabled' : ''}>←</button>
                <button class="btn btn--sm" data-ph="down" ${i === s.photos.length - 1 ? 'disabled' : ''}>→</button>
                <button class="btn btn--sm" data-ph="replace">差替</button>
                <button class="btn btn--sm btn--danger" data-ph="del">削除</button>
              </div>
            </div>`).join('')}
        </div>
      </div>

      ${photoHistoryCard(s)}

      <div class="card">
        <h2>Instagram QRコード</h2>
        <div class="photo-row">
          ${s.instagram_qr ? `<img class="thumb" src="${esc(imgSrc(s.instagram_qr))}" alt="">` : '<p class="muted">未設定（詳細ページに表示されません）</p>'}
          <div class="row-actions">
            <button class="btn btn--sm" data-qr="set">${s.instagram_qr ? '差替' : '画像を設定'}</button>
            ${s.instagram_qr ? '<button class="btn btn--sm btn--danger" data-qr="del">削除</button>' : ''}
          </div>
        </div>
      </div>`;

    // 入力欄を離れた時点で自動反映（「変更を反映」ボタンでも可）
    const applyStaff = (f, rerender) => {
      const slug = f.slug.value.trim();
      if (!/^[A-Za-z0-9_-]+$/.test(slug)) { toast('IDは半角英数字・_・- で入力してください', true); return false; }
      if (list.some((x) => x !== s && x.slug === slug)) { toast('そのIDは他のスタッフが使っています', true); return false; }
      for (const [k] of STAFF_FIELDS) s[k] = f[k].value.trim();
      s.table_name = f.table_name.value.trim();
      s.slug = slug;
      s.age = s.age.replace(/[^\d]/g, '');
      s.height = s.height.replace(/[^\d.]/g, '');
      s.visible = f.visible.checked;
      if (rerender) changed(); else { markDirty(); renderStaffList(); }
      return true;
    };
    loadTableNames().then((names) => {
      const dl = $('#table-names');
      if (!dl) return;
      dl.innerHTML = names.map((n) => `<option value="${esc(n)}">`).join('');
      const input = $('#staff-form input[name=table_name]');
      const check = () => {
        const help = $('#table-name-help');
        if (!help || !input) return;
        const tn = input.value.trim();
        help.textContent = tn && names.length && !names.includes(tn)
          ? `⚠️「${tn}」は卓管理アプリに見つかりません。表記を確認してください。`
          : '卓管理アプリのスタッフ名と同じ表記にしてください。空欄なら連動しません。';
      };
      if (input) input.addEventListener('input', check);
      check();
    });
    $('#staff-form').addEventListener('change', (e) => applyStaff(e.currentTarget, false));
    $('#staff-form').addEventListener('submit', (e) => {
      e.preventDefault();
      if (applyStaff(e.target, true)) toast('反映しました（「保存して公開」で公開されます）');
    });
    $$('[data-move]', ed).forEach((b) => b.addEventListener('click', () => { move(list, idx, Number(b.dataset.move)); changed(); }));
    $('#del-staff').addEventListener('click', () => {
      if (!confirm(`「${s.name}」を削除しますか？\n（一時的に隠すだけなら「一覧に公開する」のチェックを外してください）`)) return;
      list.splice(idx, 1);
      state.staffSel = null;
      changed();
    });
    $$('[data-thumb]', ed).forEach((b) => b.addEventListener('click', run(async () => {
      if (b.dataset.thumb === 'del') s.thumb = '';
      else { const [file] = await pickFile(false); if (!file) return; s.thumb = await addImage(file); }
      changed();
    })));
    $$('[data-qr]', ed).forEach((b) => b.addEventListener('click', run(async () => {
      if (b.dataset.qr === 'del') s.instagram_qr = '';
      else { const [file] = await pickFile(false); if (!file) return; s.instagram_qr = await addImage(file); }
      changed();
    })));
    $$('[data-ph]', ed).forEach((b) => b.addEventListener('click', run(async () => {
      const i = Number(b.closest('.imgcard').dataset.i);
      const act = b.dataset.ph;
      if (act === 'up') move(s.photos, i, -1);
      else if (act === 'down') move(s.photos, i, 1);
      else if (act === 'del') { if (!confirm('この写真を削除しますか？')) return; s.photos.splice(i, 1); }
      else if (act === 'replace') { const [file] = await pickFile(false); if (!file) return; s.photos[i] = await addImage(file); }
      changed();
    })));
    const drop = $('#staff-drop');
    const addFiles = run(async (files) => {
      files = Array.from(files).filter((f) => f.type.startsWith('image/'));
      if (!files.length) return;
      for (const f of files) s.photos.push(await addImage(f));
      changed();
      toast(`${files.length}枚追加しました（「保存して公開」で公開されます）`, false, 3000);
    });
    drop.addEventListener('click', async () => addFiles(await pickFile(true)));
    drop.addEventListener('dragover', (e) => { e.preventDefault(); drop.classList.add('is-over'); });
    drop.addEventListener('dragleave', () => drop.classList.remove('is-over'));
    drop.addEventListener('drop', (e) => { e.preventDefault(); drop.classList.remove('is-over'); addFiles(e.dataTransfer.files); });
  }

  // =====================================================================
  //  料金システム
  // =====================================================================
  function renderSystem() {
    const sys = state.site.system;
    const v = $('#view-system');
    v.innerHTML = `
      <div class="card">
        <h2>料金システム<span class="spacer"></span><a class="btn btn--sm" href="../system/" target="_blank" rel="noopener">公開ページ ↗</a></h2>
        <p class="help">左の見出し（例：営業時間）と右の内容を1行ずつ登録します。内容は改行がそのまま表示されます。</p>
        <label>表の上に表示する文章（任意）<textarea name="intro" id="sys-intro">${esc(sys.intro)}</textarea></label>
      </div>
      ${sys.rows.map((r, i) => `
      <div class="card sysrow" data-i="${i}">
        <h2>${esc(r.label || '（見出しなし）')}<span class="spacer"></span>
          <button class="btn btn--sm" data-act="up" ${i === 0 ? 'disabled' : ''}>↑</button>
          <button class="btn btn--sm" data-act="down" ${i === sys.rows.length - 1 ? 'disabled' : ''}>↓</button>
          <button class="btn btn--sm btn--danger" data-act="del">削除</button></h2>
        <label>見出し<input type="text" data-f="label" value="${esc(r.label)}"></label>
        <label>内容<textarea data-f="body" rows="${Math.min(24, Math.max(3, r.body.split('\n').length + 1))}">${esc(r.body)}</textarea></label>
      </div>`).join('')}
      <button class="btn" id="add-sysrow">＋ 行を追加</button>`;

    $('#sys-intro').addEventListener('input', (e) => { sys.intro = e.target.value; markDirty(); });
    $$('.sysrow', v).forEach((card) => {
      const i = Number(card.dataset.i);
      const r = sys.rows[i];
      $$('[data-f]', card).forEach((inp) => inp.addEventListener('input', () => {
        r[inp.dataset.f] = inp.value;
        if (inp.dataset.f === 'label') $('h2', card).firstChild.textContent = inp.value || '（見出しなし）';
        markDirty();
      }));
      $$('[data-act]', card).forEach((b) => b.addEventListener('click', () => {
        if (b.dataset.act === 'del') { if (!confirm(`「${r.label}」の行を削除しますか？`)) return; sys.rows.splice(i, 1); }
        else move(sys.rows, i, b.dataset.act === 'up' ? -1 : 1);
        changed();
      }));
    });
    $('#add-sysrow').addEventListener('click', () => {
      sys.rows.push({ label: '新しい項目', body: '' });
      changed();
      const last = $$('.sysrow [data-f=label]', v).pop();
      if (last) { last.focus(); last.select(); }
    });
  }

  // =====================================================================
  //  トップ設定（店名・ボタン名・ロゴ・背景）
  // =====================================================================
  function renderShop() {
    const sh = state.site.shop;
    const links = sh.links || (sh.links = {});
    const tl = sh.table_link || (sh.table_link = { enabled: false, db_url: '', show_shift: true, day_start_hour: 6 });
    const ss = sh.sales_sort || (sh.sales_sort = { enabled: false, sheet_id: '' });
    const v = $('#view-shop');
    const imgField = (k, label, help) => `
      <label>${label}<img class="thumb" src="${esc(imgSrc(sh[k]))}" alt="">
        <button type="button" class="btn btn--sm" data-upload="${k}">画像を変更</button>
        ${help ? `<span class="help" style="display:block;margin-top:4px">${help}</span>` : ''}</label>`;
    v.innerHTML = `
      <div class="card">
        <h2>トップページ<span class="spacer"></span><a class="btn btn--sm" href="../" target="_blank" rel="noopener">公開ページ ↗</a></h2>
        <form id="shop-form">
          <label>店名（ブラウザのタブに表示）<input type="text" name="name" value="${esc(sh.name)}"></label>
          <div class="grid2">
            <label>ボタン1（料金システム）<input type="text" name="link_system" value="${esc(links.system ?? '料金システム')}"></label>
            <label>ボタン2（スタッフ一覧）<input type="text" name="link_staff" value="${esc(links.staff ?? 'スタッフ一覧')}"></label>
            <label>ボタン3（ドリンク・フードメニュー）<input type="text" name="link_menu" value="${esc(links.menu ?? 'ドリンク・フードメニュー')}"></label>
          </div>
          <p class="help">ボタン名を空欄にすると、そのボタンは表示されません。</p>
          <button class="btn btn--primary" type="submit">変更を反映</button>
        </form>
      </div>
      <div class="card">
        <h2>デザイン（背景・雰囲気）</h2>
        <p class="help">選んで「保存して公開」を押すと、トップ・料金システム・スタッフ一覧・スタッフ詳細・ドリンク／フードメニューのデザインが切り替わります。「お試し表示」で公開前に見た目を確認できます。</p>
        <div class="theme-grid" id="theme-grid"><p class="muted">読み込み中…</p></div>
      </div>
      <div class="card">
        <h2>卓管理アプリとの連動</h2>
        <form id="link-form">
          <div class="checks">
            <label><input type="checkbox" name="enabled" ${tl.enabled ? 'checked' : ''}>スタッフ一覧に「本日お休み」を表示する（休みのスタッフはグレー表示）</label>
            <label><input type="checkbox" name="show_shift" ${tl.show_shift !== false ? 'checked' : ''}>出勤するスタッフの出勤時間を表示する</label>
          </div>
          <div class="grid2">
            <label>日付の切り替え時刻（この時刻より前の休み報告は前日分として無視）<input type="number" name="day_start_hour" min="0" max="23" value="${esc(tl.day_start_hour ?? 6)}"></label>
            <label>卓管理アプリのデータベースURL<input type="text" name="db_url" value="${esc(tl.db_url || '')}"></label>
          </div>
          <p class="help">休み・半休は卓管理アプリの予定報告から、出勤時間は「出勤時間管理シート」の時間から自動で反映されます（1分ごとに更新）。<br>各スタッフの「卓管理アプリでの名前」はスタッフ一覧の編集画面で設定します。</p>
        </form>
      </div>
      <div class="card">
        <h2>スタッフ一覧の並び順</h2>
        <form id="sort-form">
          <div class="checks">
            <label><input type="checkbox" name="enabled" ${ss.enabled ? 'checked' : ''}>出勤確認票の「先月度売上」が高い順に自動で並べる</label>
          </div>
          <label>出勤確認票（スプレッドシート）のID<input type="text" name="sheet_id" value="${esc(ss.sheet_id || '')}"></label>
          <p class="help">今月の「出勤時間管理シート{月}月」タブ（まだ無ければ前月のタブ）の売上で並べます。売上が空欄の人・シートに載っていない人は、スタッフ画面の並び順で後ろに付きます。<br>シートを読み込めない時は、スタッフ画面の並び順で表示されます。</p>
        </form>
      </div>
      <div class="card">
        <h2>画像</h2>
        <div class="grid2">
          ${imgField('header_logo', 'ヘッダーのロゴ（全ページ上部）')}
          ${imgField('center_logo', 'トップページ中央のロゴ')}
          ${imgField('bg_image', '背景画像（全ページ共通・ドリンクメニュー以外）')}
          ${imgField('default_photo', '写真がないスタッフの代替画像')}
        </div>
      </div>`;
    const applyShop = (f) => {
      sh.name = f.name.value.trim();
      links.system = f.link_system.value.trim();
      links.staff = f.link_staff.value.trim();
      links.menu = f.link_menu.value.trim();
      markDirty();
    };
    $('#shop-form').addEventListener('change', (e) => applyShop(e.currentTarget));
    renderThemeGrid(sh);
    $('#link-form').addEventListener('submit', (e) => e.preventDefault());
    $('#sort-form').addEventListener('submit', (e) => e.preventDefault());
    $('#sort-form').addEventListener('change', (e) => {
      const f = e.currentTarget;
      ss.enabled = f.enabled.checked;
      const m = f.sheet_id.value.trim().match(/\/d\/([\w-]+)/); // URLを貼っても可
      ss.sheet_id = m ? m[1] : f.sheet_id.value.trim();
      f.sheet_id.value = ss.sheet_id;
      markDirty();
    });
    $('#link-form').addEventListener('change', (e) => {
      const f = e.currentTarget;
      tl.enabled = f.enabled.checked;
      tl.show_shift = f.show_shift.checked;
      const h = parseInt(f.day_start_hour.value, 10);
      tl.day_start_hour = Number.isFinite(h) ? Math.min(23, Math.max(0, h)) : 6;
      const url = f.db_url.value.trim().replace(/\/+$/, '');
      if (url !== tl.db_url) tableNames = null;
      tl.db_url = url;
      markDirty();
    });
    $('#shop-form').addEventListener('submit', (e) => {
      e.preventDefault();
      applyShop(e.target);
      toast('反映しました（「保存して公開」で公開されます）');
    });
    $$('[data-upload]', v).forEach((b) => b.addEventListener('click', run(async () => {
      const [file] = await pickFile(false);
      if (!file) return;
      sh[b.dataset.upload] = await addImage(file);
      changed();
    })));
  }

  // デザイン一覧（assets/themes/themes.json）。新しいデザインはこのファイルに追加すると選択肢に出る
  let themeList = null;
  async function renderThemeGrid(sh) {
    const grid = $('#theme-grid');
    if (!grid) return;
    if (!themeList) {
      try {
        const r = await fetch('../assets/themes/themes.json?t=' + Date.now(), { cache: 'no-store' });
        themeList = (await r.json()).themes || [];
      } catch (e) { themeList = [{ key: 'default', name: 'デフォルト', note: '' }]; }
    }
    const cur = sh.theme || 'default';
    grid.innerHTML = themeList.map((t) => `
      <label class="theme-card ${t.key === cur ? 'is-active' : ''}">
        <input type="radio" name="theme" value="${esc(t.key)}" ${t.key === cur ? 'checked' : ''}>
        <img src="../assets/themes/${encodeURIComponent(t.key)}.jpg" alt="" loading="lazy">
        <span class="theme-card__name">${esc(t.name)}</span>
        ${t.note ? `<span class="theme-card__note">${esc(t.note)}</span>` : ''}
        <a class="btn btn--sm" href="../staff/?theme=${encodeURIComponent(t.key)}" target="_blank" rel="noopener">お試し表示 ↗</a>
      </label>`).join('');
    $$('input[name=theme]', grid).forEach((r) => r.addEventListener('change', () => {
      sh.theme = r.value;
      $$('.theme-card', grid).forEach((c) => c.classList.toggle('is-active', c.contains(r)));
      markDirty();
      toast('デザインを変更しました（「保存して公開」で反映されます）');
    }));
  }

  function renameStoreSlug(from, to) {
    const fix = (arr) => (arr || []).map((x) => (x === from ? to : x));
    for (const p of state.data.categories) {
      p.hidden_stores = fix(p.hidden_stores);
      for (const c of p.children) {
        c.hidden_stores = fix(c.hidden_stores);
        for (const i of c.items) i.stores = fix(i.stores);
      }
    }
  }
})();
