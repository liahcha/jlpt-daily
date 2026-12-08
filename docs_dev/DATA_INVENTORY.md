# DATA_INVENTORY

생성: 2026-12-07 (tools/build.py 자동 생성)

| 경로 | 형식 | 행수 | 컬럼 |
| --- | --- | --- | --- |
| data/raw/csv/grammar-n1.csv | CSV | 20 | pattern, level, meaning, formation, example_ja, example_en, tags, notes |
| data/raw/csv/grammar-n2.csv | CSV | 20 | pattern, level, meaning, formation, example_ja, example_en, tags, notes |
| data/raw/csv/grammar-n3.csv | CSV | 20 | pattern, level, meaning, formation, example_ja, example_en, tags, notes |
| data/raw/csv/grammar-n4.csv | CSV | 20 | pattern, level, meaning, formation, example_ja, example_en, tags, notes |
| data/raw/csv/grammar-n5.csv | CSV | 20 | pattern, level, meaning, formation, example_ja, example_en, tags, notes |
| data/raw/csv/kanji-n1.csv | CSV | 1232 | character, level, strokes, grade, freq, onyomi, kunyomi, meanings |
| data/raw/csv/kanji-n2.csv | CSV | 367 | character, level, strokes, grade, freq, onyomi, kunyomi, meanings |
| data/raw/csv/kanji-n3.csv | CSV | 367 | character, level, strokes, grade, freq, onyomi, kunyomi, meanings |
| data/raw/csv/kanji-n4.csv | CSV | 166 | character, level, strokes, grade, freq, onyomi, kunyomi, meanings |
| data/raw/csv/kanji-n5.csv | CSV | 79 | character, level, strokes, grade, freq, onyomi, kunyomi, meanings |
| data/raw/csv/vocab-n1.csv | CSV | 3463 | word, reading, meanings, level, example_ja, example_en |
| data/raw/csv/vocab-n2.csv | CSV | 1793 | word, reading, meanings, level, example_ja, example_en |
| data/raw/csv/vocab-n3.csv | CSV | 1784 | word, reading, meanings, level, example_ja, example_en |
| data/raw/csv/vocab-n4.csv | CSV | 632 | word, reading, meanings, level, example_ja, example_en |
| data/raw/csv/vocab-n5.csv | CSV | 662 | word, reading, meanings, level, example_ja, example_en |
| data/raw/json/grammar/n1.json | JSON | 20 | examples, formation, level, meaning, pattern, tags |
| data/raw/json/grammar/n2.json | JSON | 20 | examples, formation, level, meaning, pattern, tags |
| data/raw/json/grammar/n3.json | JSON | 20 | examples, formation, level, meaning, pattern, tags |
| data/raw/json/grammar/n4.json | JSON | 20 | examples, formation, level, meaning, pattern, tags |
| data/raw/json/grammar/n5.json | JSON | 20 | examples, formation, level, meaning, pattern, tags |
| data/raw/json/kanji/n1.json | JSON | 1232 | character, freq, grade, kunyomi, level, meanings, onyomi, strokes |
| data/raw/json/kanji/n2.json | JSON | 367 | character, freq, grade, kunyomi, level, meanings, onyomi, strokes |
| data/raw/json/kanji/n3.json | JSON | 367 | character, freq, grade, kunyomi, level, meanings, onyomi, strokes |
| data/raw/json/kanji/n4.json | JSON | 166 | character, freq, grade, kunyomi, level, meanings, onyomi, strokes |
| data/raw/json/kanji/n5.json | JSON | 79 | character, freq, grade, kunyomi, level, meanings, onyomi, strokes |
| data/raw/json/vocab/n1.json | JSON | 3463 | examples, level, meanings, reading, word |
| data/raw/json/vocab/n2.json | JSON | 1793 | examples, level, meanings, reading, word |
| data/raw/json/vocab/n3.json | JSON | 1784 | examples, level, meanings, reading, word |
| data/raw/json/vocab/n4.json | JSON | 632 | examples, level, meanings, reading, word |
| data/raw/json/vocab/n5.json | JSON | 662 | examples, level, meanings, reading, word |
| data/raw/openjlpt.sqlite :: vocab | SQLite | 8334 | id, word, reading, meanings, level, examples |
| data/raw/openjlpt.sqlite :: sqlite_sequence | SQLite | 3 | name, seq |
| data/raw/openjlpt.sqlite :: kanji | SQLite | 2211 | id, character, level, strokes, grade, freq, onyomi, kunyomi, meanings |
| data/raw/openjlpt.sqlite :: grammar | SQLite | 100 | id, pattern, level, meaning, formation, examples, tags, notes |

## 정본(canonical) 결정

* `data/raw/openjlpt.sqlite` 를 정본으로 사용합니다.
* 근거: sqlite·csv·json 세 소스의 행수와 내용이 동일(vocab 8,334 / kanji 2,211 / grammar 100)하며, sqlite는 단일 파일·타입 정보·id를 갖고 있어 변환 기준으로 가장 안정적입니다. csv는 예문이 1개만 들어 있어 정보량이 적습니다.
* 원본에 없는 한국어 뜻·품사·주제·예문 번역은 `data/enriched/` (LLM 보강 결과)에서 결합합니다.
