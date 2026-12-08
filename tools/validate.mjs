// JLPT Daily v2 — 데이터 검증 (커밋 전 필수, GitHub Actions validate 단계)
// 실행: node tools/validate.mjs        → 실패 1건이라도 있으면 exit 1
//       node tools/validate.mjs --verbose  → 경고 목록 전체 출력
// 외부 패키지 없음(Node 18+).
//
// 실패(FAIL): JSON 파싱, 샤드 해시·건수 불일치, 샤드 500KB 초과, 첫 진입 300KB 초과, 필수 필드 누락,
//   중복 qid, 보기 4개 아님/중복, 정답 범위, 해설 15자 미만, 문제·보기 한글 혼입, 같은 레벨·유형 문제문 중복,
//   review 3역할(강사·네이티브·출제위원) 누락 또는 ok/auto 아님, G2 조각/★ 불일치
// 경고(WARN): 정답 위치 편향(>32%), 정답 길이 편차(오답 평균의 1.6배↑), 레벨 역전 한자, 오답 설명 누락
import { readFileSync, existsSync, statSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const VERBOSE = process.argv.includes('--verbose');
const errs = [], warns = {};
const warn = (k, m) => { (warns[k] ||= []).push(m); };
const LEVELS = ['N1', 'N2', 'N3', 'N4', 'N5'];
const RANK = { N1: 1, N2: 2, N3: 3, N4: 4, N5: 5 };
const HANGUL = /[\uac00-\ud7a3]/;
const KANJI = /[\u4e00-\u9fff]/g;
const sha1 = (s) => createHash('sha1').update(s, 'utf8').digest('hex').slice(0, 12);
const plain = (s) => String(s || '').replace(/<(?!\/?u>)[^>]+>/g, '').replace(/\s+/g, '');

function readJson(rel) {
  const p = join(ROOT, rel);
  try { return JSON.parse(readFileSync(p, 'utf8')); }
  catch (e) { errs.push(`[JSON] ${rel}: ${e.message}`); return null; }
}

// ---- 한자 레벨 표 (레벨 역전 경고용)
const kanjiLevel = {};
for (const lv of LEVELS) {
  const p = `data/raw/json/kanji/${lv.toLowerCase()}.json`;
  if (!existsSync(join(ROOT, p))) continue;
  const arr = readJson(p) || [];
  for (const k of (Array.isArray(arr) ? arr : arr.items || [])) {
    const ch = k.kanji || k.character || k.char || k.literal;
    if (ch && !(ch in kanjiLevel)) kanjiLevel[ch] = lv; else if (ch && RANK[lv] > RANK[kanjiLevel[ch]]) kanjiLevel[ch] = lv;
  }
}
const hasKanjiTable = Object.keys(kanjiLevel).length > 0;

// ---- 첫 진입 전송량 (레벨 샤드 제외)
const FIRST = ['index.html', 'assets/css/main.css', 'assets/js/engine.js', 'assets/js/tts.js', 'assets/js/main.js', 'data/index.js', 'manifest.webmanifest', 'assets/icon.svg'];
let firstBytes = 0;
for (const f of FIRST) {
  if (!existsSync(join(ROOT, f))) { errs.push(`[파일누락] ${f}`); continue; }
  firstBytes += statSync(join(ROOT, f)).size;
}
if (firstBytes > 300 * 1024) errs.push(`[첫진입] ${firstBytes}B > 300KB`);
for (const f of ['.nojekyll', '404.html', 'assets/icons/icon-192.png', 'assets/icons/icon-512.png', 'assets/icons/maskable-512.png'])
  if (!existsSync(join(ROOT, f))) errs.push(`[파일누락] ${f}`);

// ---- 매니페스트 + 샤드
const idx = readJson('data/index.json');
if (!idx) { console.error(errs.join('\n')); process.exit(1); }
const cfg = idx.config;
const stats = { shards: 0, maxShard: 0, questions: 0, vocab: 0, grammar: 0 };
const seenQid = new Set();

for (const lv of LEVELS) {
  const L = idx.levels[lv];
  if (!L) { errs.push(`[매니페스트] ${lv} 없음`); continue; }
  const qs = [];
  let nv = 0, ng = 0;
  for (const sh of L.shards) {
    stats.shards++;
    const jsP = join(ROOT, 'data', sh.file + '.js');
    if (!existsSync(jsP)) { errs.push(`[샤드누락] ${sh.file}.js`); continue; }
    const jsBytes = statSync(jsP).size;
    stats.maxShard = Math.max(stats.maxShard, jsBytes);
    if (jsBytes > 500 * 1000) errs.push(`[샤드크기] ${sh.file}.js ${jsBytes}B > 500KB`);
    const txt = readFileSync(join(ROOT, 'data', sh.file + '.json'), 'utf8');
    if (sha1(txt) !== sh.sha1) errs.push(`[해시] ${sh.file} 매니페스트와 다름(빌드 후 수정됨?)`);
    let items; try { items = JSON.parse(txt); } catch (e) { errs.push(`[JSON] ${sh.file}: ${e.message}`); continue; }
    if (items.length !== sh.count) errs.push(`[건수] ${sh.file} ${items.length} != ${sh.count}`);
    if (sh.name.startsWith('vocab')) nv += items.length;
    else if (sh.name === 'grammar') ng += items.length;
    else qs.push(...items);
  }
  if (nv !== L.vocab) errs.push(`[건수] ${lv} vocab ${nv} != ${L.vocab}`);
  if (ng !== L.grammar) errs.push(`[건수] ${lv} grammar ${ng} != ${L.grammar}`);
  if (qs.length !== L.questions) errs.push(`[건수] ${lv} questions ${qs.length} != ${L.questions}`);
  stats.vocab += nv; stats.grammar += ng; stats.questions += qs.length;

  const prompts = new Map();
  const ansDist = {};
  for (const q of qs) {
    const id = q.qid || '(qid없음)';
    for (const k of ['qid', 'level', 'type', 'item_ref', 'choices', 'answer', 'explanation_ko', 'review'])
      if (q[k] === undefined || q[k] === null) errs.push(`[필드누락] ${id} ${k}`);
    if (q.type !== 'G2' && !q.stem) errs.push(`[필드누락] ${id} stem`);
    if (seenQid.has(id)) errs.push(`[중복ID] ${id}`); seenQid.add(id);
    if (q.level !== lv) errs.push(`[레벨불일치] ${id} ${q.level} in ${lv}`);
    if (!cfg.types[q.type]) errs.push(`[유형] ${id} ${q.type}`);
    const ch = q.choices || [];
    if (!Array.isArray(ch) || ch.length !== 4) errs.push(`[보기수] ${id} ${ch.length}`);
    if (new Set(ch).size !== ch.length) errs.push(`[보기중복] ${id}`);
    if (!(Number.isInteger(q.answer) && q.answer >= 0 && q.answer < 4)) errs.push(`[정답범위] ${id} ${q.answer}`);
    if (!q.explanation_ko || q.explanation_ko.length < 15) errs.push(`[해설부실] ${id}`);
    const promptText = q.type === 'G2' ? `${q.before || ''}★${q.after || ''}` : q.stem;
    if (HANGUL.test(promptText) || ch.some((c) => HANGUL.test(c))) errs.push(`[한글혼입] ${id}`);
    const r = q.review || {};
    for (const role of ['instructor', 'native', 'examiner'])
      if (!['ok', 'auto'].includes(r[role])) errs.push(`[review] ${id} ${role}=${r[role]}`);
    if (q.type === 'G2') {
      if (!Array.isArray(q.pieces) || q.pieces.length !== 4) errs.push(`[G2조각] ${id}`);
      else if (q.pieces[q.star] !== ch[q.answer]) errs.push(`[G2★] ${id} pieces[star] != choices[answer]`);
      if ([...q.pieces || []].sort().join('|') !== [...ch].sort().join('|')) errs.push(`[G2조각] ${id} pieces != choices`);
    } else {
      if (!Array.isArray(q.distractor_notes) || q.distractor_notes.length !== 4) warn('오답설명형식', id);
      else if (q.distractor_notes.filter((n, i) => i !== q.answer && !n).length) warn('오답설명누락', id);
      const wrong = ch.filter((_, i) => i !== q.answer);
      const avg = wrong.reduce((a, c) => a + c.length, 0) / (wrong.length || 1);
      if (avg > 0 && ch[q.answer] && ch[q.answer].length > avg * 1.6 && ch[q.answer].length - avg >= 2) warn('정답길이편차', `${id} "${ch[q.answer]}" vs 평균 ${avg.toFixed(1)}`);
    }
    // build.py prompt_key 와 동일(G2 는 앞뒤 문장 + 조각 집합)
    const key = q.type + '|' + plain(promptText) + (q.type === 'G2' ? '|' + [...(q.pieces || [])].sort().join('|') : '');
    if (prompts.has(key)) errs.push(`[중복문항] ${id} = ${prompts.get(key)}`); else prompts.set(key, id);
    (ansDist[q.type] ||= [0, 0, 0, 0])[q.answer]++;
    if (hasKanjiTable && q.source === 'llm') {
      const over = [...new Set((plain(promptText).match(KANJI) || []))].filter((k) => kanjiLevel[k] && RANK[kanjiLevel[k]] < RANK[lv]);
      if (over.length) warn('레벨역전한자', `${id} ${over.join('')}`);
    }
  }
  for (const [t, d] of Object.entries(ansDist)) {
    const n = d.reduce((a, b) => a + b, 0);
    const mx = Math.max(...d) / n;
    if (n >= 20 && mx > 0.32) warn('정답편향', `${lv} ${t} ${d.join('/')} (max ${(mx * 100).toFixed(1)}%)`);
    if (n >= 20 && (Math.min(...d) / n < 0.20 || mx > 0.30)) warn('정답분포25±5%밖', `${lv} ${t} ${d.join('/')}`);
  }
  const gate = cfg.release_gate_min_per_type || 30;
  for (const p of cfg.plans[lv]) if ((L.by_type[p.type] || 0) < gate) errs.push(`[게이트] ${lv} ${p.type} ${L.by_type[p.type] || 0} < ${gate}`);
}

// ---- 출력
const wkeys = Object.keys(warns);
console.log(`[validate] 데이터 ${idx.version} · 문항 ${stats.questions} · 어휘 ${stats.vocab} · 문법 ${stats.grammar} · 샤드 ${stats.shards}(최대 ${stats.maxShard}B) · 첫 진입 ${firstBytes}B`);
for (const k of wkeys) {
  console.log(`  WARN ${k}: ${warns[k].length}건`);
  for (const m of warns[k].slice(0, VERBOSE ? 1e9 : 3)) console.log(`    - ${m}`);
}
if (!hasKanjiTable) console.log('  (data/raw/json/kanji 없음 → 레벨 역전 검사 생략)');
if (errs.length) { console.error(`FAIL ${errs.length}건`); console.error(errs.slice(0, 200).join('\n')); process.exit(1); }
console.log('OK');
