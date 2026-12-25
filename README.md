# 소통(SOTONG) - 시간을 뛰어넘는 메시지

시간이 지나도 나에게 닿는 편지. 미래의 나와 지금의 내가 주고받는 타임캡슐 편지 앱입니다.

- 개발: 안나
- 문의: jellyfish202526@gmail.com
- 라이브: https://jellyfish1004.github.io/sotong/

## v1 안내

v1은 무료 프로토타입입니다. 내 편지 데이터는 브라우저의 로컬 스토리지(localStorage)에 저장되며,
카카오톡 공유 API(Kakao Share)로 보내는 예약 편지는 Firebase Cloud Firestore(sotong-app-d9d39)에 저장되어
`https://jellyfish1004.github.io/sotong/#l=<id>` 형태의 짧은 링크(~54자)로 공유됩니다.
글 길이 제한 없이 사진(최대 4장, 캔버스 압축)까지 담기고, 보내는 사람이 예약을 취소하면 상대방 화면에도 즉시 취소 안내가 표시됩니다.
Firestore에 연결할 수 없을 때는 예전 방식인 `#open=` 링크(편지 내용을 링크에 직접 담음)로 자동 대체됩니다.

## 아이콘

- `apple-touch-icon.png` — iOS 홈 화면 추가용 (180×180)
- `icon-512.png` — 파비콘 / 앱 아이콘 (512×512)
