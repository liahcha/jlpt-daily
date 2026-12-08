// JLPT Daily v2 - UI 스모크 테스트 (브라우저 없이 최소 DOM 스텁으로 main.js 전 화면을 구동)
// 실행: node tools/test_ui_smoke.js [N3]
// 확인 범위: 첫 진입 3탭(레벨→목표→시작), 데일리 13문항 완주 → 결과 → 약점만 다시 풀기,
//   복습 세션(복습 우선 + 재시도 큐), 이어서 하기, 복습/통계/설정/범위 화면, 샤드 로딩 실패 시 오류 카드
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');
const ROOT = path.join(__dirname, '..');
const LV = process.argv[2] || 'N3';

let html = '';
const stubs = {};
function el(key, attrs) {
  if (stubs[key]) return stubs[key];
  const e = {
    _key: key, _attrs: attrs || {}, onclick: null, onchange: null, oninput: null, value: '', checked: false, open: false, disabled: false,
    textContent: '', style: { setProperty() {} }, classList: { add() {}, remove() {}, toggle() {}, contains() { return false; } },
    getAttribute(n) { return this._attrs[n]; }, setAttribute(n, v) { this._attrs[n] = v; }, removeAttribute(n) { delete this._attrs[n]; },
    addEventListener() {}, closest() { return null; }, focus() {}, scrollIntoView() {}, remove() {}, appendChild() {}, select() {}, insertAdjacentHTML() {},
    setSelectionRange() {}, click() { if (this.onclick) this.onclick({ target: this, preventDefault() {}, stopPropagation() {} }); },
    contentWindow: { location: { reload() {} } }, files: [],
  };
  stubs[key] = e;
  return e;
}
const main = {
  get innerHTML() { return html; },
  set innerHTML(v) { html = v; for (const k of Object.keys(stubs)) if (k.indexOf('static:') !== 0) delete stubs[k]; },
  querySelectorAll(sel) {
    const m = /^\[data-([a-z0-9-]+)(?:="([^"]*)")?\]$/.exec(sel);
    if (!m) return [];
    const re = new RegExp('data-' + m[1] + '="([^"]*)"([^>]*)>', 'g');
    const out = []; let r;
    while ((r = re.exec(html))) {
      if (m[2] != null && r[1] !== m[2]) continue;
      const e = el('d:' + m[1] + ':' + r[1], { ['data-' + m[1]]: r[1] });
      e.disabled = / disabled/.test(r[2]);
      out.push(e);
    }
    return out;
  },
  querySelector(sel) { if (sel[0] === '#') return document.getElementById(sel.slice(1)); return this.querySelectorAll(sel)[0] || null; },
  focus() {},
};
const keyListeners = [];
const document = {
  documentElement: { setAttribute() {}, removeAttribute() {}, style: { setProperty() {} }, classList: { toggle() {} } },
  body: { _a: {}, setAttribute(k, v) { this._a[k] = v; }, getAttribute(k) { return this._a[k]; }, appendChild() {} },
  head: { appendChild(s) { // data/n*/*.js 샤드 로드 흉내 (파일이 없으면 onerror)
    const f = path.join(ROOT, s.src.replace(/^\.\//, '').split('?')[0]);
    if (!fs.existsSync(f)) { setTimeout(() => s.onerror && s.onerror(), 0); return; }
    vm.runInContext(fs.readFileSync(f, 'utf8'), ctx);
    loadedBytes += fs.statSync(f).size;
    setTimeout(() => s.onload && s.onload(), 0);
  } },
  getElementById(id) {
    if (id === 'main') return main;
    if (id === 'toast' || id === 'sr') return el('static:' + id);
    return html.indexOf('id="' + id + '"') >= 0 ? el('id:' + id) : null;
  },
  querySelectorAll() { return []; },
  createElement(tag) { return Object.assign(el('new:' + Math.random()), { tagName: tag.toUpperCase() }); },
  addEventListener(type, fn) { if (type === 'keydown') keyListeners.push(fn); },
  execCommand() {},
};
const hashHandlers = [];
const location = { _h: '', protocol: 'file:', get hash() { return this._h; }, set hash(v) { this._h = v; hashHandlers.forEach((f) => f()); } };
const mem = {};
const toasts = [];
let loadedBytes = 0;
const window = {
  document, location, navigator: {}, innerWidth: 1280, isSecureContext: false,
  localStorage: { getItem: (k) => (k in mem ? mem[k] : null), setItem: (k, v) => { mem[k] = String(v); }, removeItem: (k) => { delete mem[k]; } },
  matchMedia: () => ({ matches: false }), scrollTo() {}, addEventListener(t, f) { if (t === 'hashchange') hashHandlers.push(f); },
  confirm: () => true, setTimeout, clearTimeout, URL: { createObjectURL: () => 'blob:', revokeObjectURL() {} }, Blob: function () {},
};
window.window = window;
const ctx = vm.createContext(Object.assign(window, { console, Math, JSON, Date, Object, Array, String, Number, Promise, Set, RegExp, Error }));
for (const f of ['data/index.js', 'assets/js/engine.js', 'assets/js/tts.js', 'assets/js/main.js']) {
  vm.runInContext(fs.readFileSync(path.join(ROOT, f), 'utf8'), ctx, { filename: f });
}
const origToast = el('static:toast');
Object.defineProperty(origToast, 'textContent', { set(v) { toasts.push(v); }, get() { return ''; } });

const tick = () => new Promise((r) => setTimeout(r, 5));
const key = (k) => keyListeners.forEach((f) => f({ key: k, target: {}, preventDefault() {} }));
const click = (id) => { const e = document.getElementById(id); assert.ok(e, '#' + id + ' 없음'); e.click(); };
const has = (s) => assert.ok(html.indexOf(s) >= 0, '화면에 "' + s + '" 없음');

const answerOne = (wrongFirst) => {
  if (html.indexOf('data-piece=') >= 0) {
    for (let k = 0; k < 4; k++) { const b = main.querySelectorAll('[data-piece]').find((x) => !x.disabled); b.click(); }
    click('g2submit');
  } else key(String(wrongFirst || 1));
};

(async () => {
  const state = () => JSON.parse(mem['jlptd:v2:state']);
  location.hash = '#/home'; await tick();
  // 첫 진입: 레벨 → 목표 → 시작 (3탭 안에 첫 문제)
  has('어느 레벨을 공부할까요?');
  assert.strictEqual(loadedBytes, 0, '홈(온보딩)에서는 레벨 샤드를 받지 않아야 함');
  let taps = 0;
  main.querySelectorAll('[data-olv="' + LV + '"]')[0].click(); taps++;
  main.querySelectorAll('[data-ogoal="13"]')[0].click(); taps++;
  click('onbStart'); taps++;
  await tick(); await tick(); await tick();
  has('quiz-layout');
  console.log('  ok - 첫 진입 ' + taps + '탭 만에 첫 문제 노출 (레벨 데이터 ' + Math.round(loadedBytes / 1024) + 'KB 지연 로딩)');
  let types = [];
  for (let i = 0; i < 13; i++) {
    types.push(/class="tag">[^<]*· ([^<]+)<\/span>/.exec(html)[1]);
    answerOne((i % 4) + 1);
    has('class="result');
    has('class="expl"');
    has('class="ricon"');    // 색 + 아이콘(✓/✕) + 텍스트 3중 표기
    click('next'); await tick();
  }
  has('세션 결과');
  console.log('  ok - 데일리 13문항 완주:', types.join(', '));
  assert.ok(html.indexOf('소요') >= 0, '결과에 소요 시간');
  const s1 = state();
  console.log('     점수', s1.sessions[0].correct + '/' + s1.sessions[0].total, '· 북마크', Object.values(s1.items).filter((x) => x.bookmarked).length, '· streak', s1.streak.current);
  assert.strictEqual(s1.sessions.length, 1);
  assert.strictEqual(s1.streak.current, 1);
  if (document.getElementById('retry')) {
    click('retry'); await tick(); await tick();
    let n = 0;
    while (html.indexOf('세션 결과') < 0 && n < 20) { answerOne(1); click('next'); await tick(); n++; }
    has('세션 결과');
    console.log('  ok - 약점만 다시 풀기', n + '문항');
  }
  // ---- 복습 세션: 오답·만기 우선 + 재시도 큐
  location.hash = '#/review'; await tick(); await tick();
  has('복습 세션 시작');
  const bmBefore = Object.values(state().items).filter((x) => x.bookmarked).length;
  click('revStart'); await tick(); await tick();
  has('quiz-layout');
  const rs = state().current;
  assert.strictEqual(rs.kind, 'review');
  const planned = rs.slots.length;
  const reviewFirst = rs.slots.slice(0, Math.min(bmBefore, 2)).every((s) => s.badge !== '신규');  // 3번째(index 2)는 설계상 신규 칸
  let n2 = 0, sawRetry = false;
  while (html.indexOf('세션 결과') < 0 && n2 < 80) {
    if (html.indexOf('재시도') >= 0) sawRetry = true;
    answerOne(n2 < 3 ? 4 : 1);         // 첫 3문항은 4번(오답 유도) → 재시도 큐
    click('next'); await tick(); n2++;
  }
  has('세션 결과'); has('복습 세션');
  const last = state().sessions[state().sessions.length - 1];
  assert.strictEqual(last.kind, 'review');
  assert.ok(last.total >= planned, '재시도로 문항 수 유지/증가');
  assert.ok(last.total <= planned * 2, '재시도 포함 최대 2배');
  console.log('  ok - 복습 세션', planned + '문항 계획 → ' + last.total + '문항(재시도 ' + (last.total - planned) + ') · 복습 우선=' + reviewFirst + ' · 재시도 표시=' + sawRetry);
  assert.ok(reviewFirst, '복습 항목이 앞에 와야 함');
  if (last.total > planned) assert.ok(sawRetry, '재시도 뱃지');
  // ---- 이어서 하기: 세션 중 나갔다 돌아오기
  location.hash = '#/review'; await tick(); await tick();
  click('revStart'); await tick(); await tick();
  answerOne(1); await tick();
  click('quit'); await tick();
  has('이어서 하기');
  click('resume'); await tick(); await tick();
  has('quiz-layout');
  console.log('  ok - 중간 종료 후 이어서 하기');
  for (const r of ['review', 'stats', 'settings', 'home', 'notes', 'quiz']) {
    location.hash = '#/' + r; await tick(); await tick();
    assert.ok(html.length > 200, r + ' 빈 화면');
    console.log('  ok - 화면 렌더', r, html.length + 'B');
  }
  // 오답노트: 암기 처리 + 태그 필터
  location.hash = '#/review'; await tick(); await tick();
  has('오답 노트'); has('data-f="topic"');
  const mz = main.querySelectorAll('[data-mz]')[0];
  if (mz) { mz.click(); await tick(); console.log('  ok - 오답노트 암기 완료 처리'); }
  // 범위: 품사 → 명사만 선택 후 적용 → 새 세트(같은 날 두 번째)
  location.hash = '#/scope'; await tick(); await tick();
  main.querySelectorAll('[data-axis="pos"]')[0].click(); await tick();
  main.querySelectorAll('[data-v]')[0].click(); await tick();
  click('apply'); await tick(); await tick();
  has('quiz-layout');
  console.log('  ok - 범위 변경 후 새 세트 시작');
  // 설정: 내보내기
  location.hash = '#/settings'; await tick();
  click('exp');
  console.log('  ok - 내보내기 버튼');
  // 샤드 로딩 실패 → 빈 화면 대신 오류 카드 + 다시 시도
  const other = LV === 'N4' ? 'N5' : 'N4';
  const sh = ctx.JLPT_INDEX.levels[other].shards[0], orig = sh.file;
  sh.file = orig + '_missing';
  location.hash = '#/scope'; await tick();
  main.querySelectorAll('[data-lv="' + other + '"]')[0] && main.querySelectorAll('[data-lv="' + other + '"]')[0].click();
  await new Promise((r) => setTimeout(r, 1500));
  has('데이터를 불러오지 못했어요'); has('id="retryLoad"');
  sh.file = orig;
  click('retryLoad'); await tick(); await tick(); await tick();
  has('미리보기');
  console.log('  ok - 샤드 로딩 실패 → 오류 카드 → 다시 시도 성공');
  console.log('\n토스트:', [...new Set(toasts)].slice(0, 8).join(' | '));
  console.log('UI smoke test passed (' + LV + ')');
})().catch((e) => { console.error('FAIL', e && e.stack || e); process.exit(1); });
