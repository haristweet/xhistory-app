// 配色。最初の描画より前に当てるため、headで読み込む。
(function (root) {
  'use strict';
  const KEYS = ['bg', 'field', 'text', 'sub', 'accent', 'on', 'bad'];
  // [id, 分類, 名前, 明暗, 色(KEYSの順)]
  // 元の配色のままだと読みにくい色は、4.5:1以上になるまで明るさだけ寄せてある(テストで確認)
  const LIST = [
    ['twitter', 'x', "旧Twitter", 'light', 'ffffff e8f1f8 14171a 5d6d7b 167ab8 ffffff e0245e'],
    ['x-dim', 'x', "X ダークブルー", 'dark', '15202b 273340 f7f9f9 909ca9 1d9bf0 15202b f6424d'],
    ['x-black', 'x', "X ブラック", 'dark', '000000 202327 e7e9ea 868b8f 1d9bf0 000000 f4212e'],
    ['github-light', 'light', "GitHub Light", 'light', 'ffffff eff2f5 1f2328 59636e 0969da ffffff d1242f'],
    ['solarized-light', 'light', "Solarized Light", 'light', 'fdf6e3 eee8d5 556b71 586b72 2075b0 fdf6e3 d3302d'],
    ['gruvbox-light', 'light', "Gruvbox Light", 'light', 'fbf1c7 ebdbb2 3c3836 695e55 af3a03 fbf1c7 9d0006'],
    ['catppuccin-latte', 'light', "Catppuccin Latte", 'light', 'eff1f5 dce0e8 4c4f69 5e6174 8839ef eff1f5 d20f39'],
    ['rose-pine-dawn', 'light', "Rosé Pine Dawn", 'light', 'faf4ed f2e9e1 575279 696680 7a6890 faf4ed a2596e'],
    ['gameboy', 'light', "ゲームボーイ", 'light', '9bbc0f 8bac0f 0f380f 1e3d1e 244a24 9bbc0f 0f380f'],
    ['dracula', 'dark', "Dracula", 'dark', '282a36 44475a f8f8f2 afb7d1 ff79c6 282a36 ff5757'],
    ['monokai', 'dark', "Monokai", 'dark', '272822 3e3d32 f8f8f2 aba89d a6e22e 272822 fa4b8a'],
    ['nord', 'dark', "Nord", 'dark', '2e3440 3b4252 eceff4 d8dee9 88c0d0 2e3440 d08a91'],
    ['one-dark', 'dark', "One Dark", 'dark', '282c34 3e4451 abb2bf afb3b9 61afef 282c34 e1727b'],
    ['tokyo-night', 'dark', "Tokyo Night", 'dark', '1a1b26 24283b c0caf5 898fac 7aa2f7 1a1b26 f7768e'],
    ['solarized-dark', 'dark', "Solarized Dark", 'dark', '002b36 073642 93a1a1 8d9d9e 2aa198 002b36 e56563'],
    ['gruvbox-dark', 'dark', "Gruvbox Dark", 'dark', '282828 3c3836 ebdbb2 afa18e fe8019 282828 fb5642'],
    ['catppuccin-mocha', 'dark', "Catppuccin Mocha", 'dark', '1e1e2e 313244 cdd6f4 a6adc8 cba6f7 1e1e2e f38ba8'],
    ['rose-pine', 'dark', "Rosé Pine", 'dark', '191724 26233a e0def4 908caa ebbcba 191724 eb6f92'],
    ['github-dark', 'dark', "GitHub Dark", 'dark', '0d1117 212830 f0f6fc 9198a1 4493f8 0d1117 f85149'],
    ['night-owl', 'dark', "Night Owl", 'dark', '011627 1d3b53 d6deeb 98a5a5 c792ea 011627 ef5350'],
    ['palenight', 'dark', "Palenight", 'dark', '292d3e 3a3f58 a6accd a7abc2 82aaff 292d3e f07178'],
    ['synthwave-84', 'dark', "Synthwave '84", 'dark', '262335 34294f ffffff 8f95c3 ff7edb 262335 fe4854'],
    ['everforest', 'dark', "Everforest", 'dark', '2d353b 3d484d d3c6aa adb7af a7c080 2d353b e67f81'],
    ['kanagawa', 'dark', "Kanagawa", 'dark', '1f1f28 2a2a37 dcd7ba 94938d 7e9cd8 1f1f28 ff5d62'],
    ['ayu-mirage', 'dark', "Ayu Mirage", 'dark', '1f2430 2d3441 cccac2 959daa ffcc66 1f2430 f28779'],
    ['cobalt2', 'dark', "Cobalt2", 'dark', '193549 1f4662 ffffff b0b0b0 ffc600 193549 ff658e'],
    ['zenburn', 'dark', "Zenburn", 'dark', '3f3f3f 4f4f4f dcdccc b5c7b5 f0dfaf 3f3f3f d19e9e'],
  ].map(([id, group, name, scheme, colors]) => ({ id, group, name, scheme, colors: colors.split(' ').map((c) => `#${c}`) }));

  // 知らないidや空のときは標準(style.cssの色。端末の明暗に合わせる)
  function apply(id) {
    const theme = LIST.find((t) => t.id === id);
    const style = document.documentElement.style;
    KEYS.forEach((k, i) => { if (theme) style.setProperty(`--${k}`, theme.colors[i]); else style.removeProperty(`--${k}`); });
    style.colorScheme = theme ? theme.scheme : '';
    let bar = document.querySelector('meta[name="theme-color"]');
    if (theme && !bar) { bar = document.createElement('meta'); bar.name = 'theme-color'; document.head.append(bar); }
    if (theme) bar.content = theme.colors[0];
    else if (bar) bar.remove();
    return theme ? theme.id : '';
  }

  let saved = '';
  try { saved = localStorage.getItem('theme') || ''; } catch { /* 保存できない設定のブラウザ */ }
  const theme = { LIST, KEYS, current: apply(saved) };
  theme.set = (id) => {
    theme.current = apply(id);
    try { localStorage.setItem('theme', theme.current); } catch { /* 同上 */ }
  };
  root.XTheme = theme;
})(globalThis);
