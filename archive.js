// Xアーカイブ(ZIP)の読み取り。DOMには触れない。
(function (root) {
  'use strict';

  // ---- ZIP: 目次だけ先に読み、必要なファイルだけ取り出す(数GBでも全体を読み込まない) ----
  async function view(blob, start, end) {
    return new DataView(await blob.slice(start, end).arrayBuffer());
  }
  const u64 = (v, o) => Number(v.getBigUint64(o, true));

  async function openZip(blob) {
    const tailStart = Math.max(0, blob.size - 65557);
    const tail = await view(blob, tailStart, blob.size);
    let e = tail.byteLength - 22;
    while (e >= 0 && tail.getUint32(e, true) !== 0x06054b50) e--;
    if (e < 0) throw new Error('ZIPファイルとして読めませんでした。ダウンロードが途中で切れていないか確認してください。');
    let size = tail.getUint32(e + 12, true);
    let offset = tail.getUint32(e + 16, true);
    if (e >= 20 && tail.getUint32(e - 20, true) === 0x07064b50) {
      const at = u64(tail, e - 12);
      const z = await view(blob, at, at + 56);
      if (z.byteLength < 56 || z.getUint32(0, true) !== 0x06064b50) throw new Error('ZIPの目次が壊れています。');
      size = u64(z, 40);
      offset = u64(z, 48);
    }
    const dir = await view(blob, offset, offset + size);
    const utf8 = new TextDecoder();
    const entries = [];
    let p = 0;
    while (p + 46 <= dir.byteLength && dir.getUint32(p, true) === 0x02014b50) {
      const nameLen = dir.getUint16(p + 28, true);
      const extraLen = dir.getUint16(p + 30, true);
      const commentLen = dir.getUint16(p + 32, true);
      const entry = {
        name: utf8.decode(new Uint8Array(dir.buffer, p + 46, nameLen)),
        method: dir.getUint16(p + 10, true),
        packed: dir.getUint32(p + 20, true),
        offset: dir.getUint32(p + 42, true),
      };
      const fullSize = dir.getUint32(p + 24, true);
      // ZIP64: 32bitに収まらない値だけが、この順番で拡張領域に入る
      let x = p + 46 + nameLen;
      const xEnd = x + extraLen;
      while (x + 4 <= xEnd) {
        const id = dir.getUint16(x, true);
        const len = dir.getUint16(x + 2, true);
        if (id === 1) {
          let q = x + 4;
          if (fullSize === 0xffffffff) q += 8;
          if (entry.packed === 0xffffffff) { entry.packed = u64(dir, q); q += 8; }
          if (entry.offset === 0xffffffff) entry.offset = u64(dir, q);
        }
        x += 4 + len;
      }
      entries.push(entry);
      p = xEnd + commentLen;
    }
    return entries;
  }

  async function readEntry(blob, entry, type) {
    const h = await view(blob, entry.offset, entry.offset + 30);
    if (h.byteLength < 30 || h.getUint32(0, true) !== 0x04034b50) throw new Error('ZIPの中身が壊れています。');
    const start = entry.offset + 30 + h.getUint16(26, true) + h.getUint16(28, true);
    const body = blob.slice(start, start + entry.packed, type);
    if (entry.method === 0) return body;
    if (entry.method !== 8) throw new Error('対応していない圧縮形式です。');
    const stream = body.stream().pipeThrough(new DecompressionStream('deflate-raw'));
    const out = await new Response(stream).blob();
    return out.slice(0, out.size, type);
  }

  // ---- 中身の解釈 ----
  // 各ファイルは「window.YTD.tweets.part0 = [ ... ]」の形
  function parseYtd(text) {
    const eq = text.indexOf('=');
    const json = /^\s*[[{]/.test(text) ? text : text.slice(eq + 1);
    return JSON.parse(json.trim().replace(/;$/, ''));
  }

  const MONTHS = { Jan: 0, Feb: 1, Mar: 2, Apr: 3, May: 4, Jun: 5, Jul: 6, Aug: 7, Sep: 8, Oct: 9, Nov: 10, Dec: 11 };
  function parseDate(s) {
    const m = /^\w{3} (\w{3}) (\d{1,2}) (\d\d):(\d\d):(\d\d) \+0000 (\d{4})$/.exec(s || '');
    return m ? Date.UTC(+m[6], MONTHS[m[1]], +m[2], +m[3], +m[4], +m[5]) : Date.parse(s);
  }

  const decode = (s) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&');

  function expand(text, urls) {
    for (const u of urls || []) {
      const short = u.url || u.shortUrl;
      const long = u.expanded_url || u.expandedUrl;
      if (short && long) text = text.split(short).join(long);
    }
    return text;
  }

  function toPost(row) {
    const t = row.tweet || row;
    const id = t.id_str || t.id;
    const time = parseDate(t.created_at);
    if (!id || !Number.isFinite(time)) return null;
    const media = (t.extended_entities && t.extended_entities.media) || (t.entities && t.entities.media) || [];
    let text = t.full_text || t.text || '';
    for (const m of media) if (m.url) text = text.split(m.url).join('');
    text = decode(expand(text, t.entities && t.entities.urls)).trim();
    const repost = /^RT @\w+:/.test(text);
    return {
      id: String(id),
      time,
      text,
      kind: repost ? 'repost' : (t.in_reply_to_status_id_str || t.in_reply_to_status_id || t.in_reply_to_screen_name) ? 'reply' : 'post',
      likes: Number(t.favorite_count) || 0,
      reposts: Number(t.retweet_count) || 0,
      media: media.length,
    };
  }

  // 長文ポストは本文が途中で切れているので、別ファイルの全文に差し替える。
  // ポストIDの対応表はないため、時刻の近さと書き出しの一致で結びつける。
  function applyNotes(posts, notes) {
    const list = [];
    for (const row of notes) {
      const n = row.noteTweet || row;
      if (!n.core || !n.core.text) continue;
      list.push({ time: Date.parse(n.createdAt), text: decode(expand(n.core.text, n.core.urls)) });
    }
    if (!list.length) return;
    const squash = (s) => s.replace(/\s+/g, '');
    for (const p of posts) {
      if (p.kind === 'repost' || p.text.length < 100) continue;
      const head = squash(p.text.replace(/^(@\w+\s+)+/, '')).slice(0, 60);
      const hit = list.find((n) => Math.abs(n.time - p.time) < 60000 && squash(n.text.replace(/^(@\w+\s+)+/, '')).startsWith(head));
      if (hit && hit.text.length > p.text.length) p.text = hit.text;
    }
  }

  const base = (name) => name.split('/').pop();
  const isPosts = (name) => /^(tweets?|community-tweet)(-part\d+)?\.js$/.test(base(name));
  const isNotes = (name) => /^note-tweet(-part\d+)?\.js$/.test(base(name));

  async function load(files, onStep) {
    const step = onStep || (() => {});
    const sources = []; // { name, text() }
    const media = new Map(); // ポストID -> [{ blob, entry }]
    for (const file of files) {
      const sig = await view(file, 0, 4);
      const zip = sig.byteLength === 4 && sig.getUint16(0, true) === 0x4b50;
      if (!zip) {
        if (/\.zip$/i.test(file.name)) throw new Error('ZIPファイルとして読めませんでした。ダウンロードが途中で切れていないか確認してください。');
        sources.push({ name: file.name, text: () => file.text() });
        continue;
      }
      step('ZIPの目次を読んでいます');
      for (const entry of await openZip(file)) {
        if (entry.name.startsWith('__MACOSX/')) continue;
        const m = /(?:^|\/)(?:community_)?tweets?_media\/(\d+)-[^/]+$/.exec(entry.name);
        if (m) {
          if (!media.has(m[1])) media.set(m[1], []);
          media.get(m[1]).push({ blob: file, entry });
        } else if (/(^|\/)data\/[^/]+\.js$/.test(entry.name)) {
          sources.push({ name: entry.name, text: async () => (await readEntry(file, entry)).text() });
        }
      }
    }
    const postFiles = sources.filter((s) => isPosts(s.name));
    if (!postFiles.length) throw new Error('ポストのデータ(tweets.js)が見つかりませんでした。Xからダウンロードしたアーカイブを選んでください。');

    const byId = new Map();
    for (let i = 0; i < postFiles.length; i++) {
      step(`ポストを読んでいます(${i + 1}/${postFiles.length})`);
      for (const row of parseYtd(await postFiles[i].text())) {
        const p = toPost(row);
        if (p) byId.set(p.id, p);
      }
    }
    const posts = [...byId.values()].sort((a, b) => b.time - a.time);

    for (const s of sources.filter((x) => isNotes(x.name))) applyNotes(posts, parseYtd(await s.text()));
    let user = '';
    const account = sources.find((s) => base(s.name) === 'account.js');
    if (account) {
      const row = parseYtd(await account.text())[0];
      user = (row && row.account && row.account.username) || '';
    }
    return { posts, user, media };
  }

  const TYPES = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp', mp4: 'video/mp4' };
  async function readMedia(item) {
    const type = TYPES[item.entry.name.split('.').pop().toLowerCase()];
    return type ? readEntry(item.blob, item.entry, type) : null;
  }

  // ---- ほかの人のポスト: Xの検索URL ----
  function parseUser(input) {
    const s = input.trim();
    const m = /^(?:https?:\/\/)?(?:www\.|mobile\.)?(?:x|twitter)\.com\/@?(\w+)/i.exec(s) || /^[@＠]?(\w+)$/.exec(s);
    return m && m[1].length <= 20 ? m[1] : '';
  }

  // Xの since/until はUTCの日付。手元の日付をそのまま渡すと日本では朝9時までの分が
  // ずれるため、指定した期間を必ず含むように広げる。
  function searchUrl({ user, from, to, words, type }) {
    const day = (d) => d.toISOString().slice(0, 10);
    const local = (s, plus) => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d + plus); };
    const q = [];
    if (words && words.trim()) q.push(words.trim());
    q.push(`from:${user}`);
    if (from) q.push(`since:${day(local(from, 0))}`);
    if (to) q.push(`until:${day(new Date(local(to, 1).getTime() + 86400000 - 1))}`);
    if (type === 'noreply') q.push('-filter:replies');
    if (type === 'media') q.push('filter:media');
    return `https://x.com/search?q=${encodeURIComponent(q.join(' '))}&src=typed_query&f=live`;
  }

  root.XArchive = { load, readMedia, parseUser, searchUrl };
})(globalThis);
