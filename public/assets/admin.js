(function () {
  'use strict';

  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const yen = (n) => '¥' + Number(n).toLocaleString('ja-JP');

  const state = { stores: [], categories: [], selected: null };

  // ---------- API ----------
  async function api(method, url, body) {
    const opt = { method, headers: {} };
    if (body instanceof FormData) opt.body = body;
    else if (body !== undefined) { opt.headers['Content-Type'] = 'application/json'; opt.body = JSON.stringify(body); }
    const res = await fetch(url, opt);
    const data = await res.json().catch(() => ({}));
    if (res.status === 401 && url !== '/api/admin/login') { showLogin(); throw new Error('ログインが必要です'); }
    if (!res.ok) throw new Error(data.error || '保存に失敗しました');
    return data;
  }
  const A = (path) => '/api/admin' + path;

  let toastTimer;
  function toast(msg, isErr) {
    const t = $('#toast');
    t.textContent = msg;
    t.className = 'toast' + (isErr ? ' is-err' : '');
    t.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => (t.hidden = true), isErr ? 4000 : 1600);
  }
  const run = (fn) => async (...args) => { try { await fn(...args); } catch (e) { toast(e.message, true); } };

  async function uploadFile(file) {
    const fd = new FormData();
    fd.append('file', file);
    return (await api('POST', A('/upload'), fd)).url;
  }

  // ---------- ログイン ----------
  function showLogin() { $('#app').hidden = true; $('#login').hidden = false; }
  $('#login-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      await api('POST', '/api/admin/login', { password: e.target.password.value });
      $('#login-err').textContent = '';
      start();
    } catch (err) { $('#login-err').textContent = err.message; }
  });
  $('#logout').addEventListener('click', run(async () => { await api('POST', '/api/admin/logout'); location.reload(); }));

  // ---------- 起動 ----------
  (async () => {
    const me = await api('GET', A('/me'));
    me.admin ? start() : showLogin();
  })();

  async function start() {
    $('#login').hidden = true;
    $('#app').hidden = false;
    await reload();
  }

  async function reload() {
    const [stores, menu] = await Promise.all([api('GET', A('/stores')), api('GET', A('/menu'))]);
    state.stores = stores;
    state.categories = menu.categories;
    renderPreviewSelect();
    renderTree();
    renderEditor();
    if (!$('#view-stores').hidden) renderStores();
  }

  // ---------- ヘッダ ----------
  $$('.tab').forEach((b) => b.addEventListener('click', () => {
    $$('.tab').forEach((x) => x.classList.toggle('is-active', x === b));
    $('#view-menu').hidden = b.dataset.view !== 'menu';
    $('#view-stores').hidden = b.dataset.view !== 'stores';
    if (b.dataset.view === 'stores') renderStores();
  }));
  function renderPreviewSelect() {
    const sel = $('#preview-store');
    const cur = sel.value;
    sel.innerHTML = state.stores.map((s) => `<option value="${esc(s.slug)}">${esc(s.name || s.slug)}</option>`).join('');
    if (cur) sel.value = cur;
    updatePreviewLink();
  }
  function updatePreviewLink() { $('#preview-link').href = '/menu/menu/?store=' + encodeURIComponent($('#preview-store').value); }
  $('#preview-store').addEventListener('change', updatePreviewLink);

  // ---------- カテゴリツリー ----------
  const findCat = (id) => {
    for (const p of state.categories) {
      if (p.id === id) return { cat: p, parent: null };
      for (const c of p.children) if (c.id === id) return { cat: c, parent: p };
    }
    return null;
  };

  function renderTree() {
    const tree = $('#tree');
    tree.innerHTML = state.categories.map((p) => `
      <li>
        <div class="node node--parent ${state.selected === p.id ? 'is-active' : ''} ${p.visible ? '' : 'is-hidden'}" data-id="${p.id}">
          <span class="node__name">${esc(p.name)}</span>${p.hidden_stores.length ? `<span class="badge" title="非表示の店舗: ${esc(p.hidden_stores.join(', '))}">一部店舗で非表示</span>` : ''}<span class="badge">${p.children.length}</span>
        </div>
        <ul>
          ${p.children.map((c) => `
            <li><div class="node ${state.selected === c.id ? 'is-active' : ''} ${c.visible ? '' : 'is-hidden'}" data-id="${c.id}">
              <span class="node__name">${esc(c.name)}</span>
              <span class="badge">${c.type === 'text' ? '文字' : '画像'} ${c.items.length}</span>
            </div></li>`).join('')}
          <li><button class="add-child" data-parent="${p.id}">＋ 小分類を追加</button></li>
        </ul>
      </li>`).join('');
    $$('.node', tree).forEach((n) => n.addEventListener('click', () => { state.selected = Number(n.dataset.id); renderTree(); renderEditor(); }));
    $$('.add-child', tree).forEach((b) => b.addEventListener('click', run(async () => {
      const name = prompt('小分類の名前（タブに表示されます）');
      if (!name) return;
      const type = confirm('画像で表示するカテゴリですか？\n［OK］画像メニュー　［キャンセル］文字メニュー（品名・価格）') ? 'image' : 'text';
      const r = await api('POST', A('/categories'), { parent_id: Number(b.dataset.parent), name, heading: name, type });
      state.selected = r.id;
      await reload();
      toast('追加しました');
    })));
  }

  $('#add-parent').addEventListener('click', run(async () => {
    const name = prompt('大分類の名前（例：シャンパン）');
    if (!name) return;
    const r = await api('POST', A('/categories'), { parent_id: null, name });
    state.selected = r.id;
    await reload();
    toast('追加しました');
  }));

  // ---------- エディタ ----------
  function storeChecks(name, selected, label) {
    if (!state.stores.length) return '';
    return `<div class="help">${label}</div><div class="checks">${state.stores.map((s) =>
      `<label><input type="checkbox" name="${name}" value="${esc(s.slug)}" ${selected.includes(s.slug) ? 'checked' : ''}>${esc(s.name || s.slug)}</label>`).join('')}</div>`;
  }

  function renderEditor() {
    const ed = $('#editor');
    const found = state.selected != null && findCat(state.selected);
    if (!found) { ed.innerHTML = '<p class="muted">左のカテゴリを選択してください。</p>'; return; }
    const { cat, parent } = found;
    const siblings = parent ? parent.children : state.categories;
    const idx = siblings.findIndex((x) => x.id === cat.id);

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
          <div class="checks"><label><input type="checkbox" name="visible" ${cat.visible ? 'checked' : ''}>公開する</label></div>
          ${storeChecks('hidden_stores', cat.hidden_stores, 'この店舗では非表示にする：')}
          <button class="btn btn--primary" type="submit">保存</button>
        </form>
      </div>
      ${parent ? (cat.type === 'image' ? imageItemsHtml(cat) : textItemsHtml(cat)) : `
      <div class="card"><h2>小分類</h2>
        ${cat.children.length ? `<ul>${cat.children.map((c) => `<li>${esc(c.name)}（${c.items.length}件）</li>`).join('')}</ul>` : '<p class="muted">まだありません。左の「＋ 小分類を追加」から追加できます。</p>'}
      </div>`}
    `;

    // カテゴリ保存
    $('#cat-form').addEventListener('submit', run(async (e) => {
      e.preventDefault();
      const f = e.target;
      const body = {
        name: f.name.value, slug: f.slug.value, visible: f.visible.checked,
        hidden_stores: $$('input[name=hidden_stores]:checked', f).map((x) => x.value),
      };
      for (const k of ['heading', 'type', 'cols', 'width', 'text_style', 'text_heading', 'text_note']) if (f[k]) body[k] = f[k].value;
      await api('PUT', A('/categories/' + cat.id), body);
      await reload();
      toast('保存しました');
    }));
    $$('[data-move]', ed).forEach((b) => b.addEventListener('click', run(async () => {
      const ids = siblings.map((x) => x.id);
      const j = idx + Number(b.dataset.move);
      [ids[idx], ids[j]] = [ids[j], ids[idx]];
      await api('POST', A('/categories/reorder'), { ids });
      await reload();
    })));
    $('#del-cat').addEventListener('click', run(async () => {
      const n = parent ? cat.items.length : cat.children.length;
      if (!confirm(`「${cat.name}」を削除します。${parent ? `中の商品${n}件` : `中の小分類${n}件と商品`}も削除されます。よろしいですか？`)) return;
      await api('DELETE', A('/categories/' + cat.id));
      state.selected = null;
      await reload();
      toast('削除しました');
    }));

    if (parent) (cat.type === 'image' ? bindImageItems : bindTextItems)(cat);
  }

  // ---------- 画像メニュー ----------
  function imageItemsHtml(cat) {
    return `
      <div class="card">
        <h2>画像（${cat.items.length}件）</h2>
        <div class="drop" id="drop">ここに画像をドラッグ＆ドロップ、またはクリックして選択（複数可）
          <input type="file" id="file" accept="image/*" multiple hidden></div>
        <div class="imgs">
          ${cat.items.map((it, i) => `
            <div class="imgcard ${it.visible ? '' : 'is-hidden'}" data-id="${it.id}">
              <img src="${esc(it.image)}" alt="" loading="lazy">
              <input type="text" data-f="name" value="${esc(it.name)}" placeholder="商品名（管理用）">
              <div class="row-actions">
                <button class="btn btn--sm" data-act="up" ${i === 0 ? 'disabled' : ''}>←</button>
                <button class="btn btn--sm" data-act="down" ${i === cat.items.length - 1 ? 'disabled' : ''}>→</button>
                <button class="btn btn--sm" data-act="replace">差替</button>
                <button class="btn btn--sm" data-act="toggle">${it.visible ? '非公開に' : '公開に'}</button>
                <button class="btn btn--sm btn--danger" data-act="del">削除</button>
              </div>
              ${itemStoresHtml(it)}
            </div>`).join('')}
        </div>
      </div>`;
  }

  function itemStoresHtml(it) {
    if (state.stores.length < 2) return '';
    return `<details><summary class="muted" style="font-size:12px">表示店舗${it.stores.length ? '（限定）' : '（全店）'}</summary>
      <div class="checks">${state.stores.map((s) => `<label><input type="checkbox" data-store value="${esc(s.slug)}" ${it.stores.includes(s.slug) ? 'checked' : ''}>${esc(s.name || s.slug)}</label>`).join('')}</div>
      <div class="help">未選択なら全店舗に表示</div></details>`;
  }

  function bindItemCommon(cat, rowSel) {
    $$(rowSel).forEach((row) => {
      const id = Number(row.dataset.id);
      const i = cat.items.findIndex((x) => x.id === id);
      const it = cat.items[i];
      $$('[data-f]', row).forEach((inp) => inp.addEventListener('change', run(async () => {
        const f = inp.dataset.f;
        const v = f === 'prices' ? inp.value.split(/[,、\s]+/).map((s) => s.replace(/[^\d.]/g, '')).filter(Boolean).map(Number) : inp.value;
        await api('PUT', A('/items/' + id), { [f]: v });
        it[f] = v;
        if (f === 'prices') { const t = $('.taxed', row); if (t) t.textContent = taxedText(v); }
        toast('保存しました');
      })));
      $$('[data-store]', row).forEach((cb) => cb.addEventListener('change', run(async () => {
        const stores = $$('[data-store]:checked', row).map((x) => x.value);
        await api('PUT', A('/items/' + id), { stores });
        await reload();
      })));
      $$('[data-act]', row).forEach((b) => b.addEventListener('click', run(async () => {
        const act = b.dataset.act;
        if (act === 'up' || act === 'down') {
          const ids = cat.items.map((x) => x.id);
          const j = i + (act === 'up' ? -1 : 1);
          [ids[i], ids[j]] = [ids[j], ids[i]];
          await api('POST', A('/items/reorder'), { ids });
        } else if (act === 'toggle') {
          await api('PUT', A('/items/' + id), { visible: !it.visible });
        } else if (act === 'del') {
          if (!confirm(`「${it.name || 'この商品'}」を削除しますか？`)) return;
          await api('DELETE', A('/items/' + id));
        } else if (act === 'replace') {
          const file = await pickFile();
          if (!file) return;
          await api('PUT', A('/items/' + id), { image: await uploadFile(file) });
        }
        await reload();
        toast('保存しました');
      })));
    });
  }

  function pickFile() {
    return new Promise((resolve) => {
      const inp = document.createElement('input');
      inp.type = 'file';
      inp.accept = 'image/*';
      inp.onchange = () => resolve(inp.files[0] || null);
      inp.click();
    });
  }

  function bindImageItems(cat) {
    const drop = $('#drop');
    const file = $('#file');
    const addFiles = run(async (files) => {
      files = Array.from(files).filter((f) => f.type.startsWith('image/'));
      if (!files.length) return;
      toast(`アップロード中…（${files.length}件）`);
      for (const f of files) {
        const url = await uploadFile(f);
        await api('POST', A('/items'), { category_id: cat.id, image: url, name: f.name.replace(/\.[^.]+$/, '') });
      }
      await reload();
      toast(`${files.length}件追加しました`);
    });
    drop.addEventListener('click', () => file.click());
    file.addEventListener('change', () => addFiles(file.files));
    drop.addEventListener('dragover', (e) => { e.preventDefault(); drop.classList.add('is-over'); });
    drop.addEventListener('dragleave', () => drop.classList.remove('is-over'));
    drop.addEventListener('drop', (e) => { e.preventDefault(); drop.classList.remove('is-over'); addFiles(e.dataTransfer.files); });
    bindItemCommon(cat, '.imgcard');
  }

  // ---------- 文字メニュー ----------
  function taxedText(prices) {
    const st = state.stores.find((s) => s.slug === $('#preview-store').value) || state.stores[0];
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
            <tr class="trow ${it.visible ? '' : 'is-hidden'}" data-id="${it.id}">
              <td><input type="text" data-f="name" value="${esc(it.name)}"></td>
              <td><input type="text" data-f="note" value="${esc(it.note)}"></td>
              <td><input type="text" data-f="prices" value="${esc(it.prices.join(','))}" inputmode="numeric"><div class="taxed">${esc(taxedText(it.prices))}</div></td>
              <td class="row-actions">
                <button class="btn btn--sm" data-act="up" ${i === 0 ? 'disabled' : ''}>↑</button>
                <button class="btn btn--sm" data-act="down" ${i === cat.items.length - 1 ? 'disabled' : ''}>↓</button>
                <button class="btn btn--sm" data-act="toggle">${it.visible ? '非公開に' : '公開に'}</button>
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
    $('#add-item').addEventListener('click', run(async () => {
      await api('POST', A('/items'), { category_id: cat.id, name: '新しい品目' });
      await reload();
      const inputs = $$('.trow [data-f=name]');
      const last = inputs[inputs.length - 1];
      if (last) { last.focus(); last.select(); }
    }));
    bindItemCommon(cat, '.trow');
  }

  // ---------- 店舗設定 ----------
  function renderStores() {
    const v = $('#view-stores');
    v.innerHTML = state.stores.map((s) => `
      <div class="card store" data-id="${s.id}">
        <h2>${esc(s.name || s.slug)}<span class="spacer"></span>
          <a class="btn btn--sm" href="/menu/menu/?store=${encodeURIComponent(s.slug)}" target="_blank" rel="noopener">公開ページ ↗</a>
          <button class="btn btn--sm btn--danger" data-del>削除</button></h2>
        <form>
          <div class="grid2">
            <label>店舗名<input type="text" name="name" value="${esc(s.name)}"></label>
            <label>スラッグ（URLの ?store= の値）<input type="text" name="slug" value="${esc(s.slug)}" pattern="[a-z0-9_\\-]+" required></label>
            <label>サブタイトル<input type="text" name="subtitle" value="${esc(s.subtitle)}"></label>
            <label>税込倍率（税抜価格 × この値 ＝ 表示する税込価格）<input type="number" name="tax_rate" step="0.001" min="1" value="${esc(s.tax_rate)}"></label>
          </div>
          <div class="help">例：消費税10%のみ → 1.1 ／ サービス料37%＋消費税10% → 1.507</div>
          <div class="grid2">
            <label>ロゴ画像（見出し下）<img class="thumb" src="${esc(s.title_image)}" alt=""><input type="hidden" name="title_image" value="${esc(s.title_image)}">
              <button type="button" class="btn btn--sm" data-upload="title_image">画像を変更</button></label>
            <label>背景画像<img class="thumb" src="${esc(s.bg_image)}" alt=""><input type="hidden" name="bg_image" value="${esc(s.bg_image)}">
              <button type="button" class="btn btn--sm" data-upload="bg_image">画像を変更</button></label>
          </div>
          <button class="btn btn--primary" type="submit">保存</button>
        </form>
      </div>`).join('') + `<button class="btn" id="add-store">＋ 店舗を追加</button>`;

    $$('.store', v).forEach((card) => {
      const id = card.dataset.id;
      const form = $('form', card);
      form.addEventListener('submit', run(async (e) => {
        e.preventDefault();
        const body = Object.fromEntries(new FormData(form));
        body.tax_rate = Number(body.tax_rate);
        await api('PUT', A('/stores/' + id), body);
        await reload();
        renderStores();
        toast('保存しました');
      }));
      $$('[data-upload]', card).forEach((b) => b.addEventListener('click', run(async () => {
        const file = await pickFile();
        if (!file) return;
        const url = await uploadFile(file);
        form[b.dataset.upload].value = url;
        b.parentElement.querySelector('img').src = url;
        toast('「保存」を押すと反映されます');
      })));
      $('[data-del]', card).addEventListener('click', run(async () => {
        if (!confirm('この店舗を削除しますか？（メニューデータは残ります）')) return;
        await api('DELETE', A('/stores/' + id));
        await reload();
        renderStores();
      }));
    });
    $('#add-store').addEventListener('click', run(async () => {
      const slug = prompt('新しい店舗のスラッグ（半角英数字。URLの ?store= に使います）');
      if (!slug) return;
      const base = state.stores[0] || {};
      await api('POST', A('/stores'), { slug, name: slug, subtitle: base.subtitle || '', title_image: base.title_image || '', bg_image: base.bg_image || '', tax_rate: base.tax_rate || 1.1, sort: state.stores.length + 1 });
      await reload();
      renderStores();
      toast('店舗を追加しました');
    }));
  }
})();
