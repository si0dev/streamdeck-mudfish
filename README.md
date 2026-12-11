# Mudfish VPN for Elgato Stream Deck

> **비공식(Unofficial) 오픈소스 플러그인입니다.** Mudfish Networks의 공식 제품이 아니며,
> Mudfish Networks와 제휴·후원·보증 관계가 없습니다.

Elgato Stream Deck과 Stream Deck+에서 미꾸라지 Cloud VPN을 켜고 끄고, 중계 서버를 바꾸고,
크레딧 잔액과 실시간 트래픽을 확인할 수 있게 해 주는 플러그인입니다.

| 항목 | 내용 |
| --- | --- |
| 지원 OS | macOS 13 이상 / Windows 11 |
| Stream Deck 앱 | 6.9 이상 |
| 준비 | 미꾸라지 런처를 실행하고 로그인한 상태 (자동 로그인 권장) |

지원 환경은 Elgato Stream Deck 앱의 공식 요구 사항을 따릅니다. `manifest.json`의 최소 요구 값은
하위 호환을 위해 macOS 12 / Windows 10 / Stream Deck 앱 6.5로 두었으므로 그보다 낮은 환경에서도
설치·실행될 수 있지만, 지원 대상은 위 환경입니다.

## 기능

키패드 액션 4종과 Stream Deck+ 다이얼 액션 1종을 제공합니다.

- **VPN 켜기·끄기** (키) — 누르면 미꾸라지 VPN을 시작하거나 정지합니다. 연결·미연결 아이콘은 Stream Deck 앱에서 각각 바꿀 수 있습니다.
- **현재 중계 서버** (키) — 지금 적용된 중계 서버의 국가·이름·핑(`PING`)을 보여 줍니다. 누르면 새로고침합니다.
- **VPN 다이얼** (다이얼) — 돌려서 서버를 고릅니다. 다이얼을 누르거나 터치스트립을 탭하면
  다른 서버는 그 서버로 적용하고, 이미 적용된 서버에서는 VPN을 켜거나 끕니다. 연결이 완료되고 적용된 서버를 보고 있으면 예상 차감액·실시간 RTT·▼/▲ 속도를 함께 보여 줍니다. 다이얼 하단의 기본 크기는 RTT 15.5px, 속도 12.5px이며 폭이 모자라면 자동으로 줄어듭니다. 다른 서버를 고르는 동안에는 해당 서버의 `PING`(17px)과 국가를 표시합니다.
- **크레딧 잔액** (키) — 미꾸라지 크레딧 잔액을 보여 줍니다. 누르면 새로고침합니다.
- **실시간 트래픽 · RTT** (키) — 누적 트래픽, 다운로드(▼)·업로드(▲) 속도, 예상 차감액, RTT를 약 2초마다 갱신합니다. 누르면 바로 새로고침합니다. 속도 두 줄은 기본 20px로 박스 한가운데에 표시되며, 긴 값은 두 줄 글자를 같은 크기로 줄입니다. 지연 시간에는 `RTT` 라벨을 붙였습니다. 무료 Full VPN을 쓸 때 차감액 자리에 `무료 VPN`이 표시됩니다. 예상 차감액은 실제 청구액이 아닙니다.

다이얼 설정에서 나라, 정렬 방식(업체별 묶기 / 전체 핑순), 선호 업체 키워드를 정할 수 있습니다. 터치스트립의 VPN 상태는 연결됨·미연결·연결중으로 표시됩니다.

미꾸라지 런처가 꺼져 있으면 **런처 미실행**이 표시됩니다. 플러그인이 런처를 대신 실행하지는 않습니다.

## 미리보기

키패드 액션:

![키패드 미리보기](docs/preview-keypad.png)

Stream Deck+ 터치스트립:

![터치스트립 미리보기](docs/preview-touchstrip.png)

## 설치

1. [Releases](https://github.com/si0dev/streamdeck-mudfish/releases/latest)에서
   `MudfishVPN.streamDeckPlugin`을 내려받습니다.
2. 파일을 더블클릭해 설치한 뒤 Stream Deck 앱을 재시작합니다.
3. 미꾸라지 런처를 열어 한 번 로그인하고 자동 로그인을 저장합니다.
4. Stream Deck 앱의 **Mudfish VPN**에서 **VPN 다이얼**을 다이얼에,
   **VPN 켜기·끄기**·**현재 중계 서버**·**크레딧 잔액**·**실시간 트래픽 · RTT**를 원하는 키에 놓습니다.

## 저장소 구성

```text
com.hanamehalio.mudfishvpn.sdPlugin/   플러그인 본체 (manifest.json, bin/plugin.js, imgs, pi, layouts)
build.py                                로컬 검증 및 설치 파일·소스 ZIP 생성
make-icons.py                           아이콘 PNG 재생성 (Pillow)
tests/                                  동작·SVG 렌더 검증 테스트
docs/                                   미리보기 이미지
```

## 빌드와 테스트

```sh
python3 build.py --check   # manifest·액션·아이콘 검증만
python3 build.py           # dist/ 에 MudfishVPN.streamDeckPlugin 생성
node --test tests/*.cjs         # 테스트 실행
```

플러그인은 Node.js 20 런타임의 내장 모듈(`node:http`, `node:https`, `node:crypto`)만 사용하며
npm 패키지에 의존하지 않습니다. 통신은 PC에서 실행 중인 미꾸라지 런처(`127.0.0.1:8282`)와
미꾸라지 API(`*.mudfish.net`, `*.mudfish.uk`)로만 이루어지고, 그 밖의 서버로 정보를 보내지 않습니다.

## 라이선스

[MIT License](LICENSE) — Copyright (c) 2026 si0dev
