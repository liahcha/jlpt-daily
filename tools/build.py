#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""JLPT Daily - 데이터 빌드 스크립트 (Python 표준 라이브러리만 사용, 네트워크 불필요)

입력
  data/raw/openjlpt.sqlite          정본(canonical) 원본 데이터 (csv/json은 동일 내용 사본)
  data/enriched/*.json              LLM 보강 결과(한국어 뜻/품사/주제/예문 번역), LLM 생성 문항, 3역할 검수 결과
  config/question_types.json        유형 정의 / 레벨별 출제 구성
출력
  data/index.json, data/index.js        샤드 매니페스트(레벨별 파일 목록·건수·해시) + 설정
  data/n1..n5/{vocab.pK,grammar,q.<TYPE>.pK}.json|.js   레벨·종류별 샤드(각 450KB 이하)
                                        .js 는 file:// 로 열어도 동작하도록 JLPT_PUSH(...) 래퍼
  docs_dev/DATA_INVENTORY.md, DATA_ISSUES.md, REVIEW_LOG.md, REFERENCES.md, SAMPLE_REVIEW.md

사용법:  python tools/build.py
"""
import csv
import collections
import datetime
import hashlib
import json
import random
import re
import shutil
import sqlite3
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "data"
RAW = ROOT / "data" / "raw"
BUILD_DATE = datetime.date.today().isoformat()
SHARD_MAX = 450_000  # 런타임 샤드 최대 크기(바이트)
ENR = ROOT / "data" / "enriched"
OUT_JSON = ROOT / "data" / "json"
OUT_JS = ROOT / "data" / "js"
DOCS = ROOT / "docs_dev"
CONFIG_PATH = ROOT / "config" / "question_types.json"

LEVELS = ["N1", "N2", "N3", "N4", "N5"]
RANK = {l: i for i, l in enumerate(LEVELS)}  # N1 = 0 (가장 상위)

POS_STD = ["名詞", "動詞", "い形容詞", "な形容詞", "副詞", "連体詞", "接続詞", "感動詞", "代名詞", "助数詞", "接頭辞・接尾辞", "表現"]
POS_KO = {"名詞": "명사", "動詞": "동사", "い形容詞": "い형용사", "な形容詞": "な형용사", "副詞": "부사", "連体詞": "연체사",
          "接続詞": "접속사", "感動詞": "감탄사", "代名詞": "대명사", "助数詞": "조수사", "接頭辞・接尾辞": "접두·접미사", "表現": "표현"}
POS_FIX = {"接尾辞・接頭辞": "接頭辞・接尾辞"}
TOPICS = ["일상생활", "음식", "시간·날짜", "장소·교통", "사람·관계", "신체·건강", "학교·학습", "일·비즈니스", "사회·정치",
          "경제·돈", "자연·날씨", "감정·성격", "동작·변화", "상태·성질", "추상·개념", "문화·취미", "기능어"]
UNIT_SIZE_VOCAB = 50
UNIT_SIZE_GRAMMAR = 5

KANJI_RE = re.compile(r"[\u4e00-\u9fff\u3005]")
HIRA_RE = re.compile(r"^[\u3041-\u3096\u30fc]+$")
BLANK_RE = re.compile(r"[（(]\s*[　 ]*\s*[）)]")
CIRCLED_RE = re.compile(r"[①②③④⑤]\s*")


# ----------------------------------------------------------------------------- utils
def load_json(path, default=None):
    p = Path(path)
    if not p.exists():
        return default
    return json.loads(p.read_text(encoding="utf-8"))


def write_json(path, obj, pretty=False):
    path.parent.mkdir(parents=True, exist_ok=True)
    txt = json.dumps(obj, ensure_ascii=False, indent=1 if pretty else None, separators=None if pretty else (",", ":"))
    path.write_text(txt, encoding="utf-8")
    return txt


def jlist(v):
    """문자열/None/리스트를 관대하게 리스트로."""
    if v is None:
        return []
    if isinstance(v, str):
        try:
            v = json.loads(v)
        except Exception:
            return []
    return v if isinstance(v, list) else []


def jobj(v):
    if isinstance(v, str):
        try:
            v = json.loads(v)
        except Exception:
            return None
    return v if isinstance(v, dict) else None


def has_kanji(s):
    return bool(KANJI_RE.search(s or ""))


def kata2hira(s):
    return "".join(chr(ord(c) - 0x60) if "ァ" <= c <= "ヶ" else c for c in (s or ""))


def strip_html(s):
    return re.sub(r"<[^>]+>", "", s or "")


# ----------------------------------------------------------------------------- load
def load_raw():
    con = sqlite3.connect(f"file:{RAW / 'openjlpt.sqlite'}?mode=ro", uri=True)
    con.row_factory = sqlite3.Row
    vocab = [dict(r) for r in con.execute("select * from vocab order by id")]
    grammar = [dict(r) for r in con.execute("select * from grammar order by id")]
    kanji = [dict(r) for r in con.execute("select * from kanji order by id")]
    tables = {}
    for (t,) in con.execute("select name from sqlite_master where type='table'"):
        cols = [c[1] for c in con.execute(f'pragma table_info("{t}")')]
        n = con.execute(f'select count(*) from "{t}"').fetchone()[0]
        tables[t] = (n, cols)
    con.close()
    return vocab, grammar, kanji, tables


# ----------------------------------------------------------------------------- vocab
def build_vocab(vocab_rows, enr, issues):
    by_word = collections.OrderedDict()
    for r in vocab_rows:
        by_word.setdefault(r["word"], []).append(r)

    items = []
    for word, rows in by_word.items():
        rows = sorted(rows, key=lambda r: (RANK[r["level"]], r["id"]))
        top = rows[0]
        qlevel = top["level"]  # 레벨이 겹치면 상위 레벨에서 출제
        levels = sorted({r["level"] for r in rows}, key=RANK.get)
        readings = []
        for r in rows:
            rd = (r["reading"] or "").strip() or word
            if rd not in readings:
                readings.append(rd)
        e = enr.get(str(top["id"])) or {}
        pos = POS_FIX.get(e.get("pos"), e.get("pos"))
        if pos not in POS_STD:
            issues["pos_fixed"].append((word, e.get("pos")))
            pos = "表現"
        topic = e.get("topic")
        if topic not in TOPICS:
            issues["topic_fixed"].append((word, topic))
            topic = "추상·개념"
        ex = jlist(top["examples"])
        ko = jlist(e.get("examples_ko"))
        ok = jlist(e.get("example_ok"))
        examples = []
        for k, x in enumerate(ex):
            if not isinstance(x, dict):
                continue
            if k < len(ok) and ok[k] is False:
                issues["example_flagged"].append((qlevel, word, x.get("ja", "")))
                continue
            examples.append({"ja": x.get("ja", ""), "en": x.get("en", ""), "ko": ko[k] if k < len(ko) else ""})
        meaning_ko = [m for m in jlist(e.get("meaning_ko")) if m] or []
        if not meaning_ko:
            issues["no_meaning_ko"].append((qlevel, word))
        if not examples:
            issues["no_example"].append((qlevel, word))
        if len(levels) > 1:
            issues["multi_level"].append((word, levels, qlevel))
        if len(readings) > 1:
            issues["multi_reading"].append((word, readings))
        items.append({
            "id": f"v_{qlevel.lower()}_{top['id']:06d}",
            "src_id": top["id"],
            "kind": "vocab",
            "level": qlevel,
            "levels": levels,
            "surface": word,
            "reading": readings[0],
            "alt_readings": readings[1:],
            "kana_only": not has_kanji(word),
            "pos": pos,
            "meaning_ko": meaning_ko,
            "meaning_en": [m for m in jlist(top["meanings"]) if m],
            "topic": topic,
            "examples": examples,
        })

    # Unit(가나순 50개 묶음) 부여
    by_level = collections.defaultdict(list)
    for it in items:
        by_level[it["level"]].append(it)
    for lv, arr in by_level.items():
        arr.sort(key=lambda it: (kata2hira(it["reading"]), it["surface"]))
        for i, it in enumerate(arr):
            it["unit"] = i // UNIT_SIZE_VOCAB + 1
    return items, by_level


def unit_labels_vocab(arr):
    labels = {}
    for it in arr:
        labels.setdefault(it["unit"], []).append(kata2hira(it["reading"])[:1])
    return {u: f"Unit {u:02d} ({v[0]}〜{v[-1]})" for u, v in labels.items()}


# ----------------------------------------------------------------------------- grammar
def build_grammar(grammar_rows, gen_g):
    items = []
    per_level_idx = collections.Counter()
    for r in grammar_rows:
        g = gen_g.get(str(r["id"])) or {}
        lv = r["level"]
        per_level_idx[lv] += 1
        exs = [x for x in jlist(g.get("examples")) if isinstance(x, dict) and x.get("ja")]
        if not exs:
            exs = [{"ja": x.get("ja", ""), "reading": "", "ko": ""} for x in jlist(r["examples"]) if isinstance(x, dict)]
        items.append({
            "id": f"g_{lv.lower()}_{r['id']:06d}",
            "src_id": r["id"],
            "kind": "grammar",
            "level": lv,
            "levels": [lv],
            "pattern": r["pattern"],
            "meaning_en": r["meaning"],
            "meaning_ko": g.get("meaning_ko") or "",
            "connection": r["formation"],
            "connection_ko": g.get("connection_ko") or "",
            "nuance_ko": g.get("nuance_ko") or "",
            "formality": g.get("formality") or "",
            "contrast_with": [c for c in jlist(g.get("contrast_with")) if c],
            "examples": [{"ja": x.get("ja", ""), "reading": x.get("reading", ""), "ko": x.get("ko", "")} for x in exs],
            "tags": jlist(r["tags"]),
            "unit": (per_level_idx[lv] - 1) // UNIT_SIZE_GRAMMAR + 1,
        })
    return items


# ----------------------------------------------------------------------------- rule questions (V1 / V2)
DAKU = dict(zip("かきくけこさしすせそたちつてとはひふへほ", "がぎぐげござじずぜぞだぢづでどばびぶべぼ"))
UNDAKU = {v: k for k, v in DAKU.items()}
HANDAKU = dict(zip("はひふへほばびぶべぼ", "ぱぴぷぺぽぱぴぷぺぽ"))
SMALL = dict(zip("ゃゅょ", "やゆよ"))
O_ROW = "おこごそぞとどのほぼぽもよろょ"
U_ROW = "くぐすずつづぬふぶぷむゆるゅ"
E_ROW = "えけげせぜてでねへべぺめれ"
SOKUON_NEXT = "かきくけこさしすせそたちつてとぱぴぷぺぽ"


def reading_perturbations(r):
    out = []
    n = len(r)
    for i, c in enumerate(r):
        if c in DAKU:
            out.append((r[:i] + DAKU[c] + r[i + 1:], "청음→탁음 혼동"))
        if c in UNDAKU:
            out.append((r[:i] + UNDAKU[c] + r[i + 1:], "탁음→청음 혼동"))
        if c in HANDAKU:
            out.append((r[:i] + HANDAKU[c] + r[i + 1:], "반탁음(゜) 혼동"))
        if c == "っ":
            out.append((r[:i] + r[i + 1:], "촉음(っ) 유무 혼동"))
        if c in SMALL:
            out.append((r[:i] + SMALL[c] + r[i + 1:], "요음(ゃゅょ) 표기 혼동"))
        if c == "う" and i > 0 and r[i - 1] in O_ROW + U_ROW:
            out.append((r[:i] + r[i + 1:], "장음 유무 혼동"))
        if c == "い" and i > 0 and r[i - 1] in E_ROW:
            out.append((r[:i] + r[i + 1:], "장음 유무 혼동"))
        if c in O_ROW + U_ROW and (i + 1 >= n or r[i + 1] not in "うゃゅょ"):
            out.append((r[:i + 1] + "う" + r[i + 1:], "장음 유무 혼동"))
    for i in range(1, n):
        if r[i] in SOKUON_NEXT and r[i - 1] not in "っんゃゅょーぁぃぅぇぉ":
            out.append((r[:i] + "っ" + r[i:], "촉음(っ) 유무 혼동"))
    seen, res = set(), []
    for t, lab in out:
        if t == r or t in seen or t.startswith("っ") or "っっ" in t or t.endswith("っ"):
            continue
        seen.add(t)
        res.append((t, lab))
    return res


def pick_diverse(cands, k, rng):
    """라벨이 겹치지 않게 우선 선택."""
    cands = cands[:]
    rng.shuffle(cands)
    picked, labels = [], set()
    for t, lab in cands:
        if lab not in labels:
            picked.append((t, lab))
            labels.add(lab)
        if len(picked) == k:
            return picked
    for t, lab in cands:
        if (t, lab) not in picked:
            picked.append((t, lab))
        if len(picked) == k:
            break
    return picked


def find_sentence(item):
    """표기가 그대로 들어 있고, 앞뒤가 다른 한자와 붙어 있지 않은 예문."""
    s = item["surface"]
    for ex in item["examples"]:
        ja = ex.get("ja", "")
        i = ja.find(s)
        if i < 0:
            continue
        before = ja[i - 1] if i > 0 else ""
        after = ja[i + len(s)] if i + len(s) < len(ja) else ""
        if has_kanji(before) or has_kanji(after):
            continue
        return ja, i, ex
    return None, -1, None


def build_kanji_index(kanji_rows):
    on_index = collections.defaultdict(set)
    kanji_level = {}
    for k in kanji_rows:
        ch = k["character"]
        kanji_level[ch] = k["level"]
        for on in jlist(k["onyomi"]):
            key = kata2hira(on.replace(".", "").replace("-", ""))
            if key:
                on_index[key].add(ch)
    kanji_on = collections.defaultdict(list)
    for on, chars in on_index.items():
        for ch in chars:
            kanji_on[ch].append(on)
    return on_index, kanji_on, kanji_level


def make_rule_questions(vocab_items, kanji_rows):
    on_index, kanji_on, kanji_level = build_kanji_index(kanji_rows)
    surfaces = {it["surface"] for it in vocab_items}
    qs = []
    stats = collections.Counter()
    for it in vocab_items:
        lv = it["level"]
        if it["kana_only"] or it["alt_readings"] or not HIRA_RE.match(it["reading"] or ""):
            stats["skip_kana_or_multi_reading"] += 1
            continue
        rng = random.Random(it["id"])
        sent, pos, ex = find_sentence(it)
        s, r = it["surface"], it["reading"]
        ko = ", ".join(it["meaning_ko"][:2])
        if sent:
            stem_v1 = sent[:pos] + f"<u>{s}</u>" + sent[pos + len(s):]
            stem_v2 = sent[:pos] + f"<u>{r}</u>" + sent[pos + len(s):]
            ex_ko = ex.get("ko", "")
        else:
            stem_v1, stem_v2, ex_ko = f"<u>{s}</u>", f"<u>{r}</u>", ""
        # V1 한자 읽기
        dis = pick_diverse(reading_perturbations(r), 3, rng)
        if len(dis) == 3:
            expl = f"「{s}」의 올바른 읽기는 「{r}」입니다(뜻: {ko}). " + " ".join(
                f"「{t}」는 {lab}으로 만든 함정입니다." for t, lab in dis)
            if ex_ko:
                expl += f" 문장 해석: {ex_ko}"
            qs.append({
                "qid": f"q_V1_{it['id']}", "type": "V1", "level": lv, "item_ref": it["id"], "source": "rule",
                "stem": stem_v1, "stem_reading": "", "choices": [r] + [t for t, _ in dis], "answer": 0,
                "distractor_logic": [lab for _, lab in dis], "explanation_ko": expl,
                "tts": strip_html(stem_v1), "review": {"instructor": "auto", "native": "auto", "examiner": "auto"},
            })
        else:
            stats["v1_not_enough_distractors"] += 1
        # V2 표기 (N1 에는 표기 유형이 없음)
        if lv == "N1":
            continue
        variants = []
        for i, ch in enumerate(s):
            if not has_kanji(ch):
                continue
            alts = set()
            for on in kanji_on.get(ch, []):
                alts |= on_index[on]
            alts.discard(ch)
            for a in sorted(alts):
                # 쉽은(하위) 레벨 한자를 우선 - 너무 어려운 한자는 함정으로 부적합
                if RANK.get(kanji_level.get(a, "N1"), 0) < RANK[lv] - 1:
                    continue
                v = s[:i] + a + s[i + 1:]
                if v in surfaces or v == s:
                    continue
                on_label = "/".join(sorted(set(kanji_on.get(ch, [])) & set(kanji_on.get(a, []))))
                variants.append((v, f"「{ch}」대신 같은 음독({on_label})의 「{a}」를 쓴 표기"))
        dis2 = pick_diverse(variants, 3, rng) if len(variants) >= 3 else []
        # 같은 보기 문자열 중복 제거
        if len({t for t, _ in dis2}) == 3:
            expl = f"「{r}」는 「{s}」로 씁니다(뜻: {ko}). " + " ".join(f"「{t}」는 {lab}로, 실제로는 쓰지 않습니다." for t, lab in dis2)
            if ex_ko:
                expl += f" 문장 해석: {ex_ko}"
            qs.append({
                "qid": f"q_V2_{it['id']}", "type": "V2", "level": lv, "item_ref": it["id"], "source": "rule",
                "stem": stem_v2, "stem_reading": "", "choices": [s] + [t for t, _ in dis2], "answer": 0,
                "distractor_logic": [lab for _, lab in dis2], "explanation_ko": expl,
                "tts": strip_html(stem_v1), "review": {"instructor": "auto", "native": "auto", "examiner": "auto"},
            })
        else:
            stats["v2_not_enough_variants"] += 1
    return qs, stats, kanji_level


# ----------------------------------------------------------------------------- LLM questions
def review_map(rev_obj):
    out = {}
    for r in jlist((rev_obj or {}).get("reviews")):
        if isinstance(r, dict) and r.get("key"):
            out[r["key"]] = r
    return out


def as_q(v):
    if isinstance(v, str):
        v = jobj(v)
    return v if isinstance(v, dict) else None


def make_llm_questions(vocab_by_src, grammar_by_src, gen_v, rev_v, grammar_sets, review_log):
    """grammar_sets: [(generated, reviews, qid_tag), ...]"""
    qs = []
    # vocab V3/V4/V5
    for sid, g in gen_v.items():
        it = vocab_by_src.get(int(sid))
        if not it:
            continue
        rv = review_map(rev_v.get(sid))
        for t in ("v3", "v4", "v5"):
            q = as_q(g.get(t))
            if not q or not q.get("choices"):
                continue
            T = t.upper()
            if T == "V5" and it["level"] == "N5":
                continue
            r = rv.get(t, {})
            qd = {
                "qid": f"q_{T}_{it['id']}", "type": T, "level": it["level"], "item_ref": it["id"], "source": "llm",
                "stem": q.get("stem", ""), "stem_reading": q.get("stem_reading", ""),
                "choices": jlist(q.get("choices")), "answer": q.get("answer"),
                "explanation_ko": q.get("explanation_ko", ""),
                "review": {k: r.get(k, "") for k in ("instructor", "native", "examiner")},
            }
            review_log.append((it["level"], T, r.get("verdict", "missing"), qd["qid"], r.get("comment_ko", "")))
            if r.get("verdict") == "ok":
                qs.append(qd)
    # grammar G1/G2/G3
    for gen, rev, tag in grammar_sets:
        for sid, g in gen.items():
            it = grammar_by_src.get(int(sid))
            if not it:
                continue
            rv = review_map(rev.get(sid))
            for t in ("g1", "g2", "g3"):
                for k, q in enumerate(jlist(g.get(t))):
                    q = as_q(q)
                    if not q:
                        continue
                    key = f"{t}_{tag}{k}"
                    r = rv.get(key) or rv.get(f"{t}_{k}", {})  # 보충 세트는 검수 key가 태그 없이 저장됨
                    T = t.upper()
                    base = {"qid": f"q_{T}_{it['id']}_{tag}{k}", "type": T, "level": it["level"], "item_ref": it["id"],
                            "source": "llm", "review": {kk: r.get(kk, "") for kk in ("instructor", "native", "examiner")}}
                    if T == "G1":
                        base.update(stem=q.get("stem", ""), stem_reading=q.get("stem_reading", ""),
                                    choices=jlist(q.get("choices")), answer=q.get("answer"), explanation_ko=q.get("explanation_ko", ""))
                    elif T == "G2":
                        pieces = jlist(q.get("pieces"))
                        base.update(before=q.get("before", ""), after=q.get("after", ""), pieces=pieces,
                                    star=q.get("star"), full=q.get("full", ""), stem="", stem_reading="",
                                    explanation_ko=q.get("explanation_ko", ""))
                    else:
                        base.update(stem=q.get("passage", ""), stem_reading=q.get("passage_reading", ""),
                                    passage_ko=q.get("passage_ko", ""), choices=jlist(q.get("choices")),
                                    answer=q.get("answer"), explanation_ko=q.get("explanation_ko", ""))
                    review_log.append((it["level"], T, r.get("verdict", "missing"), base["qid"], r.get("comment_ko", "")))
                    if r.get("verdict") == "ok":
                        qs.append(base)
    return qs


# ----------------------------------------------------------------------------- validate & finalize
def validate(q):
    """자동 검증. 오류 문자열 리스트 반환(비어 있으면 통과)."""
    errs = []
    t = q["type"]
    if t == "G2":
        p = q.get("pieces") or []
        if len(p) != 4 or any(not isinstance(x, str) or not x.strip() for x in p):
            errs.append("G2 토막 4개 아님")
        elif len(set(p)) != 4:
            errs.append("G2 토막 중복")
        if not isinstance(q.get("star"), int) or not 0 <= q["star"] <= 3:
            errs.append("★ 위치 범위 오류")
        norm = lambda s: re.sub(r"[、。,，．.！？!?\s　「」]", "", s or "")
        if p and q.get("full") and norm("".join(p)) not in norm(q["full"]):
            errs.append("토막 연결이 완성문과 불일치")
    else:
        c = q.get("choices") or []
        if len(c) != 4 or any(not isinstance(x, str) or not x.strip() for x in c):
            errs.append("보기 4개 아님")
        elif len(set(x.strip() for x in c)) != 4:
            errs.append("보기 중복")
        if not isinstance(q.get("answer"), int) or not 0 <= q["answer"] <= 3:
            errs.append("정답 인덱스 범위 오류")
        if not (q.get("stem") or "").strip():
            errs.append("문제문 없음")
        if t in ("V3", "G1", "G3") and not BLANK_RE.search(q.get("stem", "")):
            errs.append("빈칸（　　）없음")
        if t == "V4" and "<u>" not in q.get("stem", ""):
            errs.append("밑줄 없음")
    if not (q.get("explanation_ko") or "").strip():
        errs.append("해설 없음")
    return errs


def finalize(q, counter):
    """정답 위치를 유형·레벨별로 균등(각 25%)하게 재배치하고 해설의 번호 표기를 제거."""
    key = (q["level"], q["type"])
    target = counter[key] % 4
    counter[key] += 1
    rng = random.Random(q["qid"])
    if q["type"] == "G2":
        pieces = q["pieces"]
        star_piece = pieces[q["star"]]
        others = [p for i, p in enumerate(pieces) if i != q["star"]]
        rng.shuffle(others)
        others.insert(target, star_piece)
        q["choices"] = others
        q["answer"] = target
    else:
        correct = q["choices"][q["answer"]]
        others = [c for i, c in enumerate(q["choices"]) if i != q["answer"]]
        rng.shuffle(others)
        others.insert(target, correct)
        q["choices"] = others
        q["answer"] = target
    q["explanation_ko"] = CIRCLED_RE.sub("", q.get("explanation_ko", "")).strip()
    q.setdefault("tts", "")
    return q


def out_of_level_kanji(q, kanji_level):
    text = q.get("stem", "") + "".join(q.get("choices") or []) + "".join(q.get("pieces") or [])
    bad = set()
    for ch in set(KANJI_RE.findall(text)):
        lv = kanji_level.get(ch)
        if lv is None or RANK[lv] < RANK[q["level"]]:
            bad.add(ch)
    return bad


# ----------------------------------------------------------------------------- distractor notes / shards / samples
SENT_SPLIT_RE = re.compile(r"(?<=[。.!?！？])\s+|\n+|\s*[•・]\s*|(?<=다\.)")


def prompt_key(q):
    """tools/validate.mjs 의 중복 판정과 동일: 태그(밑줄 제외)·공백 제거. G2 는 앞뒤 문장 + 조각 집합."""
    norm = lambda s: re.sub(r"\s+", "", re.sub(r"<(?!/?u>)[^>]+>", "", s or ""))
    if q["type"] == "G2":
        return (q["level"], "G2", norm(q.get("before")) + "★" + norm(q.get("after")) + "|" + "|".join(sorted(q.get("pieces") or [])))
    return (q["level"], q["type"], norm(q.get("stem")))


def distractor_note_map(q):
    """보기 텍스트 → 오답 설명. rule 문항은 함정 종류, LLM 문항은 해설에서 해당 보기를 언급한 문장."""
    if q["type"] == "G2":
        return {}
    ch, ans = q["choices"], q["answer"]
    if q.get("distractor_logic"):
        wrong = [c for i, c in enumerate(ch) if i != ans]
        return {c: f"{lab}으로 만든 함정" for c, lab in zip(wrong, q["distractor_logic"])}
    segs = [s.strip() for s in SENT_SPLIT_RE.split(CIRCLED_RE.sub("", q.get("explanation_ko", ""))) if s and s.strip()]
    out = {}
    for i, c in enumerate(ch):
        if i == ans:
            continue
        hit = next((s for s in segs if f"「{c}」" in s), None) or next((s for s in segs if c in s and "정답" not in s[:6]), None)
        if hit:
            out[c] = hit.lstrip("-–•・* ").strip()[:180]
    return out


def shard_items(items, max_bytes=SHARD_MAX):
    parts, cur, size = [], [], 64
    for it in items:
        s = len(json.dumps(it, ensure_ascii=False, separators=(",", ":")).encode("utf-8")) + 1
        if cur and size + s > max_bytes:
            parts.append(cur)
            cur, size = [], 64
        cur.append(it)
        size += s
    parts.append(cur)
    return parts


def write_shard(lv, name, items, digest):
    d = DATA / lv.lower()
    d.mkdir(parents=True, exist_ok=True)
    txt = json.dumps(items, ensure_ascii=False, separators=(",", ":"))
    (d / f"{name}.json").write_text(txt, encoding="utf-8")
    js = "JLPT_PUSH(" + json.dumps(lv) + "," + json.dumps(name) + "," + txt + ");\n"
    (d / f"{name}.js").write_text(js, encoding="utf-8")
    digest.update(txt.encode("utf-8"))
    return {"file": f"{lv.lower()}/{name}", "name": name, "count": len(items), "bytes": len(js.encode("utf-8")),
            "sha1": hashlib.sha1(txt.encode("utf-8")).hexdigest()[:12]}


def sample_md(final, plans, n=30):
    md = ["# SAMPLE_REVIEW — 레벨별 30문항 수동 재검용 시트", "",
          f"생성: {BUILD_DATE}. 강사 / 네이티브 / 출제위원 칸에 ok/ng 와 메모를 적고, ng 문항은 qid 로 찾아 수정합니다.", ""]
    for lv in LEVELS:
        rng = random.Random("sample|" + lv)
        types = [p["type"] for p in plans[lv]]
        pool = {t: [q for q in final if q["level"] == lv and q["type"] == t] for t in types}
        picked = []
        while len(picked) < n and any(pool.values()):
            for t in types:
                if pool[t] and len(picked) < n:
                    picked.append(pool[t].pop(rng.randrange(len(pool[t]))))
        md += [f"## {lv}", "", "| qid | 유형 | 문제 | 보기 (정답 ★) | 강사 | 네이티브 | 출제위원 |", "| --- | --- | --- | --- | --- | --- | --- |"]
        for q in picked:
            stem = strip_html(q.get("stem") or ((q.get("before") or "") + "＿＿★＿＿" + (q.get("after") or "")))
            ch = " / ".join(("★" if i == q["answer"] else "") + c for i, c in enumerate(q.get("choices") or []))
            md.append(f"| `{q['qid']}` | {q['type']} | {stem[:80].replace('|', '/')} | {ch.replace('|', '/')} |  |  |  |")
        md.append("")
    return "\n".join(md) + "\n"


# ----------------------------------------------------------------------------- docs
def inventory_md(tables):
    rows = []
    for p in sorted(RAW.rglob("*")):
        if p.is_dir() or p.name.startswith("."):
            continue
        rel = p.relative_to(ROOT).as_posix()
        if p.suffix == ".csv":
            with p.open(encoding="utf-8") as f:
                rd = list(csv.reader(f))
            rows.append((rel, "CSV", len(rd) - 1, ", ".join(rd[0]) if rd else ""))
        elif p.suffix == ".json":
            d = json.loads(p.read_text(encoding="utf-8"))
            keys = sorted({k for x in d for k in x}) if isinstance(d, list) else []
            rows.append((rel, "JSON", len(d), ", ".join(keys)))
        elif p.suffix == ".sqlite":
            for t, (n, cols) in tables.items():
                rows.append((f"{rel} :: {t}", "SQLite", n, ", ".join(cols)))
    md = ["# DATA_INVENTORY", "", f"생성: {datetime.date.today().isoformat()} (tools/build.py 자동 생성)", "",
          "| 경로 | 형식 | 행수 | 컬럼 |", "| --- | --- | --- | --- |"]
    md += [f"| {a} | {b} | {c} | {d} |" for a, b, c, d in rows]
    md += ["", "## 정본(canonical) 결정", "",
           "* `data/raw/openjlpt.sqlite` 를 정본으로 사용합니다.",
           "* 근거: sqlite·csv·json 세 소스의 행수와 내용이 동일(vocab 8,334 / kanji 2,211 / grammar 100)하며, sqlite는 단일 파일·타입 정보·id를 갖고 있어 변환 기준으로 가장 안정적입니다. csv는 예문이 1개만 들어 있어 정보량이 적습니다.",
           "* 원본에 없는 한국어 뜻·품사·주제·예문 번역은 `data/enriched/` (LLM 보강 결과)에서 결합합니다."]
    return "\n".join(md) + "\n"


def issues_md(issues, rule_stats, vocab_items):
    c = collections.Counter({k: len(v) for k, v in issues.items()})
    by_lv = collections.Counter(x[0] for x in issues["example_flagged"])
    md = ["# DATA_ISSUES", "", f"생성: {datetime.date.today().isoformat()} (tools/build.py 자동 생성)", "",
          "| 이슈 | 건수 | 처리 방식 |", "| --- | --- | --- |",
          f"| 레벨 중복 단어 | {c['multi_level']} | 레벨 표기는 모두 유지(levels), 문제는 상위 레벨에서만 출제 |",
          f"| 읽기가 여러 개인 단어 | {c['multi_reading']} | 대표 읽기 + alt_readings, V1/V2 출제 제외(복수정답 방지) |",
          f"| 부자연스러운 예문(LLM 네이티브 검수 탈락) | {c['example_flagged']} | 앱 노출·출제에서 제외 ({', '.join(f'{k} {v}' for k, v in sorted(by_lv.items()))}) |",
          f"| 예문 없는 단어 | {c['no_example']} | 단어 단독 제시로 V1/V2 출제, 보강 대기 |",
          f"| 한국어 뜻 없음 | {c['no_meaning_ko']} | 보강 대기 |",
          f"| 품사 표준외 값 | {c['pos_fixed']} | 表現 으로 정규화 |",
          f"| 주제 표준외 값 | {c['topic_fixed']} | 추상·개념 으로 정규화 |",
          f"| 가나 단어/복수 읽기(V1·V2 제외) | {rule_stats['skip_kana_or_multi_reading']} | 가나만으로 된 단어는 reading=표기, 한자 유형 출제 제외 |",
          f"| V1 함정 보기 부족 | {rule_stats['v1_not_enough_distractors']} | 출제 제외 |",
          f"| V2 동음 한자 부족 | {rule_stats['v2_not_enough_variants']} | 출제 제외 |",
          "", "## 레벨 중복 단어 (앞 200개)", "", "| 단어 | 수록 레벨 | 출제 레벨 |", "| --- | --- | --- |"]
    md += [f"| {w} | {', '.join(l)} | {q} |" for w, l, q in issues["multi_level"][:200]]
    md += ["", "## 제외된 예문 샘플 (앞 100개)", "", "| 레벨 | 단어 | 예문 |", "| --- | --- | --- |"]
    md += [f"| {a} | {b} | {x.replace('|', '/')} |" for a, b, x in issues["example_flagged"][:100]]
    return "\n".join(md) + "\n"


def review_md(review_log, final_counts, val_errors, kanji_warn, ans_dist, gate, plans):
    md = ["# REVIEW_LOG", "", f"생성: {datetime.date.today().isoformat()} (tools/build.py 자동 생성)", "",
          "검수 흐름: [1] 자동 검증(보기 4개·중복·정답 인덱스·빈칸/밑줄·해설) → [2]~[4] LLM 3역할 검수(JLPT 강사 / 일본인 네이티브 / 출제위원 관점) → 하나라도 ng면 제외.",
          "V1·V2는 사전 데이터(읽기·한자 음독) 기반 규칙 생성이라 review=auto. **사람 검수(강사·네이티브·출제위원) 전 단계입니다.**", "",
          "## 최종 문항 수 / 릴리스 게이트(유형별 30문항)", "", "| 레벨 | " + " | ".join(f"V{i}" for i in range(1, 6)) + " | G1 | G2 | G3 | 게이트 |",
          "| --- |" + " --- |" * 9]
    for lv in LEVELS:
        types = [p["type"] for p in plans[lv]]
        cells = []
        for t in ["V1", "V2", "V3", "V4", "V5", "G1", "G2", "G3"]:
            cells.append(str(final_counts.get((lv, t), 0)) if t in types else "-")
        md.append(f"| {lv} | " + " | ".join(cells) + f" | {'통과' if gate[lv] else '미달'} |")
    vc = collections.Counter((l, t, v) for l, t, v, _, _ in review_log)
    md += ["", "## LLM 3역할 검수 결과", "", "| 레벨 | 유형 | ok | drop |", "| --- | --- | --- | --- |"]
    for lv in LEVELS:
        for t in ["V3", "V4", "V5", "G1", "G2", "G3"]:
            if vc[(lv, t, "ok")] or vc[(lv, t, "drop")]:
                md.append(f"| {lv} | {t} | {vc[(lv, t, 'ok')]} | {vc[(lv, t, 'drop')]} |")
    md += ["", "## 자동 검증 탈락", "", f"총 {len(val_errors)}건", ""]
    md += [f"* `{qid}`: {', '.join(e)}" for qid, e in val_errors[:100]]
    md += ["", "## 정답 위치 분포 (목표 25%±5%)", "", "| 레벨·유형 | 1 | 2 | 3 | 4 |", "| --- | --- | --- | --- | --- |"]
    for k in sorted(ans_dist):
        d = ans_dist[k]
        tot = sum(d.values()) or 1
        md.append(f"| {k[0]} {k[1]} | " + " | ".join(f"{d[i] * 100 / tot:.0f}%" for i in range(4)) + " |")
    md += ["", "## 레벨 외 한자 경고 (출제는 유지, 사람 검수 대상)", "",
           f"총 {len(kanji_warn)}문항. (상위 레벨 또는 JLPT 목록 밖 한자 포함)", ""]
    md += [f"* `{qid}`: {' '.join(sorted(b))}" for qid, b in kanji_warn[:100]]
    md += ["", "## LLM 검수 drop 사유 샘플 (앞 60개)", ""]
    drops = [x for x in review_log if x[2] != "ok"]
    md += [f"* `{qid}` ({lv} {t}): {c[:300].replace(chr(10), ' ')}" for lv, t, v, qid, c in drops[:60]]
    return "\n".join(md) + "\n"


REFERENCES_MD = """# REFERENCES

출제 포맷·측정 목표 정렬용 참고 자료. **문장·해설은 복제하지 않았으며** 모든 문항은 자체 생성(규칙 기반 + LLM 작성 후 3역할 검수)입니다.

| 구분 | 자료 | 활용 |
| --- | --- | --- |
| 공식 | JLPT 공식 사이트 문제 예(https://www.jlpt.jp/samples/forlearners.html) | 대문 구성·지시문 톤·보기 수 |
| 공식 | JLPT 공식 사이트 시험 구성 안내(https://www.jlpt.jp/) | 레벨별 유형 존재 여부(N1 표기 없음, N5 용법 없음) |
| 데이터 | openjlpt (data/raw) | 레벨별 어휘·한자·문법 목록 |
| 데이터 | Tatoeba 예문(추정, CC BY 2.0 FR) | 원본 예문 출처로 추정 — 배포 전 라이선스·출처 표기 확인 필요 |
| 참고 | JLPT Sensei, Bunpro, Tanos, jpdb.io, Jisho | 레벨 판정 교차 확인용(본 빌드에서는 자동 조회하지 않음) |
| 참고 | 스리에네트워크, 다락원 | 교재 단원 체계 참고(단원 데이터가 없어 자체 범위 기준 사용) |

## 자체 학습 범위 기준

* 주제별: LLM이 분류한 17개 주제(일상생활, 음식, 시간·날짜 ...)
* 품사별: 명사 / 동사 / い형용사 / な형용사 / 부사 ...
* Unit별: 레벨 내 가나순 50단어 묶음(Unit 01 ~), 문법은 5문형 묶음
"""


# ----------------------------------------------------------------------------- main
def main():
    cfg = load_json(CONFIG_PATH)
    plans = cfg["plans"]
    vocab_rows, grammar_rows, kanji_rows, tables = load_raw()

    enr = load_json(ENR / "vocab_enriched.json", {})
    gen_v = load_json(ENR / "vocab_questions_llm.json", {})
    rev_v = load_json(ENR / "vocab_questions_reviews.json", {})
    gen_g = load_json(ENR / "grammar_generated.json", {})
    rev_g = load_json(ENR / "grammar_reviews.json", {})
    gen_gx = load_json(ENR / "grammar_generated_extra.json", {})
    rev_gx = load_json(ENR / "grammar_reviews_extra.json", {})
    # 추가 생성분(예: N5 유의표현 보충) 병합: vocab_questions_llm_*.json / vocab_questions_reviews_*.json
    for extra in sorted(ENR.glob("vocab_questions_llm_*.json")):
        suffix = extra.name[len("vocab_questions_llm_"):]
        ev = load_json(extra, {})
        er = load_json(ENR / f"vocab_questions_reviews_{suffix}", {})
        for sid, g in ev.items():
            new_keys = [k for k in ("v3", "v4", "v5") if k in g]
            ok_new = {r.get("key") for r in jlist((er.get(sid) or {}).get("reviews")) if isinstance(r, dict) and r.get("verdict") == "ok"}
            old_ok = {r.get("key") for r in jlist((rev_v.get(sid) or {}).get("reviews")) if isinstance(r, dict) and r.get("verdict") == "ok"}
            for k in new_keys:
                if k in old_ok or k not in ok_new:
                    continue
                gen_v.setdefault(sid, {})[k] = g[k]
                old = [r for r in jlist((rev_v.get(sid) or {}).get("reviews")) if isinstance(r, dict) and r.get("key") != k]
                new = [r for r in jlist((er.get(sid) or {}).get("reviews")) if isinstance(r, dict) and r.get("key") == k]
                rev_v[sid] = {"reviews": old + new}

    issues = collections.defaultdict(list)
    vocab_items, vocab_by_level = build_vocab(vocab_rows, enr, issues)
    grammar_items = build_grammar(grammar_rows, gen_g)
    vocab_by_src = {it["src_id"]: it for it in vocab_items}
    grammar_by_src = {it["src_id"]: it for it in grammar_items}

    rule_qs, rule_stats, kanji_level = make_rule_questions(vocab_items, kanji_rows)
    review_log = []
    grammar_sets = [(gen_g, rev_g, ""), (gen_gx, rev_gx, "x")]
    for extra in sorted(ENR.glob("grammar_generated_*.json")):
        suffix = extra.name[len("grammar_generated_"):-len(".json")]
        if suffix == "extra":
            continue
        grammar_sets.append((load_json(extra, {}), load_json(ENR / f"grammar_reviews_{suffix}.json", {}), suffix))
    llm_qs = make_llm_questions(vocab_by_src, grammar_by_src, gen_v, rev_v, grammar_sets, review_log)

    counter = collections.Counter()
    final, val_errors, kanji_warn = [], [], []
    leak_fixed = 0
    seen_prompts, dup_dropped = {}, []
    for q in rule_qs + llm_qs:
        types_allowed = {p["type"] for p in plans[q["level"]]}
        if q["type"] not in types_allowed:
            continue
        errs = validate(q)
        if errs:
            val_errors.append((q["qid"], errs))
            continue
        # 같은 레벨·유형에서 문제문이 같은 문항 제거(복수 정답·암기 오염 방지). 먼저 나온 것을 남김
        pkey = prompt_key(q)
        if pkey in seen_prompts:
            dup_dropped.append((q["qid"], seen_prompts[pkey]))
            continue
        seen_prompts[pkey] = q["qid"]
        # 문장 읽기가 빈칸 없이 정답을 노출하는 경우 읽기 줄 제거
        if q["type"] in ("V3", "G1", "G3") and q.get("stem_reading") and not BLANK_RE.search(q["stem_reading"]):
            q["stem_reading"] = ""
            leak_fixed += 1
        notes = distractor_note_map(q)
        finalize(q, counter)
        if q["type"] != "G2":
            q["distractor_notes"] = ["" if i == q["answer"] else notes.get(c, "") for i, c in enumerate(q["choices"])]
        q.pop("distractor_logic", None)
        q["review"]["checkedAt"] = BUILD_DATE
        bad = out_of_level_kanji(q, kanji_level)
        if bad and q["source"] == "llm":
            kanji_warn.append((q["qid"], bad))
        final.append(q)

    final_counts = collections.Counter((q["level"], q["type"]) for q in final)
    ans_dist = collections.defaultdict(collections.Counter)
    for q in final:
        ans_dist[(q["level"], q["type"])][q["answer"]] += 1
    gate_min = cfg.get("release_gate_min_per_type", 30)
    gate = {lv: all(final_counts[(lv, p["type"])] >= gate_min for p in plans[lv]) for lv in LEVELS}

    # ---- outputs (레벨·종류별 샤드, 각 450KB 이하)
    for old in [OUT_JSON, OUT_JS] + [DATA / lv.lower() for lv in LEVELS]:
        if old.exists():
            shutil.rmtree(old)
    index = {"schema": 2, "built_at": datetime.datetime.now().isoformat(timespec="seconds"), "levels": {}, "config": cfg,
             "app": load_json(ROOT / "config" / "app.json", {}), "pos_ko": POS_KO, "topics": TOPICS}
    digest = hashlib.sha1()
    for lv in LEVELS:
        v = sorted(vocab_by_level.get(lv, []), key=lambda it: it["src_id"])
        g = [it for it in grammar_items if it["level"] == lv]
        qs = [q for q in final if q["level"] == lv]
        shards = []
        for k, part in enumerate(shard_items(v), 1):
            shards.append(write_shard(lv, f"vocab.p{k}", part, digest))
        shards.append(write_shard(lv, "grammar", g, digest))
        for t in cfg["type_order"]:
            tq = [q for q in qs if q["type"] == t]
            if not tq:
                continue
            for k, part in enumerate(shard_items(tq), 1):
                shards.append(write_shard(lv, f"q.{t}.p{k}", part, digest))
        units_v = unit_labels_vocab(sorted(v, key=lambda it: it["unit"]))
        units_g = {}
        for it in g:
            units_g.setdefault(it["unit"], []).append(it["pattern"])
        index["levels"][lv] = {
            "vocab": len(v), "grammar": len(g), "questions": len(qs),
            "by_type": {p["type"]: final_counts[(lv, p["type"])] for p in plans[lv]},
            "scopes": {
                "topic": dict(sorted(collections.Counter(it["topic"] for it in v).items(), key=lambda x: TOPICS.index(x[0]))),
                "pos": dict(sorted(collections.Counter(it["pos"] for it in v).items(), key=lambda x: POS_STD.index(x[0]))),
                "unit": {str(u): lab for u, lab in sorted(units_v.items())},
                "grammar_unit": {str(u): f"문법 Unit {u} ({ps[0]} 외 {len(ps) - 1})" for u, ps in sorted(units_g.items())},
            },
            "release_gate": gate[lv],
            "shards": shards,
            "bytes": sum(s["bytes"] for s in shards),
        }
    index["version"] = digest.hexdigest()[:10]
    write_json(DATA / "index.json", index, pretty=True)
    (DATA / "index.js").write_text("window.JLPT_INDEX=" + json.dumps(index, ensure_ascii=False, separators=(",", ":")) + ";\n", encoding="utf-8")
    (DOCS / "SAMPLE_REVIEW.md").parent.mkdir(parents=True, exist_ok=True)
    (DOCS / "SAMPLE_REVIEW.md").write_text(sample_md(final, plans), encoding="utf-8")

    DOCS.mkdir(parents=True, exist_ok=True)
    (DOCS / "DATA_INVENTORY.md").write_text(inventory_md(tables), encoding="utf-8")
    (DOCS / "DATA_ISSUES.md").write_text(issues_md(issues, rule_stats, vocab_items), encoding="utf-8")
    (DOCS / "REVIEW_LOG.md").write_text(review_md(review_log, final_counts, val_errors, kanji_warn, ans_dist, gate, plans), encoding="utf-8")
    (DOCS / "REFERENCES.md").write_text(REFERENCES_MD, encoding="utf-8")

    print(f"[build] version={index['version']}")
    for lv in LEVELS:
        L = index["levels"][lv]
        print(f"  {lv}: vocab {L['vocab']}, grammar {L['grammar']}, questions {L['questions']} {L['by_type']} gate={'OK' if L['release_gate'] else 'NG'}")
    print(f"  validation dropped={len(val_errors)}, kanji warnings={len(kanji_warn)}, reading-leak fixed={leak_fixed}, duplicate prompts dropped={len(dup_dropped)}")
    print(f"  shards={sum(len(index['levels'][lv]['shards']) for lv in LEVELS)}, max shard={max(s['bytes'] for lv in LEVELS for s in index['levels'][lv]['shards'])}B")
    return index


if __name__ == "__main__":
    main()
