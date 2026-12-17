const reduceMotion = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
(() => {
  'use strict';

  const $ = (s) => document.querySelector(s);
  const NS = 'http://www.w3.org/2000/svg';
  const CS = 100; // 1マスの大きさ（SVG 座標）
  const STORE = 'santa-route-v1';

  // ---------------- 乱数（日付から同じ盤面を作る） ----------------
  function mulberry32(a) {
    return () => {
      a |= 0; a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  function hashStr(s) {
    let h = 2166136261;
    for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
    return h >>> 0;
  }
  // 日本時間の日付
  function todayKey(offsetDays = 0) {
    const d = new Date(Date.now() + 9 * 3600e3 + offsetDays * 86400e3);
    return d.toISOString().slice(0, 10);
  }

  // ---------------- 盤面づくり ----------------
  // ランダムな一筆書きルートを先に作り、ルートに入らなかったマスを木にする
  function generate(n, rnd) {
    const total = n * n;
    const minLen = Math.round(total * 0.74), maxLen = Math.round(total * 0.88);
    const nb = (c) => {
      const x = c % n, y = (c / n) | 0, r = [];
      if (x > 0) r.push(c - 1);
      if (x < n - 1) r.push(c + 1);
      if (y > 0) r.push(c - n);
      if (y < n - 1) r.push(c + n);
      return r;
    };
    for (let attempt = 0; attempt < 500; attempt++) {
      const used = new Uint8Array(total);
      let cur = (rnd() * total) | 0;
      const path = [cur];
      used[cur] = 1;
      const target = minLen + ((rnd() * (maxLen - minLen + 1)) | 0);
      while (path.length < target) {
        const opts = nb(cur).filter((c) => !used[c]);
        if (!opts.length) break;
        // 行き先が少ないマスを優先しつつ、ときどき寄り道（ワーンスドルフ法＋ゆらぎ）
        opts.sort((a, b) => nb(a).filter((c) => !used[c]).length - nb(b).filter((c) => !used[c]).length + (rnd() - 0.5) * 1.6);
        cur = opts[0];
        used[cur] = 1;
        path.push(cur);
      }
      if (path.length < minLen) continue;
      // 木が角や端に固まりすぎない盤面を選ぶ
      const blocked = [];
      for (let c = 0; c < total; c++) if (!used[c]) blocked.push(c);
      const inner = blocked.filter((c) => { const x = c % n, y = (c / n) | 0; return x > 0 && y > 0 && x < n - 1 && y < n - 1; }).length;
      if (blocked.length > 2 && inner === 0 && attempt < 400) continue;
      return { n, start: path[0], blocked: new Set(blocked), solution: path };
    }
    return null;
  }

  // ---------------- 状態 ----------------
  let save = load();
  let mode = 'daily';
  let size = 6;
  let puzzle = null;
  let route = [];
  let limit = 120, startedAt = 0, timer = 0, running = false, finished = false;
  let houses = 0;
  let drawing = false;
  let muted = !!save.muted;
  const board = $('#board');

  function load() {
    try { return JSON.parse(localStorage.getItem(STORE)) || {}; } catch { return {}; }
  }
  function persist() {
    try { localStorage.setItem(STORE, JSON.stringify(save)); } catch { /* 保存できなくても遊べる */ }
  }

  function newPuzzle(kind, n) {
    mode = kind;
    size = n;
    const seed = kind === 'daily' ? hashStr('santa-' + todayKey()) : (Math.random() * 2 ** 32) >>> 0;
    puzzle = generate(n, mulberry32(seed));
    houses = n * n - puzzle.blocked.size;
    limit = Math.round(houses * (n >= 7 ? 3.6 : 4) + 10);
    route = [puzzle.start];
    finished = false;
    running = false;
    clearInterval(timer);
    const d = new Date(Date.now() + 9 * 3600e3);
    $('#sub').textContent = kind === 'daily'
      ? `${d.getUTCMonth() + 1}月${d.getUTCDate()}日のルート（${n}×${n}）`
      : `練習モード（${n}×${n}）`;
    renderBoard();
    updateRoute();
    setDawn(0);
  }

  // ---------------- 描画 ----------------
  function el(tag, attrs = {}, parent) {
    const e = document.createElementNS(NS, tag);
    for (const k in attrs) e.setAttribute(k, attrs[k]);
    if (parent) parent.appendChild(e);
    return e;
  }
  const cellEls = [];
  let routeEl, routeCore, sleigh, startPad;

  function houseShape(g, c) {
    // 家の形をマスごとに少し変える
    const v = hashStr('h' + c) % 3;
    const g2 = el('g', { class: 'house' }, g);
    const w = v === 1 ? 58 : 50, bodyH = v === 2 ? 34 : 30;
    const x0 = 50 - w / 2, yb = 82;
    el('rect', { class: 'chim', x: 50 + w * 0.18, y: 26, width: 9, height: 20, rx: 2 }, g2);
    el('rect', { class: 'walls', x: x0, y: yb - bodyH, width: w, height: bodyH, rx: 3 }, g2);
    el('path', { class: 'roof', d: `M${x0 - 7} ${yb - bodyH + 2} L50 ${yb - bodyH - 26} L${x0 + w + 7} ${yb - bodyH + 2} Z` }, g2);
    el('path', { class: 'snow', d: `M${x0 - 8} ${yb - bodyH + 2} L50 ${yb - bodyH - 27} L${x0 + w + 8} ${yb - bodyH + 2} L${x0 + w + 2} ${yb - bodyH + 5} Q50 ${yb - bodyH - 14} ${x0 - 2} ${yb - bodyH + 5} Z` }, g2);
    el('rect', { class: 'snow', x: 50 + w * 0.18 - 1, y: 24, width: 11, height: 5, rx: 2.5 }, g2);
    el('rect', { class: 'win', x: 50 - 8, y: yb - bodyH + 8, width: 16, height: 13, rx: 2 }, g2);
    const gift = el('g', { class: 'gift' }, g2);
    el('rect', { x: 62, y: 66, width: 16, height: 14, rx: 2, fill: '#e63946' }, gift);
    el('rect', { x: 68, y: 66, width: 4, height: 14, fill: '#ffd166' }, gift);
    el('rect', { x: 61, y: 64, width: 18, height: 5, rx: 1.5, fill: '#c1121f' }, gift);
    return g2;
  }
  function treeShape(g) {
    const t = el('g', { class: 'tree' }, g);
    el('rect', { class: 'trunk', x: 45, y: 74, width: 10, height: 12, rx: 2 }, t);
    el('path', { class: 'leaf', d: 'M50 12 L74 50 L62 50 L80 78 L20 78 L38 50 L26 50 Z' }, t);
    el('path', { class: 'tsnow', d: 'M50 12 L60 28 Q50 24 40 28 Z M38 50 L62 50 L66 56 Q50 52 34 56 Z' }, t);
  }

  function renderBoard() {
    const n = puzzle.n;
    board.textContent = '';
    board.setAttribute('viewBox', `0 0 ${n * CS} ${n * CS}`);
    cellEls.length = 0;
    for (let c = 0; c < n * n; c++) {
      const x = (c % n) * CS, y = ((c / n) | 0) * CS;
      const g = el('g', { transform: `translate(${x} ${y})` }, board);
      el('rect', { class: 'cell-bg', x: 4, y: 4, width: CS - 8, height: CS - 8, rx: 14 }, g);
      if (puzzle.blocked.has(c)) {
        treeShape(g);
        cellEls.push(null);
      } else if (c === puzzle.start) {
        startPad = el('rect', { class: 'start-pad pulse', x: 10, y: 10, width: CS - 20, height: CS - 20, rx: 16 }, g);
        cellEls.push(null);
      } else {
        cellEls.push(houseShape(g, c));
      }
    }
    routeEl = el('polyline', { class: 'route' }, board);
    routeCore = el('polyline', { class: 'route-core' }, board);
    sleigh = el('text', { class: 'sleigh' }, board);
    sleigh.textContent = '🛷';
  }

  const center = (c) => [(c % puzzle.n) * CS + CS / 2, ((c / puzzle.n) | 0) * CS + CS / 2];

  function updateRoute() {
    const pts = route.map((c) => center(c).join(',')).join(' ');
    routeEl.setAttribute('points', pts);
    routeCore.setAttribute('points', pts);
    const [hx, hy] = center(route[route.length - 1]);
    let flip = 1;
    if (route.length > 1) {
      const [px] = center(route[route.length - 2]);
      flip = hx < px ? -1 : 1;
    }
    sleigh.setAttribute('transform', `translate(${hx} ${hy}) scale(${flip} 1)`);
    const inRoute = new Set(route);
    cellEls.forEach((g, c) => { if (g) g.classList.toggle('lit', inRoute.has(c)); });
    startPad.classList.toggle('pulse', route.length === 1 && !finished);
    const done = route.length - 1;
    $('#count').textContent = `🏠 ${done} / ${houses - 1} 軒`;
  }

  // ---------------- 夜明けタイマー ----------------
  function setDawn(f) {
    document.documentElement.style.setProperty('--night', Math.min(1, f).toFixed(3));
    const left = Math.max(0, limit * (1 - f));
    $('#dawnBar').style.width = `${(1 - Math.min(1, f)) * 100}%`;
    $('#dawnTime').textContent = fmt(left);
    $('.dawn').classList.toggle('hurry', left <= 10 && running);
  }
  const fmt = (s) => `${Math.floor(s / 60)}:${String(Math.ceil(s % 60) === 60 ? 0 : Math.ceil(s % 60)).padStart(2, '0')}`;
  const elapsed = () => (performance.now() - startedAt) / 1000;

  function startTimer() {
    running = true;
    startedAt = performance.now();
    clearInterval(timer);
    timer = setInterval(() => {
      const f = elapsed() / limit;
      setDawn(f);
      if (f >= 1) fail();
    }, 200);
  }

  // ---------------- 入力 ----------------
  function cellAt(e) {
    const r = board.getBoundingClientRect();
    const n = puzzle.n;
    const fx = ((e.clientX - r.left) / r.width) * n, fy = ((e.clientY - r.top) / r.height) * n;
    if (fx < 0 || fy < 0 || fx >= n || fy >= n) return -1;
    // マスの中心寄りに入ったときだけ反応（斜めになぞったときの誤爆を防ぐ）
    const ox = fx % 1, oy = fy % 1;
    if (ox < 0.12 || ox > 0.88 || oy < 0.12 || oy > 0.88) return -2;
    return (fy | 0) * n + (fx | 0);
  }
  const adjacent = (a, b) => {
    const n = puzzle.n;
    const ax = a % n, ay = (a / n) | 0, bx = b % n, by = (b / n) | 0;
    return Math.abs(ax - bx) + Math.abs(ay - by) === 1;
  };

  function tryStep(c) {
    if (c < 0 || finished) return;
    const last = route[route.length - 1];
    if (c === last) return;
    if (route.length > 1 && c === route[route.length - 2]) {
      route.pop();
      updateRoute();
      tone(330, 0.08, 'triangle', 0.05);
      return;
    }
    if (!adjacent(c, last)) return;
    if (puzzle.blocked.has(c)) { bump('木は通れないよ🌲'); return; }
    if (route.includes(c)) { bump('同じ家は2回通れないよ'); return; }
    if (!running) startTimer();
    route.push(c);
    updateRoute();
    deliverSound(route.length - 2);
    if (navigator.vibrate) navigator.vibrate(8);
    if (route.length === houses) win();
    else if (isStuck()) toast('行き止まり！ なぞって戻るか「1つ戻る」');
  }
  function isStuck() {
    const last = route[route.length - 1];
    const n = puzzle.n;
    const x = last % n, y = (last / n) | 0;
    const nbs = [];
    if (x > 0) nbs.push(last - 1);
    if (x < n - 1) nbs.push(last + 1);
    if (y > 0) nbs.push(last - n);
    if (y < n - 1) nbs.push(last + n);
    return !nbs.some((c) => !puzzle.blocked.has(c) && !route.includes(c));
  }
  let lastBump = 0;
  function bump(msg) {
    if (performance.now() - lastBump < 700) return;
    lastBump = performance.now();
    board.classList.remove('shake');
    void board.getBoundingClientRect();
    board.classList.add('shake');
    tone(150, 0.15, 'square', 0.04);
    toast(msg);
  }

  board.addEventListener('pointerdown', (e) => {
    if (finished || !puzzle) return;
    audio();
    const c = cellAt(e);
    if (c < 0) return;
    const idx = route.indexOf(c);
    if (idx >= 0) {
      // ルート上のマスをタップしたら、そこまで巻き戻して続きから
      if (idx < route.length - 1) { route.length = idx + 1; updateRoute(); tone(330, 0.1, 'triangle', 0.05); }
      drawing = true;
    } else if (adjacent(c, route[route.length - 1])) {
      drawing = true;
      tryStep(c);
    } else {
      toast('🛷 そりの先からつなげてね');
      return;
    }
    try { board.setPointerCapture(e.pointerId); } catch { /* 取れなくても動く */ }
  });
  board.addEventListener('pointermove', (e) => {
    if (!drawing) return;
    // 速くなぞったときに飛ばしたマスも拾う
    const co = e.getCoalescedEvents ? e.getCoalescedEvents() : [];
    const evs = co.length ? co : [e];
    for (const ev of evs) tryStep(cellAt(ev));
  });
  const endDraw = () => { drawing = false; };
  board.addEventListener('pointerup', endDraw);
  board.addEventListener('pointercancel', endDraw);

  $('#btnUndo').addEventListener('click', () => {
    if (finished || route.length <= 1) return;
    route.pop();
    updateRoute();
    tone(330, 0.08, 'triangle', 0.05);
  });
  $('#btnReset').addEventListener('click', () => {
    if (finished) return;
    route = [puzzle.start];
    updateRoute();
  });

  // ---------------- 結果 ----------------
  function starsFor(sec) {
    const r = sec / limit;
    return r <= 0.5 ? 3 : r <= 0.8 ? 2 : 1;
  }
  function win() {
    finished = true;
    running = false;
    clearInterval(timer);
    const sec = elapsed();
    const stars = starsFor(sec);
    fanfare();
    if (navigator.vibrate) navigator.vibrate([30, 50, 30, 50, 80]);
    let streakText = '';
    if (mode === 'daily') {
      const key = todayKey();
      const prev = save.days?.[key];
      save.days = save.days || {};
      if (!prev) {
        // 連続記録：きのうもクリアしていれば +1
        save.streak = save.lastClear === todayKey(-1) ? (save.streak || 0) + 1 : 1;
        save.lastClear = key;
      }
      if (!prev || sec < prev.sec) save.days[key] = { sec: Math.round(sec * 10) / 10, stars: Math.max(stars, prev?.stars || 0), size };
      persist();
      streakText = `🔥 ${save.streak}日連続で配達中！`;
    }
    showEnd({
      icon: '🎁', title: '配達完了！',
      stars: '⭐'.repeat(stars) + '☆'.repeat(3 - stars),
      text: `${houses - 1}軒すべてに届けたよ！<br>タイム ${fmt(sec)}（夜明けまで あと${fmt(limit - sec)}）`,
      streak: streakText, sec, starsN: stars, ok: true,
    });
  }
  function fail() {
    if (finished) return;
    finished = true;
    running = false;
    clearInterval(timer);
    setDawn(1);
    tone(392, 0.4, 'sine', 0.1, 0.7);
    setTimeout(() => tone(294, 0.6, 'sine', 0.1, 0.7), 300);
    showEnd({
      icon: '🌅', title: '夜が明けてしまった…',
      stars: '',
      text: `${route.length - 1} / ${houses - 1}軒まで届けたよ。<br>もう一度チャレンジしよう！`,
      streak: '', ok: false,
    });
  }
  let lastResult = null;
  function showEnd(r) {
    lastResult = r;
    $('#endIcon').textContent = r.icon;
    $('#endTitle').textContent = r.title;
    $('#endStars').textContent = r.stars;
    $('#endText').innerHTML = r.text;
    $('#endStreak').textContent = r.streak;
    $('#btnShare').hidden = !r.ok;
    $('.tomorrow').hidden = mode !== 'daily';
    setTimeout(() => { $('#endModal').hidden = false; }, r.ok ? 900 : 600);
    if (r.ok) snowBurst();
  }

  function shareText() {
    const d = new Date(Date.now() + 9 * 3600e3);
    const head = mode === 'daily' ? `🛷 今夜のサンタ便 ${d.getUTCMonth() + 1}/${d.getUTCDate()}` : `🛷 今夜のサンタ便 練習${size}×${size}`;
    // 盤面のネタバレなし：星・タイム・軒数・連続日数だけ
    return [
      head,
      `${'⭐'.repeat(lastResult.starsN)}${'☆'.repeat(3 - lastResult.starsN)} ${fmt(lastResult.sec)}`,
      `🏠×${houses - 1} 配達完了${mode === 'daily' && save.streak > 1 ? ` 🔥${save.streak}日連続` : ''}`,
      location.origin,
    ].join('\n');
  }
  $('#btnShare').addEventListener('click', async () => {
    const text = shareText();
    try {
      if (navigator.share) { await navigator.share({ text }); return; }
    } catch (e) { if (e.name === 'AbortError') return; }
    try { await navigator.clipboard.writeText(text); toast('結果をコピーしました'); } catch { toast('コピーできませんでした'); }
  });
  $('#btnRetry').addEventListener('click', () => {
    $('#endModal').hidden = true;
    newPuzzle(mode, size);
  });
  document.querySelectorAll('.practice .chip').forEach((b) => b.addEventListener('click', () => {
    $('#endModal').hidden = true;
    $('#startModal').hidden = true;
    audio();
    newPuzzle('practice', Number(b.dataset.size));
    toast('なぞった瞬間にタイマースタート');
  }));
  $('#btnStart').addEventListener('click', () => {
    audio();
    $('#startModal').hidden = true;
    bells();
    toast('🛷 のそりから家をなぞってね');
  });

  // ---------------- 音 ----------------
  let actx = null;
  function audio() {
    if (!actx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      actx = new AC();
    }
    if (actx.state === 'suspended') actx.resume();
    return actx;
  }

  // スマホでは「指を離したとき」がはじめての操作として扱われるので、そこで音を使えるようにする（iOS Safari / Android Chrome）
  {
    const evs = ['pointerup', 'touchend', 'click', 'keydown'];
    const unlockAudio = () => {
      audio();
      if (!actx) return;
      try {
        // 古い iOS は無音を一度鳴らすと音が出せるようになる
        const s = actx.createBufferSource();
        s.buffer = actx.createBuffer(1, 1, 22050);
        s.connect(actx.destination);
        s.start(0);
      } catch { /* 鳴らせなくても続ける */ }
      if (actx.state === 'running') evs.forEach((t) => removeEventListener(t, unlockAudio, true));
    };
    evs.forEach((t) => addEventListener(t, unlockAudio, { capture: true, passive: true }));
  }
  function tone(freq, len = 0.3, type = 'sine', vol = 0.12, slide = 0, delay = 0) {
    if (muted) return;
    const c = audio();
    if (!c) return;
    const t0 = c.currentTime + delay;
    const o = c.createOscillator(), g = c.createGain();
    o.type = type;
    o.frequency.setValueAtTime(freq, t0);
    if (slide) o.frequency.exponentialRampToValueAtTime(freq * slide, t0 + len);
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(vol, t0 + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + len);
    o.connect(g).connect(c.destination);
    o.start(t0);
    o.stop(t0 + len + 0.05);
  }
  // 1軒ごとに音階がのぼっていく（ペンタトニック）
  const PENTA = [0, 2, 4, 7, 9];
  function deliverSound(i) {
    const step = i % 15;
    const semi = PENTA[step % 5] + 12 * Math.floor(step / 5);
    const f = 523.25 * 2 ** (semi / 12);
    tone(f, 0.35, 'sine', 0.09);
    tone(f * 2, 0.2, 'sine', 0.025);
  }
  function bells() {
    [0, 0.12, 0.24, 0.5, 0.62, 0.74].forEach((d, i) => tone(i % 3 === 2 ? 1568 : 1318.5, 0.25, 'triangle', 0.05, 0, d));
  }
  function fanfare() {
    [[523.25, 0], [659.25, 0.12], [783.99, 0.24], [1046.5, 0.38], [783.99, 0.56], [1046.5, 0.7]].forEach(([f, d]) => {
      tone(f, 0.5, 'triangle', 0.1, 0, d);
      tone(f / 2, 0.5, 'sine', 0.05, 0, d);
    });
  }
  $('#btnSound').addEventListener('click', () => {
    muted = !muted;
    save.muted = muted;
    persist();
    $('#btnSound').textContent = muted ? '🔕' : '🔔';
    if (!muted) tone(1046.5, 0.2);
  });
  $('#btnSound').textContent = muted ? '🔕' : '🔔';

  // ---------------- 小物 ----------------
  let toastT = 0;
  function toast(m) {
    const t = $('#toast');
    t.textContent = m;
    t.classList.add('show');
    clearTimeout(toastT);
    toastT = setTimeout(() => t.classList.remove('show'), 1800);
  }
  function snowBurst() {
    if (reduceMotion) return;
    const r = board.getBoundingClientRect();
    for (let i = 0; i < 40; i++) {
      const s = document.createElement('div');
      s.textContent = ['🎁', '⭐', '❄️', '✨'][i % 4];
      s.style.cssText = `position:fixed;z-index:15;left:${r.left + r.width / 2}px;top:${r.top + r.height / 2}px;font-size:${16 + Math.random() * 14}px;pointer-events:none;transition:transform 1.2s cubic-bezier(.2,.8,.3,1),opacity 1.2s;`;
      document.body.appendChild(s);
      requestAnimationFrame(() => {
        const a = Math.random() * Math.PI * 2, d = 80 + Math.random() * 180;
        s.style.transform = `translate(${Math.cos(a) * d}px, ${Math.sin(a) * d}px) rotate(${Math.random() * 360}deg)`;
        s.style.opacity = '0';
      });
      setTimeout(() => s.remove(), 1300);
    }
  }
  const starsEl = $('#stars');
  for (let i = 0; i < 80; i++) {
    const s = document.createElement('i');
    s.style.left = `${Math.random() * 100}%`;
    s.style.top = `${Math.random() * 70}%`;
    s.style.animationDelay = `${Math.random() * 3}s`;
    if (Math.random() < 0.2) { s.style.width = s.style.height = '3px'; }
    starsEl.appendChild(s);
  }

  // ---------------- はじめ ----------------
  const d = new Date(Date.now() + 9 * 3600e3);
  $('#startDate').textContent = `${d.getUTCMonth() + 1}月${d.getUTCDate()}日の今夜のルート`;
  const today = save.days?.[todayKey()];
  if (today) {
    $('#startBest').hidden = false;
    $('#startBest').textContent = `今夜はもう配達ずみ ${'⭐'.repeat(today.stars)}  ベスト ${fmt(today.sec)}${save.streak ? `／🔥${save.streak}日連続` : ''}`;
    $('#btnStart').textContent = 'もう一度配る';
  }
  newPuzzle('daily', 6);

  // テスト・確認用（盤面と正解ルートを外から見られるように）
  window.santaRoute = { get puzzle() { return puzzle; }, tryStep };
})();
