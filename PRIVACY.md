# 개인정보 처리방침 (Privacy Policy)

본 문서는 **작혼 일본 서버 한글 패치 (`mahjongsoul-jp-to-kr`)** 유저스크립트 및 브라우저 확장 프로그램(이하 "본 프로젝트")이 인게임 공지사항 자동 번역 기능을 제공하는 과정에서 처리하는 정보와 그 기준을 안내합니다.

---

## 1. 처리하는 정보

본 프로젝트는 **게임 계정 정보(아이디, 비밀번호, 토큰, 닉네임), 결제 정보, 대국 기록 등 어떠한 개인 계정 데이터도 수집하지 않습니다.**

미번역 일본어 인게임 공지사항이 발견된 경우에만 아래 최소한의 정보를 자동 번역 서버(`mahjongsoul-jp-to-kr.gompam.kr`)로 전송·처리합니다.

1. **미번역 공지사항 원문** (`title`, `content`) — 게임사가 공개하는 일본어 공지 텍스트 *(개인정보 아님)*
2. **접속 IP 주소의 단방향 솔트 해시** — `SHA-256(서버 비밀 솔트 + IP)` 앞 16자리 *(원본 IP 주소는 저장하지 않음)*

---

## 2. 이용 목적

* 다수의 고유 사용자가 동일한 신규 공지사항을 확인했을 때만 자동 번역을 실행하기 위한 중복 투표 방지
* 스팸, 비정상 대량 요청 등 어뷰징 방지 및 서비스 보호

---

## 3. 보관 기간 및 파기

* **투표 해시 (`votes`)**: 등록 후 **24시간**이 경과하거나 해당 공지사항의 번역이 완료되는 즉시 자동 삭제됩니다.
* **최초 제보 해시 (`notices.reporter_hash`)**: 어뷰징 추적 및 대응 목적으로 공지 원문 기록과 함께 Cloudflare D1 데이터베이스에 보관됩니다.

---

## 4. 제3자 서비스 전송

본 프로젝트는 번역 파이프라인 동작을 위해 아래 외부 서비스를 사용합니다.

| 서비스 | 전송 내용 | 비고 |
| :--- | :--- | :--- |
| **Cloudflare Workers / D1** | 공지 원문, 요청 IP(해시 변환 후 폐기) | 번역 요청 접수 및 투표·배치 처리 |
| **Google Gemini API** | 미번역 공지 원문만 전송 | 한국어 번역 생성 *(IP·해시 미전송)* |
| **GitHub** | 번역 완료된 공지 JSON만 커밋 | 공개 저장소 배포 *(IP·해시 미전송)* |

---

## 5. 문의

개인정보 처리 및 데이터 삭제 요청 등 문의사항은 [GitHub Issues](https://github.com/GomPam/mahjongsoul-jp-to-kr/issues)를 통해 남겨주세요.

---

### English Summary

This project does **not** collect any account credentials, tokens, gameplay history, or personal identifiers. When an untranslated Japanese in-game notice is encountered, only the public notice text (`title`, `content`) is sent to the translation endpoint, where the requester's IP is converted into a salted one-way `SHA-256` hash (raw IPs are never stored) strictly for rate-limiting and abuse prevention. Vote hashes are automatically deleted within 24 hours or upon translation completion. Only the public notice text is forwarded to Google Gemini API and committed to GitHub.
