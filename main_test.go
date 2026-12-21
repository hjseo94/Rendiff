package main

import (
	"bytes"
	"encoding/json"
	"io"
	"net"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"reflect"
	"slices"
	"strings"
	"testing"
	"time"
)

func TestSectionsIgnoreFencedHash(t *testing.T) {
	got := sectionChanges("# A\nx\n```\n# not\n```\n", "# A\ny\n```\n# not\n```\n## B\nz")
	want := changes{Added: []string{"## B"}, Removed: []string{}, Modified: []string{"# A"}}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("got %+v", got)
	}
}

func TestOpenFlags(t *testing.T) {
	for args, want := range map[string]bool{
		"a b": true, "a b --json": false, "a b --json --open": true, "--open --json a b": true,
		"a b --no-open": false, "--json --no-open a b": false,
	} {
		o, err := parseArgs(strings.Fields(args))
		if err != nil || o.open != want {
			t.Errorf("%q: open=%v err=%v, want %v", args, o.open, err, want)
		}
	}
	if o, _ := parseArgs([]string{"a", "b", "--serve"}); o.open || !o.serve {
		t.Error("--serve는 브라우저를 열지 않아야 함")
	}
	if _, err := parseArgs([]string{"only-one"}); err == nil {
		t.Error("대상이 하나면 에러여야 함")
	}
}

// 리포트는 인터넷 없이 열려야 한다: 라이브러리가 들어 있고, 라이브러리가 <script> 블록을 깨지 않는다
func TestPageIsSelfContained(t *testing.T) {
	p := page([]byte(`{"files":[]}`), false)
	for _, s := range []string{"cdn.jsdelivr", "<script src"} {
		if strings.Contains(p, s) {
			t.Errorf("외부 스크립트 참조가 남아 있음: %s", s)
		}
	}
	for _, s := range []string{"marked", "DOMPurify", "diffWords"} {
		if !strings.Contains(p, s) {
			t.Errorf("라이브러리 누락: %s", s)
		}
	}
	if strings.Contains(p, "mermaidAPI") {
		t.Error("Mermaid가 없는 리포트에 mermaid 라이브러리가 포함됨")
	}
	if len(p) >= 250*1024 {
		t.Errorf("비-Mermaid 리포트 크기가 과도함: %d bytes", len(p))
	}
	if got, want := strings.Count(p, "</script"), strings.Count(tpl, "</script"); got != want {
		t.Errorf("</script 개수 %d, 템플릿은 %d", got, want)
	}
	if got, want := strings.Count(p, "<!--"), strings.Count(tpl, "<!--"); got != want {
		t.Errorf("<!-- 개수 %d, 템플릿은 %d", got, want)
	}
}

func TestPageWithMermaidIsSelfContained(t *testing.T) {
	p := page([]byte(`{"files":[]}`), true)
	for _, s := range []string{"cdn.jsdelivr", "<script src"} {
		if strings.Contains(p, s) {
			t.Errorf("외부 스크립트 참조가 남아 있음: %s", s)
		}
	}
	for _, s := range []string{"marked", "DOMPurify", "diffWords", "mermaidAPI"} {
		if !strings.Contains(p, s) {
			t.Errorf("라이브러리 누락: %s", s)
		}
	}
	if got, want := strings.Count(p, "</script"), strings.Count(tpl, "</script"); got != want {
		t.Errorf("</script 개수 %d, 템플릿은 %d", got, want)
	}
	if got, want := strings.Count(p, "<!--"), strings.Count(tpl, "<!--"); got != want {
		t.Errorf("<!-- 개수 %d, 템플릿은 %d", got, want)
	}
}

func TestHasMermaid(t *testing.T) {
	cases := []struct {
		name string
		f    file
		want bool
	}{
		{"mmd 파일", file{Path: "flow.mmd", New: "flowchart LR\n  A --> B"}, true},
		{"mermaid 파일", file{Path: "arch.mermaid", Old: "sequenceDiagram\n  A->>B: hi"}, true},
		{"이름변경 mmd", file{Path: "new.txt", OldPath: "old.mmd"}, true},
		{"md backtick 블록", file{Path: "doc.md", New: "# 제목\n```mermaid\nflowchart TD\n  A-->B\n```"}, true},
		{"md tilde 블록", file{Path: "doc.md", Old: "# 제목\n~~~mermaid\npie\n  \"a\": 1\n~~~"}, true},
		{"md 인용 블록", file{Path: "doc.md", New: "> ```mermaid\n> graph TD\n> A-->B\n> ```"}, true},
		{"html pre.mermaid", file{Path: "doc.html", New: `<pre class="mermaid">graph TD; A-->B;</pre>`}, true},
		{"html language-mermaid", file{Path: "doc.html", Old: `<pre><code class="language-mermaid">flowchart LR; A-->B;</code></pre>`}, true},
		{"일반 md에 mermaid 단어만", file{Path: "doc.md", Old: "# mermaid 가이드", New: "mermaid 설명입니다. `mermaid` 인라인 코드"}, false},
		{"일반 html에 mermaid 단어만", file{Path: "doc.html", New: "<p>mermaid diagram info</p>"}, false},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			if got := hasMermaid([]file{tc.f}); got != tc.want {
				t.Errorf("hasMermaid(%s) = %v, want %v", tc.name, got, tc.want)
			}
		})
	}
}

// 한 번 전달하고 끝나고, 아무도 안 열면 시간이 지나 끝난다
func TestServeOnce(t *testing.T) {
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	done := make(chan error, 1)
	go func() { done <- serveOnce(ln, []byte("<p>report</p>"), time.Minute) }()
	res, err := http.Get("http://" + ln.Addr().String() + "/")
	if err != nil {
		t.Fatal(err)
	}
	body, _ := io.ReadAll(res.Body)
	res.Body.Close()
	eq(t, string(body), "<p>report</p>")
	select {
	case <-done:
	case <-time.After(5 * time.Second):
		t.Fatal("전달 뒤에도 서버가 끝나지 않음")
	}

	ln2, _ := net.Listen("tcp", "127.0.0.1:0")
	start := time.Now()
	serveOnce(ln2, nil, 200*time.Millisecond)
	if time.Since(start) > 3*time.Second {
		t.Fatal("시간이 지나도 끝나지 않음")
	}
}

type result struct {
	Old    string        `json:"old"`
	Report string        `json:"report"`
	Files  []summaryFile `json:"files"`
}

func harness(t *testing.T, dir string) (rendiff func(args ...string) result, put func(f, s string)) {
	t.Chdir(dir)
	report := filepath.Join(t.TempDir(), "r.html")
	put = func(f, s string) {
		t.Helper()
		p := filepath.Join(dir, f)
		os.MkdirAll(filepath.Dir(p), 0o755)
		if err := os.WriteFile(p, []byte(s), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	rendiff = func(args ...string) result {
		t.Helper()
		var buf bytes.Buffer
		if err := run(append(args, "--json", "--out", report), &buf); err != nil {
			t.Fatalf("rendiff %v: %v", args, err)
		}
		var r result
		if err := json.Unmarshal(buf.Bytes(), &r); err != nil {
			t.Fatal(err)
		}
		return r
	}
	return
}

// "경로:상태" 목록
func list(r result) []string {
	var p []string
	for _, f := range r.Files {
		s := f.Path + ":" + f.Status
		if f.OldPath != "" {
			s += "<" + f.OldPath
		}
		p = append(p, s)
	}
	slices.Sort(p)
	return p
}

func eq(t *testing.T, got, want any) {
	t.Helper()
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("got %v, want %v", got, want)
	}
}

// git 없이 파일·폴더를 직접 비교한다
func TestDiskSources(t *testing.T) {
	dir := t.TempDir()
	rendiff, put := harness(t, dir)
	put("v1/a.md", "# A\n30일\n")
	put("v1/b.html", "<p>본문</p>")
	put("v1/same.md", "같음")
	put("v1/gone.md", "삭제됨")
	put("v1/notes.txt", "문서 아님")
	put("v2/a.md", "# A\n14일\n")
	put("v2/b.html", "<p>본문 수정</p>")
	put("v2/same.md", "같음")
	put("v2/new.md", "# 새 문서\n")
	put("v2/notes.txt", "바뀌어도 무시")
	put("v2/.hidden/x.md", "숨김 폴더는 무시")

	r := rendiff("v1", "v2")
	eq(t, list(r), []string{"a.md:M", "b.html:M", "gone.md:D", "new.md:A"})
	eq(t, r.Files[0].Abs, filepath.Join(dir, "v2", "a.md")) // 디스크 파일은 전체 경로
	eq(t, r.Files[2].Abs, filepath.Join(dir, "v1", "gone.md")) // 삭제된 파일은 이전 쪽 경로

	// 이름 변경은 git 규칙(유사도 50% 이상)을 따른다: 이름을 바꾸면서 조금 고쳐도 R, 전혀 다른 파일은 D+A
	long := strings.Repeat("라이선스 정책 문서의 한 줄입니다.\n", 20)
	put("r1/guide.md", long+"끝\n")
	put("r2/manual.md", long+"끝 (수정)\n")
	eq(t, list(rendiff("r1", "r2")), []string{"manual.md:R<guide.md"})
	put("r1/other.md", "완전히 다른 내용 A\n")
	put("r2/unrelated.md", "전혀 관계없는 내용 B\n")
	eq(t, list(rendiff("r1", "r2")), []string{"manual.md:R<guide.md", "other.md:D", "unrelated.md:A"})
	eq(t, list(rendiff("v1/a.md", "v2/a.md")), []string{"a.md:M"})
	eq(t, list(rendiff("v1/a.md", "v2/new.md")), []string{"new.md:M<a.md"}) // 이름이 달라도 파일 둘이면 짝짓는다
	eq(t, list(rendiff("v1/same.md", "v2/same.md")), []string(nil))

	if err := run([]string{"v1/a.md", "v2", "--json", "--no-open"}, &bytes.Buffer{}); err == nil {
		t.Error("파일과 폴더 비교는 에러여야 함")
	}
	if err := run([]string{"v1", "nope", "--json", "--no-open"}, &bytes.Buffer{}); err == nil || !strings.Contains(err.Error(), "nope") {
		t.Errorf("없는 대상 에러: %v", err)
	}
}

// git 표기(<rev>:<path>, :<path>)와 작업 트리 폴더를 섞어 비교한다
func TestGitSources(t *testing.T) {
	repo := t.TempDir()
	rendiff, put := harness(t, repo)
	sh := func(args ...string) string {
		t.Helper()
		out, err := exec.Command("git", args...).CombinedOutput()
		if err != nil {
			t.Fatalf("git %v: %v\n%s", args, err, out)
		}
		return strings.TrimSpace(string(out))
	}
	sh("init", "-q", "-b", "main")
	sh("config", "user.email", "t@t")
	sh("config", "user.name", "t")
	sh("config", "core.autocrlf", "false")
	put("docs/a.md", "# 정책\n\n## 개요\n라이선스 30일\n\n## 문의\n메일\n")
	put("docs/b.html", "<html><body><h1>제목</h1><p>본문</p></body></html>")
	put("keep.md", "# 유지\n")
	put("code.js", "x")
	sh("add", ".")
	sh("commit", "-qm", "base")

	sh("checkout", "-qb", "feat")
	put("docs/a.md", "# 정책\n\n## 개요\n라이선스 14일\n\n## 갱신\n새 섹션\n\n## 문의\n메일\n")
	sh("mv", "keep.md", "moved.md")
	put("code.js", "y")
	sh("commit", "-qam", "feat")

	sh("checkout", "-q", "main")
	put("main-only.md", "# main\n")
	sh("add", ".")
	sh("commit", "-qm", "main change")

	// 병합 전 리뷰: merge-base는 호출하는 쪽(에이전트)이 구해서 넘긴다
	base := sh("merge-base", "main", "feat")
	r := rendiff(base+":", "feat:")
	eq(t, list(r), []string{"docs/a.md:M", "moved.md:R<keep.md"})
	eq(t, *r.Files[0].Sections, changes{Added: []string{"## 갱신"}, Removed: []string{}, Modified: []string{"## 개요"}})
	eq(t, list(rendiff("main:", "feat:")), []string{"docs/a.md:M", "main-only.md:D", "moved.md:R<keep.md"})
	eq(t, list(rendiff("main:docs", "feat:docs")), []string{"a.md:M"})
	ga, _ := load("main:docs")
	gb, _ := load("feat:docs")
	gf, _ := compare(ga, gb)
	if len(gf) != 1 || !strings.HasPrefix(gf[0].OldSrc, "main:docs/a.md (") || !strings.HasPrefix(gf[0].NewSrc, "feat:docs/a.md (") || gf[0].NewAbs != "" {
		t.Fatalf("git 출처 표시: %+v", gf)
	}

	// 커밋 전: unstaged a.md, staged b.html, untracked new.md
	sh("checkout", "-q", "feat")
	put("docs/b.html", "<html><body><h1>제목</h1><p>본문 수정</p></body></html>")
	sh("add", "docs/b.html")
	put("docs/a.md", "# 정책\n\n## 개요\n라이선스 7일\n")
	put("docs/new.md", "# 새 문서\n")
	put("code.js", "z")

	eq(t, list(rendiff(":", ".")), []string{"docs/a.md:M", "docs/new.md:A"})                      // unstaged
	eq(t, list(rendiff("HEAD:", ":")), []string{"docs/b.html:M"})                                 // staged
	eq(t, list(rendiff("HEAD:", ".")), []string{"docs/a.md:M", "docs/b.html:M", "docs/new.md:A"}) // 로컬 변경 전체
	eq(t, list(rendiff("HEAD:docs", "docs")), []string{"a.md:M", "b.html:M", "new.md:A"})
	eq(t, list(rendiff("HEAD:docs/a.md", "docs/a.md")), []string{"a.md:M"})
	eq(t, list(rendiff(":docs/b.html", "HEAD~1:docs/b.html")), []string{"b.html:M"})

	// 문서 내용의 </script>가 리포트의 스크립트를 깨지 않는다
	put("docs/evil.md", "</script><script>alert(1)</script>")
	html, _ := os.ReadFile(rendiff("HEAD:", ".").Report)
	eq(t, strings.Count(string(html), "</script>"), strings.Count(page([]byte("{}"), false), "</script>"))

	if err := run([]string{"nope:", ".", "--json", "--no-open"}, &bytes.Buffer{}); err == nil || !strings.Contains(err.Error(), "nope:") {
		t.Fatalf("잘못된 ref 에러: %v", err)
	}
}

func TestMermaidSources(t *testing.T) {
	dir := t.TempDir()
	rendiff, put := harness(t, dir)

	// 디스크 폴더 비교: .mmd, .mermaid, md 내 mermaid 블록, 일반 md 포함
	put("v1/flow.mmd", "flowchart LR\n  A[Start] --> B[End]\n")
	put("v1/seq.mermaid", "sequenceDiagram\n  Alice->>Bob: Hi\n")
	put("v1/doc.md", "# 안내\n\n```mermaid\nflowchart TD\n  X --> Y\n```\n")
	put("v1/plain.md", "# 일반\n이전\n")
	longFlow := strings.Repeat("  N1 --> N2\n  N2 --> N3\n", 15)
	put("v1/oldname.mmd", "flowchart TD\n"+longFlow+"  N3 --> Done\n")

	put("v2/flow.mmd", "flowchart LR\n  A[Start] --> C[Check]\n  C --> B[End]\n")
	put("v2/seq.mermaid", "sequenceDiagram\n  Alice->>Bob: Hello\n")
	put("v2/doc.md", "# 안내\n\n```mermaid\nflowchart TD\n  X --> Z\n  Z --> Y\n```\n")
	put("v2/plain.md", "# 일반\n이후\n")
	put("v2/renamed.mmd", "flowchart TD\n"+longFlow+"  N3 --> Finish\n")

	r := rendiff("v1", "v2")
	eq(t, list(r), []string{"doc.md:M", "flow.mmd:M", "plain.md:M", "renamed.mmd:R<oldname.mmd", "seq.mermaid:M"})
	htmlMmd, err := os.ReadFile(r.Report)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(string(htmlMmd), "mermaidAPI") {
		t.Fatal("Mermaid 파일이 있는데 리포트에 mermaidAPI가 없음")
	}

	// 일반 md만 비교 시 mermaid 미포함 확인
	rPlain := rendiff("v1/plain.md", "v2/plain.md")
	eq(t, list(rPlain), []string{"plain.md:M"})
	htmlPlain, err := os.ReadFile(rPlain.Report)
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(string(htmlPlain), "mermaidAPI") {
		t.Fatal("일반 md만 비교했는데 리포트에 mermaidAPI가 포함됨")
	}

	// 단일 .mmd 파일 간 비교
	eq(t, list(rendiff("v1/flow.mmd", "v2/seq.mermaid")), []string{"seq.mermaid:M<flow.mmd"})

	// git 저장소에서 .mmd / md 내 mermaid 비교
	repo := t.TempDir()
	gRendiff, gPut := harness(t, repo)
	sh := func(args ...string) {
		t.Helper()
		if out, err := exec.Command("git", args...).CombinedOutput(); err != nil {
			t.Fatalf("git %v: %v\n%s", args, err, out)
		}
	}
	sh("init", "-q", "-b", "main")
	sh("config", "user.email", "t@t")
	sh("config", "user.name", "t")
	sh("config", "core.autocrlf", "false")
	gPut("arch.mmd", "flowchart LR\n  A --> B\n")
	gPut("guide.md", "# 가이드\n\n```mermaid\nflowchart LR\n  U --> S\n```\n")
	sh("add", ".")
	sh("commit", "-qm", "init")

	gPut("arch.mmd", "flowchart LR\n  A --> C\n  C --> B\n")
	gPut("guide.md", "# 가이드\n\n```mermaid\nflowchart LR\n  U --> G\n  G --> S\n```\n")
	rg := gRendiff("HEAD:", ".")
	eq(t, list(rg), []string{"arch.mmd:M", "guide.md:M"})
	htmlGit, _ := os.ReadFile(rg.Report)
	if !strings.Contains(string(htmlGit), "mermaidAPI") {
		t.Fatal("git Mermaid 비교 리포트에 mermaidAPI가 없음")
	}
}

// 비교 대상 HTML 문서의 태그·클래스·인라인 style이 Rendiff UI 스타일과 충돌해 겹치지 않아야 한다
func TestTemplateIsolatesDocCSS(t *testing.T) {
	start := strings.Index(tpl, "<style>")
	end := strings.Index(tpl, "</style>")
	if start < 0 || end < start {
		t.Fatal("<style> 블록을 찾을 수 없음")
	}
	css := tpl[start:end]
	for _, bare := range []string{"\nheader {", "\nnav {", "\nmain {", "\n.wrap {", "\n.split {", "\n.item {", "\n.menu {"} {
		if strings.Contains(css, bare) {
			t.Errorf("스코핑되지 않은 전역 UI 셀렉터가 남아 있음: %q", strings.TrimSpace(bare))
		}
	}
	assembled := page([]byte(`{"files":[]}`), false)
	if !strings.Contains(assembled, "FORBID_ATTR: ['style']") {
		t.Error("sanitizeHtml이 인라인 style 속성을 제거하지 않음")
	}
	for _, needle := range []string{`id="navtoggle"`, `id="sidebar"`, "nav-collapsed", "id: 'markdown'", "id: 'html'", "id: 'mermaid'"} {
		if !strings.Contains(assembled, needle) {
			t.Errorf("필수 UI/포맷 요소가 조립된 리포트에 없음: %q", needle)
		}
	}
}
