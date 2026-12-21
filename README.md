# Rendiff

> **Markdown · HTML · Mermaid(`.mmd`, `.mermaid`)** 문서를 렌더링된 상태로 단어·구조 단위로 비교하는 단일 바이너리 시각적 diff 도구 (AI 에이전트 스킬 · CLI)

[![Go](https://img.shields.io/badge/Go-1.26+-00ADD8?logo=go&logoColor=white)](https://go.dev/)
[![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)](LICENSE)

AI 에이전트(Claude Code · Codex · Antigravity)의 스킬(`/rendiff`)로 문서 변경을 리뷰하고, 필요하면 터미널 CLI로도 직접 실행할 수 있습니다.
외부 런타임 없이 OS별 단일 실행 파일 하나로 동작하며, 결과는 인터넷 없이 열리는 **단일 HTML 리포트**로 생성됩니다.

<p align="center">
  <img src="docs/images/markdown-diff.png" alt="Markdown 렌더링 diff 및 리뷰 피드백 화면" width="85%">
</p>

## 지원 포맷

| 포맷 | 확장자 | 비교 방식 |
|---|---|---|
| **Markdown** | `.md`, `.markdown` | 렌더링 DOM 단어 단위 diff · `--json` 섹션 요약 · 임베드 Mermaid 블록 지원 |
| **HTML** | `.html`, `.htm` | 렌더링 DOM 단어 단위 diff · 임베드 Mermaid 블록 지원 |
| **Mermaid** | `.mmd`, `.mermaid` | SVG 렌더링 · `flowchart`/`graph`, `sequenceDiagram`, `classDiagram` 구조·토큰 강조 *(그 외 다이어그램은 SVG 렌더링 + 인라인 소스 diff)* |

*(플러그인 구조로 다른 포맷도 추가할 수 있습니다 → [새 포맷 추가 방법](#새-포맷-추가-방법))*

---

## 주요 기능

- **다양한 비교 대상**: 로컬 파일·폴더(git 불필요), 커밋·브랜치(`main...feature`), staged / unstaged 변경, 이름 변경(`R`) 자동 감지
- **렌더링 보기 & 소스 보기**: 문단·표 셀·리스트 항목을 렌더링된 문서 그대로 단어 단위 비교하거나, 원문 소스를 단어 단위로 비교
- **통합 / 분할 보기**: 변경을 한 흐름으로 보거나 이전·이후를 좌우로 나란히 비교
- **Mermaid 다이어그램 구조 diff**: 독립 `.mmd`/`.mermaid` 파일과 Markdown/HTML 내 Mermaid 블록을 SVG로 렌더링하고, `flowchart`/`graph` · `sequenceDiagram` · `classDiagram`의 추가·삭제·수정 요소(노드·엣지·메시지·멤버)를 색상으로 강조 *(그 외 다이어그램은 렌더링 + 인라인 소스 diff 제공)*

  <p align="center">
    <img src="docs/images/mermaid-diff.png" alt="Mermaid 다이어그램 구조 diff 화면" width="85%">
  </p>

- **리뷰 피드백 루프**: 바뀐 블록마다 `Revert` / `Comment`를 남기고 `Copy feedback`으로 복사해 에이전트 대화창에 붙여 넣으면 바로 수정 반영
- **탐색 · 편의 기능**:
  - 단축키: `N` 다음 변경으로 이동 · `B` 왼쪽 바뀐 문서 목록 접기/펼치기
  - 파일별 출처 표시 및 우클릭 메뉴(전체 경로 복사, 위치 열기 명령 복사)
  - `--json`: 바뀐 섹션 요약 출력 (에이전트 연동용)

---

## 설치

### 1. AI 에이전트 스킬로 설치

[Releases](https://github.com/hjseo94/Rendiff/releases)에서 본인 OS에 맞는 zip 파일을 내려받아 압축을 푼 뒤, `rendiff` 폴더를 사용하는 에이전트의 스킬 경로에 복사하면 끝입니다. *(Go 설치 불필요)*

- `rendiff-windows-x64.zip` — Windows
- `rendiff-macos-apple-silicon.zip` — macOS (Apple Silicon)
- `rendiff-macos-intel.zip` — macOS (Intel)
- `rendiff-linux-x64.zip` — Linux / WSL

| 에이전트 | 복사할 위치 |
|---|---|
| Claude Code | `~/.claude/skills/rendiff` |
| Codex | `~/.codex/skills/rendiff` (버전에 따라 `~/.agents/skills/rendiff`) |
| Antigravity | `~/.gemini/config/skills/rendiff` |

*(직접 소스에서 빌드하려면 아래 [빌드](#빌드)를 참고하세요.)*

### 2. 터미널(CLI)에서 직접 쓰기

`skills/rendiff/bin/<OS-ARCH>/` 폴더를 `PATH`에 추가하면 어디서든 `rendiff` 명령을 직접 실행할 수 있습니다.

---

## 사용법

### 1. AI 에이전트 스킬로 쓰기

새 세션에서 `/rendiff`를 부르거나 평소처럼 말하면 에이전트가 비교 범위를 판단해 리포트를 띄우고 바뀐 섹션을 요약해 줍니다.

| 이렇게 말하면 | 비교 범위 |
|---|---|
| `"최근 커밋 문서 비교해줘"` | 직전 커밋 ↔ 최근 커밋 (`HEAD~1:` ↔ `HEAD:`) |
| `"커밋 안 한 문서 변경 보여줘"` | `HEAD` ↔ 현재 작업 트리 (`HEAD:` ↔ `.`) |
| `"병합 전 문서 리뷰해줘"` | 브랜치 분기점(`merge-base`) ↔ 현재 브랜치 |
| `"staged 문서만 확인해줘"` | `HEAD` ↔ index (`HEAD:` ↔ `:`) |
| `"v1이랑 v2 폴더 문서 비교해줘"` | 두 폴더 직접 비교 (`v1` ↔ `v2`, git 불필요) |

리포트 화면에서 바뀐 블록에 마우스를 올려 **Revert** 또는 **Comment**를 남긴 뒤 하단의 **Copy feedback**을 눌러 대화창에 붙여 넣으면, 에이전트가 해당 줄을 찾아 바로 반영하고 다시 비교해 줍니다.

### 2. 터미널(CLI)에서 직접 실행

```bash
rendiff <A> <B> [--json] [--open] [--no-open] [--serve] [--out 파일]
```

비교 대상 `A`, `B`는 아래 세 가지 형식을 자유롭게 섞어 쓸 수 있습니다.

| 표기 | 의미 | git 필요 |
|---|---|---|
| `docs`, `v1/guide.md`, `.` | 디스크의 파일 또는 폴더 (git 저장소 안이면 `.gitignore` 준수, untracked 포함) | 아니요 |
| `<rev>:<path>` | 커밋·브랜치·태그의 내용 (`path`는 저장소 루트 기준, 비우면 전체) | 예 |
| `:<path>` | git index(staged) 내용 | 예 |

```bash
rendiff v1 v2                                     # 두 폴더 비교 (git 없이)
rendiff HEAD~1: HEAD:                             # 최근 커밋 하나
rendiff HEAD: .                                   # 마지막 커밋 vs 현재 작업 트리
rendiff : .                                       # unstaged 변경만
rendiff HEAD: :                                   # staged 변경만
rendiff $(git merge-base main feature): feature:  # 브랜치 병합 전 리뷰
```

| 옵션 | 설명 |
|---|---|
| `--json` | 바뀐 파일·섹션 요약을 JSON으로 출력 (기본적으로 브라우저를 열지 않음) |
| `--open` | `--json` / `--serve`와 함께 써도 브라우저 열기 |
| `--no-open` | 리포트 파일만 생성하고 브라우저를 열지 않음 |
| `--serve` | `http://127.0.0.1:<빈 포트>/`로 리포트를 1회 전달한 뒤 자동 종료 (앱 내장 브라우저용) |
| `--out <파일>` | 리포트 저장 경로 지정 (기본값: `<임시 폴더>/rendiff/report.html`) |

---

## 아키텍처 & 포맷 확장

**Go 백엔드**가 비교 대상 수집·rename 감지·단일 HTML 조립을, **브라우저 프론트엔드(`web/`)** 가 포맷별 렌더링과 DOM/구조 diff를 담당합니다.

```text
rendiff/
├── main.go                     # CLI 인자 파싱 · 실행
├── source.go                   # 디스크/git/index 로딩 · compare · rename 감지
├── format.go                   # 포맷 레지스트리 (확장자 · --json 요약 · 번들 조건)
├── report.go                   # //go:embed 단일 HTML 조립 · 1회성 로컬 서빙
├── main_test.go                # 통합 테스트
├── build.ps1                   # 테스트 + 4개 OS/아키텍처 크로스 빌드
├── web/
│   ├── template.html           # UI CSS + HTML 뼈대
│   ├── diff-dom.js             # 공통 DOM diff 엔진 + registerFormat / registerEmbedHook
│   ├── app.js                  # 파일 카드 · 사이드바 · 단축키 · 메뉴 · 피드백 UI
│   ├── formats/                # 포맷 플러그인 (//go:embed web/formats/*.js로 자동 포함)
│   │   ├── markdown.js
│   │   ├── html.js
│   │   └── mermaid.js
│   └── vendor/                 # 오프라인 번들 JS (marked, diff, purify, mermaid.min.js.gz)
└── skills/rendiff/SKILL.md     # AI 에이전트 스킬 정의
```

### 새 포맷 추가 방법

새 포맷(예: `.csv`, `.json`, `.adoc`)은 **2곳만 추가하고 빌드**하면 됩니다. `source.go`, `report.go`, `app.js`, `template.html`은 수정할 필요가 없습니다.

1. **[`format.go`](format.go)** — `formats` 슬라이스에 확장자 등록 (`Summarize`, `NeedsMermaid`는 선택)
   ```go
   {
       Name: "csv",
       Exts: []string{".csv"},
       // Summarize: func(oldSrc, newSrc string) changes { ... }, // 선택: --json 섹션 요약
   }
   ```
2. **`web/formats/<포맷명>.js`** — `registerFormat(...)` 호출 (`report.go`가 `web/formats/*.js`를 자동 임베드)
   ```js
   registerFormat({
     id: 'csv',
     match: p => /\.csv$/i.test(p || ''),
     render(f) {
       // f = { path, oldPath, status, old, new, oldSrc, newSrc }
       // HTML 문자열로 변환하면 공통 DOM diff 엔진(renderDomDiff)을 그대로 재사용할 수 있음
       // 커스텀 DOM을 직접 반환할 때는 .view.doc 루트 안에 .dd-ins / .dd-del / .dd-chg 클래스를 사용
       return renderDomDiff(csvToTableHtml(f.old), csvToTableHtml(f.new));
     },
     // findLine(src, text) { ... }, // 선택: 피드백 복사 시 줄 번호 매핑용
   });
   ```
   *(Markdown/HTML 본문 안에 임베드되는 블록 포맷이라면 `web/formats/mermaid.js`처럼 `registerEmbedHook(...)`을 함께 등록합니다.)*
3. **빌드**: `pwsh ./build.ps1` (또는 `go build .`)

---

## 빌드

Go 1.26 이상이 필요합니다([`go.mod`](go.mod) 기준).

```powershell
# Windows (테스트 + 4개 OS/아키텍처 일괄 빌드)
pwsh ./build.ps1
```

```bash
# macOS / Linux (현재 OS용 단일 빌드)
go test ./... && go build -trimpath -ldflags '-s -w' -o rendiff .
```

`build.ps1`은 테스트(`go test ./...`) 통과 후 4개 OS/아키텍처용 단일 실행 파일을 `skills/rendiff/bin/`에 생성합니다.
`web/` 파일도 `//go:embed`로 실행 파일에 들어가므로, `web/`만 수정해도 다시 빌드해야 합니다.

---

## 라이선스

[MIT License](LICENSE)
