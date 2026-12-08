/* JLPT Daily v2 - UI
 * 화면: 홈 / 학습(세션) / 복습(복습 세션 + 오답노트) / 통계 / 설정 / 범위 / 결과
 * 빌드 도구·프레임워크 없음. 일반 <script>(비 ES 모듈) → file:// 과 GitHub Pages 서브경로 모두 동작.
 * 전역: JLPT_INDEX(data/index.js), JLPTCore(engine.js), JLPTTTS(tts.js)
 */
(function () {
  'use strict';
  var C = window.JLPTCore, TTS = window.JLPTTTS, IDX = window.JLPT_INDEX;
  var main = document.getElementById('main');
  var ui = { seq: 0, g2: {}, revealAll: false, forceHide: false, hinted: {}, shownAt: {}, autoTimer: null, errors: [],
    notesLimit: 60, notesFilter: { kind: 'all', state: 'bookmarked', topic: 'all', sort: 'recent', q: '' }, scopeDraft: null, heat: 30, onb: {} };

  // ------------------------------------------------------------------ 전역 오류 처리 (빈 화면 금지)
  function reportError(msg, detail) {
    ui.errors.unshift({ t: new Date().toLocaleTimeString(), msg: String(msg), detail: String(detail || '') });
    ui.errors = ui.errors.slice(0, 20);
    try { console.error('[JLPT]', msg, detail || ''); } catch (e) { /* noop */ }
    if (typeof toast === 'function') toast('문제가 발생했어요. ' + (state && state.settings.debug ? String(msg).slice(0, 80) : '설정 → 디버그에서 확인할 수 있어요.'));
  }
  window.addEventListener('error', function (e) { reportError(e.message || '스크립트 오류', (e.filename || '') + ':' + (e.lineno || '')); });
  window.addEventListener('unhandledrejection', function (e) { reportError((e.reason && e.reason.message) || '처리되지 않은 오류', e.reason && e.reason.stack); });
  if (!IDX || !C || !TTS) {
    main.innerHTML = '<section class="card error"><h2>앱을 시작할 수 없어요</h2><p>data/index.js 또는 스크립트 파일을 불러오지 못했습니다. 폴더 구조가 그대로인지 확인하세요.</p><button class="btn primary" onclick="location.reload()">다시 시도</button></section>';
    return;
  }
  var CFG = IDX.config, APP = IDX.app || {}, LEVELS = ['N1', 'N2', 'N3', 'N4', 'N5'];

  C.Store.storage = safeStorage();
  var state = C.Store.load();

  // ------------------------------------------------------------------ helpers
  function safeStorage() {
    try { localStorage.setItem('__jlptd', '1'); localStorage.removeItem('__jlptd'); return localStorage; }
    catch (e) { var m = {}; return { getItem: function (k) { return k in m ? m[k] : null; }, setItem: function (k, v) { m[k] = String(v); }, removeItem: function (k) { delete m[k]; } }; }
  }
  function $(id) { return document.getElementById(id); }
  function each(sel, fn) { Array.prototype.forEach.call(main.querySelectorAll(sel), fn); }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function rich(s) { return esc(s).replace(/&lt;u&gt;/g, '<u>').replace(/&lt;\/u&gt;/g, '</u>').replace(/\n/g, '<br>'); }
  function plain(s) { return String(s || '').replace(/<[^>]+>/g, ''); }
  function save() { if (!C.Store.save(state)) toast('저장 공간이 부족합니다. 설정 → 내보내기로 백업하세요.'); }
  var toastTimer;
  function toast(msg) { var t = $('toast'); if (!t) return; t.textContent = msg; t.classList.add('show'); clearTimeout(toastTimer); toastTimer = setTimeout(function () { t.classList.remove('show'); }, 2600); }
  function announce(msg) { var s = $('sr'); if (!s) return; s.textContent = ''; setTimeout(function () { s.textContent = msg; }, 30); }
  function go(r) { if (location.hash === '#/' + r) route(); else location.hash = '#/' + r; }
  function typeName(t) { return CFG.types[t] ? CFG.types[t].name_ko : t; }
  function groupName(t) { return CFG.types[t] && CFG.types[t].group === 'grammar' ? '문법' : '문자·어휘'; }
  function reducedMotion() { return !!(window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches); }
  function planTotal(lv) { return CFG.plans[lv].reduce(function (a, p) { return a + p.count; }, 0); }
  function pct(a, b) { return b ? Math.round(a * 100 / b) : 0; }
  function fmtDur(ms) { var s = Math.round((ms || 0) / 1000); return Math.floor(s / 60) + '분 ' + (s % 60) + '초'; }
  function clearAuto() { if (ui.autoTimer) { clearTimeout(ui.autoTimer); ui.autoTimer = null; var h = $('autoHint'); if (h) h.remove(); } }
  function icon(name) { return { ok: '✓', ng: '✕', star: '★', star0: '☆', play: '▶' }[name] || ''; }

  // ------------------------------------------------------------------ 데이터 로딩 (샤드 + 재시도 + 타임아웃)
  var store = {}, loading = {};
  window.JLPT_PUSH = function (lv, name, items) { (store[lv] || (store[lv] = {}))[name] = items; };
  function loadScript(url, opt) {
    opt = opt || {};
    var retry = opt.retry == null ? 2 : opt.retry, timeout = opt.timeout || 15000;
    return new Promise(function (resolve, reject) {
      var attempt = 0;
      (function tryOnce() {
        var s = document.createElement('script'), done = false;
        var timer = setTimeout(function () { fail(new Error('시간 초과')); }, timeout);
        function fail(err) {
          if (done) return; done = true; clearTimeout(timer); if (s.remove) s.remove();
          if (attempt++ < retry) setTimeout(tryOnce, 400 * attempt); else reject(new Error(url + ' — ' + err.message));
        }
        s.onload = function () { if (done) return; done = true; clearTimeout(timer); resolve(); };
        s.onerror = function () { fail(new Error('네트워크 오류')); };
        s.src = url + (url.indexOf('?') < 0 ? '?' : '&') + 'v=' + IDX.version + (attempt ? '&r=' + attempt : '');
        document.head.appendChild(s);
      })();
    });
  }
  function assemble(lv) {
    var parts = store[lv] || {}, d = { level: lv, vocab: [], grammar: [], questions: [] };
    IDX.levels[lv].shards.forEach(function (sh) {
      var arr = parts[sh.name] || [];
      if (sh.name.indexOf('vocab') === 0) d.vocab = d.vocab.concat(arr);
      else if (sh.name === 'grammar') d.grammar = arr;
      else d.questions = d.questions.concat(arr);
    });
    d.qmap = {}; d.byItem = {}; d.imap = {};
    d.questions.forEach(function (q) { d.qmap[q.qid] = q; (d.byItem[q.item_ref] || (d.byItem[q.item_ref] = [])).push(q); });
    d.vocab.forEach(function (v) { d.imap[v.id] = v; }); d.grammar.forEach(function (g) { d.imap[g.id] = g; });
    return d;
  }
  var cache = {};
  function loadLevel(lv, onProgress) {
    if (cache[lv]) return Promise.resolve(cache[lv]);
    if (loading[lv]) return loading[lv];
    var shards = IDX.levels[lv].shards, n = 0;
    loading[lv] = Promise.all(shards.map(function (sh) {
      if (store[lv] && store[lv][sh.name]) { n++; return Promise.resolve(); }
      return loadScript('./data/' + sh.file + '.js').then(function () { n++; if (onProgress) onProgress(n, shards.length); });
    })).then(function () { cache[lv] = assemble(lv); delete loading[lv]; return cache[lv]; },
      function (e) { delete loading[lv]; throw e; });
    return loading[lv];
  }
  function skeleton(lv) {
    return '<div class="skeleton" aria-busy="true" aria-live="polite"><div class="sk sk-title"></div><div class="sk sk-card"></div><div class="sk sk-line"></div><div class="sk sk-line short"></div>' +
      '<p class="muted small center" id="loadMsg">' + lv + ' 데이터를 불러오는 중…</p></div>';
  }
  /** 레벨 데이터가 필요한 화면용. 로딩 중 다른 화면으로 이동하면 결과를 버린다(경쟁 조건 방지). */
  function withData(lv, fn) {
    var seq = ui.seq;
    if (!cache[lv]) main.innerHTML = skeleton(lv);
    return loadLevel(lv, function (a, b) { var m = $('loadMsg'); if (m) m.textContent = lv + ' 데이터 ' + a + ' / ' + b; })
      .then(function (d) { if (seq === ui.seq) fn(d); })
      .catch(function (e) {
        if (seq !== ui.seq) return;
        main.innerHTML = '<section class="card error" role="alert"><h2>데이터를 불러오지 못했어요</h2><p class="small">' + esc(e.message) + '</p>' +
          '<p class="muted small">네트워크를 확인하고 다시 시도하세요. 계속 실패하면 폴더의 data/ 구조가 그대로인지 확인하세요.</p>' +
          '<button class="btn primary" id="retryLoad">다시 시도</button></section>';
        $('retryLoad').onclick = function () { route(); };
        reportError(e.message);
      });
  }

  // ------------------------------------------------------------------ 테마 / 글자 / 집중 모드
  function applyPrefs() {
    var s = state.settings, root = document.documentElement;
    if (s.theme === 'system') root.removeAttribute('data-theme'); else root.setAttribute('data-theme', s.theme);
    root.style.setProperty('--fs', String(s.fontScale || 1));
    root.classList.toggle('side-by-side', !!s.pcSideBySide);
  }

  // ------------------------------------------------------------------ 라우터 (해시 기반: 새로고침·뒤로가기 안전)
  var routes = { home: renderHome, study: renderStudy, review: renderReview, stats: renderStats, settings: renderSettings, scope: renderScope, summary: renderSummary };
  var alias = { quiz: 'study', notes: 'review' };
  function route() {
    clearAuto();
    var r = (location.hash.replace(/^#\/?/, '') || 'home').split('?')[0];
    r = alias[r] || r;
    if (!routes[r]) r = 'home';
    ui.seq++;
    document.body.setAttribute('data-route', r);
    var navKey = r === 'scope' ? 'home' : r === 'summary' ? 'study' : r;
    Array.prototype.forEach.call(document.querySelectorAll('[data-nav]'), function (a) {
      if (a.getAttribute('data-nav') === navKey) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
    });
    TTS.stop();
    try { routes[r](); } catch (e) { reportError(e.message, e.stack); main.innerHTML = '<section class="card error"><h2>화면을 표시하지 못했어요</h2><p class="small">' + esc(e.message) + '</p><button class="btn primary" onclick="location.hash=\'#/home\'">홈으로</button></section>'; }
    window.scrollTo(0, 0);
  }
  window.addEventListener('hashchange', route);

  // ------------------------------------------------------------------ 공통 조각
  function scopeLabel(lv) {
    var s = C.scopeOf(state, lv);
    var axis = { topic: '주제', pos: '품사', unit: 'Unit' }[s.axis];
    return (s.vocab.length ? axis + ' ' + s.vocab.length + '개' : '어휘 전체') + ' · ' + (s.grammar.length ? '문법 ' + s.grammar.length + 'Unit' : '문법 전체');
  }
  function itemsOfLevel(lv) {
    var a = 'v_' + lv.toLowerCase() + '_', b = 'g_' + lv.toLowerCase() + '_';
    return Object.keys(state.items).filter(function (id) { return id.indexOf(a) === 0 || id.indexOf(b) === 0; });
  }
  function bookmarkedCount(lv) { return itemsOfLevel(lv).filter(function (id) { return state.items[id].bookmarked; }).length; }
  function masked(cls, text) { return '<span class="mask ' + cls + '" tabindex="0" role="button" aria-label="읽기 보기">' + text + '</span>'; }
  /** 후리가나 정책: auto = N5·N4 항상 보임 / N3·N2·N1 문제 풀 때만 가림 */
  function furiMode(lv) { var m = state.settings.furigana; if (m !== 'auto') return m; return (lv === 'N5' || lv === 'N4') ? 'off' : 'quizOnly'; }
  function readingHidden(answered, lv) {
    if (ui.forceHide) return true;
    if (ui.revealAll) return false;
    var m = furiMode(lv);
    if (m === 'off') return false;
    if (m === 'always') return true;
    return !answered;
  }
  function rubyWord(surface, reading, hide) {
    if (!reading || reading === surface) return '<span lang="ja" class="ja">' + esc(surface) + '</span>';
    return '<ruby lang="ja" class="ja">' + esc(surface) + '<rt>' + (hide ? masked('rt-mask', esc(reading)) : esc(reading)) + '</rt></ruby>';
  }
  function bindMasks() {
    each('.mask', function (m) {
      var timer;
      var reveal = function () { m.classList.add('revealed'); m.setAttribute('aria-label', '읽기 공개됨'); markHint(); };
      m.addEventListener('click', function (e) { e.stopPropagation(); reveal(); });
      m.addEventListener('keydown', function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); reveal(); } });
      m.addEventListener('pointerdown', function () { timer = setTimeout(function () { ui.revealAll = true; each('.mask', function (x) { x.classList.add('revealed'); }); markHint(); toast('이번 세션의 읽기를 모두 공개했어요'); }, 600); });
      ['pointerup', 'pointerleave', 'pointercancel'].forEach(function (ev) { m.addEventListener(ev, function () { clearTimeout(timer); }); });
    });
  }
  function markHint() { var s = state.current; if (s && !s.answers[s.idx]) ui.hinted[s.idx] = true; }
  function speak(text, audio, btn) {
    if (!state.settings.tts.enabled) return;
    TTS.speak(text, { rate: state.settings.tts.rate, voiceName: state.settings.tts.voiceName, audio: audio, btn: btn, onError: toast });
  }
  /** iOS 대응: 음성 미지원이면 버튼 자체를 숨김 */
  function ttsBtn(label, attr, small) {
    if (!state.settings.tts.enabled || !TTS.supported()) return '';
    return '<button class="btn ' + (small ? 'tiny' : 'small') + ' tts" ' + attr + ' aria-label="' + esc(label) + ' 듣기">' + icon('play') + (small ? '' : ' ' + label) + '</button>';
  }
  function confetti() {
    if (reducedMotion()) return;
    var box = document.createElement('div'); box.className = 'confetti'; box.setAttribute('aria-hidden', 'true');
    var colors = ['#4F7CFF', '#22C55E', '#F59E0B', '#EF4444', '#A78BFA'];
    for (var i = 0; i < 32; i++) {
      var p = document.createElement('i');
      p.style.left = (Math.random() * 100) + '%'; p.style.background = colors[i % colors.length];
      p.style.animationDelay = (Math.random() * 0.2) + 's';
      box.appendChild(p);
    }
    document.body.appendChild(box); setTimeout(function () { box.remove(); }, 1200);
  }
  function ring(done, goal) {
    var r = 42, c = 2 * Math.PI * r, p = Math.min(1, goal ? done / goal : 0);
    return '<svg class="ring" viewBox="0 0 100 100" role="img" aria-label="오늘 목표 ' + done + ' / ' + goal + '"><circle cx="50" cy="50" r="' + r + '" class="ring-bg"/>' +
      '<circle cx="50" cy="50" r="' + r + '" class="ring-fg" stroke-dasharray="' + c.toFixed(1) + '" stroke-dashoffset="' + (c * (1 - p)).toFixed(1) + '"/>' +
      '<text x="50" y="48" text-anchor="middle" class="ring-num">' + done + '</text><text x="50" y="66" text-anchor="middle" class="ring-sub">/ ' + goal + '</text></svg>';
  }
  function heatmap(days) {
    var t = C.today(), cells = [], start = C.addDays(t, -(days - 1));
    var dow = new Date(start.replace(/-/g, '/')).getDay();
    for (var p = 0; p < dow; p++) cells.push('<i class="hm pad"></i>');
    for (var i = 0; i < days; i++) {
      var d = C.addDays(start, i), n = state.daily[d] || 0;
      var l = n === 0 ? 0 : n <= 5 ? 1 : n <= 13 ? 2 : n <= 26 ? 3 : 4;
      cells.push('<i class="hm l' + l + '" title="' + d + ' · ' + n + '문항"></i>');
    }
    return '<div class="heatmap' + (days <= 7 ? ' week' : '') + '" role="img" aria-label="최근 ' + days + '일 학습량">' + cells.join('') + '</div>' +
      '<div class="hm-legend" aria-hidden="true">적음 <i class="hm l1"></i><i class="hm l2"></i><i class="hm l3"></i><i class="hm l4"></i> 많음</div>';
  }

  // ------------------------------------------------------------------ 홈 (첫 진입: 레벨 → 목표 → 시작, 3탭)
  function renderHome() {
    if (!state.onboarded) return renderOnboarding();
    var lv = state.settings.level, t = C.today(), cur = state.current;
    var total = planTotal(lv);
    var todayDone = state.sessions.some(function (s) { return s.date === t && s.kind === 'daily' && s.level === lv; });
    var inProg = cur && !cur.done && cur.level === lv && (cur.kind !== 'daily' || cur.date === t);
    var dailyProg = inProg && cur.kind === 'daily' ? Object.keys(cur.answers).length : (todayDone ? total : 0);
    var doneToday = state.daily[t] || 0, goal = state.settings.dailyGoal || 13;
    var streak = C.displayStreak(state, t), weak = C.weakTypes(state, CFG, 3);
    var bm = bookmarkedCount(lv);
    var resumeBtn = inProg ? '<button class="btn primary xl" id="resume">이어서 하기 · ' + ({ daily: '데일리', review: '복습', retry: '다시 풀기' }[cur.kind] || '') + ' ' + Object.keys(cur.answers).length + '/' + cur.slots.length + '</button>' : '';
    main.innerHTML =
      '<header class="topbar"><h1>오늘의 학습</h1><button class="pill" id="lvBtn" aria-label="레벨·범위 변경">' + lv + ' · 범위</button></header>' +
      '<section class="card hero"><div class="hero-row">' + ring(doneToday, goal) +
      '<div class="hero-text"><div class="eyebrow">' + t + '</div><div class="big">오늘 <b>' + doneToday + '</b>문항</div>' +
      '<div class="muted small">목표 ' + goal + '문항 · ' + (doneToday >= goal ? '달성!' : (goal - doneToday) + '문항 남음') + '</div></div>' +
      '<div class="streak" aria-label="연속 학습 ' + streak + '일"><b>' + streak + '</b><small>일 연속</small><span>최고 ' + state.streak.best + '</span></div></div>' + resumeBtn + '</section>' +
      '<section class="grid2">' +
      '<div class="card action"><div class="eyebrow">데일리 세트</div><h2>' + total + '문항 · 8유형</h2><p class="muted small">' + esc(scopeLabel(lv)) + '</p>' +
      '<div class="progress" aria-hidden="true"><span style="width:' + pct(dailyProg, total) + '%"></span></div>' +
      '<button class="btn ' + (inProg ? '' : 'primary') + ' block" id="startDaily">' + (todayDone ? '새 세트 한 번 더' : (inProg && cur.kind === 'daily' ? '이어서 풀기' : '시작')) + '</button></div>' +
      '<div class="card action"><div class="eyebrow">복습 세션</div><h2>' + state.settings.sessionSize + '문항 · 약 ' + Math.round(state.settings.sessionSize * 0.4) + '분</h2><p class="muted small" id="revCounts">만기·오답 우선, 신규 30%</p>' +
      '<div class="progress" aria-hidden="true"><span style="width:0"></span></div><button class="btn block" id="startReview">복습 시작</button></div></section>' +
      '<section class="grid3">' +
      '<a class="card stat" href="#/review"><small>오답·북마크</small><b class="c-mark">' + bm + '</b><span class="muted">복습 탭에서 보기</span></a>' +
      '<div class="card stat"><small>약점 유형</small><b class="small-b">' + (weak.length ? esc(typeName(weak[0].type)) : '-') + '</b><span class="muted">' + (weak.length ? '정답률 ' + Math.round(weak[0].acc * 100) + '%' : '문항을 풀면 분석해요') + '</span></div>' +
      '<div class="card stat"><small>총 풀이</small><b>' + Object.keys(state.daily).reduce(function (a, k) { return a + state.daily[k]; }, 0) + '</b><span class="muted">문항</span></div></section>' +
      '<section class="card"><div class="row between"><h2>학습 기록</h2><div class="tabs" role="group"><button class="tab' + (ui.heat === 7 ? ' on' : '') + '" data-heat="7">7일</button><button class="tab' + (ui.heat === 30 ? ' on' : '') + '" data-heat="30">30일</button></div></div>' + heatmap(ui.heat) + '</section>';
    $('lvBtn').onclick = function () { go('scope'); };
    if ($('resume')) $('resume').onclick = function () { go('study'); };
    $('startDaily').onclick = function () { if (inProg && cur.kind === 'daily') go('study'); else startSession({ kind: 'daily', nonce: todayDone ? Date.now() % 100000 : 0 }); };
    $('startReview').onclick = function () { startSession({ kind: 'review' }); };
    each('[data-heat]', function (b) { b.onclick = function () { ui.heat = +b.getAttribute('data-heat'); renderHome(); }; });
    // 복습 카운트는 레벨 데이터가 이미 있을 때만 표시(첫 진입 전송량 최소화: 홈에서는 샤드를 받지 않음)
    if (cache[lv]) {
      var c = C.reviewCounts(cache[lv], state, Date.now()), el = $('revCounts');
      if (el) el.textContent = '만기 ' + c.due + ' · 오답 ' + c.bookmarked + ' · 신규 ' + c.fresh;
    }
  }
  function renderOnboarding() {
    var o = ui.onb, goals = CFG.daily_goal_options || [13, 28, 38];
    var gl = { 13: '가볍게', 28: '보통', 38: '열심히' };
    main.innerHTML = '<header class="topbar"><h1>JLPT 데일리</h1></header>' +
      '<section class="card onb"><p class="eyebrow">1 / 3</p><h2>어느 레벨을 공부할까요?</h2><div class="segment" role="group" aria-label="레벨">' +
      LEVELS.map(function (l) { return '<button class="segbtn' + (o.level === l ? ' on' : '') + '" data-olv="' + l + '" aria-pressed="' + (o.level === l) + '">' + l + '</button>'; }).join('') + '</div></section>' +
      '<section class="card onb' + (o.level ? '' : ' dim') + '"><p class="eyebrow">2 / 3</p><h2>하루 목표</h2><div class="segment three" role="group" aria-label="하루 목표">' +
      goals.map(function (g) { return '<button class="segbtn' + (o.goal === g ? ' on' : '') + '" data-ogoal="' + g + '"' + (o.level ? '' : ' disabled') + ' aria-pressed="' + (o.goal === g) + '">' + (gl[g] || '') + '<small>' + g + '문항/일</small></button>'; }).join('') + '</div>' +
      '<p class="muted small">데일리 13문항 + 복습 세션으로 채워요. 설정에서 언제든 바꿀 수 있어요.</p></section>' +
      '<button class="btn primary xl" id="onbStart"' + (o.level && o.goal ? '' : ' disabled') + '>3 / 3 · 첫 문제 시작</button>';
    each('[data-olv]', function (b) { b.onclick = function () { o.level = b.getAttribute('data-olv'); renderOnboarding(); }; });
    each('[data-ogoal]', function (b) { b.onclick = function () { o.goal = +b.getAttribute('data-ogoal'); renderOnboarding(); }; });
    $('onbStart').onclick = function () {
      if (!(o.level && o.goal)) return;
      state.settings.level = o.level; state.settings.dailyGoal = o.goal;
      state.settings.sessionSize = o.goal >= 38 ? 25 : o.goal >= 28 ? 15 : 10;
      state.onboarded = true; save();
      startSession({ kind: 'daily' });
    };
  }

  // ------------------------------------------------------------------ 세션 시작
  function startSession(o) {
    o = o || {};
    var lv = state.settings.level;
    withData(lv, function (d) {
      var date = C.today(), sess, kind = o.kind || 'daily';
      if (o.retryQids) {
        sess = { kind: 'retry', slots: o.retryQids.map(function (qid) { return { qid: qid, planned: d.qmap[qid].type, badge: '다시 풀기' }; }), seed: 'retry' };
      } else if (kind === 'review') {
        var r = C.buildReviewSession({ data: d, cfg: CFG, state: state, level: lv, size: state.settings.sessionSize, now: Date.now(), seed: date + '|' + Date.now(), scope: C.scopeOf(state, lv) });
        if (!r.slots.length) { toast('복습할 문항이 없어요'); return go('home'); }
        if (r.counts.review === 0) toast('만기·오답 항목이 없어 신규 위주로 구성했어요');
        sess = { kind: 'review', slots: r.slots, seed: r.seed, counts: r.counts };
      } else {
        var rr = C.buildDailySet({ data: d, cfg: CFG, state: state, level: lv, scope: C.scopeOf(state, lv), date: date, nonce: o.nonce || 0, now: Date.now() });
        if (!rr.slots.length) { toast('출제할 문항이 없습니다. 범위를 넓혀 주세요.'); return go('scope'); }
        if (rr.shortage) toast('범위가 좁아 ' + rr.shortage + '문항이 부족합니다.');
        else if (rr.slots.some(function (s) { return s.badge; })) toast('일부 문항은 인접 유형/범위 외에서 보충했어요');
        sess = { kind: 'daily', slots: rr.slots, seed: rr.seed, nonce: o.nonce || 0 };
      }
      sess.date = date; sess.level = lv; sess.answers = {}; sess.idx = 0; sess.done = false; sess.startedAt = Date.now(); sess.retryState = {}; sess.planned = sess.slots.length;
      state.current = sess; ui.g2 = {}; ui.revealAll = false; ui.forceHide = false; ui.hinted = {}; ui.shownAt = {};
      save(); go('study');
    });
  }

  // ------------------------------------------------------------------ 학습(세션) 화면
  function renderStudy() {
    var s = state.current;
    if (!s || !s.slots || !s.slots.length || s.done) {
      main.innerHTML = '<header class="topbar"><h1>학습</h1></header><section class="card"><p>진행 중인 세션이 없어요.</p><div class="row gap wrap">' +
        '<button class="btn primary" id="stD">데일리 ' + planTotal(state.settings.level) + '문항</button><button class="btn" id="stR">복습 ' + state.settings.sessionSize + '문항</button></div></section>';
      $('stD').onclick = function () { startSession({ kind: 'daily' }); };
      $('stR').onclick = function () { startSession({ kind: 'review' }); };
      return;
    }
    withData(s.level, function (d) { drawQuiz(s, d); });
  }
  function correctText(q) {
    if (q.type === 'G2') return (q.before || '') + q.pieces.join('') + (q.after || '');
    if (q.type === 'V5') return q.choices[q.answer];
    var stem = plain(q.stem), re = /[（(]\s*[　 ]*\s*[）)]/;
    if (re.test(stem)) return stem.replace(re, q.choices[q.answer]);
    return q.tts || stem;
  }
  function reportLink(q) {
    var title = '[문항 오류] ' + q.qid;
    var body = '문항 ID: ' + q.qid + '\n레벨/유형: ' + q.level + ' ' + q.type + '\n문제: ' + plain(q.stem || ((q.before || '') + '…' + (q.after || ''))) + '\n보기: ' + (q.choices || []).join(' / ') + '\n\n문제점:\n';
    return { title: title, body: body, url: APP.report_repo ? 'https://github.com/' + APP.report_repo + '/issues/new?title=' + encodeURIComponent(title) + '&body=' + encodeURIComponent(body) : '' };
  }

  function drawQuiz(s, d) {
    clearAuto();
    if (s.idx >= s.slots.length) s.idx = s.slots.length - 1;
    var slot = s.slots[s.idx], q = d.qmap[slot.qid];
    if (!q) { reportError('문항을 찾을 수 없음: ' + slot.qid); state.current = null; save(); return renderStudy(); }
    var item = d.imap[q.item_ref] || {};
    var T = CFG.types[q.type], ans = s.answers[s.idx], answered = !!ans;
    var hide = readingHidden(answered, s.level);
    var answeredN = Object.keys(s.answers).length, total = s.slots.length;
    if (!answered && !ui.shownAt[s.idx]) ui.shownAt[s.idx] = Date.now();

    var prog = '<div class="pbar" role="progressbar" aria-valuemin="0" aria-valuemax="' + total + '" aria-valuenow="' + answeredN + '" aria-label="진행률"><span style="width:' + pct(answeredN, total) + '%"></span></div>';
    var stemHtml;
    if (q.type === 'G2') {
      var sel = ui.g2[s.idx] || (ans && ans.order) || [];
      stemHtml = '<div class="stem ja g2" lang="ja">' + esc(q.before || '') + [0, 1, 2, 3].map(function (k) {
        var v = sel[k] != null ? q.choices[sel[k]] : '';
        return '<button class="g2slot' + (k === q.star ? ' star' : '') + (v ? ' filled' : '') + '" data-slot="' + k + '"' + (answered ? ' disabled' : '') + ' aria-label="' + (k + 1) + '번째 칸' + (k === q.star ? '(★)' : '') + '">' + (v ? esc(v) : (k === q.star ? '★' : '＿＿')) + '</button>';
      }).join('') + esc(q.after || '') + '</div>';
    } else if (q.type === 'V5') {
      stemHtml = '<div class="stem ja word" lang="ja">' + rubyWord(item.surface || plain(q.stem), item.reading, hide) + '</div>';
    } else {
      stemHtml = '<div class="stem ja' + (q.type === 'G3' ? ' passage' : '') + '" lang="ja">' + rich(q.stem) + '</div>';
    }
    var readingLine = (q.stem_reading && q.type !== 'V5') ? '<div class="reading ja" lang="ja">' + (hide ? masked('line', esc(q.stem_reading)) : esc(q.stem_reading)) + '</div>' : '';
    var hasReading = !!(q.stem_reading || (q.type === 'V5' && item.reading && item.reading !== item.surface));

    var choices;
    if (q.type === 'G2') {
      var used = ui.g2[s.idx] || (ans && ans.order) || [];
      choices = '<div class="choices pieces">' + q.choices.map(function (c, i) {
        var on = used.indexOf(i) >= 0, cls = answered ? (i === q.answer ? ' correct' : (ans.choice === i && !ans.correct ? ' wrong' : '')) : '';
        return '<button class="choice' + cls + (on && !answered ? ' used' : '') + '" data-piece="' + i + '"' + (answered || on ? ' disabled' : '') + '><span class="num">' + (i + 1) + '</span><span class="ja" lang="ja">' + esc(c) + '</span>' + (answered && i === q.answer ? '<span class="mark" aria-hidden="true">★</span>' : '') + '</button>';
      }).join('') + '</div>' + (answered ? '' : '<div class="row gap"><button class="btn ghost small" id="g2reset">다시 배열</button><button class="btn primary" id="g2submit"' + (used.length === 4 ? '' : ' disabled') + '>제출</button></div>');
    } else {
      var long = q.type === 'V5' || q.type === 'G3' || q.choices.some(function (c) { return c.length > 14; });
      choices = '<div class="choices' + (long ? ' long' : '') + '" role="group" aria-label="보기">' + q.choices.map(function (c, i) {
        var cls = '', mk = '';
        if (answered) { if (i === q.answer) { cls = ' correct'; mk = icon('ok'); } else if (ans.choice === i) { cls = ' wrong'; mk = icon('ng'); } else cls = ' dim'; }
        return '<button class="choice' + cls + '" data-choice="' + i + '"' + (answered ? ' aria-disabled="true"' : '') + '><span class="num">' + (i + 1) + '</span><span class="ja" lang="ja">' + esc(c) + '</span>' + (mk ? '<span class="mark" aria-hidden="true">' + mk + '</span>' : '') + '</button>';
      }).join('') + '</div>';
    }

    var side = '';
    if (answered) {
      var ok = ans.correct, st = state.items[q.item_ref] || {};
      side += '<div class="result ' + (ok ? 'ok' : 'ng') + '" role="status"><span class="ricon" aria-hidden="true">' + icon(ok ? 'ok' : 'ng') + '</span><b>' + (ok ? '정답' : '오답') + '</b>' +
        (ok ? '' : '<span>정답: <span class="ja" lang="ja">' + esc(q.type === 'G2' ? q.choices[q.answer] + ' (★)' : q.choices[q.answer]) + '</span></span>') + '</div>';
      if (q.type === 'G2') side += '<p class="ja full" lang="ja">' + esc(correctText(q)) + '</p>';
      if (q.distractor_notes && q.distractor_notes.some(Boolean)) {
        side += '<ul class="dnotes" aria-label="보기별 설명">' + q.choices.map(function (c, i) {
          var isA = i === q.answer, n = q.distractor_notes[i];
          if (!isA && !n) return '';
          return '<li class="' + (isA ? 'ok' : (ans.choice === i ? 'ng picked' : 'ng')) + '"><span class="dn-i" aria-hidden="true">' + icon(isA ? 'ok' : 'ng') + '</span><span class="ja" lang="ja">' + esc(c) + '</span>' + (isA ? '<small>정답</small>' : '<small>' + esc(n) + '</small>') + '</li>';
        }).join('') + '</ul>';
      }
      side += '<details class="expl"' + (state.settings.hideExplanation ? '' : ' open') + ' id="expl"><summary>해설 <small class="kbd-only">(E)</small></summary><div class="expl-body"><p>' + rich(q.explanation_ko) + '</p>' +
        (q.passage_ko ? '<p class="muted"><b>지문 해석</b> ' + esc(q.passage_ko) + '</p>' : '') +
        '<p class="muted small">' + (q.source === 'rule' ? '자동 생성 문항(사전 데이터 기반)' : '검수: 강사 ' + esc(q.review.instructor) + ' · 네이티브 ' + esc(q.review.native) + ' · 출제위원 ' + esc(q.review.examiner)) + '</p></div></details>';
      side += itemCard(item, readingHidden(true, s.level), s.level);
      side += '<div class="row gap wrap actions">' +
        '<button class="btn star' + (st.bookmarked ? ' on' : '') + '" id="bm" aria-pressed="' + (!!st.bookmarked) + '">' + (st.bookmarked ? icon('star') + ' 북마크됨' : icon('star0') + ' 북마크') + ' <small class="kbd-only">B</small></button>' +
        '<button class="btn' + (st.state === 'MASTERED' ? ' on-ok' : '') + '" id="mz">' + (st.state === 'MASTERED' ? icon('ok') + ' 암기 완료' : '암기했어요') + '</button>' +
        ttsBtn('문장', 'id="ttsS"') + '<button class="btn ghost small" id="report">오류 신고</button></div>';
    } else {
      side = '<div class="hint muted"><p>보기를 고르면 바로 채점됩니다. 오답이면 해설을 보고 직접 넘어가요.</p>' +
        '<p class="kbd-only"><kbd>1</kbd>~<kbd>4</kbd> 선택 · <kbd>Space</kbd> 다음 · <kbd>R</kbd> 듣기 · <kbd>B</kbd> 북마크 · <kbd>E</kbd> 해설 · <kbd>←</kbd><kbd>→</kbd> 이동</p></div>';
    }
    var last = s.idx >= s.slots.length - 1;
    var kindLabel = { daily: '데일리', review: '복습', retry: '다시 풀기' }[s.kind] || '';
    main.innerHTML =
      '<header class="topbar quizbar"><button class="btn tiny ghost" id="quit" aria-label="세션 나가기(진행 저장됨)">✕</button>' + prog +
      '<span class="count" aria-live="polite">' + kindLabel + ' <b>' + (s.idx + 1) + '</b>/' + total + '</span></header>' +
      '<div class="quiz-layout"><section class="card qcard" id="qcard">' +
      '<div class="qhead"><span class="tag">' + groupName(q.type) + ' · ' + typeName(q.type) + '</span><span class="tag lv">' + q.level + '</span>' + (slot.badge ? '<span class="tag warn">' + esc(slot.badge) + '</span>' : '') + '</div>' +
      '<p class="inst ja" lang="ja">' + esc(T.instruction_ja) + '</p><p class="inst-ko">' + esc(T.instruction_ko) + '</p>' +
      stemHtml + readingLine +
      '<div class="row gap tools">' + ttsBtn('듣기', 'id="ttsQ"') + (hasReading ? '<button class="btn small ghost" id="revealR" aria-pressed="' + !hide + '">읽기 ' + (hide ? '보기' : '숨기기') + '</button>' : '') + '</div>' +
      choices + '</section>' +
      '<aside class="card side' + (answered ? ' answered' : '') + '" id="side" aria-live="polite">' + side + '</aside></div>' +
      '<div class="actionbar"><button class="btn ghost" id="prev"' + (s.idx === 0 ? ' disabled' : '') + '>← 이전</button>' +
      '<button class="btn primary" id="next"' + (answered ? '' : ' disabled') + '>' + (last && answeredN === total ? '결과 보기' : '다음 →') + '</button></div>';

    bindMasks();
    $('quit').onclick = function () { save(); go('home'); };
    $('prev').onclick = function () { move(-1); };
    $('next').onclick = function () { move(1); };
    if ($('ttsQ')) $('ttsQ').onclick = function () { var t = answered ? correctText(q) : (q.type === 'G2' ? ((q.before || '') + '、' + (q.after || '')) : q.type === 'V5' ? (item.reading || item.surface) : q.type === 'V1' ? plain(q.stem).split(item.surface || '').join('、') : plain(q.stem)); speak(t, null, $('ttsQ')); };
    if ($('revealR')) $('revealR').onclick = function () { if (hide) { ui.revealAll = true; ui.forceHide = false; markHint(); } else { ui.revealAll = false; ui.forceHide = true; } drawQuiz(s, d); };
    if (q.type === 'G2') {
      each('[data-piece]', function (b) { b.onclick = function () { if (answered) return; var arr = ui.g2[s.idx] || (ui.g2[s.idx] = []); var i = +b.getAttribute('data-piece'); if (arr.indexOf(i) < 0 && arr.length < 4) arr.push(i); drawQuiz(s, d); }; });
      each('[data-slot]', function (b) { b.onclick = function () { var arr = ui.g2[s.idx] || []; var k = +b.getAttribute('data-slot'); if (arr[k] != null) { arr.splice(k, 1); drawQuiz(s, d); } }; });
      if ($('g2reset')) $('g2reset').onclick = function () { ui.g2[s.idx] = []; drawQuiz(s, d); };
      if ($('g2submit')) $('g2submit').onclick = function () { var arr = ui.g2[s.idx] || []; if (arr.length === 4) answer(s, d, q, arr[q.star], arr.slice()); };
    } else {
      each('[data-choice]', function (b) { b.onclick = function () { if (!answered) answer(s, d, q, +b.getAttribute('data-choice')); }; });
    }
    if (answered) {
      $('bm').onclick = function () { toggleBookmark(q, s, d); };
      $('mz').onclick = function () {
        var st = state.items[q.item_ref] || {}, on = st.state !== 'MASTERED';
        C.setMastered(state, q.item_ref, on); save();
        if (on) { var sd = $('side'); if (sd && !reducedMotion()) sd.classList.add('slideout'); toast('암기 완료! 다음 출제에서 제외돼요'); setTimeout(function () { if (state.current === s) drawQuiz(s, d); }, reducedMotion() ? 0 : 260); }
        else drawQuiz(s, d);
      };
      if ($('ttsS')) $('ttsS').onclick = function () { speak(correctText(q), null, $('ttsS')); };
      $('report').onclick = function () {
        var r = reportLink(q);
        if (r.url) window.open(r.url, '_blank', 'noopener');
        else { copyText(r.title + '\n' + r.body); toast('신고 내용을 복사했어요 (config/app.json 에 저장소를 설정하면 GitHub 이슈로 연결)'); }
      };
      bindItemCard(item, s.level);
    }
    keyHandler = function (e) {
      if (e.target && /INPUT|TEXTAREA|SELECT/.test(e.target.tagName || '')) return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      var k = e.key;
      if (k !== ' ' && k !== 'Enter') clearAuto();
      if (k >= '1' && k <= '4') {
        var i = +k - 1;
        if (q.type === 'G2') { var pb = main.querySelector('[data-piece="' + i + '"]'); if (pb && !pb.disabled) pb.click(); }
        else if (!answered) answer(s, d, q, i);
        e.preventDefault();
      } else if (k === ' ' || k === 'Enter') {
        if (q.type === 'G2' && !answered) { var sb = $('g2submit'); if (sb && !sb.disabled) sb.click(); }
        else if (answered) move(1);
        e.preventDefault();
      } else if (k === 'r' || k === 'R') { var t1 = $(answered ? 'ttsS' : 'ttsQ'); if (t1) t1.click(); }
      else if ((k === 'b' || k === 'B') && answered) toggleBookmark(q, s, d);
      else if (k === 'e' || k === 'E') { var ex = $('expl'); if (ex) ex.open = !ex.open; }
      else if (k === 'ArrowRight') { if (answered) move(1); }
      else if (k === 'ArrowLeft') move(-1);
    };
    var qc = $('qcard'), sx = null, sy = null;
    if (qc && qc.addEventListener) {
      qc.addEventListener('touchstart', function (e) { sx = e.touches[0].clientX; sy = e.touches[0].clientY; }, { passive: true });
      qc.addEventListener('touchend', function (e) {
        if (sx == null) return; var dx = e.changedTouches[0].clientX - sx, dy = e.changedTouches[0].clientY - sy; sx = null;
        if (Math.abs(dx) > 70 && Math.abs(dy) < 50) { if (dx < 0 && answered) move(1); else if (dx > 0) move(-1); }
      });
    }
    main.onpointerdown = function (e) { if (ui.autoTimer && !(e.target && e.target.id === 'next')) { clearAuto(); toast('자동 진행을 멈췄어요'); } };

    function move(dir) {
      clearAuto();
      var n = s.idx + dir;
      if (n < 0) return;
      if (n >= s.slots.length) {
        if (Object.keys(s.answers).length >= s.slots.length) return finish(s, d);
        var open = -1; for (var i = 0; i < s.slots.length; i++) if (!s.answers[i]) { open = i; break; }
        s.idx = open; save(); toast('아직 안 푼 문항이 있어요'); return drawQuiz(s, d);
      }
      s.idx = n; save(); drawQuiz(s, d);
      if (main.focus) main.focus({ preventScroll: true });
      window.scrollTo(0, 0);
    }
    ui.move = move;
  }
  function toggleBookmark(q, s, d) {
    var st = state.items[q.item_ref] || {};
    C.setBookmark(state, q.item_ref, !st.bookmarked); save();
    toast(!st.bookmarked ? '오답 노트에 추가했어요' : '북마크를 해제했어요');
    drawQuiz(s, d);
  }
  function answer(s, d, q, choice, order) {
    if (s.answers[s.idx]) return;
    var idx = s.idx, correct = choice === q.answer;
    var elapsed = ui.shownAt[idx] ? Date.now() - ui.shownAt[idx] : 0;
    s.answers[idx] = { choice: choice, correct: correct, order: order || null, ms: elapsed };
    C.recordAnswer(state, CFG, q, correct, C.today(), { elapsedMs: elapsed, hinted: !!ui.hinted[idx], now: Date.now() });
    var added = s.kind === 'review' ? C.applyRetry(s, idx, correct, d, CFG) : null;
    save();
    announce(correct ? '정답입니다' : '오답입니다. 정답은 ' + q.choices[q.answer]);
    var it = state.items[q.item_ref];
    if (!correct) toast(added ? '오답 노트에 추가 · 세션 끝에 다시 나와요' : '오답 노트에 추가했어요');
    else if (it && it.state === 'MASTERED' && it.streak === CFG.mastery_streak) toast('연속 ' + CFG.mastery_streak + '회 정답 — 암기 완료로 전환했어요');
    var n = Object.keys(s.answers).length, every = CFG.review_session.cheer_every || 6;
    if (correct && n % every === 0 && n < s.slots.length) toast(C.CHEERS[(n / every) % C.CHEERS.length]);
    drawQuiz(s, d);
    if (state.settings.tts.enabled && state.settings.tts.autoPlay && TTS.supported()) speak(correctText(q));
    // 정답만 0.6초 후 자동 진행 (오답은 자동 진행하지 않음)
    if (correct && state.settings.autoAdvance) {
      var sd = $('side');
      if (sd) sd.insertAdjacentHTML('afterbegin', '<p class="auto-hint" id="autoHint">곧 다음 문제로 넘어가요 · 화면을 탭하면 멈춤</p>');
      ui.autoTimer = setTimeout(function () { ui.autoTimer = null; if (state.current === s && s.idx === idx && ui.move) ui.move(1); }, CFG.auto_advance_ms || 600);
    } else if (!correct) {
      var side = $('side');
      if (side && window.innerWidth < 1024 && side.scrollIntoView) setTimeout(function () { side.scrollIntoView({ behavior: reducedMotion() ? 'auto' : 'smooth', block: 'start' }); }, 120);
    }
  }
  function finish(s, d) {
    var rec = C.completeSession(state, s, d.qmap, C.today());
    var tags = C.weakTags(s, d, CFG, 3);
    state.lastSummary = { rec: rec, slots: s.slots, answers: s.answers, level: s.level, kind: s.kind, tags: tags };
    state.current = null; save();
    go('summary');
    if (rec.correct >= rec.total * 0.6) confetti();
  }
  function itemCard(item, hideReading, lv) {
    if (!item || !item.id) return '';
    var lvTags = (item.levels || [item.level]).map(function (l) { return '<span class="tag lv' + (l === item.level ? ' main' : '') + '">' + l + '</span>'; }).join('');
    var exs = (item.examples || []).slice(0, 2).map(function (x, i) {
      return '<li><span class="ja" lang="ja">' + esc(x.ja) + '</span> ' + ttsBtn('예문', 'data-ex="' + i + '"', true) + '<br><small class="muted">' + esc(x.ko || x.en) + '</small></li>';
    }).join('');
    if (item.kind === 'vocab') {
      return '<div class="item"><div class="item-head"><div class="word">' + rubyWord(item.surface, item.reading, hideReading) + '</div>' + ttsBtn('단어', 'id="ttsW"', true) + '</div>' +
        '<div class="meta">' + lvTags + '<span class="tag">' + esc(IDX.pos_ko[item.pos] || item.pos) + '</span><span class="tag">' + esc(item.topic) + '</span></div>' +
        '<p class="meaning">' + esc((item.meaning_ko || []).join(', ')) + '</p>' + (exs ? '<ul class="examples">' + exs + '</ul>' : '') + '</div>';
    }
    return '<div class="item"><div class="item-head"><div class="word ja" lang="ja">' + esc(item.pattern) + '</div></div>' +
      '<div class="meta">' + lvTags + (item.formality ? '<span class="tag">' + esc(item.formality) + '</span>' : '') + '</div>' +
      '<p class="meaning">' + esc(item.meaning_ko) + '</p>' +
      '<p class="small"><b>접속</b> <span class="ja" lang="ja">' + esc(item.connection) + '</span>' + (item.connection_ko ? '<br><span class="muted">' + esc(item.connection_ko) + '</span>' : '') + '</p>' +
      (item.nuance_ko ? '<p class="small"><b>뉘앙스</b> ' + esc(item.nuance_ko) + '</p>' : '') +
      (item.contrast_with && item.contrast_with.length ? '<div class="compare"><b>비슷한 문형과 비교</b> <span class="ja" lang="ja">' + esc(item.pattern) + ' ↔ ' + esc(item.contrast_with.join(' / ')) + '</span></div>' : '') +
      (exs ? '<ul class="examples">' + exs + '</ul>' : '') + '</div>';
  }
  function bindItemCard(item, lv) {
    var w = $('ttsW');
    if (w) w.onclick = function () { speak(item.reading || item.surface, './data/audio/' + lv.toLowerCase() + '/' + item.id + '.mp3', w); };
    each('[data-ex]', function (b) { b.onclick = function () { var x = (item.examples || [])[+b.getAttribute('data-ex')]; if (x) speak(x.ja, null, b); }; });
  }
  function copyText(txt) {
    if (navigator.clipboard && window.isSecureContext) { navigator.clipboard.writeText(txt).catch(function () { fallbackCopy(txt); }); return; }
    fallbackCopy(txt);
  }
  function fallbackCopy(txt) { var ta = document.createElement('textarea'); ta.value = txt; document.body.appendChild(ta); if (ta.select) ta.select(); try { document.execCommand('copy'); } catch (e) { /* noop */ } ta.remove(); }

  // ------------------------------------------------------------------ 결과
  function renderSummary() {
    var L = state.lastSummary;
    if (!L) return go('home');
    withData(L.level, function (d) {
      var rec = L.rec, wrong = [];
      L.slots.forEach(function (sl, i) { var a = L.answers[i]; if ((!a || !a.correct) && wrong.indexOf(sl.qid) < 0) wrong.push(sl.qid); });
      var rows = Object.keys(rec.byType).sort(function (a, b) { return CFG.type_order.indexOf(a) - CFG.type_order.indexOf(b); }).map(function (t) {
        var b = rec.byType[t];
        return '<tr><th scope="row">' + groupName(t) + ' · ' + typeName(t) + '</th><td>' + b.c + ' / ' + b.n + '</td><td><div class="bar"><span style="width:' + pct(b.c, b.n) + '%"></span></div></td></tr>';
      }).join('');
      var wl = wrong.map(function (qid) {
        var q = d.qmap[qid]; if (!q) return '';
        var it = d.imap[q.item_ref] || {};
        return '<li><span class="tag">' + typeName(q.type) + '</span> <span class="ja" lang="ja">' + esc(it.surface || it.pattern || '') + '</span> <span class="muted">' + esc(it.kind === 'vocab' ? (it.meaning_ko || []).join(', ') : it.meaning_ko) + '</span>' +
          '<details' + (state.settings.autoOpenOnSummary ? ' open' : '') + '><summary>해설</summary><p class="small">' + rich(q.explanation_ko) + '</p></details></li>';
      }).join('');
      var tags = (L.tags || []).map(function (t) { return '<span class="tag warn">' + esc(t.tag) + ' · ' + t.n + '</span>'; }).join(' ');
      var acc = pct(rec.correct, rec.total);
      main.innerHTML = '<header class="topbar"><h1>세션 결과</h1><span class="pill">' + L.level + '</span></header>' +
        '<section class="card hero center"><div class="eyebrow">' + ({ daily: '데일리 세트', review: '복습 세션', retry: '다시 풀기' }[L.kind] || '') + '</div>' +
        '<div class="score"><b>' + acc + '</b>%</div><p>' + rec.correct + ' / ' + rec.total + '문항 · 소요 ' + fmtDur(rec.durationMs) + (L.kind === 'daily' ? ' · 연속 <b>' + C.displayStreak(state, C.today()) + '일</b>' : '') + '</p>' +
        (tags ? '<p class="small">약점 태그 Top 3&nbsp; ' + tags + '</p>' : '') +
        '<div class="row gap center wrap">' + (wrong.length ? '<button class="btn primary" id="retry">약점만 다시 풀기 (' + wrong.length + ')</button>' : '') +
        '<button class="btn" id="home">홈으로</button><button class="btn ghost" id="toReview">복습 탭</button></div></section>' +
        '<section class="card"><h2>유형별 결과</h2><table class="tbl">' + rows + '</table></section>' +
        (wrong.length ? '<section class="card"><h2>틀린 문항</h2><ul class="list">' + wl + '</ul></section>' : '<section class="card"><p>모두 맞혔어요. 훌륭합니다.</p></section>');
      if ($('retry')) $('retry').onclick = function () { startSession({ retryQids: wrong }); };
      $('home').onclick = function () { go('home'); };
      $('toReview').onclick = function () { go('review'); };
    });
  }

  // ------------------------------------------------------------------ 복습 탭 (복습 세션 + 오답·북마크 노트)
  function renderReview() { withData(state.settings.level, drawReview); }
  function drawReview(d) {
    var lv = state.settings.level, f = ui.notesFilter, now = Date.now();
    var hide = furiMode(lv) === 'always' && !ui.revealAll;
    var rc = C.reviewCounts(d, state, now), cur = state.current;
    var revInProg = cur && !cur.done && cur.kind === 'review' && cur.level === lv;
    var sizes = CFG.review_session.sizes;
    var ids = itemsOfLevel(lv).filter(function (id) {
      var it = state.items[id], item = d.imap[id];
      if (!item) return false;
      if (f.kind !== 'all' && item.kind !== f.kind) return false;
      if (f.state === 'bookmarked' && !it.bookmarked) return false;
      if (f.state === 'due' && !C.isDue(it, now)) return false;
      if (f.state === 'LEARNING' && it.state !== 'LEARNING') return false;
      if (f.state === 'MASTERED' && it.state !== 'MASTERED') return false;
      if (f.topic !== 'all' && (item.kind === 'grammar' ? '문법' : item.topic) !== f.topic) return false;
      if (f.q) { var hay = [item.surface, item.reading, item.pattern, (item.meaning_ko || []).toString()].join(' '); if (hay.indexOf(f.q) < 0) return false; }
      return true;
    });
    ids.sort(function (a, b) {
      var A = state.items[a], B = state.items[b];
      if (f.sort === 'wrong') return B.wrong - A.wrong || (B.lastWrong || '').localeCompare(A.lastWrong || '');
      if (f.sort === 'due') return (A.due || 9e15) - (B.due || 9e15);
      return (B.lastWrong || B.lastSeen || '').localeCompare(A.lastWrong || A.lastSeen || '');
    });
    var shown = ids.slice(0, ui.notesLimit);
    var sel = function (key, label, cur, opts) { return '<label class="field"><span>' + label + '</span><select data-f="' + key + '">' + opts.map(function (o) { return '<option value="' + esc(o[0]) + '"' + (o[0] === cur ? ' selected' : '') + '>' + esc(o[1]) + '</option>'; }).join('') + '</select></label>'; };
    var topics = [['all', '전체']].concat((IDX.topics || []).map(function (t) { return [t, t]; })).concat([['문법', '문법']]);
    var cards = shown.map(function (id) {
      var it = state.items[id], item = d.imap[id];
      var head = item.kind === 'vocab' ? rubyWord(item.surface, item.reading, hide) : '<span class="ja" lang="ja">' + esc(item.pattern) + '</span>';
      var due = it.due ? (it.due <= now ? '오늘 복습' : Math.ceil((it.due - now) / 864e5) + '일 후') : '';
      return '<li class="note"><div class="note-main"><div class="word">' + head + '</div><div class="muted">' + esc(item.kind === 'vocab' ? (item.meaning_ko || []).join(', ') : item.meaning_ko) + '</div>' +
        '<div class="meta small">' + (item.levels || [item.level]).map(function (l) { return '<span class="tag lv">' + l + '</span>'; }).join('') +
        '<span class="tag">' + ({ NEW: '미학습', LEARNING: '학습 중', REVIEW: '오답', MASTERED: '암기 완료' }[it.state]) + '</span>' + (item.topic ? '<span class="tag">' + esc(item.topic) + '</span>' : '') +
        '<span>오답 ' + it.wrong + ' · 정답 ' + it.correct + (due ? ' · ' + due : '') + '</span></div></div>' +
        '<div class="note-act"><button class="btn tiny star' + (it.bookmarked ? ' on' : '') + '" data-bm="' + id + '" aria-pressed="' + it.bookmarked + '" aria-label="북마크 토글">' + (it.bookmarked ? icon('star') : icon('star0')) + '</button>' +
        '<button class="btn tiny" data-mz="' + id + '">' + (it.state === 'MASTERED' ? '되돌리기' : '암기') + '</button>' +
        (item.kind === 'vocab' ? ttsBtn('발음', 'data-say="' + id + '"', true) : '') + '</div></li>';
    }).join('');
    main.innerHTML = '<header class="topbar"><h1>복습</h1><span class="pill">' + lv + '</span></header>' +
      '<section class="card hero"><div class="eyebrow">복습 세션 · 만기·오답 우선, 신규 30%, 틀린 문제는 끝에서 2회 연속 정답까지 재출제</div>' +
      '<div class="grid3 inner"><div class="stat"><small>오늘 만기</small><b>' + rc.due + '</b></div><div class="stat"><small>오답·북마크</small><b class="c-mark">' + rc.bookmarked + '</b></div><div class="stat"><small>신규</small><b>' + rc.fresh + '</b></div></div>' +
      '<div class="segment three" role="group" aria-label="세션 길이">' + sizes.map(function (n) { return '<button class="segbtn' + (state.settings.sessionSize === n ? ' on' : '') + '" data-size="' + n + '" aria-pressed="' + (state.settings.sessionSize === n) + '">' + n + '문항<small>약 ' + Math.round(n * 0.4) + '분</small></button>'; }).join('') + '</div>' +
      '<button class="btn primary xl" id="revStart">' + (revInProg ? '이어서 하기 (' + Object.keys(cur.answers).length + '/' + cur.slots.length + ')' : '복습 세션 시작') + '</button>' +
      (revInProg ? '<button class="btn ghost block" id="revNew">새 복습 세션으로 시작</button>' : '') + '</section>' +
      '<h2 class="section-title">오답 노트</h2>' +
      '<section class="card filters">' +
      sel('state', '상태', f.state, [['bookmarked', '오답·북마크'], ['due', '오늘 만기'], ['LEARNING', '학습 중'], ['MASTERED', '암기 완료'], ['all', '전체']]) +
      sel('kind', '종류', f.kind, [['all', '전체'], ['vocab', '단어'], ['grammar', '문법']]) +
      sel('topic', '태그', f.topic, topics) +
      sel('sort', '정렬', f.sort, [['recent', '최근 오답순'], ['wrong', '오답 횟수순'], ['due', '복습 예정순']]) +
      '<label class="field grow"><span>검색</span><input type="search" id="nq" value="' + esc(f.q) + '" placeholder="단어·읽기·뜻"></label></section>' +
      '<div class="row gap wrap between"><span class="muted">' + ids.length + '개</span><div class="row gap wrap">' + (TTS.supported() && ids.length ? '<button class="btn small tts" id="nPlayAll">' + icon('play') + ' 전체 연속 듣기</button>' : '') + '<button class="btn small ghost" id="nBulk"' + (ids.length ? '' : ' disabled') + '>목록 전체 암기 완료</button></div></div>' +
      (ids.length ? '<ul class="notes">' + cards + '</ul>' : '<section class="card"><p class="muted">해당하는 항목이 없어요. 문제를 틀리면 자동으로 여기에 모입니다.</p></section>') +
      (ids.length > shown.length ? '<button class="btn ghost block" id="more">더 보기 (' + (ids.length - shown.length) + ')</button>' : '');
    bindMasks();
    each('[data-size]', function (b) { b.onclick = function () { state.settings.sessionSize = +b.getAttribute('data-size'); save(); drawReview(d); }; });
    $('revStart').onclick = function () { if (revInProg) go('study'); else startSession({ kind: 'review' }); };
    if ($('revNew')) $('revNew').onclick = function () { startSession({ kind: 'review' }); };
    each('[data-f]', function (s) { s.onchange = function () { f[s.getAttribute('data-f')] = s.value; ui.notesLimit = 60; drawReview(d); }; });
    var nq = $('nq'), tmr;
    nq.oninput = function () { clearTimeout(tmr); tmr = setTimeout(function () { f.q = nq.value.trim(); drawReview(d); var n2 = $('nq'); if (n2 && n2.focus) { n2.focus(); n2.setSelectionRange(n2.value.length, n2.value.length); } }, 250); };
    each('[data-bm]', function (b) { b.onclick = function () { var id = b.getAttribute('data-bm'); C.setBookmark(state, id, !state.items[id].bookmarked); save(); drawReview(d); }; });
    each('[data-mz]', function (b) {
      b.onclick = function () {
        var id = b.getAttribute('data-mz'), on = state.items[id].state !== 'MASTERED', li = b.closest && b.closest('.note');
        C.setMastered(state, id, on); save();
        if (on) toast('암기 완료로 표시했어요');
        if (on && li && !reducedMotion()) { li.classList.add('slideout'); setTimeout(function () { drawReview(d); }, 260); } else drawReview(d);
      };
    });
    each('[data-say]', function (b) { b.onclick = function () { var it = d.imap[b.getAttribute('data-say')]; speak(it.reading || it.surface, './data/audio/' + lv.toLowerCase() + '/' + it.id + '.mp3', b); }; });
    if ($('nPlayAll')) $('nPlayAll').onclick = function () { var b = $('nPlayAll'); var texts = ids.map(function (id) { var it = d.imap[id]; return it ? (it.reading || it.surface || it.pattern) : ''; }).filter(Boolean); if (TTS.isPlayingSeq()) { TTS.stop(); b.innerHTML = icon('play') + ' 전체 연속 듣기'; return; } b.innerHTML = '■ 연속 듣기 중지'; TTS.playSequence(texts, { btn: b, rate: state.settings.tts.rate, voiceName: state.settings.tts.voiceName, onStop: function () { if ($('nPlayAll')) $('nPlayAll').innerHTML = icon('play') + ' 전체 연속 듣기'; }, onError: toast }); };
    $('nBulk').onclick = function () { if (confirm(ids.length + '개 항목을 모두 암기 완료로 표시할까요?')) { ids.forEach(function (id) { C.setMastered(state, id, true); }); save(); drawReview(d); toast('일괄 암기 완료 처리했어요'); } };
    if ($('more')) $('more').onclick = function () { ui.notesLimit += 60; drawReview(d); };
  }

  // ------------------------------------------------------------------ 범위
  function renderScope() {
    var lv = state.settings.level;
    if (!ui.scopeDraft || ui.scopeDraft.level !== lv) ui.scopeDraft = { level: lv, scope: JSON.parse(JSON.stringify(C.scopeOf(state, lv))) };
    withData(lv, drawScope);
  }
  function drawScope(d) {
    var lv = state.settings.level, sc = ui.scopeDraft.scope, L = IDX.levels[lv];
    var segs = LEVELS.map(function (l) { return '<button class="segbtn' + (l === lv ? ' on' : '') + '" data-lv="' + l + '" aria-pressed="' + (l === lv) + '">' + l + '<small>' + (IDX.levels[l].vocab + IDX.levels[l].grammar) + '</small></button>'; }).join('');
    var axes = [['topic', '주제별'], ['pos', '품사별'], ['unit', 'Unit(가나순 50개)']].map(function (a) { return '<button class="tab' + (sc.axis === a[0] ? ' on' : '') + '" data-axis="' + a[0] + '">' + a[1] + '</button>'; }).join('');
    var opts = L.scopes[sc.axis];
    var chips = Object.keys(opts).map(function (k) {
      var label = sc.axis === 'pos' ? esc(IDX.pos_ko[k] || k) + ' <small>' + opts[k] + '</small>' : sc.axis === 'unit' ? esc(opts[k]) : esc(k) + ' <small>' + opts[k] + '</small>';
      var on = sc.vocab.indexOf(k) >= 0;
      return '<button class="chip' + (on ? ' on' : '') + '" data-v="' + esc(k) + '" aria-pressed="' + on + '">' + label + '</button>';
    }).join('');
    var gchips = Object.keys(L.scopes.grammar_unit).map(function (k) { var on = sc.grammar.indexOf(k) >= 0; return '<button class="chip' + (on ? ' on' : '') + '" data-g="' + k + '" aria-pressed="' + on + '"><span class="ja" lang="ja">' + esc(L.scopes.grammar_unit[k]) + '</span></button>'; }).join('');
    var pv = C.scopePreview(d, CFG, state, lv, sc);
    var need = CFG.plans[lv].map(function (p) { var a = pv.avail[p.type] || 0; return '<li class="' + (a < p.count ? 'bad' : '') + '"><span>' + typeName(p.type) + '</span><b>' + a + '</b><small>필요 ' + p.count + '</small></li>'; }).join('');
    var tot = (pv.dist.NEW + pv.dist.LEARNING + pv.dist.REVIEW + pv.dist.MASTERED) || 1;
    var presets = (state.settings.presets || []).map(function (p, i) { return '<button class="chip preset" data-preset="' + i + '">' + esc(p.name) + '</button>'; }).join('');
    main.innerHTML = '<header class="topbar"><h1>레벨 · 범위</h1></header>' +
      '<section class="card"><h2>레벨</h2><div class="segment" role="group" aria-label="레벨">' + segs + '</div>' +
      '<p class="muted small">데일리 구성: ' + CFG.plans[lv].map(function (p) { return typeName(p.type) + ' ' + p.count; }).join(' · ') + '</p></section>' +
      '<section class="card"><h2>어휘 범위 <small class="muted">선택 없음 = 전체</small></h2><div class="tabs">' + axes + '</div>' +
      '<div class="row gap"><button class="btn small ghost" id="vAll">전체 선택</button><button class="btn small ghost" id="vNone">전체 해제</button></div><div class="chips">' + chips + '</div></section>' +
      '<section class="card"><h2>문법 범위 <small class="muted">선택 없음 = 전체</small></h2><div class="chips">' + gchips + '</div></section>' +
      '<section class="card"><h2>미리보기</h2><p>어휘 <b>' + pv.vocab + '</b> · 문법 <b>' + pv.grammar + '</b></p>' +
      '<div class="stack" aria-hidden="true"><span class="s-new" style="width:' + pct(pv.dist.NEW, tot) + '%"></span><span class="s-learn" style="width:' + pct(pv.dist.LEARNING, tot) + '%"></span><span class="s-review" style="width:' + pct(pv.dist.REVIEW, tot) + '%"></span><span class="s-master" style="width:' + pct(pv.dist.MASTERED, tot) + '%"></span></div>' +
      '<p class="legend small"><i class="s-new"></i>미학습 ' + pv.dist.NEW + ' <i class="s-learn"></i>학습 중 ' + pv.dist.LEARNING + ' <i class="s-review"></i>오답 ' + pv.dist.REVIEW + ' <i class="s-master"></i>암기 ' + pv.dist.MASTERED + '</p>' +
      '<ul class="need">' + need + '</ul>' + (pv.short.length ? '<p class="warn-text">' + pv.short.map(typeName).join(', ') + ' 문항이 부족합니다. 부족분은 인접 유형 또는 범위 밖에서 보충됩니다.</p><button class="btn small" id="expand">범위 자동 확장(전체)</button>' : '') + '</section>' +
      '<section class="card"><h2>프리셋 <small class="muted">최대 5개</small></h2><div class="chips">' + (presets || '<span class="muted small">저장된 프리셋이 없어요</span>') + '</div><button class="btn small ghost" id="savePreset">현재 범위를 프리셋으로 저장</button></section>' +
      '<div class="actionbar"><button class="btn ghost" id="cancel">취소</button><button class="btn primary" id="apply">적용하고 데일리 시작</button></div>';
    each('[data-lv]', function (b) { b.onclick = function () { state.settings.level = b.getAttribute('data-lv'); save(); ui.scopeDraft = null; renderScope(); }; });
    each('[data-axis]', function (b) { b.onclick = function () { var a = b.getAttribute('data-axis'); if (a !== sc.axis) { sc.axis = a; sc.vocab = []; } drawScope(d); }; });
    each('[data-v]', function (b) { b.onclick = function () { toggle(sc.vocab, b.getAttribute('data-v')); drawScope(d); }; });
    each('[data-g]', function (b) { b.onclick = function () { toggle(sc.grammar, b.getAttribute('data-g')); drawScope(d); }; });
    each('[data-preset]', function (b) { b.onclick = function () { var p = state.settings.presets[+b.getAttribute('data-preset')]; state.settings.level = p.level; ui.scopeDraft = { level: p.level, scope: JSON.parse(JSON.stringify(p.scope)) }; save(); renderScope(); toast('프리셋을 불러왔어요'); }; });
    $('vAll').onclick = function () { sc.vocab = Object.keys(opts); drawScope(d); };
    $('vNone').onclick = function () { sc.vocab = []; drawScope(d); };
    if ($('expand')) $('expand').onclick = function () { sc.vocab = []; sc.grammar = []; drawScope(d); toast('전체 범위로 확장했어요'); };
    $('savePreset').onclick = function () {
      var name = lv + ' · ' + (sc.vocab.length ? ({ topic: '주제', pos: '품사', unit: 'Unit' }[sc.axis] + ' ' + sc.vocab.length) : '어휘 전체') + (sc.grammar.length ? ' · 문법 ' + sc.grammar.length : '');
      var ps = state.settings.presets || (state.settings.presets = []);
      ps.unshift({ name: name, level: lv, scope: JSON.parse(JSON.stringify(sc)) });
      state.settings.presets = ps.slice(0, 5); save(); drawScope(d); toast('프리셋을 저장했어요');
    };
    $('cancel').onclick = function () { ui.scopeDraft = null; go('home'); };
    $('apply').onclick = function () {
      state.settings.scopes[lv] = JSON.parse(JSON.stringify(sc)); ui.scopeDraft = null;
      var t = C.today(), cur = state.current;
      if (cur && cur.kind === 'daily' && !cur.done && Object.keys(cur.answers).length === 0) state.current = null;
      save();
      if (state.current && !state.current.done && state.current.level === lv && state.current.kind === 'daily' && state.current.date === t) { toast('진행 중인 세트가 있어 이어서 풀어요. 새 범위는 다음 세트부터 적용돼요.'); go('study'); }
      else startSession({ kind: 'daily', nonce: state.sessions.some(function (s) { return s.date === t && s.kind === 'daily' && s.level === lv; }) ? Date.now() % 100000 : 0 });
    };
  }
  function toggle(arr, v) { var i = arr.indexOf(v); if (i >= 0) arr.splice(i, 1); else arr.push(v); }

  // ------------------------------------------------------------------ 통계
  function renderStats() {
    var t = C.today();
    var rows = CFG.type_order.map(function (ty) {
      var s = state.typeStats[ty] || { c: 0, w: 0 }, n = s.c + s.w;
      return '<tr><th scope="row">' + groupName(ty) + ' · ' + typeName(ty) + '</th><td>' + (n ? pct(s.c, n) + '%' : '-') + '</td><td><div class="bar"><span style="width:' + pct(s.c, n) + '%"></span></div></td><td class="muted small">' + n + '</td></tr>';
    }).join('');
    var lvRows = LEVELS.map(function (l) {
      var L = IDX.levels[l], total = L.vocab + L.grammar, c = { LEARNING: 0, REVIEW: 0, MASTERED: 0 };
      itemsOfLevel(l).forEach(function (id) { var s = state.items[id].state; if (c[s] != null) c[s]++; });
      return '<tr><th scope="row">' + l + '</th><td><div class="stack"><span class="s-master" style="width:' + pct(c.MASTERED, total) + '%"></span><span class="s-learn" style="width:' + pct(c.LEARNING, total) + '%"></span><span class="s-review" style="width:' + pct(c.REVIEW, total) + '%"></span></div></td><td class="small">' + c.MASTERED + ' / ' + total + '</td></tr>';
    }).join('');
    var days = [];
    for (var i = 13; i >= 0; i--) {
      var dd = C.addDays(t, -i), n = state.daily[dd] || 0, c = state.dailyCorrect[dd] || 0;
      days.push('<div class="day" title="' + dd + ' · ' + c + '/' + n + '"><div class="dbar"><span style="height:' + (n ? Math.max(6, pct(c, n)) : 0) + '%"></span></div><small>' + dd.slice(8) + '</small><small class="muted">' + (n ? pct(c, n) + '%' : '') + '</small></div>');
    }
    var daily = state.sessions.filter(function (s) { return s.kind === 'daily' || (!s.kind && !s.retry); });
    var avg = daily.length ? Math.round(daily.reduce(function (a, s) { return a + s.correct / (s.total || 1); }, 0) * 100 / daily.length) : 0;
    main.innerHTML = '<header class="topbar"><h1>통계</h1></header>' +
      '<section class="grid3"><div class="card stat"><small>연속 학습</small><b>' + C.displayStreak(state, t) + '일</b><span class="muted">최고 ' + state.streak.best + '일</span></div>' +
      '<div class="card stat"><small>데일리 완료</small><b>' + daily.length + '</b><span class="muted">평균 ' + avg + '%</span></div>' +
      '<div class="card stat"><small>복습 세션</small><b>' + state.sessions.filter(function (s) { return s.kind === 'review'; }).length + '</b><span class="muted">회</span></div></section>' +
      '<section class="card"><h2>일별 정답률 (14일)</h2><div class="days" role="img" aria-label="최근 14일 일별 정답률">' + days.join('') + '</div></section>' +
      '<section class="card"><div class="row between"><h2>히트맵</h2><div class="tabs"><button class="tab' + (ui.heat === 7 ? ' on' : '') + '" data-heat="7">7일</button><button class="tab' + (ui.heat === 30 ? ' on' : '') + '" data-heat="30">30일</button></div></div>' + heatmap(ui.heat) + '</section>' +
      '<section class="card"><h2>유형별 정답률</h2><table class="tbl">' + rows + '</table></section>' +
      '<section class="card"><h2>레벨별 숙련도</h2><table class="tbl">' + lvRows + '</table><p class="legend small"><i class="s-master"></i>암기 완료 <i class="s-learn"></i>학습 중 <i class="s-review"></i>오답</p></section>';
    each('[data-heat]', function (b) { b.onclick = function () { ui.heat = +b.getAttribute('data-heat'); renderStats(); }; });
  }

  // ------------------------------------------------------------------ 설정
  function renderSettings() {
    var s = state.settings;
    var radio = function (name, cur, opts) { return '<div class="radios" role="radiogroup">' + opts.map(function (o) { return '<label class="radio"><input type="radio" name="' + name + '" value="' + o[0] + '"' + (String(o[0]) === String(cur) ? ' checked' : '') + '><span>' + o[1] + '</span></label>'; }).join('') + '</div>'; };
    var check = function (id, on, label) { return '<label class="switch"><input type="checkbox" id="' + id + '"' + (on ? ' checked' : '') + '><span>' + label + '</span></label>'; };
    var kb = Math.round(C.Store.usageBytes() / 1024);
    main.innerHTML = '<header class="topbar"><h1>설정</h1></header>' +
      '<section class="card"><h2>학습</h2><div class="row gap wrap"><span>레벨 <b>' + s.level + '</b> · ' + esc(scopeLabel(s.level)) + '</span><a class="btn small" href="#/scope">레벨·범위 변경</a></div>' +
      '<h3>하루 목표</h3>' + radio('goal', s.dailyGoal, (CFG.daily_goal_options || [13, 28, 38]).map(function (g) { return [g, g + '문항']; })) +
      '<h3>복습 세션 길이</h3>' + radio('size', s.sessionSize, CFG.review_session.sizes.map(function (n) { return [n, n + '문항']; })) +
      check('autoAdv', s.autoAdvance, '정답이면 0.6초 후 자동으로 다음 문제 (오답은 멈춤)') +
      check('incMastered', s.includeMastered, '암기 완료 항목도 가끔 출제') + check('shuffle', s.shuffleTypes, '데일리 유형 순서 섞기') + '</section>' +
      '<section class="card"><h2>읽기 · 해설</h2><h3>후리가나(읽기)</h3>' + radio('furi', s.furigana, [['auto', '레벨 기준(N5·N4 보임, N3~N1 문제 풀 때 가림)'], ['quizOnly', '문제 풀 때만 가림'], ['always', '항상 가림'], ['off', '항상 보임']]) +
      '<p class="muted small">가린 읽기는 탭하면 그 부분만, 길게 누르면 세션 전체가 공개됩니다. 한자 읽기 문제는 채점 전에는 항상 가려져요.</p>' +
      check('hideExpl', s.hideExplanation, '해설을 접은 상태로 보기') + check('autoOpen', s.autoOpenOnSummary, '결과 화면에서 해설 펼침') + '</section>' +
      '<section class="card"><h2>일본어 음성</h2>' + (TTS.supported() ? '<p class="muted small">버튼을 눌렀을 때만 재생합니다(iOS 정책).</p>' : '<p class="warn-text">' + esc(TTS.reason()) + ' 음성 버튼은 숨겨집니다.</p>') +
      check('ttsOn', s.tts.enabled, '음성 사용') + check('ttsAuto', !!s.tts.autoPlay, '정답 확인 후 문장 자동 듣기') +
      (TTS.supported() ? '<label class="field"><span>일본어 목소리 (여성·고음질 우선)</span><select id="voiceSel"><option value="">자동 추천 (' + esc((TTS.currentVoice() || {}).name || '기본') + ')</option>' + TTS.listVoices().map(function (v) { return '<option value="' + esc(v.name) + '"' + (s.tts.voiceName === v.name ? ' selected' : '') + '>' + esc(v.name) + ' (' + esc(v.lang) + ')</option>'; }).join('') + '</select></label>' : '') +
      '<h3>속도</h3>' + radio('rate', s.tts.rate, [[0.75, '0.75배'], [0.9, '0.9배(권장)'], [1, '1.0배'], [1.2, '1.2배']]) +
      (TTS.supported() ? '<button class="btn small" id="ttsTest">' + icon('play') + ' 테스트</button>' : '') + '</section>' +
      '<section class="card"><h2>화면</h2><h3>테마</h3>' + radio('theme', s.theme, [['system', '시스템'], ['light', '라이트'], ['dark', '다크']]) +
      '<h3>글자 크기</h3>' + radio('fs', s.fontScale, [[1, '보통'], [1.15, '크게'], [1.3, '아주 크게']]) + check('sideBySide', s.pcSideBySide, 'PC에서 문제와 해설을 나란히') + '</section>' +
      '<section class="card"><h2>데이터 · 기기 간 이어하기</h2><p class="muted small">기록은 이 브라우저(' + esc(C.NS) + ')에만 저장되고 외부로 전송되지 않습니다. 사용량 약 ' + kb + 'KB' + (state.migratedFrom ? ' · v1 기록을 이전했어요' : '') + '</p>' +
      '<div class="row gap wrap"><button class="btn" id="exp">파일로 내보내기</button><button class="btn" id="copy">클립보드 복사</button><label class="btn" for="impFile">파일 가져오기</label><input type="file" id="impFile" accept="application/json,.json" hidden></div>' +
      '<label class="field"><span>또는 붙여넣기</span><textarea id="impText" rows="3" placeholder="내보낸 JSON을 붙여넣으세요"></textarea></label>' +
      '<div class="row gap wrap"><button class="btn" id="impBtn">붙여넣은 내용 가져오기</button>' + (C.Store.hasSnapshot() ? '<button class="btn ghost" id="restore">직전 스냅샷 복구</button>' : '') + '</div></section>' +
      '<section class="card"><h2>디버그</h2>' + check('debug', s.debug, '오류 상세 표시') + (ui.errors.length ? '<ul class="errlog small">' + ui.errors.map(function (e) { return '<li><b>' + esc(e.t) + '</b> ' + esc(e.msg) + (s.debug ? '<br><code>' + esc(e.detail) + '</code>' : '') + '</li>'; }).join('') + '</ul>' : '<p class="muted small">기록된 오류가 없어요.</p>') + '</section>' +
      '<section class="card danger"><h2>초기화</h2><button class="btn danger" id="reset">모든 학습 기록 삭제</button></section>' +
      '<p class="muted small center">' + esc(APP.name || 'JLPT Daily') + ' ' + esc(APP.version || '') + ' · 데이터 ' + esc(IDX.version) + ' · ' + esc(IDX.built_at) + '</p>';
    var onRadio = function (name, fn) { each('input[name="' + name + '"]', function (r) { r.onchange = function () { fn(r.value); save(); applyPrefs(); }; }); };
    onRadio('goal', function (v) { s.dailyGoal = +v; });
    onRadio('size', function (v) { s.sessionSize = +v; });
    onRadio('furi', function (v) { s.furigana = v; });
    onRadio('rate', function (v) { s.tts.rate = +v; });
    onRadio('theme', function (v) { s.theme = v; });
    onRadio('fs', function (v) { s.fontScale = +v; });
    var onCheck = function (id, fn) { var el = $(id); if (el) el.onchange = function () { fn(el.checked); save(); applyPrefs(); }; };
    onCheck('autoAdv', function (v) { s.autoAdvance = v; });
    onCheck('incMastered', function (v) { s.includeMastered = v; });
    onCheck('shuffle', function (v) { s.shuffleTypes = v; });
    onCheck('hideExpl', function (v) { s.hideExplanation = v; });
    onCheck('autoOpen', function (v) { s.autoOpenOnSummary = v; });
    onCheck('ttsOn', function (v) { s.tts.enabled = v; });
    onCheck('ttsAuto', function (v) { s.tts.autoPlay = v; });
    if ($('voiceSel')) $('voiceSel').onchange = function () { s.tts.voiceName = $('voiceSel').value; TTS.pickVoice(s.tts.voiceName); save(); };
    onCheck('sideBySide', function (v) { s.pcSideBySide = v; });
    onCheck('debug', function (v) { s.debug = v; renderSettings(); });
    if ($('ttsTest')) $('ttsTest').onclick = function () { speak('日本語を勉強しています。'); };
    $('exp').onclick = function () {
      var blob = new Blob([C.Store.exportJSON(state)], { type: 'application/json' });
      var a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'jlpt-daily-backup-' + C.today() + '.json';
      document.body.appendChild(a); a.click(); setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 500);
      state.lastExport = C.today(); save(); toast('백업 파일을 저장했어요');
    };
    $('copy').onclick = function () { copyText(C.Store.exportJSON(state)); state.lastExport = C.today(); save(); toast('클립보드에 복사했어요'); };
    var doImport = function (text) {
      try {
        var st = C.Store.importJSON(text);
        if (!confirm('현재 기록을 가져온 기록으로 바꿀까요? (현재 기록은 스냅샷으로 보관됩니다)')) return;
        C.Store.snapshot(state); state = st; state.onboarded = true; save(); applyPrefs(); toast('기록을 가져왔어요'); renderSettings();
      } catch (e) { toast('가져오기 실패: ' + e.message); }
    };
    $('impFile').onchange = function (e) { var f = e.target.files[0]; if (!f) return; var r = new FileReader(); r.onload = function () { doImport(String(r.result)); }; r.readAsText(f); };
    $('impBtn').onclick = function () { var t = $('impText').value.trim(); if (t) doImport(t); };
    if ($('restore')) $('restore').onclick = function () { var st = C.Store.restoreSnapshot(); if (st && confirm('직전 스냅샷으로 복구할까요?')) { state = st; save(); applyPrefs(); toast('복구했어요'); renderSettings(); } };
    $('reset').onclick = function () {
      if (confirm('모든 학습 기록을 삭제할까요?') && confirm('정말 삭제할까요? 직전 스냅샷 1개는 남겨둡니다.')) {
        C.Store.snapshot(state); var keep = state.settings; state = C.defaultState(); state.settings = keep; state.onboarded = true; save(); toast('초기화했어요'); renderSettings();
      }
    };
  }

  // ------------------------------------------------------------------ 부팅
  var keyHandler = null;
  document.addEventListener('keydown', function (e) { if (document.body.getAttribute('data-route') === 'study' && keyHandler) keyHandler(e); });
  TTS.onchange = function () { var r = document.body.getAttribute('data-route'); if (r && r !== 'study') route(); };
  function boot() {
    applyPrefs();
    if (state.lastVersion && state.lastVersion !== IDX.version) setTimeout(function () { toast('새 데이터(버전 ' + IDX.version + ')가 반영됐어요'); }, 600);
    state.lastVersion = IDX.version;
    if (state.lastExport && C.diffDays(state.lastExport, C.today()) >= 7 && Object.keys(state.items).length) setTimeout(function () { toast('일주일이 지났어요. 설정에서 학습 기록을 백업해 두세요.'); }, 3200);
    var cur = state.current;
    if (cur && cur.kind === 'daily' && cur.date !== C.today() && Object.keys(cur.answers).length === 0) state.current = null;
    save();
    route();
    if ('serviceWorker' in navigator && /^https?:$/.test(location.protocol)) navigator.serviceWorker.register('./sw.js').catch(function () { /* noop */ });
  }
  boot();
})();
