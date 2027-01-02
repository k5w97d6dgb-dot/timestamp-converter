/* 유닉스 타임스탬프 변환기 — 순수 변환 로직 (DOM 의존 0).
   브라우저에서는 <script src="calc.js"> 로 먼저 불러 `TimestampCore` 전역을 만들고,
   Node 에서는 require('./calc.js') 로 그대로 테스트한다(외부 의존성 없음).

   100% 브라우저 로컬 처리. 서버 전송·외부 라이브러리·쿠키·브라우저 저장소 없음.

   - 타임스탬프 → 날짜: 단위 자동 판별(10자리 이하 = 초, 13자리 = 밀리초) ·
     수동 전환(초 / 밀리초) · JWT exp 전용 모드(10자리 초만 허용, 13자리 ms 오류).
   - 엄격한 유효 범위: 초 0 ~ 9999999999 / 밀리초 0 ~ 9999999999999
     (1970-01-01T00:00:00.000Z ~ 2286-11-20T17:46:39.999Z UTC).
   - 선행 0 정규화: "0001798580000" → "1798580000"(10자리 초), "0000" → "0".
     자릿수(digits)는 앞자리 0을 지운 뒤의 값으로 센다.
   - 오류 안내: 11~12자리 모호(밀리초로 해석했을 때의 UTC/KST 날짜 표시), 14자리 이상,
     음수, 소수, 비숫자, 범위 밖, JWT exp에 13자리(ms) — 결과를 억지로 만들지 않고
     오류 객체를 돌려준다.
   - 출력: UTC ISO 8601(Z) · KST ISO 8601(+09:00) · 한국어 읽기 형식 ·
     기준 시각 대비 상대 시간("N일 전/후"), 모두 밀리초 3자리 포함.
   - 참고 칩: 2,147,483,647초(2038년 문제 32비트 signed int 상한) 경계·초과 안내,
     JWT exp 만료 여부(기준 시각 대비).
   - 날짜 → 타임스탬프: KST / UTC 기준 선택, 초(10자리) · 밀리초(13자리) ·
     UTC ISO · KST ISO 동시 출력. 윤초(60초) 미지원(POSIX 유닉스 시간, 하루 86,400초).
   - 모든 시간 계산은 UTC 에포크 밀리초 산술과 KST 고정 오프셋(+9시간)으로만 하며,
     브라우저·런타임의 로컬 시간대에 의존하지 않는다. */
var TimestampCore = (function () {
  'use strict';

  var SEC_MAX = 9999999999;      /* 10자리 초 상한: 2286-11-20T17:46:39Z */
  var MS_MAX = 9999999999999;    /* 13자리 밀리초 상한: 2286-11-20T17:46:39.999Z */
  var INT32_MAX = 2147483647;    /* 32비트 부호 있는 정수 상한: 2038-01-19T03:14:07Z */
  var KST_OFFSET_MS = 9 * 60 * 60 * 1000; /* 한국 표준시 UTC+9 (일광 절약 시간 없음) */
  var SEC_PER_DAY = 86400;       /* POSIX 유닉스 시간: 하루 86,400초(윤초 미지원) */
  var MS_PER_DAY = SEC_PER_DAY * 1000;
  var DAYS_PER_YEAR = 365.2425;
  var DAYS_PER_MONTH = 30.436875;

  var WEEKDAYS = ['일요일', '월요일', '화요일', '수요일', '목요일', '금요일', '토요일'];

  /* ── 공통 도우미 ───────────────────────────────────────────────── */

  function pad2(n) { return (n < 10 ? '0' : '') + n; }

  function pad3(n) {
    if (n < 10) return '00' + n;
    if (n < 100) return '0' + n;
    return String(n);
  }

  function pad4(n) {
    var s = String(n);
    while (s.length < 4) s = '0' + s;
    return s;
  }

  function fmtNumber(n) {
    var s = String(n);
    return s.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  }

  function makeError(code, title, message, hint, extra) {
    var err = { code: code, title: title, message: message, hint: hint || '' };
    if (extra) {
      for (var k in extra) {
        if (Object.prototype.hasOwnProperty.call(extra, k)) err[k] = extra[k];
      }
    }
    return { ok: false, error: err };
  }

  function normalizeMode(mode) {
    return (mode === 'sec' || mode === 'ms' || mode === 'jwt') ? mode : 'auto';
  }

  function modeLabel(mode) {
    if (mode === 'sec') return '초 (s) 수동';
    if (mode === 'ms') return '밀리초 (ms) 수동';
    if (mode === 'jwt') return 'JWT exp 전용 (10자리 초)';
    return '자동 판별';
  }

  function basisName(basis) {
    return basis === 'UTC' ? 'UTC (UTC+0)' : 'KST (UTC+9)';
  }

  /* ── 표시 형식 ─────────────────────────────────────────────────── */

  /* UTC ISO 8601 — 밀리초 3자리 + Z (예: 1970-01-01T00:00:00.000Z) */
  function formatUTC(epochMs) {
    var d = new Date(epochMs);
    return pad4(d.getUTCFullYear()) + '-' + pad2(d.getUTCMonth() + 1) + '-' + pad2(d.getUTCDate()) +
      'T' + pad2(d.getUTCHours()) + ':' + pad2(d.getUTCMinutes()) + ':' + pad2(d.getUTCSeconds()) +
      '.' + pad3(d.getUTCMilliseconds()) + 'Z';
  }

  /* KST ISO 8601 — epochMs 에 +9시간을 더한 뒤 UTC 성분을 읽어 +09:00 을 붙인다 */
  function formatKST(epochMs) {
    var d = new Date(epochMs + KST_OFFSET_MS);
    return pad4(d.getUTCFullYear()) + '-' + pad2(d.getUTCMonth() + 1) + '-' + pad2(d.getUTCDate()) +
      'T' + pad2(d.getUTCHours()) + ':' + pad2(d.getUTCMinutes()) + ':' + pad2(d.getUTCSeconds()) +
      '.' + pad3(d.getUTCMilliseconds()) + '+09:00';
  }

  /* 한국어 읽기 형식 — KST 기준, 밀리초 3자리 포함
     예: 2026년 12월 30일 수요일 오전 6시 33분 20.000초 */
  function formatKorean(epochMs) {
    var d = new Date(epochMs + KST_OFFSET_MS);
    var h24 = d.getUTCHours();
    var ampm = h24 < 12 ? '오전' : '오후';
    var h12 = h24 % 12;
    if (h12 === 0) h12 = 12;
    return d.getUTCFullYear() + '년 ' + (d.getUTCMonth() + 1) + '월 ' + d.getUTCDate() + '일 ' +
      WEEKDAYS[d.getUTCDay()] + ' ' + ampm + ' ' + h12 + '시 ' + pad2(d.getUTCMinutes()) + '분 ' +
      pad2(d.getUTCSeconds()) + '.' + pad3(d.getUTCMilliseconds()) + '초';
  }

  /* 기준 시각(refMs) 대비 상대 시간: "지금" · "30초 후" · "7시간 전" · "30일 후" · "2개월 전" · "56년 전" */
  function formatRelative(epochMs, refMs) {
    var diff = epochMs - refMs;
    var abs = Math.abs(diff);
    if (abs === 0) return '지금';
    var dir = diff > 0 ? '후' : '전';
    if (abs < 1000) return '1초 미만 ' + dir;
    var sec = Math.floor(abs / 1000);
    if (sec < 60) return sec + '초 ' + dir;
    var min = Math.floor(sec / 60);
    if (min < 60) return min + '분 ' + dir;
    var hr = Math.floor(min / 60);
    if (hr < 24) return hr + '시간 ' + dir;
    var days = Math.floor(hr / 24);
    if (days < 30) return days + '일 ' + dir;
    if (days < 365) {
      var months = Math.floor(days / DAYS_PER_MONTH);
      if (months < 1) months = 1;
      return months + '개월 ' + dir;
    }
    var years = Math.floor(days / DAYS_PER_YEAR);
    if (years < 1) years = 1;
    return years + '년 ' + dir;
  }

  /* ── 2038년 문제 경계 칩 ───────────────────────────────────────── */

  function boundaryChips(epochMs) {
    var chips = [];
    var secPart = Math.floor(epochMs / 1000);
    if (secPart === INT32_MAX) {
      chips.push({
        code: 'INT32_EDGE', tone: 'info',
        text: '2038년 문제 경계값(2,147,483,647초 = 2038-01-19T03:14:07Z)입니다. 1초 뒤(2147483648)부터 32비트 부호 있는 정수 범위를 넘습니다.'
      });
    } else if (secPart > INT32_MAX) {
      chips.push({
        code: 'POST_2038', tone: 'warn',
        text: '2038년 문제 경계(2,147,483,647초 · 2038-01-19T03:14:07Z)를 넘는 시각입니다 — 32비트 부호 있는 정수로는 이 값을 다룰 수 없습니다.'
      });
    }
    return chips;
  }

  /* ── 타임스탬프 입력 파싱 ───────────────────────────────────────── */

  /* 반환: 성공 { ok:true, mode, unit:'sec'|'ms', isJwt, digits, epochMs }
           실패 { ok:false, error:{ code, title, message, hint } } */
  function parseTimestamp(raw, mode) {
    mode = normalizeMode(mode);
    var text = raw == null ? '' : String(raw);
    var trimmed = text.trim();

    if (trimmed === '') {
      return makeError('EMPTY', '타임스탬프가 비어 있습니다',
        '변환할 유닉스 타임스탬프를 입력하세요.',
        '예: 1798580000 (초) · 1798580000000 (밀리초)');
    }

    if (trimmed.charAt(0) === '-') {
      return makeError('NEGATIVE', '음수 타임스탬프 — 지원 범위 밖',
        '음수 값(' + trimmed + ')은 유닉스 시간 시작(1970-01-01T00:00:00Z = 0)보다 이전이라 이 도구가 지원하는 범위(0 이상) 밖입니다.',
        '0 이상의 정수로 입력하세요. 이 도구는 1970-01-01T00:00:00Z ~ 2286-11-20T17:46:39.999Z 범위만 변환합니다.');
    }

    /* 글자 종류 검사: 숫자와 '.' 외의 문자가 있으면 비숫자 오류, '.'만 있으면 소수 오류 */
    var badIdx = -1;
    var dotIdx = -1;
    for (var i = 0; i < trimmed.length; i++) {
      var ch = trimmed.charAt(i);
      if (ch === '.') {
        if (dotIdx === -1) dotIdx = i;
      } else if (ch < '0' || ch > '9') {
        badIdx = i;
        break;
      }
    }
    if (badIdx !== -1) {
      var badCh = trimmed.charAt(badIdx);
      return makeError('NON_NUMERIC', '숫자가 아닌 문자 — 타임스탬프는 숫자만',
        '숫자가 아닌 문자 "' + badCh + '"가 ' + (badIdx + 1) + '번째 글자에 있습니다. 0–9 숫자만 입력하세요.',
        '천 단위 쉼표(,), 공백, 단위 글자(s · ms)를 빼고 숫자만 붙여넣으세요.');
    }
    if (dotIdx !== -1) {
      return makeError('DECIMAL', '소수 타임스탬프 — 정수만 지원합니다',
        '소수점이 들어 있습니다(' + trimmed + '). 유닉스 타임스탬프는 초 또는 밀리초 단위의 정수로 입력하세요.',
        '밀리초가 필요하면 소수가 아니라 13자리 정수(예: 1798580000000)로 입력하세요.');
    }

    /* 선행 0 정규화: 자릿수(digits)를 세기 전에 앞자리 0을 지운다.
       "0001798580000" → "1798580000"(10자리 초), "0000" → "0"(1자리).
       정규화 전에 자릿수를 세면 13자리 밀리초로 잘못 판별되므로 순서를 지킨다. */
    var normalized = trimmed.replace(/^0+(?=\d)/, '');
    var leadingZeros = trimmed.length - normalized.length;
    var leadNote = leadingZeros > 0
      ? '앞자리 0 ' + leadingZeros + '개를 떼어 낸 ' + normalized + '(' + normalized.length + '자리) 기준입니다. '
      : '';
    var digits = normalized.length;
    var unit = null; /* 'sec' | 'ms' | 'jwt' */

    if (mode === 'auto') {
      if (digits <= 10) {
        unit = 'sec';
      } else if (digits <= 12) {
        /* 11~12자리: 자동 판별하지 않고 오류로 안내하되, 밀리초로 해석했을 때의 계산 날짜(UTC/KST)를 함께 보여 준다. */
        var ambMs = Number(normalized);
        var ambUtc = formatUTC(ambMs);
        var ambKst = formatKST(ambMs);
        return makeError('AMBIGUOUS', '자릿수가 모호합니다 — 11~12자리',
          leadNote + '입력한 ' + digits + '자리 숫자는 자동으로 초(10자리)인지 밀리초(13자리)인지 판별할 수 없습니다. 결과를 억지로 만들지 않았습니다. 11~12자리 값은 초 상한(9999999999)을 넘기 때문에 초로는 범위 밖이고, 이 값을 밀리초로 해석하면 UTC ' + ambUtc + ' / KST ' + ambKst + '입니다.',
          '아래 단위에서 「초 (s)」 또는 「밀리초 (ms)」를 직접 선택하세요. 「밀리초 (ms)」를 고르면 UTC ' + ambUtc + ' 시각으로 변환됩니다. 11~12자리 값은 대부분 밀리초입니다.',
          { normalized: normalized, leadingZeros: leadingZeros, digits: digits, msUtcISO: ambUtc, msKstISO: ambKst });
      } else if (digits === 13) {
        unit = 'ms';
      } else {
        return makeError('OUT_OF_RANGE', '지원 범위 밖 — 14자리 이상',
          leadNote + '입력한 값은 ' + digits + '자리로 상한(13자리)을 넘습니다. 초는 최대 10자리(9999999999), 밀리초는 최대 13자리(9999999999999)까지 지원합니다. 지원 범위는 1970-01-01T00:00:00.000Z ~ 2286-11-20T17:46:39.999Z UTC입니다.',
          '자릿수를 확인하고 단위(초 / 밀리초)를 직접 선택해 보세요.',
          { normalized: normalized, leadingZeros: leadingZeros, digits: digits });
      }
    } else if (mode === 'sec') {
      if (digits > 10) {
        return makeError('OUT_OF_RANGE', '지원 범위 밖 — 초 상한 초과',
          leadNote + '초 단위 상한은 9999999999(2286-11-20T17:46:39Z)입니다. 입력한 값은 ' + digits + '자리로 상한을 넘었습니다.',
          '범위 안의 값으로 다시 입력하거나, 밀리초(ms) 단위라면 단위를 「밀리초 (ms)」로 바꾸세요.',
          { normalized: normalized, leadingZeros: leadingZeros, digits: digits });
      }
      unit = 'sec';
    } else if (mode === 'ms') {
      if (digits > 13) {
        return makeError('OUT_OF_RANGE', '지원 범위 밖 — 밀리초 상한 초과',
          leadNote + '밀리초 단위 상한은 9999999999999(2286-11-20T17:46:39.999Z)입니다. 입력한 값은 ' + digits + '자리로 상한을 넘었습니다.',
          '범위 안의 값으로 다시 입력하거나, 초 단위라면 단위를 「초 (s)」로 바꾸세요.',
          { normalized: normalized, leadingZeros: leadingZeros, digits: digits });
      }
      unit = 'ms';
    } else { /* jwt */
      if (digits > 10) {
        var why = digits === 13
          ? '13자리 밀리초 값은 JWT exp에 넣을 수 없습니다. RFC 7519의 NumericDate는 1970-01-01T00:00:00Z부터 흐른 초(seconds) 단위입니다.'
          : '입력한 값은 ' + digits + '자리입니다. JWT exp에는 10자리 이하의 초 값(0 ~ 9999999999)만 넣을 수 있습니다.';
        return makeError('JWT_SECONDS_ONLY', 'JWT exp 오류 — 10자리 초만 허용합니다', leadNote + why,
          '13자리 밀리초 값을 초로 바꾸려면 1000으로 나눈 정수를 쓰세요. 예: 1798580000000 → 1798580000.',
          { normalized: normalized, leadingZeros: leadingZeros, digits: digits });
      }
      unit = 'jwt';
    }

    /* 15자리 이하만 Number 로 정확히 읽는다(15자리 초과는 위에서 이미 오류) */
    var value = Number(normalized);
    var epochMs;

    if (unit === 'sec' || unit === 'jwt') {
      if (value > SEC_MAX) {
        return makeError('OUT_OF_RANGE', '지원 범위 밖 — 초 상한 초과',
          '초 단위 상한은 9999999999(2286-11-20T17:46:39Z)입니다.',
          '범위 안의 값으로 다시 입력하세요.');
      }
      epochMs = value * 1000;
    } else {
      if (value > MS_MAX) {
        return makeError('OUT_OF_RANGE', '지원 범위 밖 — 밀리초 상한 초과',
          '밀리초 단위 상한은 9999999999999(2286-11-20T17:46:39.999Z)입니다.',
          '범위 안의 값으로 다시 입력하세요.');
      }
      epochMs = value;
    }

    return {
      ok: true,
      mode: mode,
      unit: unit === 'jwt' ? 'sec' : unit,
      isJwt: unit === 'jwt',
      digits: digits,
      normalized: normalized,
      leadingZeros: leadingZeros,
      inputDigits: trimmed.length,
      epochMs: epochMs
    };
  }

  /* ── 참고 칩(안내 문구) ────────────────────────────────────────── */

  function buildChips(res, refMs) {
    if (!res || !res.ok) return [];
    var chips = [];
    var mode = res.mode;

    if (mode === 'auto') {
      chips.push({
        code: 'UNIT_AUTO', tone: 'info',
        text: res.unit === 'sec'
          ? '자동 판별: ' + res.digits + '자리 → 초(sec) 단위로 해석했습니다.'
          : '자동 판별: ' + res.digits + '자리 → 밀리초(ms) 단위로 해석했습니다.'
      });
    } else if (mode === 'sec') {
      chips.push({ code: 'UNIT_SEC', tone: 'info', text: '수동 선택: 초(sec) 단위로 해석했습니다.' });
    } else if (mode === 'ms') {
      chips.push({ code: 'UNIT_MS', tone: 'info', text: '수동 선택: 밀리초(ms) 단위로 해석했습니다.' });
    } else if (mode === 'jwt') {
      chips.push({ code: 'UNIT_JWT', tone: 'info', text: 'JWT exp 전용 모드: 10자리 초(sec)만 허용했습니다.' });
    }

    if (res.leadingZeros > 0) {
      chips.push({
        code: 'LEADING_ZEROS', tone: 'info',
        text: '입력 ' + res.input + '의 앞자리 0 ' + res.leadingZeros + '개를 떼어 낸 ' + res.normalized + '(' + res.digits + '자리)을 기준으로 계산했습니다.'
      });
    }

    var b = boundaryChips(res.epochMs);
    for (var i = 0; i < b.length; i++) chips.push(b[i]);

    if (mode === 'jwt') {
      var rel = formatRelative(res.epochMs, refMs);
      if (res.epochMs <= refMs) {
        chips.push({
          code: 'JWT_EXPIRED', tone: 'warn',
          text: 'JWT exp가 기준 시각보다 이전입니다 — 이미 만료된 시각입니다 (' + rel + ').'
        });
      } else {
        chips.push({
          code: 'JWT_VALID', tone: 'info',
          text: 'JWT exp가 기준 시각보다 이후입니다 — 아직 만료되지 않았습니다 (' + rel + ').'
        });
      }
    }
    return chips;
  }

  /* ── 타임스탬프 → 날짜 ─────────────────────────────────────────── */

  function fromTimestamp(raw, options) {
    options = options || {};
    var mode = normalizeMode(options.mode);
    var refMs = (typeof options.nowMs === 'number' && isFinite(options.nowMs)) ? options.nowMs : Date.now();
    var parsed = parseTimestamp(raw, mode);
    if (!parsed.ok) return parsed;

    var epochMs = parsed.epochMs;
    var res = {
      ok: true,
      mode: mode,
      unit: parsed.unit,
      isJwt: parsed.isJwt,
      digits: parsed.digits,
      normalized: parsed.normalized,
      leadingZeros: parsed.leadingZeros,
      input: String(raw).trim(),
      epochMs: epochMs,
      secondsValue: Math.floor(epochMs / 1000),
      millisecondsValue: epochMs,
      utcISO: formatUTC(epochMs),
      kstISO: formatKST(epochMs),
      korean: formatKorean(epochMs),
      relative: formatRelative(epochMs, refMs),
      refMs: refMs
    };
    res.chips = buildChips(res, refMs);
    return res;
  }

  function describeResult(res) {
    if (!res || !res.ok) return '';
    var head;
    if (res.mode === 'auto') {
      head = '자동 판별: ' + res.digits + '자리 → ' + (res.unit === 'sec' ? '초(sec)' : '밀리초(ms)');
    } else if (res.mode === 'sec') {
      head = '수동 선택: 초(sec)';
    } else if (res.mode === 'ms') {
      head = '수동 선택: 밀리초(ms)';
    } else {
      head = 'JWT exp 전용: 10자리 초(sec)';
    }
    if (res.leadingZeros > 0) {
      return head + ' · 입력 ' + res.input + ' → ' + fmtNumber(res.normalized);
    }
    return head + ' · 입력 ' + fmtNumber(res.input);
  }

  /* ── 날짜 → 타임스탬프 ─────────────────────────────────────────── */

  /* epochMs 를 datetime-local 값(YYYY-MM-DDTHH:mm:ss)으로 — 지정한 기준(KST/UTC)의 벽시계 */
  function toDateTimeLocal(epochMs, basis) {
    var shift = basis === 'UTC' ? 0 : KST_OFFSET_MS;
    var d = new Date(epochMs + shift);
    return pad4(d.getUTCFullYear()) + '-' + pad2(d.getUTCMonth() + 1) + '-' + pad2(d.getUTCDate()) +
      'T' + pad2(d.getUTCHours()) + ':' + pad2(d.getUTCMinutes()) + ':' + pad2(d.getUTCSeconds());
  }

  /* dateStr: "YYYY-MM-DDTHH:MM", "YYYY-MM-DDTHH:MM:SS", "YYYY-MM-DD HH:MM:SS(.sss)", "YYYY-MM-DD"
     options: { basis: 'KST'|'UTC', ms: 0~999 정수 또는 문자열, nowMs } */
  function fromDateInput(dateStr, options) {
    options = options || {};
    var basis = options.basis === 'UTC' ? 'UTC' : 'KST';
    var refMs = (typeof options.nowMs === 'number' && isFinite(options.nowMs)) ? options.nowMs : Date.now();
    var text = dateStr == null ? '' : String(dateStr).trim();

    if (text === '') {
      return makeError('DATE_EMPTY', '날짜와 시간이 비어 있습니다',
        '변환할 날짜와 시간을 입력하세요.',
        '예: 2026-12-30T06:33:20 (KST 기준이면 초 1798580000)');
    }

    var m = /^(\d{4,9})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?)?$/.exec(text);
    if (!m) {
      return makeError('DATE_FORMAT', '날짜·시간 형식이 올바르지 않습니다',
        '입력한 "' + text + '"은(는) YYYY-MM-DDTHH:MM:SS 형식이 아닙니다.',
        '예: 2026-12-30T06:33:20 또는 2026-12-30 06:33:20. 날짜만 넣으면 00:00:00으로 계산합니다.');
    }

    var year = Number(m[1]);
    var month = Number(m[2]);
    var day = Number(m[3]);
    var hour = m[4] !== undefined ? Number(m[4]) : 0;
    var minute = m[5] !== undefined ? Number(m[5]) : 0;
    var second = m[6] !== undefined ? Number(m[6]) : 0;
    var frac = m[7] !== undefined ? m[7] : '';

    if (second === 60) {
      return makeError('LEAP_SECOND', '윤초(60초)는 지원하지 않습니다',
        '입력한 시각은 60초입니다. 이 도구는 POSIX 유닉스 시간을 따라 하루를 항상 86,400초(60분 × 60초 × 24시간)로 세며 윤초(leap second)를 표현하지 않습니다.',
        '59초 또는 다음 분 00초로 입력하세요. 윤초는 UTC 조정에만 쓰이고 대부분의 컴퓨터 시계·API는 윤초를 모릅니다.');
    }
    if (month < 1 || month > 12 || day < 1 || day > 31 || hour > 23 || minute > 59 || second > 59) {
      return makeError('DATE_INVALID', '달력에 없는 날짜·시간입니다',
        '입력한 ' + text + '의 월·일·시·분·초 범위가 올바르지 않습니다.',
        '월은 1–12, 일은 1–31, 시는 0–23, 분·초는 0–59 범위로 입력하세요.');
    }

    /* 유효 범위는 값 하나로만 판단한다: 초 0 ~ 9999999999 = 1970-01-01T00:00:00Z ~ 2286-11-20T17:46:39Z.
       2287년 이후의 연도는 별도 규칙 없이 이 범위 밖 오류로 돌려준다. */
    if (year > 2286) {
      return makeError('DATE_OUT_OF_RANGE', '지원 범위 밖 — 2286년 이후',
        '입력한 ' + text + ' (' + basisName(basis) + ')은(는) 이 도구의 상한 2286-11-20T17:46:39.999Z(초 9999999999, 밀리초 9999999999999)를 넘습니다.',
        '2286-11-20T17:46:39.999Z 이하의 날짜를 입력하세요. KST 기준으로는 2286-11-21 02:46:39.999까지입니다.');
    }

    /* 밀리초: ms 옵션이 있으면 그 값, 없으면 소수 부분(.sss) */
    var msVal = 0;
    var msRaw = options.ms;
    var hasMsOption = !(msRaw === undefined || msRaw === null || String(msRaw).trim() === '');
    if (hasMsOption) {
      var msText = String(msRaw).trim();
      if (!/^\d{1,3}$/.test(msText)) {
        return makeError('MS_INVALID', '밀리초는 0~999 정수만',
          '밀리초 입력 "' + msText + '"은(는) 0~999 사이의 정수가 아닙니다.',
          '밀리초(0.001초)가 필요 없으면 비워 두거나 0을 넣으세요. 예: 999');
      }
      msVal = Number(msText);
    } else if (frac !== '') {
      msVal = Number((frac + '000').slice(0, 3));
    }

    var d = new Date(0);
    d.setUTCFullYear(year, month - 1, day);
    d.setUTCHours(hour, minute, second, msVal);
    if (d.getUTCFullYear() !== year || d.getUTCMonth() !== month - 1 || d.getUTCDate() !== day ||
        d.getUTCHours() !== hour || d.getUTCMinutes() !== minute || d.getUTCSeconds() !== second) {
      return makeError('DATE_INVALID', '달력에 없는 날짜입니다',
        '입력한 ' + year + '년 ' + month + '월 ' + day + '일은 실제 달력에 없는 날짜입니다(예: 2월 30일, 윤년이 아닌 해의 2월 29일).',
        '연도·월·일을 다시 확인하세요. 윤년은 4로 나누어떨어지되 100의 배수는 아니고, 400의 배수면 윤년입니다.');
    }

    var wallMs = d.getTime();
    var epochMs = wallMs - (basis === 'KST' ? KST_OFFSET_MS : 0);

    if (epochMs < 0) {
      return makeError('DATE_OUT_OF_RANGE', '지원 범위 밖 — 1970년 이전',
        '입력한 ' + text + ' (' + basisName(basis) + ')은(는) 유닉스 시간 시작(1970-01-01T00:00:00Z)보다 이전이라 지원 범위를 벗어납니다.',
        '1970-01-01T00:00:00Z 이상의 날짜를 입력하세요. KST 기준으로는 1970-01-01 09:00:00부터입니다.');
    }
    if (epochMs > MS_MAX) {
      return makeError('DATE_OUT_OF_RANGE', '지원 범위 밖 — 2286년 이후',
        '입력한 ' + text + ' (' + basisName(basis) + ')은(는) 이 도구의 상한 2286-11-20T17:46:39.999Z(초 9999999999, 밀리초 9999999999999)를 넘습니다.',
        '2286-11-20T17:46:39.999Z 이하의 날짜를 입력하세요. KST 기준으로는 2286-11-21 02:46:39.999까지입니다.');
    }

    var secondsValue = Math.floor(epochMs / 1000);
    var res = {
      ok: true,
      basis: basis,
      input: text,
      epochMs: epochMs,
      secondsValue: secondsValue,
      millisecondsValue: epochMs,
      secondsText: String(secondsValue),
      millisText: String(epochMs),
      utcISO: formatUTC(epochMs),
      kstISO: formatKST(epochMs),
      korean: formatKorean(epochMs),
      relative: formatRelative(epochMs, refMs),
      refMs: refMs
    };
    res.chips = boundaryChips(epochMs);
    return res;
  }

  /* ── TXT 리포트 ────────────────────────────────────────────────── */

  function buildTimestampReport(res, meta) {
    meta = meta || {};
    var lines = [];
    lines.push('유닉스 타임스탬프 → 날짜 변환 결과');
    if (meta.date) lines.push('생성: ' + meta.date);
    lines.push('단위 모드: ' + modeLabel(res.mode));
    if (res.ok && res.leadingZeros > 0) {
      lines.push('입력: ' + res.input + ' → 정규화 ' + res.normalized + ' (' + res.digits + '자리)');
    } else {
      lines.push('입력: ' + res.input + ' (' + res.digits + '자리)');
    }
    lines.push('');
    if (res.ok) {
      lines.push('[결과]');
      lines.push('UTC ISO 8601: ' + res.utcISO);
      lines.push('KST ISO 8601: ' + res.kstISO);
      lines.push('한국어 형식: ' + res.korean);
      lines.push('상대 시간: ' + res.relative);
      lines.push('');
      if (res.chips && res.chips.length) {
        lines.push('[참고]');
        for (var i = 0; i < res.chips.length; i++) lines.push('- ' + res.chips[i].text);
        lines.push('');
      }
    } else {
      lines.push('[오류]');
      lines.push(res.error.title);
      lines.push(res.error.message);
      if (res.error.hint) lines.push('해결 힌트: ' + res.error.hint);
      lines.push('');
    }
    lines.push('※ 모든 처리는 브라우저 안에서만 이루어졌으며 서버로 전송되지 않았습니다.');
    return lines.join('\n');
  }

  function buildDateReport(res, meta) {
    meta = meta || {};
    var lines = [];
    lines.push('날짜 → 유닉스 타임스탬프 변환 결과');
    if (meta.date) lines.push('생성: ' + meta.date);
    lines.push('기준 시간대: ' + basisName(res.basis));
    lines.push('입력: ' + res.input);
    lines.push('');
    if (res.ok) {
      lines.push('[결과]');
      lines.push('초 (10자리): ' + res.secondsText);
      lines.push('밀리초 (13자리): ' + res.millisText);
      lines.push('UTC ISO 8601: ' + res.utcISO);
      lines.push('KST ISO 8601: ' + res.kstISO);
      lines.push('');
      if (res.chips && res.chips.length) {
        lines.push('[참고]');
        for (var i = 0; i < res.chips.length; i++) lines.push('- ' + res.chips[i].text);
        lines.push('');
      }
    } else {
      lines.push('[오류]');
      lines.push(res.error.title);
      lines.push(res.error.message);
      if (res.error.hint) lines.push('해결 힌트: ' + res.error.hint);
      lines.push('');
    }
    lines.push('※ POSIX 유닉스 시간 기준(하루 86,400초, 윤초 미지원)입니다.');
    lines.push('※ 모든 처리는 브라우저 안에서만 이루어졌으며 서버로 전송되지 않았습니다.');
    return lines.join('\n');
  }

  /* ── 예시 프리셋 6종 ───────────────────────────────────────────── */

  var PRESETS = {
    jwt: { label: 'JWT exp 예시', value: '1798580000', mode: 'jwt' },
    zero: { label: '1970년 시작(0)', value: '0', mode: 'auto' },
    edge2038: { label: '2038년 경계(2147483647)', value: '2147483647', mode: 'auto' },
    maxSec: { label: '초 상한(9999999999)', value: '9999999999', mode: 'auto' },
    ms: { label: '밀리초 예시(1798580000000)', value: '1798580000000', mode: 'auto' },
    maxMs: { label: '밀리초 상한(9999999999999)', value: '9999999999999', mode: 'auto' }
  };

  function getPreset(name) {
    var p = PRESETS[name] || PRESETS.jwt;
    return { label: p.label, value: p.value, mode: p.mode };
  }

  return {
    LIMITS: {
      secMax: SEC_MAX, msMax: MS_MAX, int32Max: INT32_MAX,
      kstOffsetMs: KST_OFFSET_MS, secPerDay: SEC_PER_DAY, msPerDay: MS_PER_DAY
    },
    SEC_MAX: SEC_MAX,
    MS_MAX: MS_MAX,
    INT32_MAX: INT32_MAX,
    KST_OFFSET_MS: KST_OFFSET_MS,
    SEC_PER_DAY: SEC_PER_DAY,
    PRESETS: PRESETS,
    getPreset: getPreset,
    fmtNumber: fmtNumber,
    formatUTC: formatUTC,
    formatKST: formatKST,
    formatKorean: formatKorean,
    formatRelative: formatRelative,
    parseTimestamp: parseTimestamp,
    fromTimestamp: fromTimestamp,
    fromDateInput: fromDateInput,
    toDateTimeLocal: toDateTimeLocal,
    basisName: basisName,
    modeLabel: modeLabel,
    describeResult: describeResult,
    buildChips: buildChips,
    buildTimestampReport: buildTimestampReport,
    buildDateReport: buildDateReport
  };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = TimestampCore;
