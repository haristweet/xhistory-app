(function () {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const el = (tag, cls, text) => {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  };
  const num = (n) => n.toLocaleString('ja-JP');
  const PAGE = 50;
  // 画面の外でも、この距離まで近づいたら先に用意する
  const AHEAD = { posts: '800px', media: '400px' };

  let data = { posts: [], user: '', media: new Map() };
  let index = []; // 検索・絞り込み用に前計算したもの
  let isSample = false;
  const view = { mode: 'all', year: 0, month: 0, range: false };
  let shown = [];
  let drawn = 0;
  let lastDay = '';
  let urls = [];

  // ---- 保存(本文のみ。画像はZIPの中にあるので保存しない) ----
  function db(mode, run) {
    return new Promise((resolve, reject) => {
      const open = indexedDB.open('xhistory', 1);
      open.onupgradeneeded = () => open.result.createObjectStore('archive');
      open.onerror = () => reject(open.error);
      open.onsuccess = () => {
        const tx = open.result.transaction('archive', mode);
        const req = run(tx.objectStore('archive'));
        tx.oncomplete = () => { open.result.close(); resolve(req.result); };
        tx.onerror = tx.onabort = () => { open.result.close(); reject(tx.error); };
      };
    });
  }

  // ---- 読み込み ----
  const ymd = (r) => `${r.y}-${String(r.m).padStart(2, '0')}-${String(r.d).padStart(2, '0')}`;
  const norm = (s) => s.normalize('NFKC').toLowerCase();

  function show(next, sample) {
    data = next;
    isSample = !!sample;
    index = data.posts.map((p) => {
      const d = new Date(p.time);
      return { p, y: d.getFullYear(), m: d.getMonth() + 1, d: d.getDate(), s: norm(p.text) };
    });
    Object.assign(view, { mode: 'all', year: 0, month: 0, range: false });
    $('q').value = $('kind').value = $('mineFrom').value = $('mineTo').value = '';
    // 日付の選択肢を、ポストがある期間にしぼる(postsは新しい順)
    const first = index[index.length - 1];
    for (const id of ['mineFrom', 'mineTo']) {
      $(id).min = ymd(first);
      $(id).max = ymd(index[0]);
    }
    $('sort').value = 'new';
    $('start').hidden = true;
    $('viewer').hidden = false;
    $('clear').textContent = sample ? 'サンプルを閉じる' : 'この端末から消す';
    render();
  }

  async function pick(files) {
    if (!files.length) return;
    $('error').textContent = '';
    const picks = document.querySelectorAll('[data-pick]');
    picks.forEach((b) => { b.disabled = true; });
    try {
      const next = await XArchive.load(files, (s) => { $('status').textContent = `${s}…`; });
      if (!next.posts.length) throw new Error('このアーカイブにはポストがありませんでした。');
      show(next);
      window.scrollTo(0, 0);
      $('status').textContent = '';
      try {
        await db('readwrite', (s) => s.put({ posts: next.posts, user: next.user }, 'latest'));
      } catch {
        $('error').textContent = 'この端末に保存できなかったため、次に開くときはもう一度ZIPを選んでください。';
      }
    } catch (e) {
      $('status').textContent = '';
      $('error').textContent = e instanceof SyntaxError ? 'ポストのデータを読み取れませんでした。ファイルが壊れている可能性があります。' : e.message;
    } finally {
      picks.forEach((b) => { b.disabled = false; });
      $('file').value = '';
    }
  }

  // ---- 絞り込みと表示 ----
  function render() {
    const words = norm($('q').value).split(/\s+/).filter(Boolean);
    const kind = $('kind').value;
    const sort = $('sort').value;
    const now = new Date();
    const base = index.filter((r) =>
      (!kind || (kind === 'media' ? r.p.media > 0 : r.p.kind === kind)) &&
      words.every((w) => r.s.includes(w)));

    const today = view.mode === 'today';
    $('periods').hidden = today;
    if (!today) renderPeriods(base);
    const from = view.range ? $('mineFrom').value : '';
    const to = view.range ? $('mineTo').value : '';
    const badRange = !today && from && to && from > to;
    $('rangeError').textContent = badRange ? '「ここまで」は「ここから」以降の日にしてください。' : '';
    shown = badRange ? [] : base.filter((r) => today
      ? r.m === now.getMonth() + 1 && r.d === now.getDate() && r.y !== now.getFullYear()
      : (!view.year || r.y === view.year) && (!view.month || r.m === view.month) &&
        (!from || ymd(r) >= from) && (!to || ymd(r) <= to));
    if (sort === 'old') shown.reverse();
    if (sort === 'likes') shown.sort((a, b) => b.p.likes - a.p.likes);

    document.querySelectorAll('[data-mode]').forEach((b) => b.setAttribute('aria-pressed', b.dataset.mode === view.mode));
    const label = today ? `${now.getMonth() + 1}月${now.getDate()}日のポスト ` : '';
    $('count').textContent = badRange ? '' : shown.length ? `${label}${num(shown.length)}件`
      : today && !words.length && !kind ? '今日と同じ日のポストはありません。' : '見つかりませんでした。条件を減らしてみてください。';
    renderAbout(badRange, today, from, to);
    $('mediaNote').hidden = isSample || data.media.size > 0 || !shown.some((r) => r.p.media);

    urls.forEach((u) => URL.revokeObjectURL(u));
    urls = [];
    mediaWatch.disconnect();
    $('list').textContent = '';
    drawn = 0;
    lastDay = '';
    drawMore();
  }

  // 件数に「いつの分か」「次に何を見るか」を添える
  function renderAbout(badRange, today, from, to) {
    const slash = (s) => s.replace(/-0?/g, '/');
    const conds = [];
    if ($('q').value.trim()) conds.push(`「${$('q').value.trim()}」`);
    if ($('kind').value) conds.push($('kind').selectedOptions[0].textContent);
    if (!today && view.year) conds.push(`${view.year}年${view.month ? `${view.month}月` : ''}`);
    if (!today && (from || to)) conds.push(`${slash(from)}〜${slash(to)}`);
    $('toggle').textContent = conds.length ? `絞り込み ${conds.length}` : '絞り込み';

    const lines = [];
    const next = [];
    if (conds.length) {
      lines.push(conds.join('・'));
      next.push(action('条件を消す', () => {
        Object.assign(view, { year: 0, month: 0, range: false });
        $('q').value = $('kind').value = $('mineFrom').value = $('mineTo').value = '';
      }));
    }
    if (shown.length && !badRange) {
      let first = shown[0];
      let last = shown[0];
      const tally = new Map();
      const unit = view.year ? 'm' : 'y';
      for (const r of shown) {
        if (r.p.time < first.p.time) first = r;
        if (r.p.time > last.p.time) last = r;
        tally.set(r[unit], (tally.get(r[unit]) || 0) + 1);
      }
      if (today) lines.push(`いちばん古いのは${new Date().getFullYear() - first.y}年前`);
      else if (!from && !to && !view.month) {
        const a = slash(ymd(first));
        const b = slash(ymd(last));
        lines.push(a === b ? a : `${a}〜${b}`);
        if (tally.size > 1) {
          const [top] = [...tally].reduce((x, y) => (y[1] > x[1] ? y : x));
          next.push(action(`いちばん多い${top}${unit === 'y' ? '年' : '月'}を見る`, () => {
            if (unit === 'y') Object.assign(view, { year: top, month: 0, range: false });
            else view.month = top;
          }));
        }
      }
    }
    $('about').textContent = lines.join(' / ');
    $('next').replaceChildren(...next);
  }

  function action(text, run) {
    const b = el('button', 'link', text);
    b.type = 'button';
    // 押したボタンは作り直しで消えるので、キーボードの位置は件数へ移す
    b.addEventListener('click', () => { run(); render(); $('count').focus({ preventScroll: true }); });
    return b;
  }

  function renderPeriods(rows) {
    const years = new Map(index.map((r) => [r.y, 0]));
    const months = Array(13).fill(0);
    for (const r of rows) {
      years.set(r.y, years.get(r.y) + 1);
      if (r.y === view.year) months[r.m]++;
    }
    const chip = (text, count, on, key, value) => {
      const b = el('button', '', text);
      b.type = 'button';
      b.append(el('small', '', num(count)));
      b.setAttribute('aria-pressed', on);
      b.disabled = !count && !on;
      b.dataset[key] = value;
      return b;
    };
    const focus = document.activeElement && { ...document.activeElement.dataset };
    const range = el('button', '', '期間を指定');
    range.type = 'button';
    range.dataset.range = '1';
    range.setAttribute('aria-pressed', view.range);
    range.setAttribute('aria-controls', 'range');
    $('range').hidden = !view.range;
    $('years').replaceChildren(chip('全期間', rows.length, !view.year && !view.range, 'year', 0), range,
      ...[...years].sort((a, b) => b[0] - a[0]).map(([y, n]) => chip(`${y}年`, n, y === view.year, 'year', y)));
    $('months').hidden = !view.year;
    $('months').replaceChildren(...(view.year ? months.slice(1).map((n, i) => chip(`${i + 1}月`, n, view.month === i + 1, 'month', i + 1)) : []));
    // 作り直しで失われるキーボードの位置を戻す
    for (const key of ['year', 'month', 'range']) {
      if (focus && focus[key]) document.querySelector(`[data-${key}="${focus[key]}"]`)?.focus({ preventScroll: true });
    }
  }

  function drawMore() {
    const byDay = $('sort').value !== 'likes';
    const out = document.createDocumentFragment();
    const thisYear = new Date().getFullYear();
    for (const r of shown.slice(drawn, drawn + PAGE)) {
      const date = new Date(r.p.time);
      const day = date.toLocaleDateString('ja-JP', { year: 'numeric', month: 'long', day: 'numeric', weekday: 'short' });
      if (byDay && day !== lastDay) {
        const h = el('h3', 'day', day);
        if (r.y < thisYear) h.append(el('span', '', view.mode === 'today' ? `${thisYear - r.y}年前の今日` : `${thisYear - r.y}年前`));
        out.append(h);
        lastDay = day;
      }
      out.append(drawPost(r.p, date, byDay ? '' : `${day} `));
    }
    drawn = Math.min(drawn + PAGE, shown.length);
    $('list').append(out);
    // 見張り直すと、まだ画面内なら続きがすぐ描かれる
    moreWatch.unobserve($('more'));
    if (drawn < shown.length) moreWatch.observe($('more'));
  }

  function drawPost(p, date, dayText) {
    const box = el('article', 'post');
    if (p.text) {
      const body = el('p');
      let at = 0;
      for (const m of p.text.matchAll(/https?:\/\/[^\s\u3000-\u303f\uff00-\uffef]+/g)) {
        body.append(p.text.slice(at, m.index), link(m[0], m[0]));
        at = m.index + m[0].length;
      }
      body.append(p.text.slice(at));
      box.append(body);
    }
    if (data.media.has(p.id)) {
      const m = el('div', 'media loading');
      m.dataset.id = p.id;
      box.append(m);
      mediaWatch.observe(m);
    }
    const meta = el('div', 'meta');
    const time = el('time', '', dayText + date.toLocaleTimeString('ja-JP', { hour: '2-digit', minute: '2-digit' }));
    time.dateTime = date.toISOString();
    meta.append(time);
    if (p.kind === 'reply') meta.append(el('span', '', '返信'));
    if (p.kind === 'repost') meta.append(el('span', '', 'リポスト'));
    if (p.media && !data.media.has(p.id)) meta.append(el('span', '', '画像・動画あり'));
    if (p.likes) meta.append(el('span', '', `いいね ${num(p.likes)}`));
    if (p.reposts && p.kind !== 'repost') meta.append(el('span', '', `リポスト ${num(p.reposts)}`));
    if (!isSample) meta.append(link(`https://x.com/${data.user || 'i/web'}/status/${p.id}`, 'Xで見る'));
    box.append(meta);
    return box;
  }

  function link(href, text) {
    const a = el('a', '', text);
    a.href = href;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    return a;
  }

  async function drawMedia(box) {
    for (const item of data.media.get(box.dataset.id) || []) {
      try {
        const blob = await XArchive.readMedia(item);
        if (!box.isConnected) return;
        if (!blob) continue;
        const url = URL.createObjectURL(blob);
        urls.push(url);
        const video = blob.type.startsWith('video/');
        const n = el(video ? 'video' : 'img');
        if (video) { n.controls = true; n.playsInline = true; n.preload = 'metadata'; } else n.alt = '添付画像';
        n.src = url;
        box.append(n);
      } catch {
        box.append(el('span', 'note', '添付を読み込めませんでした。'));
      }
    }
    box.classList.remove('loading');
  }

  const moreWatch = new IntersectionObserver((es) => { if (es.some((e) => e.isIntersecting)) drawMore(); }, { rootMargin: AHEAD.posts });
  const mediaWatch = new IntersectionObserver((es) => {
    for (const e of es) if (e.isIntersecting) { mediaWatch.unobserve(e.target); drawMedia(e.target); }
  }, { rootMargin: AHEAD.media });

  // ---- 操作 ----
  function tab(name) {
    $('mine').hidden = name !== 'mine';
    $('others').hidden = name !== 'others';
    document.querySelectorAll('[data-tab]').forEach((b) => b.setAttribute('aria-pressed', b.dataset.tab === name));
  }
  document.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.tab) tab(b.dataset.tab);
    else if (b.id === 'toggle') { $('panel').hidden = !$('panel').hidden; b.setAttribute('aria-expanded', !$('panel').hidden); }
    else if ('pick' in b.dataset) $('file').click();
    else if (b.dataset.mode) { view.mode = b.dataset.mode; render(); }
    else if (b.dataset.year) { view.year = +b.dataset.year; view.month = 0; view.range = false; render(); }
    else if (b.dataset.range) { Object.assign(view, { year: 0, month: 0, range: !view.range }); render(); }
    else if (b.dataset.month) { view.month = view.month === +b.dataset.month ? 0 : +b.dataset.month; render(); }
  });
  $('file').addEventListener('change', (e) => pick([...e.target.files]));
  document.addEventListener('dragover', (e) => e.preventDefault());
  document.addEventListener('drop', (e) => { e.preventDefault(); if (!$('mine').hidden) pick([...e.dataTransfer.files]); });
  let wait;
  $('q').addEventListener('input', () => { clearTimeout(wait); wait = setTimeout(render, 150); });
  $('kind').addEventListener('change', render);
  for (const id of ['sort', 'mineFrom', 'mineTo']) $(id).addEventListener('change', render);

  $('clear').addEventListener('click', async () => {
    if (!isSample) {
      if (!confirm('この端末に保存したポストを消しますか?\nXのポストと、元のZIPファイルは消えません。')) return;
      try { await db('readwrite', (s) => s.clear()); } catch { $('error').textContent = '消せませんでした。もう一度お試しください。'; return; }
    }
    location.reload();
  });

  $('sample').addEventListener('click', () => {
    const now = new Date();
    const at = (years, days, h) => new Date(now.getFullYear() - years, now.getMonth(), now.getDate() - days, h, 24).getTime();
    const rows = [
      [0, 3, 21, '(サンプル)今年いちばん聴いたアルバムを決める時期が来た', 'post', 12],
      [1, 0, 8, '(サンプル)朝の空気が冷たくて気持ちいい', 'post', 8],
      [1, 40, 23, '(サンプル)@friend それ、来週いっしょに行こう', 'reply', 1],
      [3, 0, 19, '(サンプル)帰り道に見つけた喫茶店のプリンが最高だった', 'post', 35],
      [5, 120, 12, 'RT @friend: (サンプル)夏フェスの写真をまとめました', 'repost', 0],
      [8, 0, 22, '(サンプル)はじめてのポスト。よろしくお願いします', 'post', 3],
    ];
    show({ user: '', media: new Map(), posts: rows.map(([y, d, h, text, kind, likes], i) => ({ id: String(i), time: at(y, d, h), text, kind, likes, reposts: 0, media: 0 })) }, true);
  });

  // ---- ほかの人 ----
  // 前に入れた人。この端末にだけ、名前だけを最近使った順に残す
  const PEOPLE_MAX = 10;
  const UNDO_MS = 8000;
  let people = [];
  try {
    const saved = JSON.parse(localStorage.getItem('people'));
    if (Array.isArray(saved)) people = saved.filter((n) => typeof n === 'string' && XArchive.parseUser(n) === n).slice(0, PEOPLE_MAX);
  } catch { /* 保存できない設定のブラウザ */ }
  const same = (a, b) => a.toLowerCase() === b.toLowerCase();
  let undoTimer;
  let undoList = null;

  function setPeople(next) {
    people = next;
    try { localStorage.setItem('people', JSON.stringify(people)); } catch { /* 同上 */ }
    renderPeople();
  }
  function renderPeople() {
    const button = (text, run) => {
      const b = el('button', '', text);
      b.type = 'button';
      b.addEventListener('click', run);
      return b;
    };
    const chips = people.map((name) => {
      const box = el('span', 'person');
      const pick = button(`@${name}`, () => { $('user').value = `@${name}`; $('userError').textContent = ''; markPerson(); });
      pick.dataset.person = name;
      const del = button('×', () => removePeople(people.filter((n) => n !== name), `@${name} を消しました`));
      del.setAttribute('aria-label', `@${name} を消す`);
      box.append(pick, del);
      return box;
    });
    if (people.length > 1) chips.push(button('すべて消す', () => removePeople([], 'すべて消しました')));
    $('people').replaceChildren(...chips);
    $('people').hidden = !people.length;
    markPerson();
  }
  function markPerson() {
    const user = XArchive.parseUser($('user').value);
    for (const b of document.querySelectorAll('[data-person]')) b.setAttribute('aria-pressed', same(b.dataset.person, user));
  }
  function removePeople(next, text) {
    undoList = people;
    setPeople(next);
    $('undo').hidden = false;
    $('undoText').textContent = text;
    $('undoButton').focus({ preventScroll: true });
    clearTimeout(undoTimer);
    undoTimer = setTimeout(closeUndo, UNDO_MS);
  }
  function closeUndo() {
    clearTimeout(undoTimer);
    undoList = null;
    $('undo').hidden = true;
  }
  $('undoButton').addEventListener('click', () => { if (undoList) setPeople(undoList); closeUndo(); });
  $('user').addEventListener('input', markPerson);
  renderPeople();

  const Y = new Date().getFullYear();
  for (let y = Y; y >= 2006; y--) $('year').append(new Option(`${y}年`, y));
  $('year').addEventListener('change', () => {
    const y = $('year').value;
    $('from').value = y && `${y}-01-01`;
    $('to').value = y && `${y}-12-31`;
  });
  for (const id of ['from', 'to']) $(id).addEventListener('change', () => { $('year').value = ''; });
  $('search').addEventListener('submit', (e) => {
    e.preventDefault();
    const user = XArchive.parseUser($('user').value);
    const from = $('from').value;
    const to = $('to').value;
    const badDate = from && to && from > to;
    $('userError').textContent = user ? '' : 'ユーザー名を「@username」の形で入れてください。';
    $('dateError').textContent = badDate ? '「ここまで」は「ここから」より後の日にしてください。' : '';
    if (!user) return $('user').focus();
    if (badDate) return $('to').focus();
    closeUndo();
    setPeople([user, ...people.filter((n) => !same(n, user))].slice(0, PEOPLE_MAX));
    $('people').scrollLeft = 0;
    window.open(XArchive.searchUrl({ user, from, to, words: $('words').value, type: $('type').value }), '_blank', 'noopener');
  });

  // ---- 配色 ----
  const GROUPS = { '': '標準', x: 'TwitterとX', light: '明るい', dark: '暗い' };
  const themes = [{ id: '', group: '', name: '端末に合わせる' }, ...XTheme.LIST];
  for (const [group, title] of Object.entries(GROUPS)) {
    const grid = el('div', 'grid');
    for (const t of themes.filter((x) => x.group === group)) {
      const card = el('label', t.id ? 'swatch' : 'swatch standard');
      const radio = el('input');
      radio.type = 'radio';
      radio.name = 'theme';
      radio.value = t.id;
      if (t.colors) XTheme.KEYS.forEach((k, i) => card.style.setProperty(`--${k}`, t.colors[i]));
      card.append(radio, el('i'), t.name);
      grid.append(card);
    }
    $('swatches').append(el('h3', '', title), grid);
  }
  function choose(id) {
    XTheme.set(id);
    const t = themes.find((x) => x.id === XTheme.current);
    const radio = document.querySelector(`[name="theme"][value="${t.id}"]`);
    radio.checked = true;
    $('colorName').textContent = t.name;
    return radio;
  }
  function showColors(open) {
    $('colors').hidden = !open;
    $('color').setAttribute('aria-expanded', open);
    document.body.classList.toggle('picking', open);
    const at = open ? choose(XTheme.current) : $('color');
    if (open) at.scrollIntoView({ block: 'nearest' });
    at.focus({ preventScroll: true });
  }
  $('color').addEventListener('click', () => showColors($('colors').hidden));
  $('colorClose').addEventListener('click', () => showColors(false));
  $('colors').addEventListener('keydown', (e) => { if (e.key === 'Escape') showColors(false); });
  $('swatches').addEventListener('change', (e) => choose(e.target.value));
  $('shuffle').addEventListener('click', () => {
    const rest = XTheme.LIST.filter((t) => t.id !== XTheme.current);
    choose(rest[Math.floor(Math.random() * rest.length)].id).closest('.swatch').scrollIntoView({ block: 'nearest' });
  });

  // ---- 前回の続き ----
  db('readonly', (s) => s.get('latest')).then((saved) => {
    if (saved && $('viewer').hidden) show({ ...saved, media: new Map() });
  }).catch(() => {});
})();
