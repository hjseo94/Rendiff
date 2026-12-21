// rendiff: 두 비교 대상 A, B 사이에서 바뀐 문서를 렌더링 diff 리포트(HTML)로 만든다.
//
// 비교 대상은 셋 중 하나다. 무엇과 무엇을 비교할지는 사람이나 에이전트가 정한다.
//   - 파일·폴더 경로       : docs, v1/guide.md          (git 없어도 됨)
//   - <rev>:<path>         : HEAD:docs, main:, abc123:a.md (커밋·브랜치의 내용, path는 저장소 루트 기준)
//   - :<path>              : :docs, :                   (index = staged 내용)
package main

import (
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"time"
)

const usage = `사용법: rendiff <A> <B> [--json] [--open] [--no-open] [--serve] [--out 파일]
  A, B: 파일·폴더 경로 | <rev>:<path> (커밋·브랜치) | :<path> (index)
  예) rendiff v1 v2                  두 폴더
      rendiff HEAD~1: HEAD:          최근 커밋 하나
      rendiff HEAD: .                마지막 커밋 → 작업 트리
      rendiff :docs docs             unstaged
      rendiff HEAD:docs :docs        staged`

type summaryFile struct {
	Path     string   `json:"path"`
	OldPath  string   `json:"oldPath,omitempty"`
	Status   string   `json:"status"`
	Abs      string   `json:"abs,omitempty"` // 디스크에 있는 파일이면 전체 경로 (위치 열기용)
	Sections *changes `json:"sections,omitempty"`
}

type options struct {
	json, open, serve bool
	out               string
	a, b              string
}

func parseArgs(argv []string) (options, error) {
	var o options
	var pos []string
	forceOpen, noOpen := false, false
	for i := 0; i < len(argv); i++ {
		switch a := argv[i]; a {
		case "--json":
			o.json = true
		case "--open":
			forceOpen = true
		case "--no-open":
			noOpen = true
		case "--serve":
			o.serve = true
		case "--out":
			if i+1 >= len(argv) {
				return o, errors.New("--out 뒤에 파일 경로가 필요합니다")
			}
			i++
			o.out = argv[i]
		case "-h", "--help":
			return o, errors.New(usage)
		default:
			pos = append(pos, a)
		}
	}
	if len(pos) != 2 {
		return o, errors.New("비교할 대상 두 개(A, B)가 필요합니다\n" + usage)
	}
	o.a, o.b = pos[0], pos[1]
	// --json·--serve는 기본으로 브라우저를 안 열고(--serve는 에이전트가 앱 안 화면으로 연다), --open이 있으면 연다
	o.open = forceOpen || (!o.json && !o.serve && !noOpen)
	return o, nil
}

func run(argv []string, stdout io.Writer) error {
	o, err := parseArgs(argv)
	if err != nil {
		return err
	}
	a, err := load(o.a)
	if err != nil {
		return err
	}
	b, err := load(o.b)
	if err != nil {
		return err
	}
	files, err := compare(a, b)
	if err != nil {
		return err
	}

	out := o.out
	if out == "" {
		out = filepath.Join(os.TempDir(), "rendiff", "report.html")
	}
	if out, err = filepath.Abs(out); err != nil {
		return err
	}
	cwd, _ := os.Getwd()
	// json.Marshal은 <, >, &, U+2028을 \uXXXX로 바꾸므로 문서 속 </script>가 리포트를 깨지 않는다
	data, err := json.Marshal(map[string]any{
		"repo": filepath.ToSlash(cwd), "old": a.label, "new": b.label,
		"generated": time.Now().Format(time.RFC3339), "files": files,
	})
	if err != nil {
		return err
	}
	if err := os.MkdirAll(filepath.Dir(out), 0o755); err != nil {
		return err
	}
	html := []byte(page(data, hasMermaid(files)))
	if err := os.WriteFile(out, html, 0o644); err != nil {
		return err
	}
	var ln net.Listener
	url := ""
	if o.serve {
		// 포트는 OS가 빈 것을 고른다(겹치지 않음). 내 PC 안에서만 열린다.
		if ln, err = net.Listen("tcp", "127.0.0.1:0"); err != nil {
			return err
		}
		url = "http://" + ln.Addr().String() + "/"
	}

	if o.json {
		sum := make([]summaryFile, len(files))
		for i, f := range files {
			sum[i] = summaryFile{Path: f.Path, OldPath: f.OldPath, Status: f.Status, Abs: f.NewAbs}
			if sum[i].Abs == "" {
				sum[i].Abs = f.OldAbs
			}
			if fmtDef := matchFormat(f.Path); fmtDef != nil && fmtDef.Summarize != nil {
				c := fmtDef.Summarize(f.Old, f.New)
				sum[i].Sections = &c
			}
		}
		enc := json.NewEncoder(stdout)
		enc.SetIndent("", "  ")
		enc.SetEscapeHTML(false)
		res := map[string]any{"old": a.label, "new": b.label, "report": out, "files": sum}
		if url != "" {
			res["url"] = url
		}
		if err := enc.Encode(res); err != nil {
			return err
		}
	} else {
		fmt.Fprintf(stdout, "%s → %s: 문서 %d개 변경\n%s\n", a.label, b.label, len(files), out)
		if url != "" {
			fmt.Fprintln(stdout, url)
		}
	}
	if ln != nil {
		return serveOnce(ln, html, 2*time.Minute)
	}
	if o.open {
		var cmd *exec.Cmd
		switch runtime.GOOS {
		case "windows":
			cmd = exec.Command("rundll32", "url.dll,FileProtocolHandler", out)
		case "darwin":
			cmd = exec.Command("open", out)
		default:
			cmd = exec.Command("xdg-open", out)
		}
		if err := cmd.Start(); err != nil {
			return fmt.Errorf("리포트는 만들었지만 브라우저를 열지 못했습니다: %v", err)
		}
	}
	return nil
}

func main() {
	if err := run(os.Args[1:], os.Stdout); err != nil {
		fmt.Fprintln(os.Stderr, "rendiff:", err)
		os.Exit(1)
	}
}
