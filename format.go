package main

import (
	"path/filepath"
	"regexp"
	"strings"
)

// Format defines a document format supported by rendiff.
// 새 포맷을 추가하려면 formats 슬라이스에 항목을 1개 추가하고,
// 대응하는 프론트엔드 렌더러를 web/formats/<name>.js에 두고 registerFormat()으로 등록한다.
type Format struct {
	Name         string
	Exts         []string                            // 소문자 확장자 (예: ".md", ".html", ".mmd")
	Summarize    func(oldSrc, newSrc string) changes // 선택: --json 출력용 섹션 요약
	NeedsMermaid func(f file) bool                   // 선택: Mermaid 번들 포함 여부 판별
}

var (
	mmdBlockRe = regexp.MustCompile("(?im)(?:^[ \\t>]*(?:`{3,}|~{3,})[ \\t]*mermaid\\b|<[^>]+\\bclass\\s*=\\s*[\"'][^\"']*\\b(?:language-mermaid|mermaid)\\b)")
	fenceRe    = regexp.MustCompile("^\\s*(```|~~~)")
	headRe     = regexp.MustCompile(`^#{1,6}\s+\S`)
)

func containsMermaidBlock(f file) bool {
	return mmdBlockRe.MatchString(f.Old) || mmdBlockRe.MatchString(f.New)
}

func alwaysMermaid(file) bool { return true }

var formats = []Format{
	{
		Name:         "markdown",
		Exts:         []string{".md", ".markdown"},
		Summarize:    sectionChanges,
		NeedsMermaid: containsMermaidBlock,
	},
	{
		Name:         "html",
		Exts:         []string{".html", ".htm"},
		NeedsMermaid: containsMermaidBlock,
	},
	{
		Name:         "mermaid",
		Exts:         []string{".mmd", ".mermaid"},
		NeedsMermaid: alwaysMermaid,
	},
}

func matchFormat(p string) *Format {
	ext := strings.ToLower(filepath.Ext(p))
	for i := range formats {
		for _, e := range formats[i].Exts {
			if ext == e {
				return &formats[i]
			}
		}
	}
	return nil
}

func isSupportedDoc(p string) bool {
	return matchFormat(p) != nil
}

func hasMermaid(files []file) bool {
	for _, f := range files {
		for _, p := range []string{f.Path, f.OldPath} {
			if fmtDef := matchFormat(p); fmtDef != nil && fmtDef.NeedsMermaid != nil && fmtDef.NeedsMermaid(f) {
				return true
			}
		}
	}
	return false
}

type changes struct {
	Added    []string `json:"added"`
	Removed  []string `json:"removed"`
	Modified []string `json:"modified"`
}

// md 제목 기준으로 본문을 잘라 비교 → 에이전트가 HTML 없이도 "무엇이 바뀌었나"를 말할 수 있게
func sections(md string) ([]string, map[string]string) {
	keys, m := []string{}, map[string]string{}
	key, buf, fence := "(서두)", []string{}, false
	flush := func() {
		if _, ok := m[key]; !ok {
			keys = append(keys, key)
		}
		m[key] += strings.TrimSpace(strings.Join(buf, "\n"))
	}
	for _, line := range strings.Split(md, "\n") {
		if fenceRe.MatchString(line) {
			fence = !fence
		}
		if !fence && headRe.MatchString(line) {
			flush()
			key, buf = strings.TrimSpace(line), nil
		} else {
			buf = append(buf, line)
		}
	}
	flush()
	if m["(서두)"] == "" { // 첫 키는 항상 (서두)
		delete(m, "(서두)")
		keys = keys[1:]
	}
	return keys, m
}

func sectionChanges(oldMd, newMd string) changes {
	ak, a := sections(oldMd)
	bk, b := sections(newMd)
	c := changes{[]string{}, []string{}, []string{}}
	for _, k := range bk {
		if old, ok := a[k]; !ok {
			c.Added = append(c.Added, k)
		} else if old != b[k] {
			c.Modified = append(c.Modified, k)
		}
	}
	for _, k := range ak {
		if _, ok := b[k]; !ok {
			c.Removed = append(c.Removed, k)
		}
	}
	return c
}
