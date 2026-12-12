(function () {
  'use strict';

  const $ = (sel, root = document) => root.querySelector(sel);
  const el = (tag, cls, text) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  };
  const yen = (n) => '¥' + Number(n).toLocaleString('ja-JP');

  const store = new URLSearchParams(location.search).get('store') || '';
  const ROOT = '../'; // サイトのルート（menu/ から見た相対パス）
  const url = (p) => (!p || /^(https?:|data:|blob:|\/)/.test(p) ? p : ROOT + p);

  // ---------- デザイン（管理画面「トップ設定」→「デザイン」。他のページと共通） ----------
  // 前回のデザインをこの端末に覚えておき、読み込み直後から適用する。?theme=xxx はお試し表示（記憶しない）
  const PREVIEW_THEME = new URLSearchParams(location.search).get('theme');
  function applyTheme(key) {
    if (PREVIEW_THEME) key = PREVIEW_THEME;
    const k = /^[a-z0-9_-]+$/.test(key || '') ? key : 'default';
    if (!PREVIEW_THEME) {
      try { localStorage.setItem('site_theme', k); } catch (e) { /* 保存できなくても表示は続ける */ }
    }
    const link = document.getElementById('js-theme');
    if (k === 'default') { if (link) link.parentNode.removeChild(link); return; }
    if (link && link.dataset.key === k) return;
    const next = document.createElement('link');
    next.rel = 'stylesheet';
    next.id = 'js-theme';
    next.dataset.key = k;
    next.href = ROOT + 'assets/themes/' + k + '.css';
    document.documentElement.style.visibility = 'hidden';
    const show = () => { document.documentElement.style.visibility = ''; };
    next.onload = show; next.onerror = show; setTimeout(show, 1500);
    if (link) link.parentNode.replaceChild(next, link); else document.head.appendChild(next);
  }
  try { const saved = PREVIEW_THEME || localStorage.getItem('site_theme'); if (saved) applyTheme(saved); } catch (e) { /* 無視 */ }
  fetch(ROOT + 'data/site.json?t=' + Date.now(), { cache: 'no-store' })
    .then((r) => r.json())
    .then((site) => applyTheme((site.shop || {}).theme))
    .catch(() => { /* 読めなければ今のデザインのまま */ });

  // data/menu.json を読み込み、店舗ごとの表示設定を反映する（?t= はキャッシュ回避）
  fetch(ROOT + 'data/menu.json?t=' + Date.now(), { cache: 'no-store' })
    .then((r) => r.json())
    .then((all) => render(forStore(all, store)))
    .catch(() => { $('#js-menu-list').innerHTML = '<p class="menu__loading">メニューを読み込めませんでした。</p>'; });

  function forStore(all, slug) {
    const st = all.stores.find((s) => s.slug === slug) || all.stores[0] || null;
    const s = st ? st.slug : '';
    const shown = (c) => c.visible !== false && !(c.hidden_stores || []).includes(s);
    return {
      store: st,
      categories: all.categories.filter(shown).map((p) => ({
        ...p,
        children: p.children.filter(shown).map((c) => ({
          ...c,
          items: c.items.filter((i) => i.visible !== false && (!(i.stores || []).length || i.stores.includes(s))),
        })),
      })),
    };
  }

  function render(data) {
    const st = data.store || {};
    const rate = Number(st.tax_rate) || 1;
    const taxed = (n) => Math.round(n * rate);
    if (st.subtitle) $('#js-subtitle').textContent = st.subtitle;
    if (st.title_image) $('#js-title-image').src = url(st.title_image);
    if (st.bg_image) $('#js-bg').src = url(st.bg_image);
    if (st.name) document.title = 'メニュー – ' + st.name;

    const parentWrap = $('#js-parent-tabs');
    const childWrap = $('#js-child-tabs');
    const list = $('#js-menu-list');
    list.innerHTML = '';

    data.categories.forEach((parent, pi) => {
      const pb = el('button', 'menu__tabs--parent--item' + (pi === 0 ? ' active' : ''), parent.name);
      pb.type = 'button';
      pb.dataset.category = String(parent.id);
      parentWrap.appendChild(pb);

      const group = el('div', 'menu__tabs--child-group');
      group.dataset.parent = String(parent.id);
      group.style.display = 'none';
      parent.children.forEach((child) => {
        const cb = el('button', 'menu__tabs--child--item', child.name);
        cb.type = 'button';
        cb.dataset.category = String(child.id);
        cb.dataset.heading = child.heading || child.slug || child.name;
        group.appendChild(cb);
        list.appendChild(child.type === 'text' ? renderText(child, taxed) : renderImages(child));
      });
      childWrap.appendChild(group);
    });

    bindTabs();
  }

  // 画像型メニュー（グリッド）
  function renderImages(cat) {
    const g = el('div', 'menu__list--group');
    g.dataset.category = String(cat.id);
    g.dataset.cols = String(cat.cols || 3);
    g.dataset.width = String(cat.width || 100);
    cat.items.forEach((it) => {
      if (!it.image) return;
      const item = el('div', 'menu__list--item');
      const img = el('img');
      img.src = url(it.image);
      img.alt = it.name || '';
      img.loading = 'lazy';
      img.decoding = 'async';
      item.appendChild(img);
      g.appendChild(item);
    });
    return g;
  }

  // テキスト型メニュー
  function renderText(cat, taxed) {
    const wrap = el('div', 'menu__list--text menu__list--items--' + (cat.slug || cat.id));
    wrap.dataset.category = String(cat.id);
    const style = cat.text_style || 'list';
    if (style === 'list') {
      wrap.classList.add('menu__list--items--soft-drink');
      if (!cat.items.length) wrap.appendChild(el('p', 'is-not-registered', '現在、登録されていません。'));
      cat.items.forEach((it) => {
        const row = el('div', 'text-base-type01');
        const t = el('p', 'text-base-type01__title');
        t.append(el('span', 'is-main', it.name), el('span', 'is-sub', it.note || ''));
        const pr = el('div', 'text-base-type01__price');
        if (it.prices.length) {
          const inc = el('span', 'is-taxIncluded', yen(taxed(it.prices[0])));
          inc.appendChild(el('small', null, ' (税込)'));
          pr.append(el('span', 'is-excludingTax', yen(it.prices[0])), inc);
        }
        row.append(t, pr);
        wrap.appendChild(row);
      });
      if (cat.text_note) wrap.appendChild(el('p', 'text-base-type01--supplement', cat.text_note));
    } else if (style === 'columns') {
      const box = el('div', 'text-base-type02');
      const item = el('div', 'text-base-type02__item');
      if (cat.text_heading) item.appendChild(el('h3', 'text-base-type02__item--heading3', cat.text_heading));
      const items = el('div', 'text-base-type02__items');
      cat.items.forEach((it) => {
        const b = el('div', 'text-base-type02__item--body');
        const t = el('p', 'text-base-type02__item--body--title');
        t.append(el('span', 'is-main', it.name), el('span', 'is-sub', it.note || ''));
        if (it.prices.length) t.appendChild(el('span', 'is-price', it.prices.map((p) => `${yen(p)}(税込${yen(taxed(p))})`).join(' / ')));
        b.appendChild(t);
        items.appendChild(b);
      });
      item.appendChild(items);
      box.appendChild(item);
      wrap.appendChild(box);
      if (!cat.items.length) wrap.appendChild(el('p', 'is-not-registered', '現在、登録されていません。'));
      if (cat.text_note) wrap.appendChild(el('p', 'text-base-type01--supplement', cat.text_note));
    } else {
      // prices: 中央寄せ・複数価格（フルーツ盛り合わせ等）
      if (cat.text_heading) wrap.appendChild(el('h3', 'text-base-type03__item--heading3', cat.text_heading));
      const items = el('div', 'text-base-type03__items');
      cat.items.forEach((it) => {
        const b = el('div', 'text-base-type03__item--body');
        const t = el('p', 'text-base-type03__item--body--title');
        t.append(el('span', 'is-main', it.name), el('span', 'is-sub', it.note || ''));
        const prices = el('div', 'text-base-type03__item--body--prices');
        const pbox = el('div', 'text-base-type03__item--body--prices--box');
        it.prices.forEach((p) => {
          const pp = el('p', 'text-base-type03__item--body--price--box--price');
          pp.append(el('span', 'is-excluding-tax', yen(p)), el('span', 'is-tax-included', `(税込:${yen(taxed(p))})`));
          pbox.appendChild(pp);
        });
        prices.appendChild(pbox);
        b.append(t, prices);
        items.appendChild(b);
      });
      wrap.appendChild(items);
      if (!cat.items.length) wrap.appendChild(el('p', 'is-not-registered', '現在、登録されていません。'));
      if (cat.text_note) {
        const ann = el('p', 'text-base-type03__item--body--annotation');
        cat.text_note.split('\n').forEach((line, i) => { if (i) ann.appendChild(el('br')); ann.appendChild(document.createTextNode(line)); });
        wrap.appendChild(ann);
      }
    }
    return wrap;
  }

  // タブ制御（元サイトと同じ挙動）
  function bindTabs() {
    const parentButtons = document.querySelectorAll('.menu__tabs--parent--item');
    const childGroups = document.querySelectorAll('.menu__tabs--child-group');
    const childButtons = document.querySelectorAll('.menu__tabs--child--item');
    const panels = document.querySelectorAll('.menu__list--group, .menu__list--text');
    const heading = $('#js-menu-heading');

    const hideAll = () => panels.forEach((p) => (p.style.display = 'none'));

    function showPanel(id) {
      hideAll();
      panels.forEach((p) => {
        if (p.dataset.category !== id) return;
        if (p.classList.contains('menu__list--group')) {
          p.style.display = 'grid';
          p.style.gridTemplateColumns = `repeat(${p.dataset.cols}, 1fr)`;
          const w = Number(p.dataset.width);
          p.style.width = w + '%';
          p.style.marginInline = w < 100 ? 'auto' : '0';
        } else {
          p.style.display = 'block';
        }
      });
    }

    function activateParent(id) {
      childGroups.forEach((g) => (g.style.display = g.dataset.parent === id ? 'block' : 'none'));
      const active = document.querySelector(`.menu__tabs--child-group[data-parent="${id}"]`);
      const visible = active ? active.querySelectorAll('.menu__tabs--child--item') : [];
      if (visible.length) {
        visible[0].click();
      } else {
        heading.textContent = 'カテゴリーなし';
        hideAll();
      }
    }

    parentButtons.forEach((b) => b.addEventListener('click', function () {
      parentButtons.forEach((x) => x.classList.remove('active'));
      this.classList.add('active');
      activateParent(this.dataset.category);
    }));

    childButtons.forEach((b) => b.addEventListener('click', function () {
      childButtons.forEach((x) => x.classList.remove('active'));
      this.classList.add('active');
      heading.textContent = this.dataset.heading;
      showPanel(this.dataset.category);
    }));

    const first = document.querySelector('.menu__tabs--parent--item.active') || parentButtons[0];
    if (first) first.click();
    else heading.textContent = 'カテゴリーなし';
  }
})();
