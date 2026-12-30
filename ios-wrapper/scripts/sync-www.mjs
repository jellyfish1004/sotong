#!/usr/bin/env node
/**
 * scripts/sync-www.mjs — 「소통」 iOS 래퍼의 www/ 번들 만들기
 *
 * 저장소(jellyfish1004/sotong) 루트의 실제 웹 앱 파일을 ios/www/ 로 복사하고,
 * iOS 앱에서만 동작하는 sotong-native.js 를 index.html 끝에 붙인다.
 * (원격 URL 을 불러오는 방식이 아니라, 웹 파일 전체가 앱 안에 로컬로 들어간다.)
 *
 * + Apple 로그인·보관함 클라우드 백업 모듈(cloud/sotong-cloud.src.js)을 esbuild 로
 *   IIFE 번들(www/sotong-cloud.js)로 만들어 같이 넣는다. (firebase/app + firebase/auth 만
 *   번들 · Firestore 는 REST fetch — 번들이 가볍고 오프라인에서도 앱이 뜬다.)
 *
 * 사용법 (ios/ 폴더 안에서):
 *   node scripts/sync-www.mjs                     # 기본: 부모 폴더(저장소 루트)에서 복사
 *   node scripts/sync-www.mjs --repo <저장소경로>   # 다른 체크아웃에서 복사 (테스트용)
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const WRAPPER = path.resolve(__dirname, '..');

function argValue(name) {
  const i = process.argv.indexOf(name);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : null;
}
const REPO = path.resolve(argValue('--repo') || process.env.SOTONG_REPO_ROOT || path.resolve(WRAPPER, '..'));
const WWW = path.join(WRAPPER, 'www');

const COPIES = ['index.html', 'icon-512.png', 'apple-touch-icon.png', 'privacy.html', 'support.html'];
const AUDIO_SRC = path.join(REPO, 'assets', 'audio');
const AUDIO_DEST = path.join(WWW, 'assets', 'audio');
const BRIDGE = 'sotong-native.js';
const BRIDGE_TAG = '<script src="sotong-native.js" defer></script>';
const CLOUD_SRC = path.join(WRAPPER, 'cloud', 'sotong-cloud.src.js');
const CLOUD_OUT = path.join(WWW, 'sotong-cloud.js');
const CLOUD_TAG = '<script src="sotong-cloud.js" defer></script>';

const missing = COPIES.filter((f) => !fs.existsSync(path.join(REPO, f)));
if (missing.length) {
  console.error(`[sync-www] 저장소 루트(${REPO})에 필요한 파일이 없습니다: ${missing.join(', ')}`);
  console.error('[sync-www] repo 루트에 privacy.html / support.html 이 먼저 있어야 합니다.');
  process.exit(1);
}

fs.mkdirSync(WWW, { recursive: true });
for (const f of COPIES) {
  fs.copyFileSync(path.join(REPO, f), path.join(WWW, f));
}
fs.copyFileSync(path.join(WRAPPER, BRIDGE), path.join(WWW, BRIDGE));

/* ---------- 종이 소리 MP3 (assets/audio → www/assets/audio) ---------- */
if (fs.existsSync(AUDIO_SRC)) {
  fs.rmSync(AUDIO_DEST, { recursive: true, force: true });
  fs.mkdirSync(AUDIO_DEST, { recursive: true });
  const audioFiles = fs.readdirSync(AUDIO_SRC).filter((f) => f.toLowerCase().endsWith('.mp3')).sort();
  if (!audioFiles.length) {
    console.error(`[sync-www] ${AUDIO_SRC} 에 .mp3 파일이 없습니다.`);
    process.exit(1);
  }
  for (const f of audioFiles) {
    fs.copyFileSync(path.join(AUDIO_SRC, f), path.join(AUDIO_DEST, f));
  }
  console.log(`[sync-www] assets/audio → ${AUDIO_DEST} (${audioFiles.join(', ')})`);
} else {
  console.error(`[sync-www] 종이 소리 폴더가 없습니다: ${AUDIO_SRC}`);
  process.exit(1);
}

/* ---------- 클라우드 번들 (firebase/app + firebase/auth → IIFE, 전역 window.SotongCloud) ---------- */
if (fs.existsSync(CLOUD_SRC)) {
  await build({
    entryPoints: [CLOUD_SRC],
    bundle: true,
    minify: true,
    format: 'iife',
    target: ['safari16'],
    legalComments: 'none',
    outfile: CLOUD_OUT,
    logLevel: 'warning'
  });
  console.log(`[sync-www] sotong-cloud.js 번들 완성 (${(fs.statSync(CLOUD_OUT).size / 1024).toFixed(0)} KB)`);
} else {
  console.error(`[sync-www] 클라우드 모듈 소스가 없습니다: ${CLOUD_SRC}`);
  process.exit(1);
}

// index.html 에 브리지 + 클라우드 스크립트 1회 주입 (이미 있으면 건드리지 않음)
const idxPath = path.join(WWW, 'index.html');
let html = fs.readFileSync(idxPath, 'utf8');
function injectTag(src, tag, label) {
  if (html.includes(src)) {
    console.log(`[sync-www] ${label} 는 이미 주입되어 있습니다`);
    return;
  }
  const pos = html.lastIndexOf('</body>');
  if (pos < 0) {
    console.error(`[sync-www] index.html 에 </body> 가 없어 ${label} 를 넣지 못했습니다.`);
    process.exit(1);
  }
  html = html.slice(0, pos) + '  ' + tag + '\n' + html.slice(pos);
  console.log(`[sync-www] ${label} 주입 완료`);
}
injectTag(BRIDGE, BRIDGE_TAG, BRIDGE);
injectTag('sotong-cloud.js', CLOUD_TAG, 'sotong-cloud.js');
fs.writeFileSync(idxPath, html, 'utf8');

function sumDir(dir) {
  let n = 0;
  let count = 0;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) { const r = sumDir(p); n += r.n; count += r.count; }
    else { n += fs.statSync(p).size; count += 1; }
  }
  return { n, count };
}
const total = sumDir(WWW);
console.log(`[sync-www] ${REPO} → ${WWW} (${total.count}개 파일, ${(total.n / 1024).toFixed(0)} KB)`);
