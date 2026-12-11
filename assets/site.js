/* トップ・料金システム・スタッフ一覧・スタッフ詳細の表示（data/site.json を読み込む） */
(function () {
  'use strict';

  const body = document.body;
  const PAGE = body.dataset.page;          // top | system | staff | profile
  const ROOT = body.dataset.root || '';     // サイトのルートへの相対パス
  const $ = (s, r = document) => r.querySelector(s);
  const el = (tag, cls, text) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  };
  const url = (p) => (!p || /^(https?:|data:|blob:|\/)/.test(p) ? p : ROOT + p);
  const main = $('#js-main');

  fetch(ROOT + 'data/site.json?t=' + Date.now(), { cache: 'no-store' })
    .then((r) => r.json())
    .then((site) => {
      renderHeader(site.shop);
      ({ top: renderTop, system: renderSystem, staff: renderStaff, profile: renderProfile })[PAGE](site);
    })
    .catch((e) => { console.error(e); main.innerHTML = '<p class="is-loading">読み込めませんでした。</p>'; });

  function renderHeader(shop) {
    const a = $('#js-logo');
    $('img', a).src = url(shop.header_logo);
    if (shop.bg_image) body.style.backgroundImage = `url("${url(shop.bg_image)}")`;
    if (PAGE !== 'top') document.title = (shop.name ? shop.name + ' | ' : '') + document.title;
  }

  // ---------- トップ ----------
  function renderTop(site) {
    const shop = site.shop;
    const inr = el('div', 'contentInr');
    const logo = el('h1', 'centerLogo');
    const img = el('img');
    img.src = url(shop.center_logo);
    img.alt = shop.name || '';
    logo.appendChild(img);
    const ul = el('ul', 'linkWrap');
    const links = shop.links || {};
    [['system', 'system/'], ['staff', 'staff/'], ['menu', 'menu/']].forEach(([k, href]) => {
      if (links[k] === '') return; // 空欄ならボタンを出さない
      const li = el('li');
      const a = el('a', null, links[k] || k);
      a.href = ROOT + href;
      li.appendChild(a);
      ul.appendChild(li);
    });
    inr.append(logo, ul);
    main.replaceChildren(inr);
  }

  // ---------- 料金システム ----------
  function renderSystem(site) {
    const sys = site.system || { rows: [] };
    const frag = document.createDocumentFragment();
    const intro = el('p', 'system-text', sys.intro || '');
    frag.appendChild(intro);
    const table = el('table', 'systemList');
    const tb = el('tbody');
    sys.rows.forEach((r) => {
      const tr = el('tr');
      tr.append(el('th', null, r.label), el('td', null, r.body));
      tb.appendChild(tr);
    });
    table.appendChild(tb);
    frag.append(table, backBtn());
    main.replaceChildren(frag);
  }

  // ---------- スタッフ一覧 ----------
  function renderStaff(site) {
    const inr = el('div', 'contentInr');
    const ul = el('ul', 'staffList');
    site.staff.filter((s) => s.visible !== false).forEach((s) => {
      const li = el('li', 'staffList-item');
      const a = el('a');
      a.href = 'profile.html?id=' + encodeURIComponent(s.slug);
      const th = el('div', 'rankingThum');
      const img = el('img');
      img.src = url(s.thumb || s.photos[0] || site.shop.default_photo);
      img.alt = s.name;
      img.loading = 'lazy';
      th.appendChild(img);
      const b = el('div', 'staffList-item__body');
      const h = el('h4', 'name', s.name);
      if (s.position) h.appendChild(el('span', null, s.position));
      b.appendChild(h);
      a.append(th, b);
      li.appendChild(a);
      ul.appendChild(li);
    });
    inr.appendChild(ul);
    main.replaceChildren(inr);
  }

  // ---------- スタッフ詳細 ----------
  function renderProfile(site) {
    const id = new URLSearchParams(location.search).get('id');
    const s = site.staff.find((x) => x.slug === id);
    if (!s) { main.replaceChildren(el('p', 'is-loading', 'スタッフが見つかりません。'), backBtn()); return; }
    document.title = s.name + ' | ' + document.title;

    const art = el('article');
    const inr = el('div', 'commonInr');

    // 写真スライダー
    const photosWrap = el('div', 'staffPhotoListWrap');
    const photos = s.photos.length ? s.photos : [site.shop.default_photo];
    photosWrap.appendChild(slider(photos.map(url)));

    // プロフィール
    const pw = el('div', 'profileWrap');
    pw.appendChild(el('p', 'position bold', s.position || ''));
    const ttl = el('h2', 'ttl bold', s.name + ' ');
    ttl.appendChild(el('span', 'en', s.name_en || ''));
    pw.appendChild(ttl);
    const box = el('div', 'profileBox');
    box.appendChild(el('h3', 'inrTtl en bold', 'PROFILE'));
    const list = el('ul', 'profileList');
    const add = (label, value) => { if (value) list.appendChild(el('li', null, `${label} : ${value}`)); };
    add('誕生日', s.birthday ? s.birthday.split('-').join(' - ') : '');
    add('年齢', ageText(s));
    add('身長', s.height ? s.height + ' cm' : '');
    add('血液型', s.blood);
    add('出身地', s.birthplace);
    add('趣味・特技', s.hobby);
    add('メッセージ', s.message);
    if (s.instagram_qr) {
      const li = el('li', 'instagramImg', 'Instagram :');
      const img = el('img');
      img.src = url(s.instagram_qr);
      img.alt = 'Instagram QR';
      li.appendChild(img);
      list.appendChild(li);
    }
    box.appendChild(list);
    pw.appendChild(box);

    inr.append(photosWrap, pw);
    art.appendChild(inr);
    main.replaceChildren(art, backBtn());
  }

  // 年齢：入力があればそれを表示、空欄なら誕生日（年あり）から自動計算
  function ageText(s) {
    if (s.age) return s.age + '歳';
    const m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(s.birthday || '');
    if (!m) return '';
    const now = new Date();
    let age = now.getFullYear() - Number(m[1]);
    if (now.getMonth() + 1 < Number(m[2]) || (now.getMonth() + 1 === Number(m[2]) && now.getDate() < Number(m[3]))) age--;
    return age + '歳';
  }

  // 自動再生・ドット・スワイプ対応のシンプルなスライダー
  function slider(srcs) {
    const wrap = el('div', 'slider');
    const track = el('div', 'slider__track');
    srcs.forEach((src) => {
      const d = el('div', 'photo');
      const img = el('img');
      img.src = src;
      img.alt = '';
      d.appendChild(img);
      track.appendChild(d);
    });
    wrap.appendChild(track);
    const frag = document.createDocumentFragment();
    frag.appendChild(wrap);
    if (srcs.length < 2) return frag;

    const dots = el('div', 'slider__dots');
    let i = 0;
    let timer;
    const go = (n) => {
      i = (n + srcs.length) % srcs.length;
      track.style.transform = `translateX(${-100 * i}%)`;
      Array.from(dots.children).forEach((b, k) => b.classList.toggle('is-active', k === i));
    };
    const restart = () => { clearInterval(timer); timer = setInterval(() => go(i + 1), 3000); };
    srcs.forEach((_, k) => {
      const b = el('button');
      b.type = 'button';
      b.setAttribute('aria-label', `${k + 1}枚目`);
      b.addEventListener('click', () => { go(k); restart(); });
      dots.appendChild(b);
    });
    let x0 = null;
    wrap.addEventListener('pointerdown', (e) => { x0 = e.clientX; });
    wrap.addEventListener('pointerup', (e) => {
      if (x0 == null) return;
      const dx = e.clientX - x0;
      x0 = null;
      if (Math.abs(dx) > 40) { go(i + (dx < 0 ? 1 : -1)); restart(); }
    });
    go(0);
    restart();
    frag.appendChild(dots);
    return frag;
  }

  function backBtn() {
    const p = el('p', 'nomalBtn');
    const a = el('a');
    a.href = '#';
    a.addEventListener('click', (e) => {
      e.preventDefault();
      if (history.length > 1) history.back();
      else location.href = PAGE === 'profile' ? './' : ROOT;
    });
    a.appendChild(el('span', 'en', 'BACK TO LIST'));
    p.appendChild(a);
    return p;
  }
})();
