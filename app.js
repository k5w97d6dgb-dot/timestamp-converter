/* 유닉스 타임스탬프 변환기 — 화면(DOM) 코드.
   calc.js(TimestampCore)의 순수 변환 로직을 불러 씁니다.
   서버 전송·외부 라이브러리·쿠키·브라우저 저장소·setInterval 외 타이머 저장 없음.

   안전 원칙: 사용자 입력에서 나온 모든 글자는 textContent·입력창 값·DOM 노드 생성으로만
   화면에 넣는다. HTML 마크업 문자열을 DOM 에 주입하는 API 는 쓰지 않는다. */
(function () {
  'use strict';

  var C = window.TimestampCore;
  var $ = function (id) { return document.getElementById(id); };

  var state = {
    unitMode: 'auto',     /* auto | sec | ms | jwt */
    basis: 'KST',         /* KST | UTC */
    paused: false,
    refNowMs: 0,
    tsResult: null,
    dateResult: null,
    tsTimer: null,
    dateTimer: null,
    clockTimer: null,
    lastTsChipSig: '',
    lastDateChipSig: ''
  };
  var el = {};
  var toastTimer = null;

  var UNIT_HINTS = {
    auto: '자릿수로 단위를 자동 판별합니다. 10자리 이하 = 초(s), 13자리 = 밀리초(ms). 11~12자리는 모호해서 오류로 안내합니다. 앞자리 0은 떼어 낸 뒤 자릿수를 셉니다.',
    sec: '모든 입력을 초(s)로 해석합니다. 1970-01-01T00:00:00Z ~ 2286-11-20T17:46:39Z, 최대 9999999999까지입니다.',
    ms: '모든 입력을 밀리초(ms)로 해석합니다. 최대 9999999999999(2286-11-20T17:46:39.999Z)까지입니다.',
    jwt: 'JWT exp(만료 시각) 전용: RFC 7519 NumericDate처럼 10자리 이하 초(s)만 허용하고 13자리 밀리초는 오류로 거부합니다.'
  };
  var BASIS_HINTS = {
    KST: '입력한 날짜·시간을 한국 표준시(KST, UTC+9)로 해석합니다. 한국은 일광 절약 시간(DST)이 없어 항상 UTC+9입니다.',
    UTC: '입력한 날짜·시간을 협정 세계시(UTC)로 해석합니다. 한국 시각보다 9시간 빠른 기준입니다.'
  };

  function make(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  }

  function clear(node) {
    if (!node) return;
    while (node.firstChild) node.removeChild(node.firstChild);
  }

  function showToast(msg, isErr) {
    if (!el.toast) return;
    el.toast.textContent = msg;
    el.toast.classList.toggle('err', !!isErr);
    el.toast.hidden = false;
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.toast.hidden = true; }, 3200);
  }

  function setChip(btn, on) {
    if (!btn) return;
    btn.classList.toggle('is-active', !!on);
    btn.setAttribute('aria-pressed', on ? 'true' : 'false');
  }

  function setDisabled(btn, on) {
    if (btn) btn.disabled = !!on;
  }

  function pad2(n) { return (n < 10 ? '0' : '') + n; }

  function dateLabel() {
    var d = new Date();
    return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()) +
      ' ' + pad2(d.getHours()) + ':' + pad2(d.getMinutes());
  }

  function fileStamp() {
    var d = new Date();
    return d.getFullYear() + pad2(d.getMonth() + 1) + pad2(d.getDate()) + '-' +
      pad2(d.getHours()) + pad2(d.getMinutes()) + pad2(d.getSeconds());
  }

  /* ── 실시간 현재 타임스탬프 ─────────────────────────────────────── */

  function renderClock() {
    var ms = state.refNowMs;
    if (el.nowSeconds) el.nowSeconds.textContent = String(Math.floor(ms / 1000));
    if (el.nowMillis) el.nowMillis.textContent = String(ms);
    if (el.refTime) el.refTime.textContent = '기준 시각: ' + C.formatKST(ms) + ' · ' + C.formatUTC(ms);
    if (el.clockState) el.clockState.textContent = state.paused ? '일시정지됨 — 기준 시각 고정' : '실시간 갱신 중';
    if (el.nowPanel) el.nowPanel.classList.toggle('is-paused', state.paused);
    if (el.pauseBtn) {
      el.pauseBtn.textContent = state.paused ? '재개' : '일시정지';
      el.pauseBtn.setAttribute('aria-pressed', state.paused ? 'true' : 'false');
      el.pauseBtn.setAttribute('aria-label', state.paused ? '실시간 타임스탬프 재개' : '실시간 타임스탬프 일시정지');
    }
  }

  function tick() {
    if (state.paused) return;
    state.refNowMs = Date.now();
    renderClock();
    refreshRelative();
  }

  function togglePause() {
    state.paused = !state.paused;
    if (!state.paused) state.refNowMs = Date.now();
    renderClock();
    refreshRelative();
    showToast(state.paused
      ? '실시간 갱신을 일시정지했습니다. 기준 시각이 고정됩니다.'
      : '실시간 갱신을 재개했습니다.');
  }

  /* 상대 시간·JWT 만료 칩은 기준 시각(state.refNowMs)에 따라 달라진다 */
  function refreshRelative() {
    var r = state.tsResult;
    if (!r || !r.ok) return;
    var rel = C.formatRelative(r.epochMs, state.refNowMs);
    if (el.outRelative && el.outRelative.textContent !== rel) el.outRelative.textContent = rel;
    renderTsChipsIfChanged(C.buildChips(r, state.refNowMs));
  }

  /* ── 참고 칩 ──────────────────────────────────────────────────── */

  function chipsSignature(chips) {
    var out = [];
    for (var i = 0; i < (chips || []).length; i++) out.push(chips[i].tone + '|' + chips[i].text);
    return out.join('\n');
  }

  function renderChips(listEl, chips) {
    if (!listEl) return;
    clear(listEl);
    if (!chips || !chips.length) {
      listEl.hidden = true;
      return;
    }
    for (var i = 0; i < chips.length; i++) {
      var tone = chips[i].tone === 'warn' ? 'warn' : 'info';
      listEl.appendChild(make('li', 'chip-' + tone, chips[i].text));
    }
    listEl.hidden = false;
  }

  function renderTsChipsIfChanged(chips) {
    var sig = chipsSignature(chips);
    if (sig === state.lastTsChipSig) return;
    state.lastTsChipSig = sig;
    renderChips(el.tsChipList, chips);
  }

  /* ── 타임스탬프 → 날짜 ─────────────────────────────────────────── */

  function setTsButtonsEnabled(on) {
    setDisabled(el.copyUtcBtn, !on);
    setDisabled(el.copyKstBtn, !on);
    setDisabled(el.copyKoreanBtn, !on);
    setDisabled(el.copyRelativeBtn, !on);
    setDisabled(el.tsTxtBtn, !on);
  }

  function setTsOutputs(utc, kst, korean, relative) {
    if (el.outUtc) el.outUtc.textContent = utc;
    if (el.outKst) el.outKst.textContent = kst;
    if (el.outKorean) el.outKorean.textContent = korean;
    if (el.outRelative) el.outRelative.textContent = relative;
  }

  function showTsError(err) {
    el.tsErrorBox.hidden = false;
    el.tsErrorTitle.textContent = err.title || '변환 오류';
    el.tsErrorDetail.textContent = err.message || '';
    if (err.hint) {
      el.tsErrorHint.textContent = err.hint;
      el.tsErrorHint.hidden = false;
    } else {
      el.tsErrorHint.textContent = '';
      el.tsErrorHint.hidden = true;
    }
  }

  function hideTsError() {
    el.tsErrorBox.hidden = true;
    el.tsErrorHint.hidden = true;
  }

  function renderTs() {
    if (!C) return;
    var raw = el.tsInput ? el.tsInput.value : '';
    var res = C.fromTimestamp(raw, { mode: state.unitMode, nowMs: state.refNowMs });
    state.tsResult = res;

    if (res.ok) {
      hideTsError();
      setTsOutputs(res.utcISO, res.kstISO, res.korean, res.relative);
      el.tsMeta.textContent = C.describeResult(res);
      state.lastTsChipSig = '';
      renderTsChipsIfChanged(res.chips);
      setTsButtonsEnabled(true);
      return;
    }

    setTsOutputs('—', '—', '—', '—');
    setTsButtonsEnabled(false);
    state.lastTsChipSig = '';
    renderChips(el.tsChipList, []);

    if (res.error && res.error.code === 'EMPTY') {
      hideTsError();
      el.tsMeta.textContent = '타임스탬프를 입력하세요';
      return;
    }
    showTsError(res.error || {});
    el.tsMeta.textContent = '변환 오류 — 결과를 만들지 못했습니다';
  }

  function scheduleTsRender() {
    if (state.tsTimer) clearTimeout(state.tsTimer);
    state.tsTimer = setTimeout(function () {
      state.tsTimer = null;
      renderTs();
    }, 120);
  }

  function renderTsNow() {
    if (state.tsTimer) {
      clearTimeout(state.tsTimer);
      state.tsTimer = null;
    }
    renderTs();
  }

  /* ── 날짜 → 타임스탬프 ─────────────────────────────────────────── */

  function setDateButtonsEnabled(on) {
    setDisabled(el.copySecondsBtn, !on);
    setDisabled(el.copyMillisBtn, !on);
    setDisabled(el.copyDateUtcBtn, !on);
    setDisabled(el.copyDateKstBtn, !on);
    setDisabled(el.dateTxtBtn, !on);
  }

  function setDateOutputs(sec, ms, utc, kst) {
    if (el.outSeconds) el.outSeconds.textContent = sec;
    if (el.outMillis) el.outMillis.textContent = ms;
    if (el.outDateUtc) el.outDateUtc.textContent = utc;
    if (el.outDateKst) el.outDateKst.textContent = kst;
  }

  function showDateError(err) {
    el.dateErrorBox.hidden = false;
    el.dateErrorTitle.textContent = err.title || '날짜 오류';
    el.dateErrorDetail.textContent = err.message || '';
    if (err.hint) {
      el.dateErrorHint.textContent = err.hint;
      el.dateErrorHint.hidden = false;
    } else {
      el.dateErrorHint.textContent = '';
      el.dateErrorHint.hidden = true;
    }
  }

  function hideDateError() {
    el.dateErrorBox.hidden = true;
    el.dateErrorHint.hidden = true;
  }

  function renderDate() {
    if (!C) return;
    var res = C.fromDateInput(el.dateInput ? el.dateInput.value : '', {
      basis: state.basis,
      ms: el.msInput ? el.msInput.value : '',
      nowMs: state.refNowMs
    });
    state.dateResult = res;

    if (res.ok) {
      hideDateError();
      setDateOutputs(res.secondsText, res.millisText, res.utcISO, res.kstISO);
      el.dateMeta.textContent = C.basisName(state.basis) + ' 기준으로 해석 · ' + res.relative;
      var sig = chipsSignature(res.chips);
      if (sig !== state.lastDateChipSig) {
        state.lastDateChipSig = sig;
        renderChips(el.dateChipList, res.chips);
      }
      setDateButtonsEnabled(true);
      return;
    }

    setDateOutputs('—', '—', '—', '—');
    setDateButtonsEnabled(false);
    state.lastDateChipSig = '';
    renderChips(el.dateChipList, []);

    if (res.error && res.error.code === 'DATE_EMPTY') {
      hideDateError();
      el.dateMeta.textContent = '날짜와 시간을 입력하세요';
      return;
    }
    showDateError(res.error || {});
    el.dateMeta.textContent = '날짜 오류 — 결과를 만들지 못했습니다';
  }

  function scheduleDateRender() {
    if (state.dateTimer) clearTimeout(state.dateTimer);
    state.dateTimer = setTimeout(function () {
      state.dateTimer = null;
      renderDate();
    }, 120);
  }

  function renderDateNow() {
    if (state.dateTimer) {
      clearTimeout(state.dateTimer);
      state.dateTimer = null;
    }
    renderDate();
  }

  /* ── 단위 · 기준 전환 ──────────────────────────────────────────── */

  function applyUnitUI() {
    setChip(el.unitAutoBtn, state.unitMode === 'auto');
    setChip(el.unitSecBtn, state.unitMode === 'sec');
    setChip(el.unitMsBtn, state.unitMode === 'ms');
    setChip(el.unitJwtBtn, state.unitMode === 'jwt');
    if (el.unitHint) el.unitHint.textContent = UNIT_HINTS[state.unitMode] || '';
  }

  function switchUnit(mode) {
    if (mode !== 'auto' && mode !== 'sec' && mode !== 'ms' && mode !== 'jwt') return;
    state.unitMode = mode;
    applyUnitUI();
    renderTsNow();
  }

  function applyBasisUI() {
    setChip(el.basisKstBtn, state.basis === 'KST');
    setChip(el.basisUtcBtn, state.basis === 'UTC');
    if (el.basisHint) el.basisHint.textContent = BASIS_HINTS[state.basis] || '';
  }

  function switchBasis(basis) {
    state.basis = basis === 'UTC' ? 'UTC' : 'KST';
    applyBasisUI();
    renderDateNow();
  }

  function loadPreset(name) {
    var p = C.getPreset(name);
    state.unitMode = p.mode;
    el.tsInput.value = p.value;
    applyUnitUI();
    renderTsNow();
    showToast(p.label + ' 예시를 불러왔습니다.');
  }

  function doTsClear() {
    el.tsInput.value = '';
    renderTsNow();
    if (el.tsInput.focus) el.tsInput.focus();
    showToast('타임스탬프 입력을 지웠습니다.');
  }

  function fillDateNow(silent) {
    var ms = Date.now();
    el.dateInput.value = C.toDateTimeLocal(ms, state.basis);
    el.msInput.value = String(ms % 1000);
    renderDateNow();
    if (!silent) showToast(C.basisName(state.basis) + ' 기준 현재 시각을 넣었습니다.');
  }

  function doDateClear() {
    el.dateInput.value = '';
    el.msInput.value = '';
    renderDateNow();
    showToast('날짜 입력을 지웠습니다.');
  }

  /* ── 복사 · TXT 저장 ───────────────────────────────────────────── */

  function copyByFallback(text) {
    var ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.top = '-1000px';
    document.body.appendChild(ta);
    ta.select();
    var ok = false;
    try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
    document.body.removeChild(ta);
    return ok;
  }

  function doCopy(text, label) {
    if (!text) {
      showToast('복사할 값이 없습니다.', true);
      return;
    }
    var msg = label + ' 값을 복사했습니다.';
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(function () {
        showToast(msg);
      }, function () {
        if (copyByFallback(text)) showToast(msg);
        else showToast('복사에 실패했습니다. 값을 직접 선택해 복사해 주세요.', true);
      });
    } else if (copyByFallback(text)) {
      showToast(msg);
    } else {
      showToast('복사에 실패했습니다. 값을 직접 선택해 복사해 주세요.', true);
    }
  }

  function tsCopyValue(key) {
    var r = state.tsResult;
    if (!r || !r.ok) return '';
    if (key === 'utc') return r.utcISO;
    if (key === 'kst') return r.kstISO;
    if (key === 'korean') return r.korean;
    if (key === 'relative') return C.formatRelative(r.epochMs, state.refNowMs);
    return '';
  }

  function dateCopyValue(key) {
    var r = state.dateResult;
    if (!r || !r.ok) return '';
    if (key === 'seconds') return r.secondsText;
    if (key === 'millis') return r.millisText;
    if (key === 'utc') return r.utcISO;
    if (key === 'kst') return r.kstISO;
    return '';
  }

  function downloadText(filename, text, mime) {
    var blob = new Blob([text], { type: mime });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
    showToast(filename + ' 저장을 시작했습니다.');
  }

  function doTsTxt() {
    var res = state.tsResult;
    if (!res || !res.ok) {
      showToast('저장할 결과가 없습니다.', true);
      return;
    }
    var report = C.buildTimestampReport(res, { date: dateLabel() });
    downloadText('timestamp-converter-' + fileStamp() + '.txt', report, 'text/plain;charset=utf-8');
  }

  function doDateTxt() {
    var res = state.dateResult;
    if (!res || !res.ok) {
      showToast('저장할 결과가 없습니다.', true);
      return;
    }
    var report = C.buildDateReport(res, { date: dateLabel() });
    downloadText('timestamp-converter-date-' + fileStamp() + '.txt', report, 'text/plain;charset=utf-8');
  }

  /* ── 초기화 ─────────────────────────────────────────────────────── */

  function syncChecked(node) {
    if (node && node.getAttribute && node.getAttribute('checked') !== null) node.checked = true;
  }

  function init() {
    el.nowPanel = $('nowPanel');
    el.nowSeconds = $('nowSeconds');
    el.nowMillis = $('nowMillis');
    el.nowSecCopyBtn = $('nowSecCopyBtn');
    el.nowMsCopyBtn = $('nowMsCopyBtn');
    el.pauseBtn = $('pauseBtn');
    el.clockState = $('clockState');
    el.refTime = $('refTime');

    el.tsPanel = $('tsPanel');
    el.tsInput = $('tsInput');
    el.unitLabel = $('unitLabel');
    el.unitGroup = $('unitGroup');
    el.unitAutoBtn = $('unitAutoBtn');
    el.unitSecBtn = $('unitSecBtn');
    el.unitMsBtn = $('unitMsBtn');
    el.unitJwtBtn = $('unitJwtBtn');
    el.unitHint = $('unitHint');
    el.presetJwtBtn = $('presetJwtBtn');
    el.presetZeroBtn = $('presetZeroBtn');
    el.preset2038Btn = $('preset2038Btn');
    el.presetMaxSecBtn = $('presetMaxSecBtn');
    el.presetMsBtn = $('presetMsBtn');
    el.presetMaxMsBtn = $('presetMaxMsBtn');
    el.tsClearBtn = $('tsClearBtn');
    el.tsErrorBox = $('tsErrorBox');
    el.tsErrorTitle = $('tsErrorTitle');
    el.tsErrorDetail = $('tsErrorDetail');
    el.tsErrorHint = $('tsErrorHint');
    el.tsChipList = $('tsChipList');
    el.tsMeta = $('tsMeta');
    el.outUtc = $('outUtc');
    el.outKst = $('outKst');
    el.outKorean = $('outKorean');
    el.outRelative = $('outRelative');
    el.copyUtcBtn = $('copyUtcBtn');
    el.copyKstBtn = $('copyKstBtn');
    el.copyKoreanBtn = $('copyKoreanBtn');
    el.copyRelativeBtn = $('copyRelativeBtn');
    el.tsTxtBtn = $('tsTxtBtn');

    el.datePanel = $('datePanel');
    el.basisLabel = $('basisLabel');
    el.basisGroup = $('basisGroup');
    el.basisKstBtn = $('basisKstBtn');
    el.basisUtcBtn = $('basisUtcBtn');
    el.basisHint = $('basisHint');
    el.dateInput = $('dateInput');
    el.msInput = $('msInput');
    el.dateNowBtn = $('dateNowBtn');
    el.dateClearBtn = $('dateClearBtn');
    el.dateErrorBox = $('dateErrorBox');
    el.dateErrorTitle = $('dateErrorTitle');
    el.dateErrorDetail = $('dateErrorDetail');
    el.dateErrorHint = $('dateErrorHint');
    el.dateChipList = $('dateChipList');
    el.dateMeta = $('dateMeta');
    el.outSeconds = $('outSeconds');
    el.outMillis = $('outMillis');
    el.outDateUtc = $('outDateUtc');
    el.outDateKst = $('outDateKst');
    el.copySecondsBtn = $('copySecondsBtn');
    el.copyMillisBtn = $('copyMillisBtn');
    el.copyDateUtcBtn = $('copyDateUtcBtn');
    el.copyDateKstBtn = $('copyDateKstBtn');
    el.dateTxtBtn = $('dateTxtBtn');
    el.leapNote = $('leapNote');

    el.themeToggle = $('themeToggle');
    el.toast = $('toast');
    el.year = $('year');

    syncChecked(el.unitAutoBtn);
    syncChecked(el.basisKstBtn);

    if (el.year) el.year.textContent = String(new Date().getFullYear());
    if (!C) {
      if (el.tsMeta) el.tsMeta.textContent = '스크립트를 불러오지 못했습니다. 페이지를 새로 고쳐 주세요.';
      return;
    }

    /* 타임스탬프 → 날짜 */
    if (el.tsInput) el.tsInput.addEventListener('input', scheduleTsRender);
    if (el.unitAutoBtn) el.unitAutoBtn.addEventListener('click', function () { switchUnit('auto'); });
    if (el.unitSecBtn) el.unitSecBtn.addEventListener('click', function () { switchUnit('sec'); });
    if (el.unitMsBtn) el.unitMsBtn.addEventListener('click', function () { switchUnit('ms'); });
    if (el.unitJwtBtn) el.unitJwtBtn.addEventListener('click', function () { switchUnit('jwt'); });
    if (el.presetJwtBtn) el.presetJwtBtn.addEventListener('click', function () { loadPreset('jwt'); });
    if (el.presetZeroBtn) el.presetZeroBtn.addEventListener('click', function () { loadPreset('zero'); });
    if (el.preset2038Btn) el.preset2038Btn.addEventListener('click', function () { loadPreset('edge2038'); });
    if (el.presetMaxSecBtn) el.presetMaxSecBtn.addEventListener('click', function () { loadPreset('maxSec'); });
    if (el.presetMsBtn) el.presetMsBtn.addEventListener('click', function () { loadPreset('ms'); });
    if (el.presetMaxMsBtn) el.presetMaxMsBtn.addEventListener('click', function () { loadPreset('maxMs'); });
    if (el.tsClearBtn) el.tsClearBtn.addEventListener('click', doTsClear);
    if (el.copyUtcBtn) el.copyUtcBtn.addEventListener('click', function () { doCopy(tsCopyValue('utc'), 'UTC ISO 8601'); });
    if (el.copyKstBtn) el.copyKstBtn.addEventListener('click', function () { doCopy(tsCopyValue('kst'), 'KST ISO 8601'); });
    if (el.copyKoreanBtn) el.copyKoreanBtn.addEventListener('click', function () { doCopy(tsCopyValue('korean'), '한국어 형식'); });
    if (el.copyRelativeBtn) el.copyRelativeBtn.addEventListener('click', function () { doCopy(tsCopyValue('relative'), '상대 시간'); });
    if (el.tsTxtBtn) el.tsTxtBtn.addEventListener('click', doTsTxt);

    /* 날짜 → 타임스탬프 */
    if (el.dateInput) el.dateInput.addEventListener('input', scheduleDateRender);
    if (el.msInput) el.msInput.addEventListener('input', scheduleDateRender);
    if (el.basisKstBtn) el.basisKstBtn.addEventListener('click', function () { switchBasis('KST'); });
    if (el.basisUtcBtn) el.basisUtcBtn.addEventListener('click', function () { switchBasis('UTC'); });
    if (el.dateNowBtn) el.dateNowBtn.addEventListener('click', function () { fillDateNow(false); });
    if (el.dateClearBtn) el.dateClearBtn.addEventListener('click', doDateClear);
    if (el.copySecondsBtn) el.copySecondsBtn.addEventListener('click', function () { doCopy(dateCopyValue('seconds'), '초 타임스탬프'); });
    if (el.copyMillisBtn) el.copyMillisBtn.addEventListener('click', function () { doCopy(dateCopyValue('millis'), '밀리초 타임스탬프'); });
    if (el.copyDateUtcBtn) el.copyDateUtcBtn.addEventListener('click', function () { doCopy(dateCopyValue('utc'), 'UTC ISO 8601'); });
    if (el.copyDateKstBtn) el.copyDateKstBtn.addEventListener('click', function () { doCopy(dateCopyValue('kst'), 'KST ISO 8601'); });
    if (el.dateTxtBtn) el.dateTxtBtn.addEventListener('click', doDateTxt);

    /* 실시간 타임스탬프 · 복사 */
    if (el.pauseBtn) el.pauseBtn.addEventListener('click', togglePause);
    if (el.nowSecCopyBtn) el.nowSecCopyBtn.addEventListener('click', function () { doCopy(String(Math.floor(state.refNowMs / 1000)), '현재 초 타임스탬프'); });
    if (el.nowMsCopyBtn) el.nowMsCopyBtn.addEventListener('click', function () { doCopy(String(state.refNowMs), '현재 밀리초 타임스탬프'); });

    if (el.themeToggle) {
      el.themeToggle.addEventListener('click', function () {
        var root = document.documentElement;
        var dark = root.getAttribute('data-theme') === 'dark';
        if (!root.getAttribute('data-theme')) {
          dark = typeof window !== 'undefined' && window.matchMedia &&
            window.matchMedia('(prefers-color-scheme: dark)').matches;
        }
        root.setAttribute('data-theme', dark ? 'light' : 'dark');
        el.themeToggle.setAttribute('aria-label', (dark ? '라이트' : '다크') + ' 테마로 전환');
      });
    }

    /* 실시간 시계 시작 */
    state.refNowMs = Date.now();
    renderClock();
    state.clockTimer = setInterval(tick, 100);

    /* 첫 화면: 47호 JWT exp 예시 1798580000 을 자동 판별 모드로 */
    state.unitMode = 'auto';
    el.tsInput.value = '1798580000';
    applyUnitUI();
    renderTsNow();

    /* 날짜 → 타임스탬프: KST 기준 현재 시각으로 채워 둔다 */
    state.basis = 'KST';
    applyBasisUI();
    fillDateNow(true);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
