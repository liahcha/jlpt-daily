/* JLPT Daily v2 - engine (DOM 비의존, node 테스트 가능: tools/test_engine.js)
 * 저장소(네임스페이스 jlptd:v2: + v1 마이그레이션) / 시드 랜덤 / SM-2 간소화 SRS / 항목 상태 머신
 * 데일리 세트(13문항, 유형 고정) / 복습 세션(10·15·25, 신규:복습 3:7, 재시도 큐)
 */
(function (root) {
  'use strict';
  var SCHEMA = 2;
  var NS = 'jlptd:v2:';
  var KEY = NS + 'state', SNAP = NS + 'snapshot', OLD_KEY = 'jlpt.v1.state';
  var DAY = 864e5;

  // ------------------------------------------------------------------ date / random
  function pad(n) { return String(n).padStart(2, '0'); }
  function today(d) { d = d || new Date(); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }
  function parse(s) { var p = s.split('-').map(Number); return new Date(p[0], p[1] - 1, p[2]); }
  function addDays(s, n) { var d = parse(s); d.setDate(d.getDate() + n); return today(d); }
  function diffDays(a, b) { return Math.round((parse(b) - parse(a)) / DAY); }
  function hashStr(s) { var h = 2166136261 >>> 0; for (var i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619) >>> 0; } return h >>> 0; }
  function mulberry32(a) {
    return function () {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      var t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  function shuffle(arr, rng) { for (var i = arr.length - 1; i > 0; i--) { var j = Math.floor(rng() * (i + 1)); var t = arr[i]; arr[i] = arr[j]; arr[j] = t; } return arr; }

  // ------------------------------------------------------------------ state
  function defaultSettings() {
    return {
      level: 'N3',
      scopes: {},               // {N3:{axis, vocab:[], grammar:[]}}  빈 배열 = 전체
      furigana: 'auto',         // auto(레벨 기준) | always(항상 가림) | quizOnly | off(항상 보임)
      hideExplanation: false,
      autoOpenOnSummary: true,
      autoAdvance: true,        // 정답일 때만 0.6초 후 자동 진행 (오답은 절대 자동 진행 안 함)
      dailyGoal: 13,
      sessionSize: 15,
      tts: { enabled: true, rate: 0.9, voiceName: '', autoPlay: false },
      theme: 'system',
      fontScale: 1,
      includeMastered: false,
      shuffleTypes: false,
      pcSideBySide: true,
      debug: false,
      presets: []
    };
  }
  function defaultState() {
    return {
      schema: SCHEMA, onboarded: false,
      profile: { nickname: 'me', created: today() },
      settings: defaultSettings(),
      items: {}, sessions: [], daily: {}, dailyCorrect: {}, typeStats: {},
      streak: { current: 0, best: 0, lastDate: null },
      current: null, lastSummary: null, lastVersion: null, lastExport: null
    };
  }
  /** v1(jlpt.v1.state) → v2 변환 포함 */
  function migrate(s) {
    if (!s || typeof s !== 'object') return defaultState();
    var d = defaultState();
    var out = Object.assign(d, s);
    var st = Object.assign(defaultSettings(), s.settings || {});
    if (s.settings && s.settings.hideFurigana && !s.settings.furigana) st.furigana = s.settings.hideFurigana === 'quizOnly' ? 'auto' : s.settings.hideFurigana;
    delete st.hideFurigana;
    st.tts = Object.assign(defaultSettings().tts, (s.settings || {}).tts || {});
    delete st.tts.autoplay;
    out.settings = st;
    out.items = out.items || {};
    Object.keys(out.items).forEach(function (id) {
      var it = out.items[id];
      if (it.ease == null) {          // v1 항목
        it.ease = 2.5; it.reps = Math.max(0, (it.step == null ? -1 : it.step) + 1); it.lapses = it.wrong || 0;
        it.due = it.nextDue ? parse(it.nextDue).getTime() : null; it.relearn = it.state === 'REVIEW';
        delete it.step; delete it.nextDue;
      }
    });
    ['sessions'].forEach(function (k) { out[k] = out[k] || []; });
    ['daily', 'dailyCorrect', 'typeStats'].forEach(function (k) { out[k] = out[k] || {}; });
    out.streak = Object.assign({ current: 0, best: 0, lastDate: null }, out.streak || {});
    if (s.schema === 1 && Object.keys(out.items).length) out.onboarded = true;
    out.schema = SCHEMA;
    return out;
  }

  var Store = {
    storage: null,
    load: function () {
      try {
        var raw = this.storage.getItem(KEY);
        if (raw) return migrate(JSON.parse(raw));
        var old = this.storage.getItem(OLD_KEY);           // v1 기록 자동 이관(원본 키는 유지)
        if (old) { var m = migrate(JSON.parse(old)); m.migratedFrom = 1; this.save(m); return m; }
      } catch (e) { /* 손상된 기록 */ }
      return defaultState();
    },
    save: function (state) { try { this.storage.setItem(KEY, JSON.stringify(state)); return true; } catch (e) { return false; } },
    snapshot: function (state) { try { this.storage.setItem(SNAP, JSON.stringify(state)); return true; } catch (e) { return false; } },
    hasSnapshot: function () { try { return !!this.storage.getItem(SNAP); } catch (e) { return false; } },
    restoreSnapshot: function () { var raw = this.storage.getItem(SNAP); return raw ? migrate(JSON.parse(raw)) : null; },
    exportJSON: function (state) { return JSON.stringify({ app: 'jlpt-daily', schema: SCHEMA, exported: new Date().toISOString(), state: state }); },
    importJSON: function (text) {
      var obj = JSON.parse(text);
      var st = obj && obj.state ? obj.state : obj;
      if (!st || typeof st !== 'object' || !('items' in st) || !('settings' in st)) throw new Error('JLPT 데일리 백업 파일이 아닙니다.');
      return migrate(st);
    },
    usageBytes: function () { try { return ((this.storage.getItem(KEY) || '').length + (this.storage.getItem(SNAP) || '').length) * 2; } catch (e) { return 0; } }
  };

  // ------------------------------------------------------------------ SRS (SM-2 간소화)
  /** grade: 0(모름) 1(어려움) 2(보통) 3(쉬움) */
  function schedule(card, grade, now, srs) {
    srs = srs || {};
    var ease = card.ease == null ? (srs.ease_start || 2.5) : card.ease;
    var interval = card.interval || 0, reps = card.reps || 0, lapses = card.lapses || 0;
    var emin = srs.ease_min || 1.3, emax = srs.ease_max || 2.8;
    if (grade === 0) { reps = 0; lapses++; interval = 0; ease = Math.max(emin, ease - 0.2); }
    else {
      reps++;
      ease = Math.min(emax, Math.max(emin, ease + (grade - 2) * 0.12));
      interval = reps === 1 ? 1 : reps === 2 ? 3 : Math.round(interval * ease);
      interval = Math.min(interval, srs.max_interval || 180);
    }
    var relearn = grade <= 1;
    var due = now + (interval === 0 ? (srs.relearn_minutes || 10) * 60e3 : interval * DAY);
    return { ease: ease, interval: interval, reps: reps, lapses: lapses, relearn: relearn, due: due };
  }
  function gradeFrom(correct, elapsedMs, hinted, srs) {
    if (!correct) return 0;
    var sec = (elapsedMs || 0) / 1000;
    if (hinted || sec > (srs.grade_slow_sec || 20)) return 1;
    if (sec > 0 && sec < (srs.grade_fast_sec || 6)) return 3;
    return 2;
  }

  // ------------------------------------------------------------------ item state machine
  function ensureItem(state, id) {
    return state.items[id] || (state.items[id] = { state: 'NEW', seen: 0, correct: 0, wrong: 0, streak: 0, bookmarked: false, lastSeen: null, lastWrong: null, ease: 2.5, interval: 0, reps: 0, lapses: 0, due: null, relearn: false });
  }
  /** opt: {elapsedMs, hinted, now} */
  function recordAnswer(state, cfg, q, correct, date, opt) {
    opt = opt || {};
    var now = opt.now || Date.now();
    var it = ensureItem(state, q.item_ref);
    it.seen++; it.lastSeen = date;
    var ts = state.typeStats[q.type] || (state.typeStats[q.type] = { c: 0, w: 0 });
    var grade = gradeFrom(correct, opt.elapsedMs, opt.hinted, cfg.srs || {});
    Object.assign(it, schedule(it, grade, now, cfg.srs));
    it.lastGrade = grade;
    if (correct) {
      ts.c++; it.correct++; it.streak++;
      if (it.state === 'NEW') it.state = 'LEARNING';
      if (it.streak >= cfg.mastery_streak && it.state !== 'MASTERED') { it.state = 'MASTERED'; it.bookmarked = false; }
    } else {
      ts.w++; it.wrong++; it.streak = 0; it.state = 'REVIEW'; it.bookmarked = true; it.lastWrong = date;
    }
    state.daily[date] = (state.daily[date] || 0) + 1;
    state.dailyCorrect[date] = (state.dailyCorrect[date] || 0) + (correct ? 1 : 0);
    return it;
  }
  function setBookmark(state, id, on) {
    var it = ensureItem(state, id);
    it.bookmarked = !!on;
    if (on && it.state !== 'REVIEW') it.state = 'REVIEW';
    if (!on && it.state === 'REVIEW') it.state = it.seen ? 'LEARNING' : 'NEW';
    return it;
  }
  function setMastered(state, id, on) {
    var it = ensureItem(state, id);
    if (on) { it.state = 'MASTERED'; it.bookmarked = false; }
    else { it.state = it.seen ? 'LEARNING' : 'NEW'; it.streak = 0; }
    return it;
  }
  function isDue(it, now) { return !!(it && it.due && it.due <= now && it.state !== 'NEW'); }
  function displayStreak(state, date) {
    var s = state.streak;
    if (!s.lastDate) return 0;
    return diffDays(s.lastDate, date) <= 1 ? s.current : 0;
  }
  function completeSession(state, sess, qmap, date) {
    var byType = {}, correct = 0;
    sess.slots.forEach(function (sl, i) {
      var q = qmap[sl.qid], a = sess.answers[i];
      if (!q) return;
      if (!byType[q.type]) byType[q.type] = { c: 0, n: 0 };
      byType[q.type].n++;
      if (a && a.correct) { byType[q.type].c++; correct++; }
    });
    var rec = { date: date, level: sess.level, kind: sess.kind || 'daily', total: sess.slots.length, correct: correct, byType: byType,
      seed: sess.seed, retry: sess.kind !== 'daily', durationMs: sess.startedAt ? Date.now() - sess.startedAt : 0 };
    state.sessions.push(rec);
    if (state.sessions.length > 400) state.sessions = state.sessions.slice(-400);
    if (rec.kind === 'daily') {
      var s = state.streak;
      if (s.lastDate !== date) {
        s.current = (s.lastDate && diffDays(s.lastDate, date) === 1) ? s.current + 1 : 1;
        s.lastDate = date; s.best = Math.max(s.best, s.current);
      }
    }
    sess.done = true;
    return rec;
  }
  function weakTypes(state, cfg, n) {
    var arr = Object.keys(state.typeStats).map(function (t) {
      var s = state.typeStats[t], tot = s.c + s.w;
      return { type: t, acc: tot ? s.c / tot : 1, tot: tot };
    }).filter(function (x) { return x.tot >= 3 && cfg.types[x.type]; });
    arr.sort(function (a, b) { return a.acc - b.acc; });
    return arr.slice(0, n || 3);
  }
  /** 세션 내 약점 태그 Top N: 틀린 문항의 유형·주제·품사 집계 */
  function weakTags(sess, data, cfg, n) {
    var cnt = {};
    sess.slots.forEach(function (sl, i) {
      var a = sess.answers[i]; if (!a || a.correct) return;
      var q = data.qmap[sl.qid]; if (!q) return;
      var it = data.imap[q.item_ref] || {};
      var tags = [cfg.types[q.type].name_ko];
      if (it.topic) tags.push(it.topic);
      if (it.kind === 'grammar') tags.push('문법 ' + it.pattern);
      tags.forEach(function (t) { cnt[t] = (cnt[t] || 0) + 1; });
    });
    return Object.keys(cnt).map(function (k) { return { tag: k, n: cnt[k] }; }).sort(function (a, b) { return b.n - a.n; }).slice(0, n || 3);
  }

  // ------------------------------------------------------------------ scope
  function scopeOf(state, level) {
    var s = state.settings.scopes[level];
    return s ? { axis: s.axis || 'topic', vocab: s.vocab || [], grammar: s.grammar || [] } : { axis: 'topic', vocab: [], grammar: [] };
  }
  function itemMatches(item, scope) {
    if (item.kind === 'grammar') return !scope.grammar.length || scope.grammar.indexOf(String(item.unit)) >= 0;
    if (!scope.vocab.length) return true;
    var key = scope.axis === 'pos' ? item.pos : scope.axis === 'unit' ? String(item.unit) : item.topic;
    return scope.vocab.indexOf(key) >= 0;
  }
  function allowedItems(data, scope) {
    var set = new Set();
    data.vocab.forEach(function (it) { if (itemMatches(it, scope)) set.add(it.id); });
    data.grammar.forEach(function (it) { if (itemMatches(it, scope)) set.add(it.id); });
    return set;
  }
  function scopePreview(data, cfg, state, level, scope) {
    var allowed = allowedItems(data, scope);
    var dist = { NEW: 0, LEARNING: 0, REVIEW: 0, MASTERED: 0 }, v = 0, g = 0;
    allowed.forEach(function (id) { var it = state.items[id]; dist[it ? it.state : 'NEW']++; if (id.charAt(0) === 'v') v++; else g++; });
    var avail = {}, seen = {};
    data.questions.forEach(function (q) {
      if (!allowed.has(q.item_ref)) return;
      var k = q.type + '|' + q.item_ref; if (seen[k]) return; seen[k] = 1;
      var st = state.items[q.item_ref];
      if (st && st.state === 'MASTERED' && !state.settings.includeMastered) return;
      avail[q.type] = (avail[q.type] || 0) + 1;
    });
    var short = cfg.plans[level].filter(function (p) { return (avail[p.type] || 0) < p.count; }).map(function (p) { return p.type; });
    return { vocab: v, grammar: g, dist: dist, avail: avail, short: short };
  }

  // ------------------------------------------------------------------ daily set (13문항, 유형 고정)
  function weightOf(state, cfg, itemId, now, includeMastered) {
    var it = state.items[itemId];
    var st = it ? it.state : 'NEW';
    if (st === 'MASTERED' && !includeMastered) return 0;
    var w = cfg.weights[st] || 1;
    if (isDue(it, now)) w *= (cfg.due_boost || 1);
    return w;
  }
  function qmapOf(data) {
    if (data.qmap) return data.qmap;
    var m = {}; data.questions.forEach(function (q) { m[q.qid] = q; }); return m;
  }
  function byItemOf(data) {
    if (data.byItem) return data.byItem;
    var m = {}; data.questions.forEach(function (q) { (m[q.item_ref] || (m[q.item_ref] = [])).push(q); }); return m;
  }
  function buildDailySet(o) {
    var data = o.data, cfg = o.cfg, state = o.state, level = o.level, scope = o.scope, date = o.date, nonce = o.nonce;
    var now = o.now || parse(date).getTime() + 12 * 3600e3;
    var plan = cfg.plans[level];
    var seed = date + '|' + level + '|' + hashStr(JSON.stringify(scope)).toString(16) + (nonce ? '|' + nonce : '');
    var rng = mulberry32(hashStr(seed));
    var allowed = allowedItems(data, scope);
    var inc = !!state.settings.includeMastered;
    var byType = {};
    data.questions.forEach(function (q) { (byType[q.type] || (byType[q.type] = [])).push(q); });
    var used = new Set(), slots = [];
    function pick(type, count, inScope) {
      var keyed = [];
      (byType[type] || []).forEach(function (q) {
        if (used.has(q.item_ref) || allowed.has(q.item_ref) !== inScope) return;
        var w = weightOf(state, cfg, q.item_ref, now, inc);
        if (w > 0) keyed.push([Math.pow(rng(), 1 / w), q]);   // Efraimidis-Spirakis
      });
      keyed.sort(function (a, b) { return b[0] - a[0]; });
      var res = [];
      for (var i = 0; i < keyed.length && res.length < count; i++) {
        var q = keyed[i][1];
        if (used.has(q.item_ref)) continue;
        used.add(q.item_ref); res.push(q);
      }
      return res;
    }
    var deficits = [];
    plan.forEach(function (p) {
      var got = pick(p.type, p.count, true);
      got.forEach(function (q) { slots.push({ qid: q.qid, planned: p.type, badge: null }); });
      if (got.length < p.count) deficits.push({ type: p.type, need: p.count - got.length });
    });
    var planTypes = plan.map(function (p) { return p.type; });
    deficits.forEach(function (d) {
      var order = cfg.fallback_order[cfg.types[d.type].group].filter(function (t) { return planTypes.indexOf(t) >= 0 && t !== d.type; });
      order.forEach(function (t) { if (d.need <= 0) return; var got = pick(t, d.need, true); got.forEach(function (q) { slots.push({ qid: q.qid, planned: d.type, badge: '대체' }); }); d.need -= got.length; });
      [d.type].concat(order).forEach(function (t) { if (d.need <= 0) return; var got = pick(t, d.need, false); got.forEach(function (q) { slots.push({ qid: q.qid, planned: d.type, badge: '범위 외' }); }); d.need -= got.length; });
    });
    var qmap = qmapOf(data);
    slots.sort(function (a, b) { return cfg.type_order.indexOf(qmap[a.qid].type) - cfg.type_order.indexOf(qmap[b.qid].type); });
    if (state.settings.shuffleTypes) shuffle(slots, rng);
    return { seed: seed, slots: slots, total: plan.reduce(function (a, p) { return a + p.count; }, 0), shortage: deficits.reduce(function (a, d) { return a + Math.max(0, d.need); }, 0) };
  }

  // ------------------------------------------------------------------ review session (신규:복습 3:7, 복습 우선)
  function pickQuestion(qs, state, cfg, rng, avoidType, avoidQid) {
    var weak = {};
    weakTypes(state, cfg, 3).forEach(function (w) { weak[w.type] = true; });
    var best = null, bestKey = -1;
    qs.forEach(function (q) {
      if (q.qid === avoidQid && qs.length > 1) return;
      var w = 1;
      if (weak[q.type]) w *= (cfg.weak_type_boost || 1.4);
      if (avoidType && q.type === avoidType) w *= 0.5;
      var k = Math.pow(rng(), 1 / w);
      if (k > bestKey) { bestKey = k; best = q; }
    });
    return best;
  }
  /** 반환: {seed, slots, counts:{review, fresh, due, bookmarked}} */
  function buildReviewSession(o) {
    var data = o.data, cfg = o.cfg, state = o.state, size = o.size || cfg.review_session.default_size;
    var now = o.now || Date.now();
    var seed = (o.seed || today()) + '|review|' + size;
    var rng = mulberry32(hashStr(seed));
    var byItem = byItemOf(data);
    var inc = !!state.settings.includeMastered;
    var due = [], marked = [], learning = [], fresh = [];
    var allowed = allowedItems(data, o.scope || { axis: 'topic', vocab: [], grammar: [] });
    Object.keys(byItem).forEach(function (id) {
      var it = state.items[id];
      if (!it || it.state === 'NEW') { if (allowed.has(id)) fresh.push(id); return; }
      if (it.state === 'MASTERED' && !inc) return;
      if (isDue(it, now)) due.push(id);
      else if (it.bookmarked) marked.push(id);
      else learning.push(id);
    });
    var dueSort = function (a, b) { var A = state.items[a], B = state.items[b]; return (B.relearn - A.relearn) || ((A.due || 0) - (B.due || 0)); };
    due.sort(dueSort); marked.sort(dueSort); learning.sort(dueSort);
    shuffle(fresh, rng);
    var nReview = Math.round(size * (1 - cfg.review_session.new_ratio));
    var reviewIds = due.concat(marked).slice(0, nReview);
    var nFresh = size - reviewIds.length;
    var freshIds = fresh.slice(0, nFresh);
    if (reviewIds.length + freshIds.length < size) reviewIds = reviewIds.concat(learning.slice(0, size - reviewIds.length - freshIds.length));
    // 인터리브: 10칸 중 2·5·8번째가 신규, 나머지 복습(복습 우선 소진)
    var order = [], ri = 0, fi = 0;
    for (var i = 0; ri < reviewIds.length || fi < freshIds.length; i++) {
      var wantFresh = [2, 5, 8].indexOf(i % 10) >= 0;
      if ((wantFresh && fi < freshIds.length) || ri >= reviewIds.length) order.push({ id: freshIds[fi++], fresh: true });
      else order.push({ id: reviewIds[ri++], fresh: false });
    }
    var lastType = null;
    var slots = order.map(function (x) {
      var q = pickQuestion(byItem[x.id], state, cfg, rng, lastType);
      lastType = q.type;
      return { qid: q.qid, planned: q.type, badge: x.fresh ? '신규' : (isDue(state.items[x.id], now) ? '복습' : '오답') };
    });
    return { seed: seed, slots: slots, counts: { review: reviewIds.length, fresh: freshIds.length, due: due.length, bookmarked: marked.length } };
  }
  function reviewCounts(data, state, now) {
    var c = { due: 0, bookmarked: 0, fresh: 0 }, byItem = byItemOf(data);
    Object.keys(byItem).forEach(function (id) {
      var it = state.items[id];
      if (!it || it.state === 'NEW') { c.fresh++; return; }
      if (isDue(it, now)) c.due++; else if (it.bookmarked) c.bookmarked++;
    });
    return c;
  }
  /**
   * 복습 세션 채점 후 재시도 큐 갱신. 오답이면 세션 끝에 다시 추가, 재시도에서 2회 연속 정답이면 종료.
   * @returns {object|null} 추가된 slot
   */
  function applyRetry(sess, idx, correct, data, cfg) {
    var rc = cfg.review_session, slot = sess.slots[idx], q = data.qmap[slot.qid];
    var item = q.item_ref;
    sess.retryState = sess.retryState || {};
    var rs = sess.retryState[item];
    if (!correct) rs = sess.retryState[item] = { need: rc.retry_correct_needed, pushes: rs ? rs.pushes : 0 };
    else if (rs && slot.retry) rs.need--;
    else return null;
    if (rs.need <= 0 || rs.pushes >= rc.retry_max_per_item) return null;
    if (sess.slots.length >= (sess.planned || sess.slots.length) * 2) return null;   // 세션이 계획의 2배를 넘지 않게
    rs.pushes++;
    // 같은 항목의 다른 유형 문항을 우선(없으면 같은 문항)
    var alt = pickQuestion(byItemOf(data)[item] || [q], { typeStats: {} }, { types: cfg.types, weak_type_boost: 1 },
      mulberry32(hashStr(slot.qid + '|' + rs.pushes)), null, slot.qid) || q;
    var ns = { qid: alt.qid, planned: alt.type, badge: '재시도', retry: true };
    // 재시도는 항상 세션 끝에 추가 → 남은 문항 수만큼 간격이 생김(마지막 1개만 남은 경우 제외)
    sess.slots.push(ns);
    return ns;
  }

  var CHEERS = ['좋아요, 흐름을 탔어요!', '절반 가까이 왔어요. 조금만 더!', '꾸준함이 실력입니다.', '집중력 좋아요!', '틀린 문제는 자동으로 다시 나와요.', '거의 다 왔어요!'];

  var api = {
    SCHEMA: SCHEMA, NS: NS, today: today, addDays: addDays, diffDays: diffDays, hashStr: hashStr, mulberry32: mulberry32,
    defaultState: defaultState, migrate: migrate, Store: Store, schedule: schedule, gradeFrom: gradeFrom,
    ensureItem: ensureItem, recordAnswer: recordAnswer, setBookmark: setBookmark, setMastered: setMastered, isDue: isDue,
    displayStreak: displayStreak, completeSession: completeSession, weakTypes: weakTypes, weakTags: weakTags,
    scopeOf: scopeOf, itemMatches: itemMatches, allowedItems: allowedItems, scopePreview: scopePreview,
    weightOf: weightOf, buildDailySet: buildDailySet, buildReviewSession: buildReviewSession, reviewCounts: reviewCounts,
    applyRetry: applyRetry, CHEERS: CHEERS
  };
  root.JLPTCore = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
