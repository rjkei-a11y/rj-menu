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

  // ---------- デザイン（管理画面「トップ設定」→「デザイン」で選択） ----------
  // 前回のデザインをこの端末に覚えておき、読み込み直後から適用する（毎回デフォルトが一瞬見えるのを防ぐ）
  // デザインの一覧は assets/themes/themes.json。key と同じ名前の assets/themes/{key}.css を読み込む
  // ?theme=xxx を付けると、公開前のお試し表示になる（この端末の記憶も変えない）
  const PREVIEW_THEME = new URLSearchParams(location.search).get('theme');
  function applyTheme(key) {
    if (PREVIEW_THEME) key = PREVIEW_THEME;
    const k = /^[a-z0-9_-]+$/.test(key || '') ? key : 'default';
    if (!PREVIEW_THEME) {
      try { localStorage.setItem('site_theme', k); } catch (e) { /* 保存できなくても表示は続ける */ }
    }
    let link = document.getElementById('js-theme');
    if (k === 'default') { if (link) link.remove(); body.dataset.theme = 'default'; return; }
    if (link && link.dataset.key === k) return;
    const next = document.createElement('link');
    next.rel = 'stylesheet';
    next.id = 'js-theme';
    next.dataset.key = k;
    next.href = ROOT + 'assets/themes/' + k + '.css';
    // 切り替え時はCSSが届くまで隠す（最大1.5秒）
    document.documentElement.style.visibility = 'hidden';
    const show = () => { document.documentElement.style.visibility = ''; };
    next.onload = show; next.onerror = show; setTimeout(show, 1500);
    if (link) link.replaceWith(next); else document.head.appendChild(next);
    body.dataset.theme = k;
  }
  try { const saved = PREVIEW_THEME || localStorage.getItem('site_theme'); if (saved) applyTheme(saved); } catch (e) { /* 無視 */ }

  fetch(ROOT + 'data/site.json?t=' + Date.now(), { cache: 'no-store' })
    .then((r) => r.json())
    .then((site) => {
      applyTheme(site.shop.theme);
      renderHeader(site.shop);
      ({ top: renderTop, system: renderSystem, staff: renderStaff, profile: renderProfile })[PAGE](site);
      if (PAGE === 'staff' || PAGE === 'profile') startAttendance(site);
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
    [['system', 'system/'], ['staff', 'staff/'], ['menu', 'menu/top/']].forEach(([k, href]) => {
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

  // ---------- 卓管理アプリ連動（本日の休み・出勤時間） ----------
  // 卓管理アプリのFirebaseから「本日の報告状況」と「出勤時間」を読み、スタッフ一覧・詳細に反映する。
  // 1分ごとに読み直すので、タブレットを開きっぱなしでも最新の状態になる。
  function startAttendance(site) {
    const cfg = site.shop.table_link || {};
    if (!cfg.enabled || !cfg.db_url) return;
    const base = cfg.db_url.replace(/\/+$/, '');
    const load = async () => {
      try {
        const get = (path) => fetch(`${base}/${path}.json`, { cache: 'no-store' }).then((r) => (r.ok ? r.json() : Promise.reject(r.status)));
        const [names, dayStatus, shiftStart, ready, shiftOverride] = await Promise.all([
          get('staff'), get('staffDayStatus'), get('staffShiftStart'), get('publicReadyTime').catch(() => null),
          get('staffShiftOverride').catch(() => null),
        ]);
        applyAttendance(site, cfg, {
          names: Array.isArray(names) ? names : [],
          dayStatus: dayStatus || {},
          shiftStart: shiftStart || {},
          ready: ready || null,
          shiftOverride: shiftOverride || {},
        });
      } catch (e) {
        console.warn('卓管理アプリの出勤情報を読み込めませんでした', e);
      }
    };
    load();
    setInterval(load, 60 * 1000);
  }

  // 営業日の開始時刻（既定は朝6時）。それより前に記録された報告は「前の日」のものとして無視する
  // （端末の時刻設定に関係なく、日本時間で計算する。日本は夏時間が無いので +9時間固定）
  function businessDayStart(hour) {
    const JST = 9 * 60 * 60 * 1000;
    const DAY = 24 * 60 * 60 * 1000;
    const nowJst = Date.now() + JST;
    let start = Math.floor(nowJst / DAY) * DAY + hour * 60 * 60 * 1000; // 日本時間の今日 hour 時
    if (start > nowJst) start -= DAY;
    return start - JST;
  }

  // スタッフ1人分の本日の状態：{ off: true } / { time: '20:30', pending: true } / { time: '' } / null（不明）
  // pending＝出勤まで60分より先（写真を少し暗くする）。初回は60分制なので、出勤の60分前からは通常の明るさで見せる
  function attendanceOf(s, cfg, data) {
    const name = s.table_name;
    if (!name || !data.names.includes(name)) return null;
    const since = businessDayStart(Number(cfg.day_start_hour ?? 6));
    const entry = data.dayStatus[name];
    const status = entry && (entry.timestamp || 0) >= since ? entry.status : null;
    if (status === 'off' || status === 'paid_off') return { off: true };
    const r = data.ready;
    const fresh = r && (r.updatedAt || 0) >= since;
    // 出勤済み（内勤が早出の印を付けた・接客中）の人は、出勤時間を出さない
    const arrived = !!(fresh && r.arrived && r.arrived[name]);
    const soon = (t) => isPast(addMinutes(t, -LEAD_MIN)); // 出勤の60分前を過ぎたか
    // 半休：時間も「半休」も出さず、写真の明るさだけで「まだいない」ことが分かるようにする（出勤済みの印が付いた時も戻る）
    if (status === 'half_off' && !arrived) {
      const t = (fresh && r.times && r.times[name]) || '22:30';
      return soon(t) ? { time: '' } : { time: '', pending: true };
    }
    if (cfg.show_shift === false || arrived) return { time: '' };
    // 卓管理アプリで「出勤時間未定」にした人：時間は出さず、出勤済みになるまで写真を少し暗くしておく。
    // 卓管理アプリが今日の時刻を公開していて、その中にこの人の時刻が無い時だけ（前日の消し忘れで暗くならないように）
    const ov = data.shiftOverride && data.shiftOverride[name];
    if (ov && ov.mode === 'undetermined' && fresh && r.times && !r.times[name]) return { time: '', pending: true };
    // 卓管理アプリが公開している今日の時刻（通常の出勤時間・同伴を反映済み）を優先。
    // 今日分が無ければ出勤時間管理シートの時間。同伴かどうかは表示せず、出勤時間として見せる
    const today = fresh && r.times ? r.times[name] : '';
    const time = today || data.shiftStart[name] || '';
    // 出勤時刻を過ぎたら時間は出さない。出勤まで60分より先なら写真を少し暗くする
    return { time: time && !isPast(time) ? time : '', pending: !!time && !soon(time) };
  }

  const LEAD_MIN = 60; // 出勤の何分前から通常の明るさにするか（初回60分制に合わせる。滞在中に出勤すれば写真指名できるため）
  function addMinutes(hhmm, d) {
    const m = /^(\d{1,2}):(\d{2})$/.exec(hhmm);
    if (!m) return hhmm;
    const t = (((Number(m[1]) * 60 + Number(m[2]) + d) % 1440) + 1440) % 1440;
    return String(Math.floor(t / 60)).padStart(2, '0') + ':' + String(t % 60).padStart(2, '0');
  }

  // 深夜営業を考慮した比較（0〜5時台は前日の続きとして24時以降に回す）。JST固定
  function isPast(hhmm) {
    const m = /^(\d{1,2}):(\d{2})$/.exec(hhmm);
    if (!m) return false;
    const toMin = (h, mi) => (h < 6 ? h + 24 : h) * 60 + mi;
    const now = new Date(Date.now() + 9 * 3600000);
    return toMin(now.getUTCHours(), now.getUTCMinutes()) >= toMin(Number(m[1]), Number(m[2]));
  }

  function applyAttendance(site, cfg, data) {
    site.staff.forEach((s) => {
      const a = attendanceOf(s, cfg, data);
      document.querySelectorAll(`[data-staff="${CSS.escape(s.slug)}"]`).forEach((node) => {
        node.classList.toggle('is-off', !!(a && a.off));
        node.classList.toggle('is-pending', !!(a && a.pending));
        const badge = node.querySelector('.js-attendance');
        if (!badge) return;
        badge.className = 'attendance js-attendance' + (a && a.off ? ' is-off' : '');
        badge.textContent = !a ? '' : a.off ? '本日お休み' : a.time ? `${a.time}〜 出勤` : '';
        // 一覧では行の高さがそろうよう、連動中は空でも場所を残す
        badge.hidden = node.tagName === 'LI' ? !a : !badge.textContent;
      });
    });
  }

  // ---------- スタッフ一覧 ----------
  function renderStaff(site) {
    const inr = el('div', 'contentInr');
    const ul = el('ul', 'staffList');
    site.staff.filter((s) => s.visible !== false).forEach((s) => {
      const li = el('li', 'staffList-item');
      li.dataset.staff = s.slug;
      const a = el('a');
      a.href = 'profile.html?id=' + encodeURIComponent(s.slug);
      const th = el('div', 'rankingThum');
      const img = el('img');
      img.src = url(s.thumb || s.photos[0] || site.shop.default_photo);
      img.alt = s.name;
      img.loading = 'lazy';
      th.appendChild(img);
      th.appendChild(el('span', 'offLabel', '本日お休み'));
      const b = el('div', 'staffList-item__body');
      const h = el('h4', 'name', s.name);
      if (s.position) h.appendChild(el('span', null, s.position));
      const badge = el('p', 'attendance js-attendance');
      badge.hidden = true;
      b.append(h, badge);
      a.append(th, b);
      li.appendChild(a);
      ul.appendChild(li);
    });
    inr.appendChild(ul);
    main.replaceChildren(inr);
    sortBySales(site, ul);
  }

  // ===== 並び順：出勤確認票の「先月度売上」順（毎月自動） =====
  // 読み込めない・載っていない場合は管理画面の並び順のまま
  async function sortBySales(site, ul) {
    const cfg = site.shop.sales_sort || {};
    if (!cfg.enabled || !cfg.sheet_id) return;
    ul.classList.add('is-sorting');
    const reveal = () => ul.classList.remove('is-sorting');
    const timer = setTimeout(reveal, 3000); // 遅い時は待たずに表示（後から並び替え）
    try {
      const [sales, aliases] = await Promise.all([fetchSales(cfg.sheet_id), fetchAliases(site)]);
      if (!sales) return;
      const rank = (st) => {
        const keys = [st.table_name, st.name].filter(Boolean);
        for (const k of keys) {
          for (const n of [k, ...((aliases || {})[k] || [])]) if (sales.has(n)) return sales.get(n);
        }
        return null;
      };
      const order = site.staff.filter((st) => st.visible !== false).map((st, i) => ({ st, i, r: rank(st) }));
      order.sort((a, b) => {
        if (a.r && b.r) return b.r.value - a.r.value || a.r.row - b.r.row;
        if (a.r) return -1;
        if (b.r) return 1;
        return a.i - b.i;
      });
      for (const { st } of order) {
        const li = ul.querySelector(`[data-staff="${CSS.escape(st.slug)}"]`);
        if (li) ul.appendChild(li);
      }
    } catch (e) {
      console.warn('出勤確認票の売上を読み込めませんでした', e);
    } finally {
      clearTimeout(timer);
      reveal();
    }
  }

  // 当月の「出勤時間管理シート{月}月」タブ（無ければ前月タブ）から 名前→{value,row} を作る
  async function fetchSales(sheetId) {
    const jst = new Date(Date.now() + 9 * 3600000);
    const m = jst.getUTCMonth() + 1;
    for (const month of [m, m === 1 ? 12 : m - 1]) {
      try {
        const u = `https://docs.google.com/spreadsheets/d/${encodeURIComponent(sheetId)}/gviz/tq?tqx=out:csv&sheet=${encodeURIComponent('出勤時間管理シート' + month + '月')}&t=${Date.now()}`;
        const r = await fetch(u, { cache: 'no-store' });
        if (!r.ok) continue;
        const map = parseSalesCsv(await r.text(), month);
        if (map && map.size) return map;
      } catch (e) { /* 次の候補へ */ }
    }
    return null;
  }

  function parseCsv(text) {
    const rows = []; let row = [], cell = '', q = false;
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (q) {
        if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; }
        else cell += c;
      } else if (c === '"') q = true;
      else if (c === ',') { row.push(cell.trim()); cell = ''; }
      else if (c === '\n' || c === '\r') {
        if (c === '\r' && text[i + 1] === '\n') i++;
        row.push(cell.trim()); rows.push(row); row = []; cell = '';
      } else cell += c;
    }
    if (cell || row.length) { row.push(cell.trim()); rows.push(row); }
    return rows;
  }

  function parseSalesCsv(text, month) {
    const rows = parseCsv(text);
    // 別の月のタブが返ってきた場合（タブが無い時など）は使わない
    const first = rows.flat().find((c) => c);
    if (!first || !new RegExp('^' + month + '月').test(first)) return null;
    const hIdx = rows.findIndex((r) => r.some((c) => c.includes('先月度売上')));
    if (hIdx < 0) return null;
    const h = rows[hIdx];
    let salesCol = -1;
    h.forEach((c, i) => { if (c.includes('先月度売上')) salesCol = i; }); // 左右に2ブロックある時は右（当月）
    let nameCol = -1;
    h.forEach((c, i) => { if (i < salesCol && c.includes('従業員名')) nameCol = i; });
    if (nameCol < 0) return null;
    const map = new Map();
    for (let i = hIdx + 1; i < rows.length; i++) {
      const name = (rows[i][nameCol] || '').trim();
      if (name === '下限') break;
      if (!name || map.has(name)) continue;
      const v = parseFloat(String(rows[i][salesCol] || '').replace(/[,，\s万円]/g, ''));
      if (Number.isFinite(v)) map.set(name, { value: v, row: i });
    }
    return map;
  }

  async function fetchAliases(site) {
    const db = (site.shop.table_link || {}).db_url;
    if (!db) return {};
    try {
      const r = await fetch(db.replace(/\/+$/, '') + '/staffAliases.json', { cache: 'no-store' });
      return (r.ok && (await r.json())) || {};
    } catch (e) { return {}; }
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
    art.dataset.staff = s.slug;
    pw.appendChild(el('p', 'position bold', s.position || ''));
    const ttl = el('h2', 'ttl bold', s.name + ' ');
    ttl.appendChild(el('span', 'en', s.name_en || ''));
    pw.appendChild(ttl);
    const badge = el('p', 'attendance js-attendance');
    badge.hidden = true;
    pw.appendChild(badge);
    const box = el('div', 'profileBox');
    box.appendChild(el('h3', 'inrTtl en bold', 'PROFILE'));
    const list = el('ul', 'profileList');
    // 元サイトと同じく、未記載の項目も見出しは表示する（例：「年齢 : 歳」「身長 : cm」「血液型 :」）
    const add = (label, value) => list.appendChild(el('li', null, `${label} : ${value}`.trimEnd()));
    add('誕生日', s.birthday ? s.birthday.split('-').join(' - ') : '- -');
    add('年齢', ageText(s) || '歳');
    add('身長', (s.height ? s.height + ' ' : '') + 'cm');
    add('血液型', s.blood || '');
    add('出身地', s.birthplace || '');
    add('趣味・特技', s.hobby || '');
    add('メッセージ', s.message || '');
    const ig = el('li', 'instagramImg', 'Instagram :');
    list.appendChild(ig);
    if (s.instagram_qr) {
      const li = ig;
      const img = el('img');
      img.src = url(s.instagram_qr);
      img.alt = 'Instagram QR';
      li.appendChild(img);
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
