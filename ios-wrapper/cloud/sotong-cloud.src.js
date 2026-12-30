/*!
 * sotong-cloud.src.js — 「소통(SOTONG)」 iOS(Apple 로그인 + 보관함 클라우드 백업) 모듈
 *
 * · esbuild 로 IIFE 번들(www/sotong-cloud.js)을 만들어 iOS 앱 번들에 로컬 포함한다.
 * · Capacitor 네이티브(iOS 앱)에서만 window.SotongCloud 를 정의한다.
 *   웹 브라우저(github.io)에서는 아무것도 정의하지 않으므로 index.html 은 로컬 전용으로 동작한다.
 * · Firebase: sotong-app-d9d39 (asia-northeast3 서울) · Auth(Apple) + Cloud Firestore REST
 *   - users/{uid}                                  : 프로필/백업 메타
 *   - users/{uid}/backups/latest · backups/prev    : 보관함 백업 2슬롯
 * · API 키는 Firebase Web 의 공개 클라이언트 식별자(비밀 키 아님). 실제 접근 제어는
 *   Firebase 보안 규칙(본인 UID get/create/update/delete 만 · list 금지)이 담당한다.
 */
import { initializeApp } from 'firebase/app';
import {
  initializeAuth,
  getAuth,
  indexedDBLocalPersistence,
  OAuthProvider,
  signInWithCredential,
  signOut as fbSignOut,
  onAuthStateChanged,
  deleteUser
} from 'firebase/auth';

const FIREBASE_CONFIG = {
  apiKey: 'AIzaSyAEZqDzAlwq50wAOKi8gxUCNIwKTy98RL0',
  authDomain: 'sotong-app-d9d39.firebaseapp.com',
  projectId: 'sotong-app-d9d39',
  storageBucket: 'sotong-app-d9d39.firebasestorage.app',
  messagingSenderId: '976404992484',
  appId: '1:976404992484:web:3f09680ee523add6dc37f1'
};
const APP_VERSION = '1.0.1';
const APPLE_CLIENT_ID = 'com.anna.sotong';
const APPLE_SCOPES = ''; // 이메일·이름은 요청하지 않음(Apple → Firebase 사용자 ID 만 사용)

const JSON_ENC_MAX_BYTES = 400000;   // encoding:'json' 일 때 JSON 원문 UTF-8 바이트 상한
const B64_MAX_CHARS = 700000;        // encoding:'gzip+base64' 일 때 payload 문자열 상한

(function () {
  'use strict';

  var Cap = window.Capacitor;
  var isNative = !!(Cap && typeof Cap.isNativePlatform === 'function' && Cap.isNativePlatform());
  if (!isNative) return; // 웹 브라우저: 클라우드 모듈 비활성 (로컬 전용)

  /* ---------- Firebase 앱 · Auth ---------- */
  var app = initializeApp(FIREBASE_CONFIG);
  var auth;
  try {
    auth = initializeAuth(app, { persistence: indexedDBLocalPersistence });
  } catch (e) {
    try { auth = getAuth(app); } catch (e2) { auth = null; }
  }
  if (!auth) return;

  var st = { ready: false, signedIn: false, uid: '' };
  var listeners = [];
  var busy = false;
  var signingIn = false;

  function snapshot() {
    return { ready: st.ready, signedIn: st.signedIn, uid: st.uid };
  }
  function emit() {
    var s = snapshot();
    listeners.slice().forEach(function (cb) { try { cb(s); } catch (e) {} });
  }
  onAuthStateChanged(auth, function (u) {
    st.ready = true;
    st.signedIn = !!u;
    st.uid = u ? u.uid : '';
    emit();
  });

  /* ---------- 유틸 ---------- */
  function sha256Hex(str) {
    if (window.__sotong && typeof window.__sotong.sha256Hex === 'function') {
      return Promise.resolve(window.__sotong.sha256Hex(str));
    }
    return Promise.reject(new Error('sha256-unavailable'));
  }
  function randomNonce() {
    var A = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
    var s = '';
    var a = new Uint8Array(32);
    if (window.crypto && crypto.getRandomValues) crypto.getRandomValues(a);
    else for (var i = 0; i < 32; i++) a[i] = Math.floor(Math.random() * 256);
    for (var j = 0; j < 32; j++) s += A[a[j] % A.length];
    return s;
  }
  function utf8Bytes(s) { return new TextEncoder().encode(s); }
  function b64FromBytes(u8) {
    var CH = 0x8000, out = '';
    for (var i = 0; i < u8.length; i += CH) out += String.fromCharCode.apply(null, u8.subarray(i, i + CH));
    return btoa(out);
  }
  function bytesFromB64(s) {
    var bin = atob(s);
    var u8 = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
    return u8;
  }
  function gzipBytes(u8) {
    var cs = new CompressionStream('gzip');
    var w = cs.writable.getWriter();
    w.write(u8); w.close();
    return new Response(cs.readable).arrayBuffer().then(function (buf) { return new Uint8Array(buf); });
  }
  function gunzipBytes(u8) {
    var ds = new DecompressionStream('gzip');
    var w = ds.writable.getWriter();
    w.write(u8); w.close();
    return new Response(ds.readable).arrayBuffer().then(function (buf) { return new Uint8Array(buf); });
  }

  /* ---------- payload 인코딩 (규칙 상한과 일치) ---------- */
  async function encodePayload(jsonStr) {
    var raw = utf8Bytes(jsonStr);
    if (raw.length <= JSON_ENC_MAX_BYTES) {
      return { encoding: 'json', payload: jsonStr, bytes: raw.length };
    }
    if (typeof CompressionStream !== 'function' || typeof DecompressionStream !== 'function') {
      return { error: 'tooBig' };
    }
    try {
      var b64 = b64FromBytes(await gzipBytes(raw));
      if (b64.length > B64_MAX_CHARS) return { error: 'tooBig' };
      return { encoding: 'gzip+base64', payload: b64, bytes: b64.length };
    } catch (e) { return { error: 'tooBig' }; }
  }
  async function decodePayload(encoding, payload) {
    if (encoding === 'json') return payload;
    if (encoding === 'gzip+base64') {
      if (typeof DecompressionStream !== 'function') {
        throw Object.assign(new Error('unsupported'), { code: 'unsupported' });
      }
      var bytes = await gunzipBytes(bytesFromB64(payload));
      return new TextDecoder().decode(bytes);
    }
    throw Object.assign(new Error('corrupt'), { code: 'corrupt' });
  }

  /* ---------- Firestore REST ---------- */
  var FS_BASE = 'https://firestore.googleapis.com/v1/projects/' + FIREBASE_CONFIG.projectId + '/databases/(default)/documents/';
  function idToken(force) {
    var u = auth.currentUser;
    if (!u) return Promise.reject(Object.assign(new Error('signedOut'), { code: 'auth' }));
    return u.getIdToken(!!force);
  }
  function fsUrl(path) {
    return FS_BASE + path.split('/').map(encodeURIComponent).join('/') + '?key=' + encodeURIComponent(FIREBASE_CONFIG.apiKey);
  }
  async function fsFetch(path, init) {
    var ctl = new AbortController();
    var t = setTimeout(function () { ctl.abort(); }, 15000);
    try {
      var tok = await idToken(false);
      var headers = Object.assign({ Authorization: 'Bearer ' + tok }, (init && init.headers) || {});
      var res;
      try {
        res = await fetch(fsUrl(path), Object.assign({ cache: 'no-store' }, init || {}, { headers: headers, signal: ctl.signal }));
      } catch (e) {
        throw Object.assign(new Error('network'), { code: 'offline' });
      }
      return res;
    } finally { clearTimeout(t); }
  }
  function V_s(v) { return { stringValue: String(v == null ? '' : v) }; }
  function V_i(v) { return { integerValue: String(Math.round(Number(v) || 0)) }; }
  function V_ts(ms) { return { timestampValue: new Date(ms).toISOString() }; }
  function V_map(obj) {
    var f = {};
    Object.keys(obj).forEach(function (k) { f[k] = V_i(obj[k]); });
    return { mapValue: { fields: f } };
  }
  function D_s(f, k) { return f && f[k] && typeof f[k].stringValue === 'string' ? f[k].stringValue : ''; }
  function D_i(f, k) { return f && f[k] ? Number(f[k].integerValue || 0) : 0; }
  function D_ts(f, k) { return f && f[k] && f[k].timestampValue ? new Date(f[k].timestampValue).getTime() : 0; }
  function D_map(f, k) {
    var out = {};
    var m = (f && f[k] && f[k].mapValue && f[k].mapValue.fields) || {};
    Object.keys(m).forEach(function (kk) { out[kk] = Number(m[kk].integerValue || 0); });
    return out;
  }

  async function fsGetDoc(path) {
    var r = await fsFetch(path, { method: 'GET' });
    if (r.status === 404) return null;
    if (r.status === 401 || r.status === 403) throw Object.assign(new Error('auth'), { code: 'auth' });
    if (!r.ok) throw Object.assign(new Error('fs-' + r.status), { code: 'unknown' });
    var j = await r.json();
    return j && j.fields ? j.fields : null;
  }
  async function fsPatchDoc(path, fields) {
    var mask = Object.keys(fields).map(function (k) { return 'updateMask.fieldPaths=' + encodeURIComponent(k); }).join('&');
    var r = await fsFetch(path + '&' + mask, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ fields: fields })
    });
    if (r.status === 401 || r.status === 403) throw Object.assign(new Error('auth'), { code: 'auth' });
    if (!r.ok) throw Object.assign(new Error('fs-' + r.status), { code: 'unknown' });
    return r.json();
  }
  async function fsDeleteDoc(path) {
    var r = await fsFetch(path, { method: 'DELETE' });
    if (r.status === 401 || r.status === 403) throw Object.assign(new Error('auth'), { code: 'auth' });
    if (r.status === 404) return true;
    if (!r.ok) throw Object.assign(new Error('fs-' + r.status), { code: 'unknown' });
    return true;
  }

  /* ---------- Apple 로그인 ---------- */
  function mapAuthError(e) {
    var c = String((e && e.code) || '');
    var m = String((e && e.message) || '');
    if (c === 'auth/network-request-failed' || /network/i.test(m)) return { ok: false, code: 'offline', firebaseCode: c, message: m };
    if (c === 'auth/canceled-popup-closed') return { ok: false, code: 'cancel' };
    if (c === 'auth/requires-recent-login' || c === 'auth/invalid-credential' || c === 'auth/user-token-expired' ||
        c === 'auth/account-exists-with-different-credential' || c === 'auth/operation-not-allowed' ||
        c === 'auth/invalid-oauth-client-id' || c === 'auth/invalid-oauth-provider' || c === 'auth/missing-or-invalid-nonce') {
      return { ok: false, code: 'auth', firebaseCode: c, message: m };
    }
    return { ok: false, code: 'unknown', firebaseCode: c, message: m };
  }
  async function signIn() {
    var P = (window.Capacitor && window.Capacitor.Plugins) || {};
    var ASI = P.SignInWithApple;
    if (!ASI || typeof ASI.authorize !== 'function') return { ok: false, code: 'unavailable' };
    if (signingIn) return { ok: false, code: 'busy' };
    signingIn = true;
    try {
      var rawNonce = randomNonce();
      var hashed = await sha256Hex(rawNonce);
      var res;
      try {
        res = await ASI.authorize({
          clientId: APPLE_CLIENT_ID,
          redirectURI: '',
          scopes: APPLE_SCOPES,
          state: rawNonce.slice(0, 16),
          nonce: hashed
        });
      } catch (e) {
        var ec = (e && e.code != null) ? String(e.code) : '';
        var em = String((e && e.message) || '');
        // 사용자가 실제로 취소한 경우만 조용히 무시한다.
        // ASAuthorizationError.canceled = 1001 · Swift 패치에서는 code 'canceled'
        // ASAuthorizationError.unknown = 1000 등 나머지 오류는 실제 코드·메시지를 그대로 돌려준다.
        if (ec === 'canceled' || ec === 'cancel' || ec === '1001') return { ok: false, code: 'cancel' };
        var appleCode = '';
        var am = ec.match(/^apple-(\d+)$/) || ec.match(/^(100\d)$/) || em.match(/AuthorizationError[^0-9]{0,40}(\d{4})/i) || em.match(/\berror\s+(100\d)\b/i);
        if (am) appleCode = am[1];
        return { ok: false, code: 'apple_error', errorCode: ec || 'unknown', appleCode: appleCode, message: em };
      }
      var idTokenStr = res && res.response && res.response.identityToken;
      if (!idTokenStr) return { ok: false, code: 'apple_error', errorCode: 'no_token', appleCode: '', message: 'Apple에서 identityToken을 받지 못했어요.' };
      var provider = new OAuthProvider('apple.com');
      var cred = provider.credential({ idToken: idTokenStr, rawNonce: rawNonce });
      var uc = await signInWithCredential(auth, cred);
      st.ready = true;
      st.signedIn = true;
      st.uid = uc && uc.user ? uc.user.uid : '';
      emit();
      return { ok: true, uid: st.uid };
    } catch (e) {
      return mapAuthError(e);
    } finally { signingIn = false; }
  }
  async function signOut() {
    try { await fbSignOut(auth); } catch (e) { return { ok: false, code: 'unknown' }; }
    return { ok: true };
  }

  /* ---------- 프로필 users/{uid} ---------- */
  async function ensureProfile(now) {
    var uid = st.uid;
    if (!uid) return { ok: false, code: 'auth' };
    var ts = now || Date.now();
    try {
      var cur = await fsGetDoc('users/' + uid);
      if (!cur) {
        await fsPatchDoc('users/' + uid, {
          schema: V_i(1),
          createdAt: V_ts(ts),
          updatedAt: V_ts(ts),
          lastBackupAt: V_ts(ts),
          appVersion: V_s(APP_VERSION)
        });
      } else {
        await fsPatchDoc('users/' + uid, {
          schema: V_i(1),
          createdAt: { timestampValue: (cur.createdAt && cur.createdAt.timestampValue) || new Date(ts).toISOString() },
          updatedAt: V_ts(ts),
          lastBackupAt: V_ts(ts),
          appVersion: V_s(APP_VERSION)
        });
      }
      return { ok: true };
    } catch (e) { return { ok: false, code: (e && e.code) || 'unknown' }; }
  }

  /* ---------- 백업 저장 (latest · prev) ---------- */
  function metaOf(slot, f) {
    return {
      slot: slot,
      createdAt: D_ts(f, 'createdAt'),
      updatedAt: D_ts(f, 'updatedAt'),
      bytes: D_i(f, 'bytes'),
      encoding: D_s(f, 'encoding'),
      checksum: D_s(f, 'checksum'),
      counts: D_map(f, 'counts'),
      appVersion: D_s(f, 'appVersion')
    };
  }
  async function saveBackup(arg) {
    var uid = st.uid;
    if (!uid) return { ok: false, code: 'auth' };
    if (busy) return { ok: false, code: 'busy' };
    busy = true;
    try {
      var jsonStr = arg.jsonStr, checksum = arg.checksum, counts = arg.counts;
      var enc = await encodePayload(jsonStr);
      var stripped = false;
      if (enc.error === 'tooBig' && typeof arg.strip === 'function') {
        var v = await arg.strip();
        if (v && v.jsonStr) {
          enc = await encodePayload(v.jsonStr);
          if (!enc.error) {
            jsonStr = v.jsonStr; checksum = v.checksum; counts = v.counts; stripped = true;
          }
        }
      }
      if (enc.error) return { ok: false, code: enc.error };

      var latestPath = 'users/' + uid + '/backups/latest';
      var prevPath = 'users/' + uid + '/backups/prev';
      var old;
      try { old = await fsGetDoc(latestPath); }
      catch (e) { return { ok: false, code: (e && e.code) || 'unknown' }; }

      if (old && D_s(old, 'checksum') === checksum) {
        return {
          ok: true, skipped: true, at: D_ts(old, 'createdAt') || Date.now(),
          checksum: checksum, counts: D_map(old, 'counts'),
          encoding: D_s(old, 'encoding'), photosStripped: D_i(D_map(old, 'counts'), 'omittedPhotos') > 0
        };
      }
      var now = Date.now();
      try {
        if (old) {
          await fsPatchDoc(prevPath, {
            schema: V_i(1),
            uid: V_s(uid),
            createdAt: { timestampValue: old.createdAt.timestampValue },
            updatedAt: { timestampValue: old.updatedAt.timestampValue },
            appVersion: V_s(D_s(old, 'appVersion') || APP_VERSION),
            encoding: V_s(D_s(old, 'encoding')),
            bytes: V_i(D_i(old, 'bytes')),
            checksum: V_s(D_s(old, 'checksum')),
            counts: { mapValue: { fields: old.counts.mapValue.fields } },
            payload: V_s(D_s(old, 'payload'))
          });
        }
        await fsPatchDoc(latestPath, {
          schema: V_i(1),
          uid: V_s(uid),
          createdAt: V_ts(now),
          updatedAt: V_ts(now),
          appVersion: V_s(APP_VERSION),
          encoding: V_s(enc.encoding),
          bytes: V_i(enc.bytes),
          checksum: V_s(checksum),
          counts: V_map(counts),
          payload: V_s(enc.payload)
        });
      } catch (e) { return { ok: false, code: (e && e.code) || 'unknown' }; }
      await ensureProfile(now).catch(function () {});
      return {
        ok: true, at: now, checksum: checksum, counts: counts,
        encoding: enc.encoding, photosStripped: stripped
      };
    } catch (e) {
      return { ok: false, code: (e && e.code) || 'unknown' };
    } finally { busy = false; }
  }

  async function loadBackups() {
    var uid = st.uid;
    if (!uid) return { ok: false, code: 'auth' };
    try {
      var pair = await Promise.all([
        fsGetDoc('users/' + uid + '/backups/latest'),
        fsGetDoc('users/' + uid + '/backups/prev')
      ]);
      return {
        ok: true,
        latest: pair[0] ? metaOf('latest', pair[0]) : null,
        prev: pair[1] ? metaOf('prev', pair[1]) : null
      };
    } catch (e) { return { ok: false, code: (e && e.code) || 'unknown' }; }
  }

  async function loadBackupPayload(slot) {
    var uid = st.uid;
    if (!uid) return { ok: false, code: 'auth' };
    if (slot !== 'latest' && slot !== 'prev') return { ok: false, code: 'noBackup' };
    try {
      var f = await fsGetDoc('users/' + uid + '/backups/' + slot);
      if (!f) return { ok: false, code: 'noBackup' };
      var encoding = D_s(f, 'encoding');
      var payload = D_s(f, 'payload');
      var checksum = D_s(f, 'checksum');
      var meta = metaOf(slot, f);
      var jsonStr;
      try { jsonStr = await decodePayload(encoding, payload); }
      catch (e) { return { ok: false, code: (e && e.code) || 'corrupt' }; }
      var hash = '';
      try { hash = await sha256Hex(jsonStr); } catch (e) { hash = ''; }
      if (!hash || hash !== checksum) return { ok: false, code: 'corrupt' };
      var parsed;
      try { parsed = JSON.parse(jsonStr); } catch (e) { return { ok: false, code: 'corrupt' }; }
      return { ok: true, payload: parsed, meta: meta, encoding: encoding };
    } catch (e) { return { ok: false, code: (e && e.code) || 'unknown' }; }
  }

  /* ---------- 계정 삭제 (App Store 5.1.1(v)) ---------- */
  async function deleteAccount() {
    var uid = st.uid;
    if (!uid) return { ok: false, code: 'auth' };
    if (busy) return { ok: false, code: 'busy' };
    busy = true;
    try {
      var fresh = await signIn();          // Apple 재인증(새 nonce) → 최근 로그인 요건 충족
      if (!fresh.ok) return fresh;
      if (fresh.uid !== uid) return { ok: false, code: 'differentAccount' };
      try {
        await idToken(true);
        await fsDeleteDoc('users/' + uid + '/backups/latest');
        await fsDeleteDoc('users/' + uid + '/backups/prev');
        await fsDeleteDoc('users/' + uid);
      } catch (e) { return { ok: false, code: (e && e.code) || 'unknown' }; }
      try {
        var u = auth.currentUser;
        if (u) await deleteUser(u);
      } catch (e) { return { ok: false, code: (mapAuthError(e) || {}).code || 'unknown' }; }
      try { await fbSignOut(auth); } catch (e) { /* 이미 삭제됨 */ }
      st.signedIn = false; st.uid = '';
      emit();
      return { ok: true };
    } finally { busy = false; }
  }

  window.SotongCloud = {
    available: true,
    version: APP_VERSION,
    onState: function (cb) { if (typeof cb === 'function') listeners.push(cb); },
    offState: function (cb) { listeners = listeners.filter(function (x) { return x !== cb; }); },
    restoreSession: function () {
      if (typeof auth.authStateReady === 'function') {
        return auth.authStateReady().then(snapshot);
      }
      return Promise.resolve(snapshot());
    },
    signIn: signIn,
    signOut: signOut,
    ensureProfile: ensureProfile,
    saveBackup: saveBackup,
    loadBackups: loadBackups,
    loadBackupPayload: loadBackupPayload,
    deleteAccount: deleteAccount,
    _test: {
      encodePayload: encodePayload,
      decodePayload: decodePayload,
      randomNonce: randomNonce,
      config: FIREBASE_CONFIG,
      limits: { JSON_ENC_MAX_BYTES: JSON_ENC_MAX_BYTES, B64_MAX_CHARS: B64_MAX_CHARS }
    }
  };
})();
