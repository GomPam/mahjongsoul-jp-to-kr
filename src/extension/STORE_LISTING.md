# Store Listing Draft (Chrome Web Store / Edge Add-ons / Firefox AMO)

스토어 심사 제출 시 복사해 사용할 수 있는 문구 초안입니다.

---

## 1. 기본 정보

- **확장 이름 (KO)**: `작혼 일본 서버 한글 패치`
- **확장 이름 (EN)**: `Mahjong Soul JP Korean Patch (Unofficial)`
- **한 줄 요약 (KO, 132자 이내)**:
  `작혼: 리치 마작 일본 서버(game.mahjongsoul.com) 웹 클라이언트의 UI, 폰트, 보이스 자막, 공지사항을 한국어로 패치하는 비공식 팬 확장 프로그램입니다.`
- **한 줄 요약 (EN, 132자 이내)**:
  `Unofficial Korean localization patch for the Mahjong Soul Japanese web client (game.mahjongsoul.com).`
- **카테고리**: `Accessibility` (또는 `Fun` / `Games`)
- **홈페이지 URL**: `https://github.com/gompam/mahjongsoul-jp-to-kr`
- **지원 URL**: `https://github.com/gompam/mahjongsoul-jp-to-kr/issues`
- **개인정보 처리방침 URL**: `https://github.com/gompam/mahjongsoul-jp-to-kr/blob/main/PRIVACY.md`

---

## 2. 상세 설명 (KO)

`game.mahjongsoul.com`에서 플레이하는 **작혼: 리치 마작 일본 서버** 웹 클라이언트에 한국어 폰트와 번역 리소스를 적용하는 비공식 팬 확장 프로그램입니다.

### 주요 기능
- 로비, 대국 UI, 3D 작탁, 보이스 자막, 인게임 공지사항 등 한국어 적용
- 게임 업데이트 시 최신 리소스 매니페스트를 자동으로 추적하여 대응
- 별도의 권한(`permissions`, `host_permissions`)을 요구하지 않으며, 오직 `https://game.mahjongsoul.com/*`에서만 동작

### 주의사항
- 본 확장 프로그램은 Catfood Studio 및 Yostar와 무관한 비공식 팬 프로젝트입니다.
- 계정 정보, 로그인 토큰, 결제 정보, 대국 기록 등 어떠한 개인 계정 데이터도 수집하지 않습니다.
- 미번역 일본어 공지사항 자동 번역 제보 시 처리되는 최소한의 데이터 안내는 [개인정보 처리방침](https://github.com/gompam/mahjongsoul-jp-to-kr/blob/main/PRIVACY.md)을 참고해 주세요.

---

## 3. 심사관용 설명 (Chrome Web Store / Edge / AMO Privacy & Justification)

### Single Purpose (단일 목적)
> Applies Korean localization (fonts, UI text, voice subtitles, and in-game notice translations) exclusively to the Mahjong Soul Japanese web client at `https://game.mahjongsoul.com/*`.

### Permissions & Host Access Justification (권한 사유)
- `permissions`: `["storage"]`
  > Stores the user's explicit opt-in/opt-out preference for automated untranslated notice reporting and syncs it across devices via `chrome.storage.sync`.
- `host_permissions`: **None (0)**
- `content_scripts` (`matches: ["https://game.mahjongsoul.com/*"]`, `bridge.js` in `ISOLATED` world + `patch.js` in `MAIN` world, `run_at: "document_start"`):
  > Required to intercept Unity WebGL asset bundle requests (`fetch` / `XMLHttpRequest`) on `game.mahjongsoul.com` before the game engine initializes, so Korean fonts and localized asset data can be substituted in memory, and to synchronize the user's opt-in preference with `chrome.storage.sync`.

### Remote Code Compliance (원격 코드 미사용 확인)
> This extension does **not** load or execute any remote JavaScript or WebAssembly code. All patching logic is bundled inside `patch.js`. The only external fetches are static JSON translation dictionaries from the project's public GitHub repository (`raw.githubusercontent.com/gompam/mahjongsoul-jp-to-kr/main/data/...`) and official game localization assets from the game's CDN.

### Data Collection Disclosure (데이터 수집 안내 — Chrome / Firefox `websiteContent`)
> No personal data, account credentials, tokens, or gameplay logs are collected. When an untranslated public Japanese in-game notice is encountered, only the public notice text (`title`, `content`) is sent to `https://mahjongsoul-jp-to-kr.gompam.kr/request_translate` for automated translation. The server hashes the requester's IP with a secret salt (`SHA-256`, truncated) strictly for rate-limiting/deduplication and deletes vote hashes within 24 hours. Full details: `https://github.com/gompam/mahjongsoul-jp-to-kr/blob/main/PRIVACY.md`.
