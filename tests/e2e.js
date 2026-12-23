const { chromium } = require('playwright');
const { execFileSync } = require('child_process');
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { pathToFileURL } = require('url');

(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'xhistory-'));
  const make = (name, ...a) => { const f = path.join(dir, name); execFileSync('python3', [path.join(__dirname, 'make_zip.py'), f, ...a]); return f; };
  const zip = make('a.zip');
  const zip64 = make('b.zip', 'zip64');
  const broken = path.join(dir, 'broken.zip');
  fs.writeFileSync(broken, fs.readFileSync(zip).subarray(0, 500));
  const shots = process.env.SHOTS;

  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, timezoneId: 'Asia/Tokyo', locale: 'ja-JP' });
  const page = await ctx.newPage();
  await page.clock.setFixedTime(new Date('2026-12-23T03:00:00Z'));
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  const shot = async (n) => { if (shots) await page.screenshot({ path: path.join(shots, `${n}.png`) }); };
  const count = (t) => page.locator('#count', { hasText: t }).waitFor({ timeout: 5000 });
  const noSideScroll = async () => assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), '横にはみ出している');

  await page.goto(pathToFileURL(path.join(__dirname, '..', 'index.html')).href);
  await shot('start'); await noSideScroll();

  // サンプル
  await page.click('#sample'); await count('6件');
  await shot('list'); await noSideScroll();
  // 開いた直後からポストが見える(画面の上半分に最初の1件が入る)
  assert((await page.locator('.post').first().boundingBox()).y < 844 / 2, '最初のポストが下すぎる');
  await page.click('[data-mode=today]'); await count('12月23日のポスト 3件');
  await shot('today');
  await page.click('#clear'); await page.locator('#start').waitFor();

  // 壊れたZIP
  await page.setInputFiles('#file', broken);
  await page.locator('#error', { hasText: 'ZIPファイルとして読めません' }).waitFor();

  // ZIP / ZIP64: 重複を除いて 5 + 200 件
  for (const f of [zip64, zip]) {
    await page.setInputFiles('#file', f);
    // 1つ前のZIPの「205件」を見てしまわないよう、読み込みの完了を待つ
    await page.waitForFunction(() => !document.querySelector('[data-pick]:disabled'));
    await count(/^205件$/);
    assert.equal(await page.textContent('#error'), '');
    assert((await page.textContent('#list')).includes('おわり'), '長文の全文');
  }
  assert.equal(await page.textContent('#about'), '2015/1/1〜2023/3/3');
  await page.click('text=いちばん多い2015年を見る'); await count(/^200件$/);
  assert.equal(await page.textContent('#toggle'), '絞り込み 1');
  await shot('about');
  await page.click('text=条件を消す'); await count(/^205件$/);
  assert.equal(await page.textContent('#toggle'), '絞り込み');
  await page.click('#toggle');
  await page.fill('#q', '写真'); await count(/^1件$/);
  await page.waitForFunction(() => [...document.querySelectorAll('.media img')].filter((i) => i.naturalWidth === 80).length === 2);
  // 見えているボタンとリンクは指で押せる高さ
  assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll('button, .meta a, input, select')]
    .filter((e) => e.offsetParent && e.getBoundingClientRect().height < 48).map((e) => e.textContent)), []);
  await shot('media'); await noSideScroll();
  await page.fill('#q', ''); await count('205件');

  await page.selectOption('#kind', 'reply'); await count(/^1件$/);
  await page.selectOption('#kind', 'repost'); await count(/^1件$/);
  await page.selectOption('#kind', '');
  await page.selectOption('#sort', 'likes');
  assert((await page.locator('.post').first().textContent()).includes('写真'));
  await page.selectOption('#sort', 'new');
  await page.click('[data-year="2020"]'); await count(/^3件$/);
  await page.click('[data-month="6"]'); await count(/^3件$/);
  await shot('year'); await noSideScroll();

  // 期間を指定: 両端の日を含む。片方だけでもよい
  await page.click('[data-range]'); await count('205件');
  await page.fill('#mineFrom', '2020-06-02'); await count(/^3件$/);
  await page.fill('#mineTo', '2020-06-03'); await count(/^2件$/);
  await page.selectOption('#sort', 'old');
  assert((await page.locator('.post').first().textContent()).includes('返信です'));
  await shot('range'); await noSideScroll();
  await page.fill('#q', '拡散'); await count(/^1件$/);
  await page.fill('#q', '');
  await page.fill('#mineTo', '2020-06-01');
  await page.locator('#rangeError', { hasText: '以降の日' }).waitFor();
  assert.equal(await page.locator('.post').count(), 0);
  // 日本時間の23日(UTCでは22日)
  await page.fill('#mineFrom', '2018-12-23'); await page.fill('#mineTo', '2018-12-23'); await count(/^1件$/);
  await page.selectOption('#sort', 'new');
  await page.click('[data-year="2020"]'); await count(/^3件$/);
  assert(!await page.locator('#range').isVisible());

  // 続きの読み込み
  await page.click('[data-year="0"]'); await count('205件');
  for (let i = 0; i < 10 && await page.locator('.post').count() < 205; i++) { await page.evaluate(() => scrollTo(0, document.body.scrollHeight)); await page.waitForTimeout(100); }
  assert.equal(await page.locator('.post').count(), 205);

  // UTCでは22日でも日本時間の23日として出る。HTMLは文字として表示
  await page.click('[data-mode=today]'); await count('12月23日のポスト 1件');
  const text = await page.textContent('#list');
  assert(text.includes('8年前の今日') && text.includes('<b>&') && text.includes('https://example.com/page'), text);
  assert.equal(await page.evaluate(() => window.pwned), undefined);
  assert.equal(await page.getAttribute('.meta a', 'href'), 'https://x.com/tester/status/1');

  // 再読み込みしても残り、消せる
  await page.reload(); await count('205件');
  assert(await page.locator('#mediaNote').isVisible());
  page.once('dialog', (d) => d.accept());
  await page.click('#clear'); await page.locator('#start').waitFor();
  await page.reload(); assert(await page.locator('#start').isVisible());

  // 配色: 全部を選んで切り替わること、文字のコントラストが4.5:1以上あること
  await page.click('#color');
  const bad = await page.evaluate(() => {
    const lum = (h) => { const [r, g, b] = [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255).map((x) => (x <= .04045 ? x / 12.92 : ((x + .055) / 1.055) ** 2.4)); return .2126 * r + .7152 * g + .0722 * b; };
    const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + .05) / (y + .05); };
    const out = [];
    for (const t of XTheme.LIST) {
      document.querySelector(`[name=theme][value="${t.id}"]`).click();
      const got = Object.fromEntries(XTheme.KEYS.map((k) => [k, getComputedStyle(document.documentElement).getPropertyValue(`--${k}`).trim()]));
      if (got.bg !== t.colors[0]) out.push(`${t.id} 切り替わらない`);
      for (const [a, b] of [['text', 'bg'], ['text', 'field'], ['sub', 'bg'], ['sub', 'field'], ['accent', 'bg'], ['on', 'accent'], ['bad', 'bg']]) {
        if (!(ratio(got[a], got[b]) >= 4.5)) out.push(`${t.id} ${a}/${b} ${ratio(got[a], got[b])}`);
      }
    }
    return out;
  });
  assert.deepEqual(bad, []);
  await page.click('.swatch:has([value="dracula"])');
  assert.equal(await page.evaluate(() => getComputedStyle(document.querySelector('.standard')).backgroundColor), 'rgb(247, 245, 240)');
  await shot('colors'); await noSideScroll();
  await page.click('#shuffle');
  assert.notEqual(await page.textContent('#colorName'), 'Dracula');
  await page.click('.swatch:has([value="dracula"])');
  await page.keyboard.press('ArrowDown'); assert.equal(await page.textContent('#colorName'), 'Monokai');
  await page.keyboard.press('Escape'); assert(!await page.locator('#colors').isVisible());
  await page.reload();
  assert.equal(await page.evaluate(() => getComputedStyle(document.body).backgroundColor), 'rgb(39, 40, 34)');
  await page.click('#color'); await page.click('.swatch:has([value=""])'); await page.click('#colorClose');
  assert.equal(await page.evaluate(() => getComputedStyle(document.body).backgroundColor), 'rgb(247, 245, 240)');

  // 開発の裏側(GitHubなど)へのリンクを画面に出さない
  assert.equal(await page.locator('a[href*="github"]').count(), 0);

  // 版番号がすべてそろっている
  const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
  const version = (await page.textContent('.version')).slice(1);
  assert.deepEqual([...html.matchAll(/\?v=([\d.]+)/g)].map((m) => m[1]), Array(4).fill(version));
  assert(fs.readFileSync(path.join(__dirname, '..', 'README.md'), 'utf8').includes(`**v${version}**`));

  // ほかの人
  await page.click('[data-tab=others]');
  await page.click('#search .primary');
  assert(await page.locator('#userError').textContent());
  await page.fill('#user', 'https://x.com/someone?s=20');
  await page.selectOption('#year', '2015');
  await page.fill('#words', '音楽');
  await shot('others'); await noSideScroll();
  await page.evaluate(() => { window.open = (u) => { window.opened = u; }; });
  await page.click('#search .primary');
  const q = new URL(await page.evaluate(() => window.opened)).searchParams.get('q');
  assert.equal(q, '音楽 from:someone since:2014-12-31 until:2016-01-01');

  // 前に入れた人: 最近の順に残り、大文字小文字ちがいは重ねない。選ぶ・消す・戻す
  const names = () => page.locator('[data-person]').allTextContents();
  assert.deepEqual(await names(), ['@someone']);
  for (const n of ['@bbb', 'ccc', 'SomeOne']) { await page.fill('#user', n); await page.click('#search .primary'); }
  assert.deepEqual(await names(), ['@SomeOne', '@ccc', '@bbb']);
  await page.click('text="@bbb"');
  assert.equal(await page.inputValue('#user'), '@bbb');
  assert.equal(await page.getAttribute('[data-person=bbb]', 'aria-pressed'), 'true');
  await page.click('[aria-label="@ccc を消す"]');
  assert.deepEqual(await names(), ['@SomeOne', '@bbb']);
  await shot('people'); await noSideScroll();
  assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll('#people button, #undo button')]
    .filter((e) => { const r = e.getBoundingClientRect(); return r.height < 48 || r.width < 48; }).map((e) => e.textContent)), []);
  await page.click('#undoButton');
  assert.deepEqual(await names(), ['@SomeOne', '@ccc', '@bbb']);
  await page.click('[aria-label="@ccc を消す"]');
  await page.reload(); await page.click('[data-tab=others]');
  assert.deepEqual(await names(), ['@SomeOne', '@bbb']);
  await page.click('text=すべて消す');
  assert(!await page.locator('#people').isVisible());
  await page.evaluate(() => { window.open = () => {}; });
  for (let i = 0; i < 12; i++) { await page.fill('#user', `user${i}`); await page.click('#search .primary'); }
  assert.equal((await names()).length, 10); assert.equal((await names())[0], '@user11'); await noSideScroll();

  assert.deepEqual(errors, []);
  await browser.close();
  fs.rmSync(dir, { recursive: true });
  console.log('OK');
})().catch((e) => { console.error(e); process.exit(1); });
