<div align="center">

# 🀄 작혼 일본 서버 한글 패치

**작혼: 리치 마작 일본 서버(`game.mahjongsoul.com`) 웹 클라이언트용 한국어 패치**

[![Version](https://img.shields.io/badge/version-4.0.18.5-blueviolet?style=flat-square)](https://github.com/gompam/mahjongsoul-jp-to-kr)
[![Server](https://img.shields.io/badge/server-JP%20%E2%86%92%20KR-ff69b4?style=flat-square)](https://game.mahjongsoul.com/)
[![Platform](https://img.shields.io/badge/platform-PC%20%7C%20Mobile%20Web-00a8e8?style=flat-square)](#설치-방법)
[![License](https://img.shields.io/badge/license-MIT-green?style=flat-square)](LICENSE)

</div>

---

## ✨ 특징

- 🀄 **로비 · 대국 UI · 3D 작탁 · 보이스 자막 · 공지사항** 등 한글화 진행
- 🔄 **게임 업데이트 자동 대응**

---

## 🚀 설치 방법

### 🧩 방법 1. 브라우저 확장 프로그램 *(권장)*

#### 💻 PC

1. 사용 중인 브라우저 스토어에서 확장 프로그램 설치
   - **Chrome / Whale 등 Chromium 계열**: [**Chrome 웹 스토어에서 설치하기**](https://chromewebstore.google.com/detail/igknhcainipikahcadldeggfnacmmbph)
   - **Microsoft Edge**: [**Edge Add-ons에서 설치하기**](https://microsoftedge.microsoft.com/addons/detail/ndhkjbiimddgoceeboajfelgdcblobfe)
   - **Firefox**: [**Firefox Add-ons에서 설치하기**](https://addons.mozilla.org/ko/firefox/addon/mahjongsoul-jp-to-kr/)
2. [작혼 일본 서버](https://game.mahjongsoul.com/) 접속

#### 📱 모바일 (Android)

1. Google Play에서 **Firefox** *(142 이상)* 또는 **Microsoft Edge** 설치
2. 브라우저에서 확장 프로그램 설치
   - **Microsoft Edge**: [**Edge Add-ons 설치 페이지**](https://microsoftedge.microsoft.com/addons/detail/ndhkjbiimddgoceeboajfelgdcblobfe) 접속 → **`받기`** 클릭 *(모바일 스토어 목록에 표시되지 않는 경우 아래 방법 2 이용)*
   - **Firefox**: [**Firefox Add-ons 설치 페이지**](https://addons.mozilla.org/ko/firefox/addon/mahjongsoul-jp-to-kr/) 접속 → **`Firefox에 추가`** 클릭
3. [작혼 일본 서버](https://game.mahjongsoul.com/) 접속 *(iOS Safari는 아래 방법 2 이용)*

> 💡 기존에 Tampermonkey / Violentmonkey용 유저스크립트를 사용 중이었다면, 구버전과의 중복 실행을 막기 위해 유저스크립트를 비활성화해 주세요. *(최신 버전끼리는 확장 프로그램이 자동으로 우선 실행됩니다.)*

<details>
<summary><b>📜 방법 2. 유저스크립트 (iOS Safari · 기타 환경)</b></summary>

#### 💻 PC

1. 확장 프로그램 설치 *(택 1)*
   - **Tampermonkey**: [Chrome / Edge](https://chromewebstore.google.com/detail/tampermonkey/dhdgffkkebhmkfjojejmpbldmpobfkfo) · [Firefox](https://addons.mozilla.org/firefox/addon/tampermonkey/) · [Safari](https://apps.apple.com/app/tampermonkey/id1482490089)
   - **Violentmonkey** *(오픈소스)*: [Chrome / Edge](https://chromewebstore.google.com/detail/violentmonkey/jinjaccalgkegednnccohejagnlnfdag) · [Firefox](https://addons.mozilla.org/firefox/addon/violentmonkey/)
   - **Userscripts** *(Safari 무료)*: [App Store](https://apps.apple.com/app/userscripts/id1463298887)
2. **Chrome / Edge 필수 설정**: 주소창에 `chrome://extensions` *(Edge는 `edge://extensions`)* 입력 → 설치한 확장 프로그램 **세부정보** → **`사용자 스크립트 허용`** 켜기 *(항목이 없으면 우측 상단 **`개발자 모드`** 켜기)*
3. [**유저스크립트 설치하기**](https://raw.githubusercontent.com/gompam/mahjongsoul-jp-to-kr/main/dist/mahjongsoul-jp-to-kr-v4.user.js) 클릭 후 설치
4. [작혼 일본 서버](https://game.mahjongsoul.com/) 접속

> 💡 **기존 접속 이력이 있다면 (최초 1회)**  
> `F12` 를 연 상태에서 **새로고침 버튼(⟳) 우클릭 → `캐시 비우기 및 강력 새로고침`**, 이후 다시 `F12` 눌러서 창을 닫기.

#### 📱 모바일

- **Android**: **Microsoft Edge** 또는 **Firefox** 설치 → 브라우저 내 확장 기능에서 **Tampermonkey** (또는 Violentmonkey) 추가 → [**유저스크립트 설치하기**](https://raw.githubusercontent.com/gompam/mahjongsoul-jp-to-kr/main/dist/mahjongsoul-jp-to-kr-v4.user.js) 클릭 → [작혼 일본 서버](https://game.mahjongsoul.com/) 접속 *(가능하면 위 방법 1의 확장 프로그램 직접 설치를 권장)*
- **iOS**: [**Userscripts**](https://apps.apple.com/app/userscripts/id1463298887) *(무료)* 또는 [**Tampermonkey**](https://apps.apple.com/app/tampermonkey/id1482490089) 설치 → `설정 → 앱 → Safari → 확장 프로그램`에서 활성화 → 스크립트 추가 → [작혼 일본 서버](https://game.mahjongsoul.com/) 접속

</details>

<details>
<summary><b>🛠️ 방법 3. 수동 설치 (개발자 모드 / 직접 빌드)</b></summary>

- **Chrome / Edge**: `npm run build` 실행 *(또는 [Releases](https://github.com/gompam/mahjongsoul-jp-to-kr/releases)의 `mahjongsoul-jp-to-kr-chromium-v*.zip` 압축 해제)* → `chrome://extensions` *(Edge는 `edge://extensions`)* → **`개발자 모드`** 켜기 → **`압축해제된 확장 프로그램을 로드합니다`** → `dist/extension/chromium` 선택
- **Firefox**: `about:debugging#/runtime/this-firefox` → **`임시 부가 기능 로드`** → `dist/extension/firefox/manifest.json` 선택

</details>

---

## 🔧 참고 / 문제 해결

<details>
<summary><b>적용이 안 되거나 일부 화면이 일본어로 나와요</b></summary>

* **아예 적용이 안 되는 경우**: Chrome / Edge에서 **`사용자 스크립트 허용`**(또는 `개발자 모드`)이 켜져 있는지 확인해 주세요.
* **일부만 일본어로 나오는 경우**: 이전 캐시가 남아 있을 수 있으니 `F12` → **새로고침 버튼(⟳) 우클릭 → `캐시 비우기 및 강력 새로고침`**을 실행해 주세요.
* 초기 로딩 화면(`ゲームリソースを読み込み中……`), 일본 서버 전용 대회 칭호, **일본 서버 전용 콜라보·특별 이벤트** 등 공식 한국어 리소스가 없는 콘텐츠는 원문 그대로 표시될 수 있습니다.
* 신규 공지사항은 자동으로 번역되어 몇 분 내 반영됩니다.

</details>

<details>
<summary><b>적용 상태 확인 (개발자 도구)</b></summary>

* `F12` → **Console** 필터에 `MajSoul_KR` 입력 시 패치 로그 확인
* 콘솔에 `window.__krPatchStats` 입력 시 적용 건수 및 실행 출처(`source: 'extension' | 'userscript'`) 확인

</details>

---

## 🙏 Credits

- **공식적으로 번역되지 않은 과거 문자열 보완 번역**: [Shinjjanggu/jakhonplus](https://github.com/Shinjjanggu/jakhonplus) · [yf-dev/majsoul-plus-korean](https://github.com/yf-dev/majsoul-plus-korean) (**Nesswit / 마작 갤러리**)의 커뮤니티 번역 데이터를 참고·추출했습니다.

---

## ⚠️ 주의사항

비공식 팬 프로젝트이며 Catfood Studio · Yostar와 무관합니다.  
신규 미번역 공지사항을 자동 번역하는 과정에서 처리되는 정보는 [개인정보 처리방침](PRIVACY.md)을 참고해 주세요.

> [!WARNING]
> **이용약관 위반 및 계정 제재 위험**  
> 브라우저 내에서 게임 리소스와 스크립트를 수정하는 방식으로 동작하므로, 작혼 일본 서버 이용약관(제11조 개변·리버스 엔지니어링 금지 등)에 위배될 소지가 있으며 운영사 판단에 따라 계정 일시·영구 정지 등의 제재를 받을 수 있습니다. 사용 여부의 판단과 그에 따른 모든 책임은 사용자 본인에게 있습니다.
