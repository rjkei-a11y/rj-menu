(function () {
  'use strict';

  // ===== 設定 =====
  const REPO = 'rjkei-a11y/rj-menu'; // 保存先リポジトリ
  const BRANCH = 'main';
  const DATA_PATH = 'data/menu.json';
  const MAX_IMAGE_SIDE = 1800; // これより大きい画像は縮小して保存

  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const yen = (n) => '¥' + Number(n).toLocaleString('ja-JP');

  const state = {
    data: null,        // menu.json の中身
    selected: null,    // 選択中カテゴリID
    pending: new Map(),// 未保存の画像: path -> { base64, url }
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

  async function loadData() {
    const f = await gh('GET', `/contents/${DATA_PATH}?ref=${BRANCH}&t=${Date.now()}`);
    return JSON.parse(utf8b64(f.content));
  }

  async function publish() {
    const ref = await gh('GET', `/git/ref/heads/${BRANCH}`);
    const head = await gh('GET', `/git/commits/${ref.object.sha}`);
    const tree = [];
    for (const [path, p] of state.pending) {
      if (!usedImages().has(path)) continue; // 追加後に削除された画像は送らない
      const blob = await gh('POST', '/git/blobs', { content: p.base64, encoding: 'base64' });
      tree.push({ path, mode: '100644', type: 'blob', sha: blob.sha });
    }
    const json = JSON.stringify(state.data, null, 1) + '\n';
    const blob = await gh('POST', '/git/blobs', { content: b64utf8(json), encoding: 'base64' });
    tree.push({ path: DATA_PATH, mode: '100644', type: 'blob', sha: blob.sha });
    const newTree = await gh('POST', '/git/trees', { base_tree: head.tree.sha, tree });
    const commit = await gh('POST', '/git/commits', { message: 'メニューを更新（管理画面）', tree: newTree.sha, parents: [ref.object.sha] });
    await gh('PATCH', `/git/refs/heads/${BRANCH}`, { sha: commit.sha });
  }

  function usedImages() {
    const s = new Set();
    for (const st of state.data.stores) { s.add(st.title_image); s.add(st.bg_image); }
    for (const p of state.data.categories) for (const c of p.children) for (const i of c.items) if (i.image) s.add(i.image);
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
      state.data = await loadData();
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
      throw e;
    } finally {
      btn.textContent = '保存して公開';
    }
  }));

  // ---------- 画面 ----------
  function renderAll() {
    renderPreviewSelect();
    renderTree();
    renderEditor();
    if (!$('#view-stores').hidden) renderStores();
  }
  function changed() { markDirty(); renderAll(); }

  $$('.tab').forEach((b) => b.addEventListener('click', () => {
    $$('.tab').forEach((x) => x.classList.toggle('is-active', x === b));
    $('#view-menu').hidden = b.dataset.view !== 'menu';
    $('#view-stores').hidden = b.dataset.view !== 'stores';
    if (b.dataset.view === 'stores') renderStores();
  }));
  function renderPreviewSelect() {
    const sel = $('#preview-store');
    const cur = sel.value;
    sel.innerHTML = state.data.stores.map((s) => `<option value="${esc(s.slug)}">${esc(s.name || s.slug)}</option>`).join('');
    if (cur && state.data.stores.some((s) => s.slug === cur)) sel.value = cur;
    updatePreviewLink();
  }
  function updatePreviewLink() { $('#preview-link').href = '../?store=' + encodeURIComponent($('#preview-store').value); }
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
          <a class="btn btn--sm" href="../?store=${encodeURIComponent(s.slug)}" target="_blank" rel="noopener">公開ページ ↗</a>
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
      state.data.stores.push({ slug, name: slug, subtitle: base.subtitle || '', title_image: base.title_image || '', bg_image: base.bg_image || '', tax_rate: base.tax_rate || 1.1 });
      changed();
    });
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
