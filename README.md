# 유닉스 타임스탬프 변환기 (`timestamp-converter`)

유닉스 타임스탬프(epoch)를 **초(10자리) · 밀리초(13자리) · JWT exp** 단위로 읽어 UTC ISO 8601, KST ISO 8601, 한국어 읽기 형식, 기준 시각 대비 상대 시간으로 바꾸고, 날짜·시간(KST/UTC 기준)을 다시 타임스탬프로 되돌리는 100% 브라우저 로컬 처리 웹 도구입니다.
서버·백엔드·외부 라이브러리·CDN·분석 도구가 없습니다.

- 라이브: https://k5w97d6dgb-dot.github.io/timestamp-converter/
- 저장소: https://github.com/k5w97d6dgb-dot/timestamp-converter
- 제작: 디지털 꿀팁 연구소 (Digital Tips Lab)

## 기능

- **실시간 현재 유닉스 타임스탬프**
  - 초(10자리) · 밀리초(13자리) 동시 표시(0.1초마다 갱신), 각각 복사 버튼
  - **일시정지 / 재개**: 기준 시각을 고정하면 실시간 갱신·상대 시간·JWT 만료 판정이 멈춤
- **타임스탬프 → 날짜**
  - 단위 **자동 판별**(10자리 이하 = 초, 13자리 = 밀리초) · **수동 전환**(초 / 밀리초) · **JWT exp 전용**(10자리 초만 허용, 13자리 밀리초는 오류)
  - 엄격한 유효 범위: 초 `0 – 9999999999`, 밀리초 `0 – 9999999999999` (UTC `1970-01-01T00:00:00.000Z – 2286-11-20T17:46:39.999Z`)
  - 오류 안내(`role="alert"`): 11–12자리 모호, 14자리 이상, 음수, 소수, 비숫자, 범위 밖, JWT exp에 13자리 밀리초 — 결과를 억지로 만들지 않음
  - 출력: **UTC ISO 8601**(`Z`), **KST ISO 8601**(`+09:00`), **한국어 형식**, **상대 시간**("N일 전/후", 기준 시각 대비), 밀리초 3자리까지(`.000` – `.999`)
  - 참고 칩: `2147483647`초(2038년 문제 32비트 signed int 상한) 경계·초과 안내, JWT exp 만료/유효 안내
  - 예시 프리셋 6종: JWT exp 예시(`1798580000`) · 1970년 시작(`0`) · 2038년 경계(`2147483647`) · 초 상한(`9999999999`) · 밀리초 예시(`1798580000000`) · 밀리초 상한(`9999999999999`)
- **날짜 → 타임스탬프**
  - 기준 시간대 **KST (UTC+9)** / **UTC** 선택, 날짜·시간(`datetime-local`, 초 단위) + 선택적 밀리초(0–999)
  - 초(10자리) · 밀리초(13자리) · UTC ISO 8601 · KST ISO 8601 동시 출력 + 행별 복사
  - **지금 날짜·시간 넣기** · 초기화
  - 윤초 미지원 안내(POSIX 유닉스 시간 기준 하루 86,400초, 60초 입력은 오류)
- **복사 · TXT 저장**: 결과 행마다 복사 버튼, 카드마다 TXT 리포트 저장
- 라이트/다크 자동(`prefers-color-scheme`) + 수동 전환, 반응형(390px 가로 넘침 0), 키보드 접근
- 모든 시간 계산은 UTC 에포크 밀리초 산술과 KST 고정 오프셋(+9시간)만 사용해 브라우저 시간대와 무관

## 고정 테스트 벡터

| 입력 | 단위 | UTC ISO 8601 | KST ISO 8601 |
| --- | --- | --- | --- |
| `0` | 초 | `1970-01-01T00:00:00.000Z` | `1970-01-01T09:00:00.000+09:00` |
| `1798580000` | 초 | `2026-12-29T21:33:20.000Z` | `2026-12-30T06:33:20.000+09:00` |
| `9999999999` | 초 상한 | `2286-11-20T17:46:39.000Z` | `2286-11-21T02:46:39.000+09:00` |
| `9999999999999` | 밀리초 상한 | `2286-11-20T17:46:39.999Z` | `2286-11-21T02:46:39.999+09:00` |
| `2147483647` | 초(2038 경계) | `2038-01-19T03:14:07.000Z` | `2038-01-19T12:14:07.000+09:00` |

- `10000000000`(11자리): 자동 판별 모드는 `AMBIGUOUS`(모호 오류), 수동 초 모드는 `OUT_OF_RANGE`, 수동 밀리초 모드는 유효(`1970-04-26T17:46:40.000Z`)
- `10000000000000`(14자리): 자동·초·밀리초 모두 `OUT_OF_RANGE`, JWT exp 모드는 `JWT_SECONDS_ONLY`
- JWT exp 전용 모드: `1798580000` 통과, `1798580000000`(13자리) · 11–12자리 모두 `JWT_SECONDS_ONLY`

## 자릿수별 자동 판별 규칙

| 입력 자릿수 | 자동 판별 | 수동 초 (s) | 수동 밀리초 (ms) | JWT exp 전용 |
| --- | --- | --- | --- | --- |
| 1 – 10자리 | 초 | 초 (0 – 9999999999) | 밀리초 | 초로 허용 |
| 11 – 12자리 | `AMBIGUOUS` 오류 | `OUT_OF_RANGE` | 밀리초 (1970-04-26 – 2001-09-09) | `JWT_SECONDS_ONLY` |
| 13자리 | 밀리초 | `OUT_OF_RANGE` | 밀리초 (최대 9999999999999) | `JWT_SECONDS_ONLY` (13자리 거부) |
| 14자리 이상 | `OUT_OF_RANGE` | `OUT_OF_RANGE` | `OUT_OF_RANGE` | `JWT_SECONDS_ONLY` |

## 오류 코드

| 코드 | 뜻 | 함께 주는 정보 |
| --- | --- | --- |
| `EMPTY` | 타임스탬프가 비어 있음(화면에서는 오류 상자 대신 안내 문구) | message·hint |
| `NEGATIVE` | 음수 타임스탬프 | message·hint |
| `DECIMAL` | 소수점이 들어간 값 | message·hint |
| `NON_NUMERIC` | 숫자가 아닌 문자(쉼표·공백·단위 글자 등) | 첫 위반 글자와 위치·hint |
| `AMBIGUOUS` | 자동 판별 모드의 11–12자리 | 자릿수·범위 안내·hint |
| `OUT_OF_RANGE` | 14자리 이상, 초·밀리초 상한 초과 | 상한값·hint |
| `JWT_SECONDS_ONLY` | JWT exp 모드에 11자리 이상(13자리 밀리초 포함) | 1000으로 나눈 예시·hint |
| `DATE_EMPTY` | 날짜·시간이 비어 있음 | — |
| `DATE_FORMAT` | `YYYY-MM-DDTHH:MM:SS` 형식이 아님 | 형식 예시·hint |
| `LEAP_SECOND` | 초가 60(윤초) | POSIX 86,400초·hint |
| `DATE_INVALID` | 달력에 없는 날짜·시간(2월 30일, 24시 등) | 윤년 규칙·hint |
| `MS_INVALID` | 밀리초가 0–999 정수가 아님 | hint |
| `DATE_OUT_OF_RANGE` | 1970년 이전 또는 2286년 이후/상한 초과 | 경계값·hint |

참고 칩 코드: `UNIT_AUTO`, `UNIT_SEC`, `UNIT_MS`, `UNIT_JWT`, `INT32_EDGE`, `POST_2038`, `JWT_EXPIRED`, `JWT_VALID`.
참고 칩은 오류가 아니라 안내이며, 빨간 오류 상자(`role="alert"`)와 별도의 목록(`role="status"`)에 표시합니다.

## 보안·개인정보

- 모든 계산은 `Date` 산술과 문자열 처리만으로 브라우저 메모리에서 처리합니다.
- 서버 전송·`fetch`·CDN·iframe·분석 도구·쿠키·브라우저 저장소 0건. 페이지를 새로 고치면 입력과 결과가 사라집니다.
- 화면 표시는 `document.createElement` + `textContent` + 입력창 `.value`만 사용합니다. HTML 마크업 문자열을 DOM에 주입하는 API를 쓰지 않습니다.
- 저장소·페이지·커밋 어디에도 개인 식별 정보를 넣지 않았습니다. 브랜드는 `디지털 꿀팁 연구소 (Digital Tips Lab)`입니다.

## 파일 구성

| 파일 | 역할 |
| --- | --- |
| `index.html` | 화면·SEO 메타·JSON-LD(WebApplication 1블록)·본문(표 4개·FAQ 16문)·형제 도구 카드 15개 |
| `style.css` | 라이트/다크 테마·반응형 레이아웃 |
| `calc.js` | 순수 변환 로직 `TimestampCore` (DOM 의존 0, Node `require` 가능) |
| `app.js` | DOM 연결·실시간 시계·이벤트·복사·TXT 저장 |
| `og-image.png` | 1200×630 공유 이미지 |
| `robots.txt` · `sitemap.xml` | 검색 엔진용 |
| `tools/make_og.py` | OG 이미지 생성 스크립트 (PIL) |
| `tools/measure_body.py` | 본문 글자 수 실측 |
| `tests/timestamp-converter.test.mjs` | `node --test` 단위 테스트 |
| `tests/dom-smoke.mjs` | 가짜 DOM 스모크 테스트 |
| `tests/static_check.py` | 정적 검사 (개인정보·`HTML 엔티티`·FAQPage·외부 의존성·링크·id·본문 분량) |
| `tests/visual_check.py` | Playwright Chromium 실브라우저 점검·스크린샷 |

## 검증 명령

```bash
cd projects/timestamp-converter
node --test tests/timestamp-converter.test.mjs
node tests/dom-smoke.mjs
python3 tests/static_check.py
python3 tests/visual_check.py
```

Node 22 기준이며 외부 패키지가 필요 없습니다.
