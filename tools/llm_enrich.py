# -*- coding: utf-8 -*-
"""JLPT Daily - LLM 보강/문항 생성/3역할 검수 (Databricks 전용, 재현용 스크립트)

이미 실행한 결과가 data/enriched/*.json 에 저장되어 있으므로, 일반적으로 다시 실행할 필요는 없습니다.
로컬 빌드(tools/build.py)는 이 파일 없이 동작합니다.

실행 환경: Databricks 노트북(Serverless) - spark + SQL AI 함수 ai_query 사용
  exec(open('/Workspace/.../jlpt-daily/tools/llm_enrich.py').read())
  run_all()                      # 전체 재생성(수십 분 소요)
  enrich_vocab(limit=100)        # 일부만 테스트
사용 모델: system.ai.claude-sonnet-4-6 (워크스페이스에서 사용 가능한 model service 로 교체 가능)
"""
import json
import sqlite3
import time
from pathlib import Path

try:
    ROOT = Path(__file__).resolve().parent.parent
except NameError:  # exec() 로 실행한 경우 PRJ 를 직접 지정
    ROOT = Path(globals().get("PRJ", "."))
ENR = ROOT / "data" / "enriched"
MODEL = "system.ai.claude-sonnet-4-6"

PROMPT_VOCAB = """너는 JLPT 전문 강사이자 일본어 네이티브 감수자다. 아래 일본어 단어 정보를 보고 지정된 JSON 필드로만 답하라.
- meaning_ko: 한국어 뜻 1~3개(짧게, 사전식)
- pos: 다음 중 하나 [名詞, 動詞, い形容詞, な形容詞, 副詞, 連体詞, 接続詞, 感動詞, 代名詞, 助数詞, 接頭辞・接尾辞, 表現]
- topic: 다음 중 하나 [일상생활, 음식, 시간·날짜, 장소·교통, 사람·관계, 신체·건강, 학교·학습, 일·비즈니스, 사회·정치, 경제·돈, 자연·날씨, 감정·성격, 동작·변화, 상태·성질, 추상·개념, 문화·취미, 기능어]
- examples_ko: 주어진 예문 각각의 자연스러운 한국어 번역(순서 유지, 예문 없으면 빈 배열)
- example_ok: 각 예문이 자연스러운 일본어이고 이 단어를 올바르게 쓰는지 true/false(순서 유지)
단어: {word}
읽기: {reading}
영어뜻: {meanings}
예문: {examples}"""
FMT_VOCAB = "STRUCT<out:STRUCT<meaning_ko:ARRAY<STRING>, pos:STRING, topic:STRING, examples_ko:ARRAY<STRING>, example_ok:ARRAY<BOOLEAN>>>"

PROMPT_QUESTIONS = """너는 JLPT 출제위원이자 일본인 네이티브 교사, JLPT 전문 강사다. 아래 {level} 단어로 연습 문항을 '전부 자체 작성'하라. 기출·시판 교재 문장 복제 금지.
단어: {word} (읽기: {reading}, 품사: {pos}, 뜻: {ko})
공통 규칙: 모든 문장은 {level} 이하 어휘로 자연스럽게. 보기 4개는 같은 품사·비슷한 길이·{level} 수준. 정답은 반드시 하나. answer는 정답 인덱스(0~3). 해설(explanation_ko)은 한국어로 정답 이유와 오답 3개 각각의 탈락 이유를 쓰되, 보기를 번호가 아닌 「보기 텍스트」로 지칭. stem_reading은 문장 전체 히라가나 읽기.
- v3 (문맥규정): stem은 빈칸 （　　） 1개가 있는 문장, 정답은 이 단어(필요시 활용형). 오답은 의미는 비슷해 보이나 콜로케이션/문맥이 맞지 않는 같은 품사 단어.
- v4 (유의표현): stem은 이 단어가 들어간 문장이며 해당 부분을 <u>…</u>로 감싼다. choices는 그 밑줄 부분을 대체할 표현 4개, 정답은 의미가 가장 가까운 것. 오답은 어감·정도·정중도가 다른 함정 포함.
- v5 (용법): choices는 이 단어가 들어간 서로 다른 문장 4개, 정답은 단어가 올바르게 쓰인 1개. 오답은 품사 오용·공기 제약 위반 등으로 명백히 틀린 용법. stem은 단어 자체, stem_reading은 읽기."""
FMT_Q = ("STRUCT<out:STRUCT<"
         "v3:STRUCT<stem:STRING, stem_reading:STRING, choices:ARRAY<STRING>, answer:INT, explanation_ko:STRING>, "
         "v4:STRUCT<stem:STRING, stem_reading:STRING, choices:ARRAY<STRING>, answer:INT, explanation_ko:STRING>, "
         "v5:STRUCT<stem:STRING, stem_reading:STRING, choices:ARRAY<STRING>, answer:INT, explanation_ko:STRING>>>")

PROMPT_REVIEW = """다음 JLPT {level} 연습 문항들을 3인 검수하라. 각 문항마다 아래 세 관점으로 판정한다.
1) instructor(JLPT 전문 강사): 레벨 적합성, 해설의 교육적 정확성, 함정 보기의 가치 → ok/ng
2) native(일본인 네이티브 교사): 비문·어색한 콜로케이션·정중도·읽기(히라가나) 정확성 → ok/ng
3) examiner(JLPT 출제위원 관점): 공식 포맷, 정답 유일성(복수정답/정답없음 금지), 보기 균질성, 표시된 정답(answer 인덱스)이 실제 정답인지 → ok/ng
verdict: 세 관점 모두 ok면 "ok", 하나라도 ng면 "drop". comment_ko: ng 사유(ok면 빈 문자열). key는 입력의 key 그대로.
문항(JSON):
{items}"""
FMT_REVIEW = "STRUCT<out:STRUCT<reviews:ARRAY<STRUCT<key:STRING, instructor:STRING, native:STRING, examiner:STRING, verdict:STRING, comment_ko:STRING>>>>"


def run_ai(rows, fmt, model=MODEL, parts=50):
    """rows: [(id, prompt)] → {id: dict}. Databricks spark + ai_query."""
    import pandas as pd
    spark_ = globals().get("spark")
    pdf = pd.DataFrame(rows, columns=["id", "p"])
    spark_.createDataFrame(pdf).repartition(parts).createOrReplaceTempView("t_jlpt_ai")
    res = spark_.sql(f"""select id, ai_query('{model}', p, responseFormat => '{fmt}',
        modelParameters => named_struct('temperature', 0.0), failOnError => false) as r from t_jlpt_ai""").toPandas()
    out = {}
    for _, x in res.iterrows():
        if x.r and x.r["result"]:
            try:
                out[str(x.id)] = json.loads(x.r["result"])
            except Exception:
                pass
    return out


def _vocab_rows():
    con = sqlite3.connect(f"file:{ROOT / 'data/raw/openjlpt.sqlite'}?mode=ro", uri=True)
    return con.execute("select id, word, reading, meanings, level, examples from vocab order by id").fetchall()


def _save(name, obj):
    ENR.mkdir(parents=True, exist_ok=True)
    (ENR / name).write_text(json.dumps(obj, ensure_ascii=False, indent=0), encoding="utf-8")


def enrich_vocab(limit=None, batch=1000):
    rows = _vocab_rows()[:limit]
    out = {}
    for i in range(0, len(rows), batch):
        chunk = [(r[0], PROMPT_VOCAB.format(word=r[1], reading=r[2] or r[1], meanings=r[3], examples=r[5])) for r in rows[i:i + batch]]
        t = time.time()
        out.update(run_ai(chunk, FMT_VOCAB))
        print(f"[vocab] {i + len(chunk)}/{len(rows)} ({time.time() - t:.0f}s)")
        _save("vocab_enriched.json", out)
    return out


def generate_vocab_questions(word_rows, enr):
    """word_rows: [(src_id, word, reading, level)]  (출제 레벨 기준)"""
    prompts = [(sid, PROMPT_QUESTIONS.format(level=lv, word=w, reading=rd or w, pos=enr[str(sid)]["pos"],
                                             ko=", ".join(enr[str(sid)]["meaning_ko"]))) for sid, w, rd, lv in word_rows]
    gen = run_ai(prompts, FMT_Q)
    _save("vocab_questions_llm.json", gen)
    return gen


def review(gen, level_of, kind_keys=("v3", "v4", "v5")):
    prompts = []
    for sid, g in gen.items():
        items = [dict(key=k, type=k, **g[k]) for k in kind_keys if isinstance(g.get(k), dict)]
        prompts.append((sid, PROMPT_REVIEW.format(level=level_of[sid], items=json.dumps(items, ensure_ascii=False))))
    rev = run_ai(prompts, FMT_REVIEW)
    _save("vocab_questions_reviews.json", rev)
    return rev


def run_all():
    print("주의: 전체 재생성은 수십 분이 걸리고 기존 data/enriched 파일을 덮어씁니다.")
    enr = enrich_vocab()
    print("단어 선정·문법 생성은 대화 기록(README '데이터 생성 과정')을 참고하여 필요한 만큼 호출하세요.")
    return enr
