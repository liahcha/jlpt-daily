// JLPT Daily v2 - 엔진 단위 테스트 (node tools/test_engine.js)
// SRS(SM-2 간소화) / 등급 판정 / v1→v2 마이그레이션 / 데일리 13문항(전 레벨 30일) / 복습 세션 3:7 / 재시도 큐 / 상태 머신 / 백업
'use strict';
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const C = require('../assets/js/engine.js');
const ROOT = path.join(__dirname, '..');
const IDX = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/index.json'), 'utf8'));
const CFG = IDX.config;
const LEVELS = ['N1', 'N2', 'N3', 'N4', 'N5'];
const DAY = 864e5;

function loadLevel(lv) {
  const d = { vocab: [], grammar: [], questions: [] };
  for (const sh of IDX.levels[lv].shards) {
    const arr = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', sh.file + '.json'), 'utf8'));
    if (sh.name.startsWith('vocab')) d.vocab.push(...arr); else if (sh.name === 'grammar') d.grammar = arr; else d.questions.push(...arr);
  }
  d.qmap = {}; d.byItem = {}; d.imap = {};
  d.questions.forEach((q) => { d.qmap[q.qid] = q; (d.byItem[q.item_ref] ||= []).push(q); });
  d.vocab.concat(d.grammar).forEach((i) => { d.imap[i.id] = i; });
  return d;
}
const DATA = {}; LEVELS.forEach((lv) => { DATA[lv] = loadLevel(lv); });
const all = { scope: { axis: 'topic', vocab: [], grammar: [] } };
let passed = 0;
function test(name, fn) { fn(); passed++; console.log('  ok -', name); }

test('SM-2: 오답은 10분 뒤 재등장, ease -0.2, lapses+1', () => {
  const now = 1e12, r = C.schedule({ ease: 2.5, interval: 5, reps: 3 }, 0, now, CFG.srs);
  assert.strictEqual(r.interval, 0); assert.strictEqual(r.reps, 0); assert.strictEqual(r.lapses, 1);
  assert.ok(Math.abs(r.ease - 2.3) < 1e-9); assert.strictEqual(r.due, now + 10 * 60e3); assert.strictEqual(r.relearn, true);
});
test('SM-2: 보통 3회 → 1일, 3일, 8일 / 쉬움은 ease 증가(최대 2.8) / 180일 상한', () => {
  let c = {}; const iv = [];
  for (let i = 0; i < 3; i++) { c = Object.assign(c, C.schedule(c, 2, 0, CFG.srs)); iv.push(c.interval); }
  assert.deepStrictEqual(iv, [1, 3, 8]);
  let e = { ease: 2.75 }; e = C.schedule(e, 3, 0, CFG.srs); assert.ok(e.ease <= 2.8 + 1e-9);
  const big = C.schedule({ ease: 2.8, interval: 150, reps: 9 }, 3, 0, CFG.srs); assert.strictEqual(big.interval, 180);
});
test('등급 판정: 오답 0 / 느리거나 읽기 본 정답 1 / 보통 2 / 빠른 정답 3', () => {
  assert.strictEqual(C.gradeFrom(false, 3000, false, CFG.srs), 0);
  assert.strictEqual(C.gradeFrom(true, 25000, false, CFG.srs), 1);
  assert.strictEqual(C.gradeFrom(true, 8000, true, CFG.srs), 1);
  assert.strictEqual(C.gradeFrom(true, 10000, false, CFG.srs), 2);
  assert.strictEqual(C.gradeFrom(true, 3000, false, CFG.srs), 3);
});
test('v1 → v2 마이그레이션(항목 SRS 변환, 설정 이전, 원본 키 보존)', () => {
  const v1 = { schema: 1, settings: { level: 'N2', hideFurigana: 'always', tts: { enabled: true, rate: 1, autoplay: true }, scopes: {} },
    items: { v_n2_000001: { state: 'REVIEW', seen: 3, correct: 1, wrong: 2, streak: 0, bookmarked: true, step: 1, interval: 3, nextDue: '2026-12-01' } },
    sessions: [], daily: { '2026-12-01': 13 }, typeStats: {}, streak: { current: 2, best: 4, lastDate: '2026-12-01' } };
  const mem = { 'jlpt.v1.state': JSON.stringify(v1) };
  C.Store.storage = { getItem: (k) => (k in mem ? mem[k] : null), setItem: (k, v) => { mem[k] = v; }, removeItem: (k) => { delete mem[k]; } };
  const s = C.Store.load();
  assert.strictEqual(s.schema, 2); assert.strictEqual(s.onboarded, true); assert.strictEqual(s.settings.level, 'N2');
  assert.strictEqual(s.settings.furigana, 'always'); assert.ok(!('autoplay' in s.settings.tts));
  const it = s.items.v_n2_000001;
  assert.strictEqual(it.reps, 2); assert.strictEqual(it.ease, 2.5); assert.ok(it.due > 0); assert.ok(!('nextDue' in it));
  assert.ok(mem['jlptd:v2:state'], '새 키 저장'); assert.ok(mem['jlpt.v1.state'], 'v1 원본 보존');
});
test('데일리 세트: N1~N5 각 30일, 매일 계획 문항 수·유형 배분 일치, 항목 중복 없음', () => {
  for (const lv of LEVELS) {
    let st = C.defaultState(); st.settings.level = lv;
    const plan = CFG.plans[lv];
    for (let d = 0; d < 30; d++) {
      const date = C.addDays('2026-12-01', d);
      const r = C.buildDailySet({ data: DATA[lv], cfg: CFG, state: st, level: lv, scope: all.scope, date });
      assert.strictEqual(r.slots.length, plan.reduce((a, p) => a + p.count, 0), lv + ' ' + date);
      const items = new Set(r.slots.map((s) => DATA[lv].qmap[s.qid].item_ref));
      assert.strictEqual(items.size, r.slots.length, lv + ' 중복 항목');
      for (const p of plan) assert.strictEqual(r.slots.filter((s) => s.planned === p.type).length, p.count);
      r.slots.forEach((s, i) => C.recordAnswer(st, CFG, DATA[lv].qmap[s.qid], i % 3 !== 0, date, { elapsedMs: 9000, now: Date.parse(date) }));
    }
  }
});
test('데일리 세트 시드 재현성(같은 날·범위 = 같은 세트)', () => {
  const st = C.defaultState();
  const a = C.buildDailySet({ data: DATA.N3, cfg: CFG, state: st, level: 'N3', scope: all.scope, date: '2026-12-07' });
  const b = C.buildDailySet({ data: DATA.N3, cfg: CFG, state: st, level: 'N3', scope: all.scope, date: '2026-12-07' });
  assert.deepStrictEqual(a.slots, b.slots);
});
test('복습 세션: 복습:신규 = 7:3(15문항 → 11:4), 복습 우선, 항목 중복 없음', () => {
  const st = C.defaultState(), now = Date.parse('2026-12-07T09:00:00');
  const ids = Object.keys(DATA.N3.byItem).slice(0, 40);
  ids.forEach((id, i) => { const q = DATA.N3.byItem[id][0]; C.recordAnswer(st, CFG, q, i % 2 === 0, '2026-12-01', { elapsedMs: 9000, now: now - 6 * DAY }); });
  const r = C.buildReviewSession({ data: DATA.N3, cfg: CFG, state: st, level: 'N3', size: 15, now, seed: 't' });
  assert.strictEqual(r.slots.length, 15);
  assert.strictEqual(r.counts.review, 11); assert.strictEqual(r.counts.fresh, 4);
  const items = r.slots.map((s) => DATA.N3.qmap[s.qid].item_ref);
  assert.strictEqual(new Set(items).size, 15);
  assert.ok(r.slots.slice(0, 2).every((s) => s.badge !== '신규'), '첫 2문항은 복습');
  const fresh = r.slots.map((s, i) => (s.badge === '신규' ? i : -1)).filter((i) => i >= 0);
  assert.deepStrictEqual(fresh.slice(0, 3), [2, 5, 8], '신규는 2·5·8번째에 섞임');
  const r2 = C.buildReviewSession({ data: DATA.N3, cfg: CFG, state: st, level: 'N3', size: 15, now, seed: 't' });
  assert.deepStrictEqual(r.slots, r2.slots, '같은 시드 재현');
  for (const size of CFG.review_session.sizes) assert.strictEqual(C.buildReviewSession({ data: DATA.N3, cfg: CFG, state: st, level: 'N3', size, now, seed: 's' }).slots.length, size);
});
test('복습 세션: 기록이 없으면 신규로 채움 / 범위 밖 신규는 제외', () => {
  const st = C.defaultState();
  const r = C.buildReviewSession({ data: DATA.N5, cfg: CFG, state: st, level: 'N5', size: 10, now: Date.now(), seed: 'x' });
  assert.strictEqual(r.slots.length, 10); assert.ok(r.slots.every((s) => s.badge === '신규'));
  const scope = { axis: 'topic', vocab: ['음식'], grammar: ['1'] };
  const r2 = C.buildReviewSession({ data: DATA.N5, cfg: CFG, state: st, level: 'N5', size: 10, now: Date.now(), seed: 'x', scope });
  r2.slots.forEach((s) => assert.ok(C.itemMatches(DATA.N5.imap[DATA.N5.qmap[s.qid].item_ref], scope)));
});
test('재시도 큐: 오답 → 끝에 추가, 재시도에서 2회 연속 정답이면 종료, 항목당 최대 4회', () => {
  const st = C.defaultState();
  const r = C.buildReviewSession({ data: DATA.N4, cfg: CFG, state: st, level: 'N4', size: 10, now: Date.now(), seed: 'q' });
  const sess = { kind: 'review', slots: r.slots.slice(), answers: {} };
  const item0 = DATA.N4.qmap[sess.slots[0].qid].item_ref;
  assert.ok(C.applyRetry(sess, 0, false, DATA.N4, CFG));                       // 오답 → #10
  assert.strictEqual(sess.slots.length, 11); assert.strictEqual(sess.slots[10].retry, true);
  assert.strictEqual(DATA.N4.qmap[sess.slots[10].qid].item_ref, item0);
  assert.strictEqual(C.applyRetry(sess, 1, true, DATA.N4, CFG), null);          // 다른 문항 정답 → 변화 없음
  assert.ok(C.applyRetry(sess, 10, true, DATA.N4, CFG));                        // 재시도 1회 정답 → 한 번 더
  assert.strictEqual(C.applyRetry(sess, 11, true, DATA.N4, CFG), null);         // 2회 연속 → 종료
  assert.strictEqual(sess.slots.length, 12);
  const s2 = { kind: 'review', slots: r.slots.slice(), answers: {} };
  let idx = 0, pushes = 0;
  for (let k = 0; k < 10; k++) { const ns = C.applyRetry(s2, idx, false, DATA.N4, CFG); if (!ns) break; pushes++; idx = s2.slots.length - 1; }
  assert.strictEqual(pushes, CFG.review_session.retry_max_per_item);
});
test('상태 머신: 오답 → REVIEW+북마크, 3회 연속 정답 → MASTERED+북마크 해제, 만기 판정', () => {
  const st = C.defaultState(), q = DATA.N3.questions[0], now = Date.parse('2026-12-07');
  C.recordAnswer(st, CFG, q, false, '2026-12-07', { now });
  let it = st.items[q.item_ref];
  assert.strictEqual(it.state, 'REVIEW'); assert.strictEqual(it.bookmarked, true);
  assert.ok(!C.isDue(it, now + 60e3)); assert.ok(C.isDue(it, now + 11 * 60e3));
  for (let i = 0; i < 3; i++) C.recordAnswer(st, CFG, q, true, '2026-12-07', { elapsedMs: 9000, now });
  it = st.items[q.item_ref];
  assert.strictEqual(it.state, 'MASTERED'); assert.strictEqual(it.bookmarked, false);
  assert.strictEqual(st.daily['2026-12-07'], 4); assert.strictEqual(st.dailyCorrect['2026-12-07'], 3);
});
test('연속 학습: 데일리 완료만 인정, 하루 건너뛰면 초기화', () => {
  const st = C.defaultState(), q = { qid: 'x', type: 'V1' };
  const sess = (kind) => ({ kind, slots: [{ qid: 'x' }], answers: { 0: { correct: true } }, level: 'N3' });
  C.completeSession(st, sess('daily'), { x: q }, '2026-12-01');
  C.completeSession(st, sess('review'), { x: q }, '2026-12-02');
  assert.strictEqual(st.streak.current, 1);
  C.completeSession(st, sess('daily'), { x: q }, '2026-12-02');
  assert.strictEqual(st.streak.current, 2);
  C.completeSession(st, sess('daily'), { x: q }, '2026-12-04');
  assert.strictEqual(st.streak.current, 1); assert.strictEqual(st.streak.best, 2);
});
test('약점 태그 Top3', () => {
  const d = DATA.N3, qs = d.questions.filter((q) => q.type === 'V3').slice(0, 3);
  const sess = { slots: qs.map((q) => ({ qid: q.qid })), answers: { 0: { correct: false }, 1: { correct: false }, 2: { correct: true } } };
  const tags = C.weakTags(sess, d, CFG, 3);
  assert.ok(tags.length >= 1 && tags[0].tag === CFG.types.V3.name_ko && tags[0].n === 2);
});
test('내보내기/가져오기 왕복 + 잘못된 파일 거부', () => {
  const st = C.defaultState(); st.items.v_n3_000001 = C.ensureItem(st, 'v_n3_000001');
  const back = C.Store.importJSON(C.Store.exportJSON(st));
  assert.deepStrictEqual(Object.keys(back.items), ['v_n3_000001']);
  assert.throws(() => C.Store.importJSON('{"foo":1}'));
});
test('모든 문항의 오답 설명 배열은 보기와 길이가 같고 정답 칸은 비어 있음', () => {
  for (const lv of LEVELS) for (const q of DATA[lv].questions) {
    if (q.type === 'G2') continue;
    assert.strictEqual(q.distractor_notes.length, 4, q.qid); assert.strictEqual(q.distractor_notes[q.answer], '', q.qid);
  }
});
console.log(passed + ' tests passed');
