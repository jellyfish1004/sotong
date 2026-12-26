/*!
 * sotong-native.js — 「소통(SOTONG)」 iOS(Capacitor) 네이티브 다듬기 브리지
 *
 * · github.io 웹앱(브라우저)에서는 아무 일도 하지 않는다 (Capacitor.isNativePlatform() === false).
 * · iOS 앱(com.anna.sotong)에서만 아래를 얹는다:
 *   1) 상태 표시줄: 아이보리 배경 위 어두운 글자 (StatusBar, Style.LIGHT = "밝은 배경용")
 *   2) 햅틱: 왁스 씰/편지지 선택(톡), 봉인(중간 충격 → 완료 알림), 봉투 열기(강한 충격 → 가벼운 충격)
 *   3) "기기로 공유하기" → iOS 네이티브 공유 시트 (@capacitor/share)
 *   4) "받는 사람 화면 미리보기" → WKWebView 에서 막히는 window.open('_blank') 대신 같은 창에서 해시(#l=/#open=) 이동
 *   5) 상태 표시줄 탭 → 맨 위로 스크롤 (statusTap)
 *
 * 앱 본체 index.html(웹)은 한 줄도 수정하지 않고, 이 파일만 www/index.html 끝에 <script> 로 붙는다.
 */
(function () {
  'use strict';

  var Cap = window.Capacitor;
  var isNative = !!(Cap && typeof Cap.isNativePlatform === 'function' && Cap.isNativePlatform());
  if (!isNative) return; // 일반 브라우저(github.io)에서는 no-op

  var P = Cap.Plugins || {};
  var Haptics = P.Haptics;
  var Share = P.Share;
  var StatusBar = P.StatusBar;

  try { document.documentElement.setAttribute('data-sotong-native', '1'); } catch (e) {}

  /* ---------- 1) 상태 표시줄 ---------- */
  function applyStatusBar() {
    if (!StatusBar) return;
    try { StatusBar.setStyle({ style: 'LIGHT' }); } catch (e) {} // LIGHT = 밝은 배경 위 어두운 글자
    try { StatusBar.setOverlaysWebView({ overlay: true }); } catch (e) {}
  }
  applyStatusBar();
  document.addEventListener('visibilitychange', function () {
    if (!document.hidden) applyStatusBar();
  });
  // 상태 표시줄을 톡 치면 맨 위로
  window.addEventListener('statusTap', function () {
    try { window.scrollTo({ top: 0, behavior: 'smooth' }); } catch (e) { try { window.scrollTo(0, 0); } catch (e2) {} }
  });

  /* ---------- 2) 햅틱 도우미 ---------- */
  function impact(style) { if (Haptics) { try { Haptics.impact({ style: style }); } catch (e) {} } }
  function tick() { if (Haptics) { try { Haptics.selectionChanged(); } catch (e) {} } }
  function notify(type) { if (Haptics) { try { Haptics.notification({ type: type }); } catch (e) {} } }

  function getWriteResult() {
    try {
      return (window.__sotong && typeof window.__sotong.getWriteResult === 'function')
        ? window.__sotong.getWriteResult() : null;
    } catch (e) { return null; }
  }

  /* ---------- 3) WKWebView 에서 window.open('_blank') 대체 (같은 문서의 해시 이동) ---------- */
  var hashFromLink = function (url) {
    if (typeof url !== 'string') return '';
    var base = location.href.split('#')[0];
    if (url.indexOf(base) === 0) {
      var i = url.indexOf('#');
      return i >= 0 ? url.slice(i) : '';
    }
    return '';
  };
  var goHash = function (hash) {
    if (!hash) return false;
    if (location.hash === hash) {
      try { window.dispatchEvent(new HashChangeEvent('hashchange')); } catch (e) {}
    } else {
      location.hash = hash;
    }
    return true;
  };
  var origOpen = window.open;
  window.open = function (url) {
    var h = hashFromLink(url);
    if (h) { goHash(h); return null; }
    return origOpen ? origOpen.apply(window, arguments) : null;
  };

  /* ---------- 4) 봉인 완료 알림 (봉인 버튼 → 완료 화면 감지) ---------- */
  var sealPendingUntil = 0;
  function watchDone() {
    if (!document.body || typeof MutationObserver !== 'function') return;
    var obs = new MutationObserver(function () {
      if (Date.now() > sealPendingUntil) return;
      if (document.getElementById('write-done')) {
        sealPendingUntil = 0;
        notify('SUCCESS');
      }
    });
    try { obs.observe(document.body, { childList: true, subtree: true }); } catch (e) {}
  }
  if (document.body) watchDone();
  else document.addEventListener('DOMContentLoaded', watchDone);

  /* ---------- 5) 탭 동작 가로채기 (capture 단계) ---------- */
  function onCaptureClick(e) {
    var t = e.target;
    if (!t || typeof t.closest !== 'function') return;
    var el = t.closest('[data-act]');
    if (!el) return;
    var act = el.dataset ? el.dataset.act : '';

    // (a) 기기로 공유하기 → iOS 네이티브 공유 시트
    if (act === 'system-share' && Share) {
      var res = getWriteResult();
      if (res && res.link) {
        e.preventDefault();
        e.stopPropagation();
        tick();
        try {
          Share.share({
            title: '소통(SOTONG) · 시간을 뛰어넘는 메시지',
            text: '안나님이 보낸 미래의 편지가 도착 예정이에요',
            url: res.link,
            dialogTitle: '편지 공유하기'
          }).catch(function () { /* 사용자가 닫아도 조용히 */ });
        } catch (err) {}
        return;
      }
    }

    // (b) 받는 사람 화면 미리보기 → 같은 창에서 해시 이동
    if (act === 'open-share-preview') {
      var r2 = getWriteResult();
      var link = r2 && (r2.previewLink || (r2.remoteId ? (location.href.split('#')[0] + '#l=' + r2.remoteId) : ''));
      var h = hashFromLink(link);
      if (h) {
        e.preventDefault();
        e.stopPropagation();
        tick();
        goHash(h);
        return;
      }
    }

    // (c) 햅틱 — 앱 동작은 그대로 진행시킨다
    if (act === 'pick-seal-color' || act === 'pick-seal-word' || act === 'pick-tone' ||
        act === 'pick-mood' || act === 'pick-weather' || act === 'pick-quick' ||
        act === 'pick-dir' || act === 'tab' || act === 'open-arrived' || act === 'kakao-share') {
      tick();
    } else if (act === 'seal-letter') {
      sealPendingUntil = Date.now() + 20000;
      impact('MEDIUM');
    } else if (act === 'env-open') {
      impact('HEAVY');                                  // 왁스 씰 "톡!" 부러지는 순간
      setTimeout(function () { impact('LIGHT'); }, 150); // 봉투가 스르륵 열리는 결
    } else if (act === 'open-just-sealed' || act === 'open-from-countdown' || act === 'open-card') {
      tick();
    }
  }
  document.addEventListener('click', onCaptureClick, true);

  /* ---------- 6) 디버그용 표시 (앱 정보 → 버전 옆에 쓸 수 있게) ---------- */
  try { window.__sotongNative = { version: '1.0.0', plugins: Object.keys(P) }; } catch (e) {}
})();
