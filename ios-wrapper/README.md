# ios-wrapper — 「소통(SOTONG)」 Capacitor 9 iOS 래퍼

> 저장소 `jellyfish1004/sotong` 에서는 **`ios-wrapper/`** 폴더로 들어갑니다. (이 키트의 `ios-launch/ios-wrapper/` 를 그대로 복사)
> 웹 앱(저장소 루트의 `index.html`)은 **한 줄도 수정하지 않습니다.** 웹 파일을 `www/` 로 복사해 앱 안에 **로컬 번들**로 넣고, iOS 전용 다듬기만 별도 스크립트(`sotong-native.js`)로 얹습니다.

- **Bundle ID**: `com.anna.sotong` · **앱 표시 이름**: `소통` · **버전**: 1.0.4 (빌드 번호는 CI 실행 번호)
- **최소 iOS**: 16.0 (Capacitor 9 기본) · **iPhone 전용 · 세로 화면** · **라이트(아이보리) 고정**
- **의존성**: `@capacitor/core` / `ios` / `cli` `^9.2.1` · `@capacitor/haptics` `^9.0.0` · `@capacitor/share` `^9.0.3` · `@capacitor/status-bar` `^9.0.3` (모두 SPM, CocoaPods 불필요)

---

## 1. 폴더 구조

```
ios-wrapper/
├── package.json / package-lock.json   Capacitor 9.2.1 · Node 24+
├── capacitor.config.json              appId com.anna.sotong · webDir www · 아이보리 배경 · StatusBar
├── sotong-native.js                   iOS 전용 네이티브 브리지 (www/index.html 끝에 <script> 1줄로 붙음)
├── scripts/
│   ├── sync-www.mjs                   저장소 루트 웹 파일 + assets/audio/*.mp3 → www/ 복사 + sotong-native.js 주입
│   └── patch-ios.mjs                  cap add ios 가 만든 Xcode 프로젝트에 소통 설정 패치 (멱등)
├── assets/
│   ├── appicon-1024.png               App Store 아이콘 (1024×1024, RGB, 알파 없음)
│   └── splash-2732x2732.png           런치 스플래시 (아이보리 + 소통 엠블럼)
├── www/                               ← sync-www 가 만든 로컬 번들 (앱 안에 들어가는 실제 화면)
│   ├── index.html                     저장소 루트 index.html + <script src="sotong-native.js" defer>
│   ├── sotong-native.js
│   ├── assets/audio/                  intro-sharak.mp3 · env-open.mp3 · sound-tick.mp3 (실제 종이 소리)
│   ├── icon-512.png · apple-touch-icon.png
│   └── privacy.html · support.html
└── ios/App/                           ← `npx cap add ios` 가 만든 Xcode 프로젝트 (patch-ios 적용 상태로 포함)
    ├── App.xcodeproj/project.pbxproj  com.anna.sotong · MARKETING_VERSION 1.0.4 · TARGETED_DEVICE_FAMILY 1
    ├── App/Info.plist                 사진·카메라 문구 · 수출규정 예외 · Light 고정 · Portrait
    ├── App/Assets.xcassets/AppIcon.appiconset/AppIcon-512@2x.png   ← assets/appicon-1024.png
    ├── App/Assets.xcassets/Splash.imageset/…                       ← assets/splash-2732x2732.png
    └── CapApp-SPM/Package.swift       Capacitor · Haptics · Share · StatusBar (capacitor-ios 는 symlinks/)
```

`ios/App/App/public`, `ios/App/App/capacitor.config.json`, `config.xml` 은 `cap sync` 가 다시 만드는 파일이라 `.gitignore` 에 넣고 키트에도 넣지 않았습니다.

## 2. 로컬에서 하는 일 (참고 · 맥이 없어도 이 3줄까지는 어디서나 재현 가능)

```bash
cd ios-wrapper
npm ci                          # Capacitor 9.2.1 + 플러그인
node scripts/sync-www.mjs      # ../index.html 등 → www/ (+ 브리지 주입)
node scripts/patch-ios.mjs     # Info.plist · 아이콘 · 스플래시 · pbxproj 패치 (몇 번 실행해도 안전)
npx cap sync ios               # www → ios/App/App/public, 플러그인 → Package.swift
```

> 실제 빌드(`xcodebuild archive`)는 macOS 가 필요합니다 → GitHub Actions `macos-latest` 워크플로(`.github/workflows/ios-build.yml`)가 대신합니다. `APP_STORE_CONNECT_SETUP.md` 참고.

## 3. 네이티브 다듬기 (`sotong-native.js`) — 웹앱은 그대로, iOS 앱에서만 켜짐

`window.Capacitor.isNativePlatform()` 이 false(브라우저 · github.io)면 **아무 것도 하지 않습니다**. 앱 본체 JS 를 고치지 않고, capture 단계 클릭 리스너 + 기존 테스트 훅(`window.__sotong.getWriteResult()`)만 사용합니다.

| 기능 | 플러그인 | 동작 |
|---|---|---|
| 상태 표시줄 | `@capacitor/status-bar` | `setStyle({style:'LIGHT'})` = **밝은 배경 위 어두운 글자**, `overlaysWebView: true` (아이보리 `#FBF8F3` 위에 표시줄이 겹침 — 앱 CSS 의 `env(safe-area-inset-*)` 가 그대로 동작). 앱이 다시 보일 때마다 재적용 |
| 상태 바 탭 | (이벤트) | `statusTap` → 맨 위로 부드럽게 스크롤 |
| 햅틱 | `@capacitor/haptics` | 편지지·우표·왁스 씰 색/문구·빠른 날짜·탭 이동 → `selectionChanged()` · **봉인**(`seal-letter`) → `impact('MEDIUM')` → 완료 화면(`#write-done`)이 뜨면 `notification('SUCCESS')` · **봉투 열기**(`env-open`) → `impact('HEAVY')` → 150ms 뒤 `impact('LIGHT')` (왁스 씰이 톡 부러지고 봉투가 열리는 결) |
| 기기로 공유하기 | `@capacitor/share` | `system-share` 클릭을 가로채 `Share.share({title, text, url})` → **iOS 공유 시트**. (WKWebView 에는 `navigator.share` 가 없어 웹 로직만으로는 링크 복사로 떨어짐) |
| 받는 사람 화면 미리보기 | (해시 이동) | `open-share-preview` → WKWebView 에서 막히는 `window.open('_blank')` 대신 `location.hash = '#l=…'`/`#open=…` 으로 같은 창에서 받는 사람 화면 표시. `window.open` 자체도 같은 출처 링크면 해시 이동으로 대체 |
| 카카오 공유 | (웹 로직 유지) | 「카카오톡으로 보내기」는 웹의 Kakao JS SDK 를 그대로 사용. 앱 전환이 막히면 웹 로직이 링크 복사 + 안내 토스트로 대체하고, 사용자는 「기기로 공유하기」로 같은 링크를 보낼 수 있음 |

`Info.plist` 패치(`patch-ios.mjs`): `CFBundleDisplayName=소통`, Portrait only, `NSPhotoLibraryUsageDescription`("편지에 첨부할 사진을 고르기 위해 사진 보관함을 사용해요."), `NSCameraUsageDescription`("편지에 넣을 사진을 그 자리에서 찍을 때 카메라를 사용해요."), `ITSAppUsesNonExemptEncryption=false`, `UIUserInterfaceStyle=Light`.
`project.pbxproj`: `PRODUCT_BUNDLE_IDENTIFIER=com.anna.sotong`(cap add 가 설정), `TARGETED_DEVICE_FAMILY=1`, `MARKETING_VERSION=1.0.4`.

## 4. 알려진 특성 (WKWebView)

- `navigator.vibrate` 없음 → 진동은 위 햅틱 브리지가 담당(웹의 vibrate 호출은 iOS에서 아무 일도 하지 않음 · 중복 없음).
- `navigator.share` 없음 → 「기기로 공유하기」는 Capacitor Share 로 연결.
- `window.open('_blank')` 차단 → 미리보기는 해시 이동으로 처리.
- `<input type="file">` 사진 선택기 · 백업 내보내기(다운로드)는 iOS 동작을 TestFlight 에서 한 번 확인할 것 (`PRE_SUBMIT_CHECKLIST.md` 1-4).
- 외부에서 불러오는 것: Firestore REST API(`firestore.googleapis.com`, 편지 저장·조회·취소) 와 카카오 공유 버튼을 **눌렀을 때만** Kakao JS SDK(`t1.kakaocdn.net`). 그 외에는 전부 앱 안 로컬 파일.

## 5. 업데이트 · 버전 올리기

- **웹 화면만 바뀐 경우**: Actions → *iOS App Store Build* 를 다시 실행하면 `sync-www.mjs` 가 저장소 루트의 최신 `index.html` 을 `www/` 에 다시 담습니다. (별도 커밋 불필요)
- **버전**: `.github/workflows/ios-build.yml` 의 `MARKETING_VERSION: "1.0.4"` 값 변경(+ App Store Connect 에서 같은 번호로 새 버전).
- **네이티브 설정 변경**(capacitor.config.json · 플러그인 · Info.plist): `patch-ios.mjs` 또는 config 를 고치고 다시 빌드.
- `cap add ios` 를 다시 하고 싶다면(초기화) `ios/App` 를 지우고 `npx cap add ios` → `node scripts/patch-ios.mjs` → `npx cap sync ios`.

## 6. 검증 스크립트

- `../tools/test-native-bridge.py` — Chromium + 가짜 Capacitor 플러그인으로 **실제 앱 플로우**를 돌려 브리지 동작(14개 항목)을 확인합니다. (이번 준비에서 ALL PASS)
- `../tools/make-screenshots.py` — App Store 스크린샷 재생성.
