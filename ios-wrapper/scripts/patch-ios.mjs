#!/usr/bin/env node
/**
 * scripts/patch-ios.mjs — `cap add ios` 가 만든 기본 Xcode 프로젝트에 「소통」 설정을 입힌다.
 * (여러 번 실행해도 안전 · idempotent)
 *
 *   1) Info.plist
 *      - NSPhotoLibraryUsageDescription / NSCameraUsageDescription (사진 첨부·촬영 안내 문구)
 *      - ITSAppUsesNonExemptEncryption = false (HTTPS 표준 암호화만 사용 → 수출 신고 질문 건너뜀)
 *      - UIUserInterfaceStyle = Light (아이보리 라이트 화면 고정)
 *      - UISupportedInterfaceOrientations = 세로(Portrait)만
 *   2) AppIcon.appiconset/AppIcon-512@2x.png ← assets/appicon-1024.png (1024×1024, 알파 없음)
 *   3) Splash.imageset/splash-2732x2732*.png ← assets/splash-2732x2732.png
 *   4) App.xcodeproj/project.pbxproj
 *      - TARGETED_DEVICE_FAMILY = 1 (iPhone 전용 — iPad 스크린샷·레이아웃 요구 제거)
 *      - MARKETING_VERSION = 1.0.5
 *      - CODE_SIGN_ENTITLEMENTS = App/App.entitlements (Debug/Release 2곳) + SystemCapabilities(SignInWithApple)
 *   5) App/App.entitlements — Sign in with Apple 자격 증명
 *      - com.apple.developer.applesignin = [Default]
 *   6) (idempotent) @capacitor-community/apple-sign-in Swift 하드닝
 *      - identityToken force-unwrap 제거 · 사용자 취소를 코드('canceled')로 구분
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const WRAPPER = path.resolve(__dirname, '..');
// `cap add ios` 는 래퍼 폴더 안의 ios/App 에 Xcode 프로젝트를 만든다 (repo 에서는 ios-wrapper/ios/App).
const APP = path.join(WRAPPER, 'ios', 'App');
const INFO = path.join(APP, 'App', 'Info.plist');
const PBX = path.join(APP, 'App.xcodeproj', 'project.pbxproj');
const ASSETS = path.join(APP, 'App', 'Assets.xcassets');
const ICON_DST = path.join(ASSETS, 'AppIcon.appiconset', 'AppIcon-512@2x.png');
const SPLASH_DIR = path.join(ASSETS, 'Splash.imageset');
const ICON_SRC = path.join(WRAPPER, 'assets', 'appicon-1024.png');
const SPLASH_SRC = path.join(WRAPPER, 'assets', 'splash-2732x2732.png');
const ENTITLEMENTS = path.join(APP, 'App', 'App.entitlements');
const ENTITLEMENTS_XML = [
  '<?xml version="1.0" encoding="UTF-8"?>',
  '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">',
  '<plist version="1.0">',
  '<dict>',
  '\t<key>com.apple.developer.applesignin</key>',
  '\t<array>',
  '\t\t<string>Default</string>',
  '\t</array>',
  '</dict>',
  '</plist>',
  ''
].join('\n');
const APPLE_PLUGIN_SWIFT = path.join(WRAPPER, 'node_modules', '@capacitor-community', 'apple-sign-in', 'ios', 'Sources', 'SignInWithApple', 'Plugin.swift');

function fail(msg) { console.error('[patch-ios] ' + msg); process.exit(1); }
function pngSize(file) {
  const b = fs.readFileSync(file);
  const sig = b.subarray(0, 8).toString('hex');
  if (sig !== '89504e470d0a1a0a') return null;
  const colorType = b[25]; // 2 = RGB (알파 없음), 6 = RGBA
  return { w: b.readUInt32BE(16), h: b.readUInt32BE(20), colorType };
}

if (!fs.existsSync(INFO)) fail(`Xcode 프로젝트가 없습니다 (${APP}). 먼저 'npx cap add ios' 를 실행하세요.`);
if (!fs.existsSync(ICON_SRC)) fail(`아이콘 원본이 없습니다: ${ICON_SRC}`);
if (!fs.existsSync(SPLASH_SRC)) fail(`스플래시 원본이 없습니다: ${SPLASH_SRC}`);

const icon = pngSize(ICON_SRC);
if (!icon || icon.w !== 1024 || icon.h !== 1024) fail(`아이콘은 1024×1024 PNG 여야 합니다: ${JSON.stringify(icon)}`);
if (icon.colorType !== 2) fail(`아이콘에 알파 채널이 있습니다(colorType=${icon.colorType}). RGB(알파 없음)로 저장하세요.`);

let changed = [];

/* ---------- 1) Info.plist ---------- */
let xml = fs.readFileSync(INFO, 'utf8');
const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const ins = (x, block) => { const i = x.lastIndexOf('</dict>'); return x.slice(0, i) + block + x.slice(i); };

function setString(x, key, val) {
  const tag = `<key>${key}</key>`;
  if (!x.includes(tag)) return ins(x, `\t${tag}\n\t<string>${esc(val)}</string>\n`);
  const re = new RegExp(`(${tag}\\s*)<string>[\\s\\S]*?</string>`);
  if (!re.test(x)) return x; // 이미 bool 등 다른 타입이면 그대로 둠
  return x.replace(re, `$1<string>${esc(val)}</string>`);
}
function setBool(x, key, val) {
  const tag = `<key>${key}</key>`;
  const b = val ? '<true/>' : '<false/>';
  if (!x.includes(tag)) return ins(x, `\t${tag}\n\t${b}\n`);
  const re = new RegExp(`(${tag}\\s*)(<true/>|<false/>)`);
  return x.replace(re, `$1${b}`);
}

let next = xml;
next = setString(next, 'NSPhotoLibraryUsageDescription', '편지에 첨부할 사진을 고르기 위해 사진 보관함을 사용해요.');
next = setString(next, 'NSCameraUsageDescription', '편지에 넣을 사진을 그 자리에서 찍을 때 카메라를 사용해요.');
next = setBool(next, 'ITSAppUsesNonExemptEncryption', false);
next = setString(next, 'UIUserInterfaceStyle', 'Light');
const ORNT = /(<key>UISupportedInterfaceOrientations<\/key>\s*<array>)([\s\S]*?)(<\/array>)/;
if (ORNT.test(next)) {
  next = next.replace(ORNT, '$1\n\t\t<string>UIInterfaceOrientationPortrait</string>\n\t$3');
}
if (next !== xml) { fs.writeFileSync(INFO, next, 'utf8'); changed.push('Info.plist'); }

/* ---------- 2) App icon ---------- */
if (!fs.existsSync(path.dirname(ICON_DST))) fail(`AppIcon.appiconset 이 없습니다: ${path.dirname(ICON_DST)}`);
const prevIcon = fs.existsSync(ICON_DST) ? fs.readFileSync(ICON_DST) : null;
const newIcon = fs.readFileSync(ICON_SRC);
if (!prevIcon || !prevIcon.equals(newIcon)) { fs.writeFileSync(ICON_DST, newIcon); changed.push('AppIcon (1024)'); }

/* ---------- 3) Splash ---------- */
if (fs.existsSync(SPLASH_DIR)) {
  const splash = fs.readFileSync(SPLASH_SRC);
  for (const name of ['splash-2732x2732.png', 'splash-2732x2732-1.png', 'splash-2732x2732-2.png']) {
    const dst = path.join(SPLASH_DIR, name);
    const prev = fs.existsSync(dst) ? fs.readFileSync(dst) : null;
    if (!prev || !prev.equals(splash)) { fs.writeFileSync(dst, splash); changed.push(name); }
  }
} else {
  console.warn('[patch-ios] Splash.imageset 이 없어 스플래시는 건너뜁니다(프로젝트 구조 확인 필요).');
}

/* ---------- 4) Sign in with Apple entitlements ---------- */
if (!fs.existsSync(ENTITLEMENTS) || fs.readFileSync(ENTITLEMENTS, 'utf8') !== ENTITLEMENTS_XML) {
  fs.writeFileSync(ENTITLEMENTS, ENTITLEMENTS_XML, 'utf8');
  changed.push('App.entitlements');
}

/* ---------- 5) project.pbxproj ---------- */
function addEntitlementSettings(pbxIn) {
  let out = pbxIn;
  if (!/CODE_SIGN_ENTITLEMENTS = App\/App\.entitlements;/.test(out)) {
    out = out.replace(/(\t\t\t\tINFOPLIST_FILE = App\/Info\.plist;\n)/g,
      '$1\t\t\t\tCODE_SIGN_ENTITLEMENTS = App/App.entitlements;\n');
  }
  if (!/com\.apple\.SignInWithApple = \{/.test(out)) {
    out = out.replace(/(ProvisioningStyle = Automatic;\n)(\t\t\t\t\t\};)/,
      '$1\t\t\t\t\t\tSystemCapabilities = {\n\t\t\t\t\t\t\tcom.apple.SignInWithApple = { enabled = 1; };\n\t\t\t\t\t\t};\n$2');
  }
  return out;
}
let pbx = fs.readFileSync(PBX, 'utf8');
let nextPbx = pbx
  .replace(/TARGETED_DEVICE_FAMILY = "1,2";/g, 'TARGETED_DEVICE_FAMILY = 1;')
  .replace(/MARKETING_VERSION = [0-9]+(?:\.[0-9]+)*;/g, 'MARKETING_VERSION = 1.0.5;');
nextPbx = addEntitlementSettings(nextPbx);
if (nextPbx !== pbx) { fs.writeFileSync(PBX, nextPbx, 'utf8'); changed.push('project.pbxproj'); }

/* ---------- 6) apple-sign-in 플러그인 Swift 하드닝 (idempotent) ---------- */
if (fs.existsSync(APPLE_PLUGIN_SWIFT)) {
  let sw = fs.readFileSync(APPLE_PLUGIN_SWIFT, 'utf8');
  if (!sw.includes('SOTONG_PATCHED')) {
    const before = sw;
    sw = sw.replace(
      '        let result = [\n            "response": [',
      '        // SOTONG_PATCHED — identityToken nil-safe (no force unwrap)\n' +
      '        guard let identityTokenData = appleIDCredential.identityToken,\n' +
      '              let identityToken = String(data: identityTokenData, encoding: .utf8) else {\n' +
      '            call.reject("identity-token-missing", "error")\n' +
      '            self.bridge?.releaseCall(call)\n' +
      '            return\n' +
      '        }\n' +
      '        let authorizationCode = appleIDCredential.authorizationCode.flatMap { String(data: $0, encoding: .utf8) } ?? ""\n' +
      '\n' +
      '        let result = [\n            "response": ['
    );
    sw = sw.replace('"identityToken": String(data: appleIDCredential.identityToken!, encoding: .utf8),', '"identityToken": identityToken,');
    sw = sw.replace('"authorizationCode": String(data: appleIDCredential.authorizationCode!, encoding: .utf8)', '"authorizationCode": authorizationCode');
    sw = sw.replace(
      '        call.reject(error.localizedDescription)',
      '        // SOTONG_PATCHED — distinguish user cancel, and keep domain/code for real errors\n' +
      '        let ns = error as NSError\n' +
      '        if ns.domain == ASAuthorizationError.errorDomain && ns.code == ASAuthorizationError.canceled.rawValue {\n' +
      '            call.reject("canceled", "canceled")\n' +
      '        } else {\n' +
      '            call.reject("\\(ns.domain):\\(ns.code) \\(ns.localizedDescription)", "apple-\\(ns.code)")\n' +
      '        }'
    );
    if (sw !== before) {
      fs.writeFileSync(APPLE_PLUGIN_SWIFT, sw, 'utf8');
      changed.push('apple-sign-in Swift 하드닝');
    } else {
      console.warn('[patch-ios] apple-sign-in Plugin.swift 패턴이 달라 하드닝을 건너뜁니다(JS 취소 처리로 동작).');
    }
  }
} else {
  console.warn('[patch-ios] apple-sign-in 플러그인 소스가 없어 Swift 하드닝을 건너뜁니다.');
}

console.log(changed.length ? `[patch-ios] 적용: ${changed.join(', ')}` : '[patch-ios] 이미 모두 적용되어 있습니다');
