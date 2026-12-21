package main

import (
	"bytes"
	"compress/gzip"
	"embed"
	"fmt"
	"io"
	"io/fs"
	"net"
	"net/http"
	"os"
	"sort"
	"strings"
	"time"
)

var (
	//go:embed web/template.html
	tpl string
	//go:embed web/diff-dom.js
	jsDiffDom string
	//go:embed web/formats/*.js
	jsFormatsFS embed.FS
	//go:embed web/app.js
	jsApp string
	//go:embed web/vendor/marked.min.js
	libMarked string
	//go:embed web/vendor/diff.min.js
	libDiff string
	//go:embed web/vendor/purify.min.js
	libPurify string
	//go:embed web/vendor/mermaid.min.js.gz
	libMermaidGz []byte
)

var scriptEsc = strings.NewReplacer("</script", `<\/script`, "<!--", `<\!--`)

func gunzip(b []byte) string {
	r, err := gzip.NewReader(bytes.NewReader(b))
	if err != nil {
		panic(err)
	}
	defer r.Close()
	out, err := io.ReadAll(r)
	if err != nil {
		panic(err)
	}
	return string(out)
}

func formatScripts() string {
	entries, err := fs.ReadDir(jsFormatsFS, "web/formats")
	if err != nil {
		panic(err)
	}
	var names []string
	for _, e := range entries {
		if !e.IsDir() && strings.HasSuffix(e.Name(), ".js") {
			names = append(names, e.Name())
		}
	}
	sort.Strings(names)
	var parts []string
	for _, name := range names {
		b, err := jsFormatsFS.ReadFile("web/formats/" + name)
		if err != nil {
			panic(err)
		}
		parts = append(parts, string(b))
	}
	return strings.Join(parts, "\n;\n")
}

// 리포트는 인터넷 없이 열려야 하므로 라이브러리와 포맷별 스크립트를 페이지 안에 넣는다.
// 스크립트 속 "</script", "<!--"가 <script> 블록을 깨지 않게 이스케이프한다(JS 문자열·정규식 안에서는 같은 뜻).
func page(data []byte, withMermaid bool) string {
	libParts := []string{libMarked, libDiff, libPurify}
	if withMermaid {
		libParts = append(libParts, gunzip(libMermaidGz))
	}
	libs := scriptEsc.Replace(strings.Join(libParts, "\n;\n"))
	app := scriptEsc.Replace(strings.Join([]string{jsDiffDom, formatScripts(), jsApp}, "\n;\n"))
	out := strings.Replace(tpl, "/*__LIBS__*/", libs, 1)
	out = strings.Replace(out, "/*__DATA__*/null", string(data), 1)
	return strings.Replace(out, "/*__APP__*/", app, 1)
}

// 리포트 페이지를 한 번 전달하고 끝난다. 리포트는 파일 하나로 완결되어 있어서 그 뒤로는 요청할 것이 없다.
// 아무도 열지 않으면 wait 뒤에 끝나므로 남는 프로세스가 없다.
func serveOnce(ln net.Listener, html []byte, wait time.Duration) error {
	served := make(chan struct{}, 1)
	srv := &http.Server{Handler: http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/" {
			http.NotFound(w, r) // favicon 등
			return
		}
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		w.Header().Set("Cache-Control", "no-store")
		w.Write(html)
		select {
		case served <- struct{}{}:
		default:
		}
	})}
	go srv.Serve(ln)
	select {
	case <-served:
		time.Sleep(time.Second) // 응답이 다 나가도록
	case <-time.After(wait):
		fmt.Fprintln(os.Stderr, "rendiff: 아무도 리포트를 열지 않아 서버를 닫습니다")
	}
	return srv.Close()
}
