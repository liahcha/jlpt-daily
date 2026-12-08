# JLPT 데일리 — 서버리스 JLPT 학습 웹앱

N1~N5 전 레벨. **데일리 13문항(어휘 10 + 문법 3, 8유형 고정)** + **복습 세션(10·15·25문항, SRS 만기·오답 70% + 신규 30%, 틀린 문제는 세션 끝 재시도 큐)**.
오답 자동 북마크·암기 완료·SM-2 간소화 SRS·오답 보기별 설명·레벨별 후리가나 정책·일본어 음성(TTS, 버튼으로만 재생).
DB·서버 없이 정적 파일만으로 동작(GitHub Pages 서브경로 OK, `index.html` 더블클릭 OK). 학습 기록은 브라우저 localStorage(`jlptd:v2:`)에만 저장됩니다.

## 바로 실행

| 방법 | 명령 | 비고 |
| --- | --- | --- |
| 파일로 열기 | `index.html` 더블클릭 | 오프라인 동작. PWA/오프라인 캐시는 http 에서만 |
| 로컬 서버 | `python serve.py` → http://localhost:8000 | `/__preview` : 모바일+PC 동시 미리보기, zip 다운로드, 재빌드 |
| 데이터 재빌드 | `python tools/build.py` | `data/raw` + `data/enriched` → `data/index.*`, `data/n1..n5/*` 샤드, `docs_dev/*.md` |
| 데이터 검증(커밋 전 필수) | `node tools/validate.mjs` | 실패 1건이라도 있으면 exit 1 (Actions 가 배포 차단) |
| 테스트 | `node tools/test_engine.js` / `node tools/test_ui_smoke.js N3` | 엔진 14개 / 전 화면 스모크(레벨 인자) |
| 아이콘 | `python tools/make_icons.py` | PWA PNG 192/512/maskable (표준 라이브러리만) |
| zip 만들기 | `python tools/package_zip.py` | `dist/jlpt-daily.zip` (data 폴더 포함, `--out` 으로 위치 지정) |

Python 3.9+ 표준 라이브러리만 사용(추가 설치 없음). 외부 CDN 없음.

## 폴더 구조

```
jlpt-daily/
├─ index.html, 404.html, manifest.webmanifest, sw.js, .nojekyll   앱 셸(정적 배포 루트)
├─ assets/css/main.css        디자인 토큰 + 모바일 탭바 / 태블릿 / PC 사이드바+2열
├─ assets/js/engine.js        출제 엔진·SRS·복습 세션·재시도 큐·저장소 (DOM 비의존)
├─ assets/js/main.js, tts.js  화면(홈/학습/복습/통계/설정/범위/결과), 샤드 로더, 일본어 음성
├─ assets/icon.svg, assets/icons/*.png
├─ config/question_types.json  유형·레벨별 구성·가중치·SRS·복습 세션 규칙
├─ config/app.json             앱 이름·버전·오류 신고용 GitHub 저장소(report_repo)
├─ data/
│  ├─ index.json / index.js   샤드 매니페스트(파일·건수·해시) — 앱 시작 시 이것만 로드
│  ├─ n1..n5/                 vocab.pK / grammar / q.<유형>.pK 샤드(각 450KB 이하, .json 정본 + .js 래퍼)
│  ├─ raw/                    원본(openjlpt.sqlite = 정본) — 수정하지 않음, 런타임 미사용
│  └─ enriched/               LLM 보강·문항·검수 원본(legacy) — 런타임 미사용
├─ tools/        build.py, validate.mjs, test_engine.js, test_ui_smoke.js, make_icons.py, package_zip.py, llm_enrich.py
├─ docs_dev/     DATA_INVENTORY / DATA_ISSUES / REVIEW_LOG / REFERENCES / SAMPLE_REVIEW(레벨별 30문항 수동 재검 시트)
├─ .github/workflows/pages.yml   검증 → GitHub Pages 배포
└─ serve.py, app.yaml   미리보기 서버 (로컬 / Databricks App 공용, Pages 에서는 무시됨)
```

## 기획서 대비 결정 사항

1. **한국어 뜻**: 전 어휘 8,334건·문법 100건에 LLM으로 한국어 뜻/품사/주제/예문 번역을 붙였고, 부자연스러운 예문(1,347건)은 제외했습니다.
2. **학습 범위 기준(교재 단원 대신)**: 주제별(17) / 품사별 / Unit(레벨 내 가나순 50단어), 문법은 5문형 Unit.
3. **V3~V5·G1~G3 문항**: LLM이 자체 작성 → 강사·네이티브·출제위원 3역할 LLM 검수에서 하나라도 ng면 탈락(탈락률 약 40~80%).
4. **V1·V2 문항**: 사전 데이터 기반 규칙 생성 — 읽기 변형(장음·촉음·탁음·요음), 같은 음독의 다른 한자(실제 단어와 같아지면 제외).
5. **레벨 중복 단어(243개)**: `levels` 에 모두 표기, 문제는 상위 레벨(N1 쪽)에서만 출제.
6. **레벨별 유형**: 공식 구성에 없는 유형(N1 표기, N5 용법)은 출제하지 않고 그 2문항을 문맥규정으로 배정(항상 13문항).
7. **가나만으로 된 단어 / 읽기 복수 단어**: reading=표기, V1·V2 출제 제외.
8. **데이터 구조**: 레벨·종류별 샤드(JSON 정본 + file:// 호환 JS 래퍼). 학습 상태는 localStorage(`jlptd:v2:`, v1 기록 자동 이관) + JSON 내보내기/가져오기.
9. **v2 모듈 방식**: ES 모듈 + fetch 대신 일반 `<script>` 유지(더블클릭 실행 호환). 대신 샤드 로더에 재시도 2회·타임아웃 15초·오류 카드·전역 오류 처리기.
10. **세션 구성**: 데일리는 v1 규칙(13문항·8유형) 유지, v2 규칙(10/15/25, 신규:복습 3:7, 재시도 큐, 6문항마다 격려)은 **복습 세션**으로 추가.
11. **검수 필드**: 규칙 생성 문항(한자 읽기·표기)은 `review.*="auto"` 를 통과로 인정, LLM 문항은 3역할 모두 `ok` 인 것만 남김.

## 복습 세션 규칙

* 구성: 만기(SRS due) → 오답·북마크 → 학습 중 순으로 복습 70%, 범위 안 신규 30%(10칸 중 3·6·9번째).
* 항목마다 약점 유형을 가중(×1.4), 직전과 같은 유형은 감점 → 같은 단어의 의미/표기 문항이 연달아 나오지 않음.
* 오답 → 세션 끝에 같은 항목의 다른 문항으로 재시도. 재시도에서 2회 연속 정답이면 종료(항목당 최대 4회, 세션은 계획의 2배 이내).
* SRS: SM-2 간소화. 등급은 자동 판정(오답 0 / 20초 초과 또는 읽기 본 정답 1 / 보통 2 / 6초 이내 정답 3). 오답은 10분 뒤 다시 만기.

## GitHub Pages 배포

1. GitHub 에 빈 저장소(Public)를 만들고 이 폴더를 push (`git init -b main && git add . && git commit -m "v2" && git remote add origin https://github.com/<USERNAME>/jlpt-daily.git && git push -u origin main`).
2. Settings → Pages → Source: **GitHub Actions**. `.github/workflows/pages.yml` 이 `validate.mjs` → 테스트 → 배포 순으로 실행(검증 실패 시 배포 차단). `data/raw`, `data/enriched`, `docs_dev` 는 사이트에서 제외됩니다.
3. 주소: `https://<USERNAME>.github.io/jlpt-daily/` — iPhone(Safari 공유 → 홈 화면에 추가), Android(Chrome ⋮ → 앱 설치), PC(주소창 설치 아이콘).
4. 문항별 ‘오류 신고’를 GitHub Issue 로 연결하려면 `config/app.json` 의 `report_repo` 에 `<USERNAME>/jlpt-daily` 를 넣고 `python tools/build.py` 를 다시 실행하세요.
5. 업데이트가 안 보이면: 데이터 버전이 바뀌면 Service Worker 캐시가 자동 교체됩니다(캐시 이름 = `jlptd-v2-<데이터 버전>`). 테스트는 시크릿 창 권장.

## 수동 회귀 시나리오(배포 전 5분)

1. 신규: 레벨 → 목표 → 시작(3탭) → 13문항 완주 → 결과
2. 오답 → 보기별 설명·해설 확인 → 복습 세션에서 끝에 재시도 등장
3. 세션 중 탭 종료 → 재진입 → “이어서 하기”
4. 복습 탭에서 북마크 추가/해제 → 통계 반영
5. 설정 → 내보내기 → 초기화 → 가져오기 → 기록 복원

## 알려진 한계

* 모든 문항은 **사람 검수 전** 상태입니다(LLM 3역할 검수만 통과). 실제 강사·네이티브 검수 결과는 문항의 `review` 에 덮어쓰면 됩니다.
* V3~V5 LLM 문항은 레벨당 최대 400단어(주제 층화 표본)에만 있습니다. 좁은 범위를 고르면 인접 유형(대체) 또는 범위 밖(범위 외)에서 보충됩니다.
* 문법은 원본이 레벨당 20문형뿐입니다.
* 문장 단위 후리가나 대신 ‘문장 전체 읽기’ 줄을 가리기/보이기 합니다(단어는 ruby).
* 예문 원출처(Tatoeba 추정) 라이선스는 배포 전 확인이 필요합니다.

* 지금까지의 화면 검증은 최소 DOM 스텁(node) 기반입니다. Lighthouse 점수·실기기(iOS Safari 음성 등)·오프라인 동작은 배포 후 직접 확인이 필요합니다.
* `validate.mjs` 경고: 레벨 역전 한자(원본 한자 레벨표 기준), 정답 길이 편차, 오답 설명 누락(해설에 해당 보기 언급이 없는 문항)은 실패가 아닌 경고로 남겨 두었습니다.
