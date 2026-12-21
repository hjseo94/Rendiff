package main

import (
	"bufio"
	"bytes"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"os"
	"os/exec"
	"path"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
)

func git(args ...string) (string, error) {
	var out, stderr bytes.Buffer
	cmd := exec.Command("git", args...)
	cmd.Stdout, cmd.Stderr = &out, &stderr
	if err := cmd.Run(); err != nil {
		if msg := strings.TrimSpace(stderr.String()); msg != "" {
			return "", errors.New(msg)
		}
		return "", err
	}
	return out.String(), nil
}

// autocrlf 환경에서 작업 트리만 CRLF라 전체가 바뀐 것처럼 보이는 것 방지
func lf(s string) string { return strings.ReplaceAll(s, "\r\n", "\n") }

func splitZ(s string) []string {
	var out []string
	for _, p := range strings.Split(s, "\x00") {
		if p != "" {
			out = append(out, p)
		}
	}
	return out
}

// 비교 대상 하나: 상대 경로 → git blob sha(작업 트리 파일은 ""). 양쪽 sha가 같으면 내용을 읽지 않는다.
type source struct {
	label  string
	single bool
	shas   map[string]string
	fetch  func(paths []string) (map[string]string, error)
	where  func(key string) (src, abs string) // 리포트에 보일 출처, 디스크 파일이면 전체 경로
}

// 비교 대상 기준 키를 저장소 루트 기준 경로로 (파일 하나면 p 자체)
func joinKey(p, key string, single bool) string {
	if single || key == "" {
		return p
	}
	if p == "" {
		return key
	}
	return p + "/" + key
}

func load(spec string) (*source, error) {
	if fi, err := os.Stat(spec); err == nil {
		return loadDisk(spec, fi)
	}
	rev, p, ok := strings.Cut(spec, ":")
	if !ok {
		return nil, fmt.Errorf("찾을 수 없습니다: %s", spec)
	}
	p = strings.Trim(filepath.ToSlash(p), "/")
	var s *source
	var err error
	if rev == "" {
		s, err = loadIndex(p)
	} else {
		s, err = loadTree(rev, p)
	}
	if err != nil {
		return nil, fmt.Errorf("%s: 파일·폴더도 git 대상도 아닙니다 (%v)", spec, err)
	}
	if s.label == "" {
		s.label = spec
	}
	return s, nil
}

func loadDisk(spec string, fi os.FileInfo) (*source, error) {
	abs, err := filepath.Abs(spec)
	if err != nil {
		return nil, err
	}
	s := &source{label: spec, shas: map[string]string{}}
	root := abs
	if fi.IsDir() {
		names, err := listDir(abs)
		if err != nil {
			return nil, err
		}
		for _, n := range names {
			if _, err := os.Stat(filepath.Join(abs, filepath.FromSlash(n))); isSupportedDoc(n) && err == nil {
				s.shas[n] = ""
			}
		}
	} else {
		s.single, root = true, filepath.Dir(abs)
		s.shas[filepath.Base(abs)] = ""
	}
	s.where = func(key string) (string, string) {
		a := filepath.Join(root, filepath.FromSlash(key))
		return a, a
	}
	s.fetch = func(paths []string) (map[string]string, error) {
		out := map[string]string{}
		for _, p := range paths {
			b, err := os.ReadFile(filepath.Join(root, filepath.FromSlash(p)))
			if err != nil {
				return nil, err
			}
			out[p] = lf(string(b))
		}
		return out, nil
	}
	return s, nil
}

// git 저장소 안이면 git이 아는 파일(커밋된 것 + untracked, .gitignore 제외)만, 아니면 폴더를 훑는다.
func listDir(dir string) ([]string, error) {
	if out, err := git("-C", dir, "ls-files", "-co", "--exclude-standard", "-z"); err == nil {
		return splitZ(out), nil
	}
	var names []string
	err := filepath.WalkDir(dir, func(p string, d fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		if d.IsDir() && p != dir && (strings.HasPrefix(d.Name(), ".") || d.Name() == "node_modules") {
			return filepath.SkipDir
		}
		if !d.IsDir() {
			rel, _ := filepath.Rel(dir, p)
			names = append(names, filepath.ToSlash(rel))
		}
		return nil
	})
	return names, err
}

// 저장소 루트 기준 경로 full을 비교 대상 p 기준 상대 경로로 바꾼다.
func relTo(p, full string) string {
	if p == "" {
		return full
	}
	return strings.TrimPrefix(full, p+"/")
}

func gitSource(shas map[string]string, single bool) *source {
	return &source{shas: shas, single: single, fetch: func(paths []string) (map[string]string, error) {
		var want []string
		for _, p := range paths {
			want = append(want, shas[p])
		}
		blobs, err := catFile(want)
		if err != nil {
			return nil, err
		}
		out := map[string]string{}
		for _, p := range paths {
			out[p] = blobs[shas[p]]
		}
		return out, nil
	}}
}

func loadIndex(p string) (*source, error) {
	out, err := git("ls-files", "-s", "-z", "--full-name", "--", ":/"+p)
	if err != nil {
		return nil, err
	}
	shas := map[string]string{}
	single := false
	for _, line := range splitZ(out) { // "<mode> <sha> <stage>\t<path>"
		meta, full, _ := strings.Cut(line, "\t")
		f := strings.Fields(meta)
		if len(f) < 2 || !isSupportedDoc(full) {
			continue
		}
		if full == p {
			single = true
			shas[path.Base(full)] = f[1]
		} else {
			shas[relTo(p, full)] = f[1]
		}
	}
	if len(shas) == 0 && p != "" {
		if _, err := git("cat-file", "-e", ":"+p); err != nil {
			return nil, errors.New("index에 없는 경로입니다")
		}
	}
	s := gitSource(shas, single)
	s.where = func(key string) (string, string) { return ":" + joinKey(p, key, single) + " (index)", "" }
	return s, nil
}

func loadTree(rev, p string) (*source, error) {
	short, err := git("rev-parse", "--short", rev)
	if err != nil {
		return nil, err
	}
	obj := rev + ":" + p
	typ, err := git("cat-file", "-t", obj)
	if err != nil {
		return nil, err
	}
	shas := map[string]string{}
	var s *source
	if strings.TrimSpace(typ) == "blob" {
		sha, err := git("rev-parse", obj)
		if err != nil {
			return nil, err
		}
		shas[path.Base(p)] = strings.TrimSpace(sha)
		s = gitSource(shas, true)
	} else {
		out, err := git("ls-tree", "-r", "-z", obj)
		if err != nil {
			return nil, err
		}
		for _, line := range splitZ(out) { // "<mode> blob <sha>\t<name>"
			meta, name, _ := strings.Cut(line, "\t")
			if f := strings.Fields(meta); len(f) == 3 && f[1] == "blob" && isSupportedDoc(name) {
				shas[name] = f[2]
			}
		}
		s = gitSource(shas, false)
	}
	short = strings.TrimSpace(short)
	name := func(full string) string {
		if strings.HasPrefix(rev, short) { // 커밋 해시를 직접 준 경우 짧은 해시만
			return short + ":" + full
		}
		return fmt.Sprintf("%s:%s (%s)", rev, full, short)
	}
	s.label = name(p)
	s.where = func(key string) (string, string) { return name(joinKey(p, key, s.single)), "" }
	return s, nil
}

// 여러 blob을 git 프로세스 하나로 읽는다(파일마다 git show를 띄우지 않음).
func catFile(shas []string) (map[string]string, error) {
	out := map[string]string{}
	if len(shas) == 0 {
		return out, nil
	}
	var stdout, stderr bytes.Buffer
	cmd := exec.Command("git", "cat-file", "--batch")
	cmd.Stdin = strings.NewReader(strings.Join(shas, "\n") + "\n")
	cmd.Stdout, cmd.Stderr = &stdout, &stderr
	if err := cmd.Run(); err != nil {
		return nil, fmt.Errorf("git cat-file: %v %s", err, stderr.String())
	}
	r := bufio.NewReader(&stdout)
	for range shas {
		hdr, err := r.ReadString('\n') // "<sha> blob <size>"
		if err != nil {
			return nil, err
		}
		f := strings.Fields(hdr)
		if len(f) != 3 {
			return nil, fmt.Errorf("git cat-file: %s", strings.TrimSpace(hdr))
		}
		n, err := strconv.Atoi(f[2])
		if err != nil {
			return nil, err
		}
		buf := make([]byte, n+1) // 내용 + 줄바꿈
		if _, err := io.ReadFull(r, buf); err != nil {
			return nil, err
		}
		out[f[0]] = lf(string(buf[:n]))
	}
	return out, nil
}

type file struct {
	Path    string `json:"path"`
	OldPath string `json:"oldPath,omitempty"`
	OldSrc  string `json:"oldSrc,omitempty"`
	NewSrc  string `json:"newSrc,omitempty"`
	OldAbs  string `json:"oldAbs,omitempty"`
	NewAbs  string `json:"newAbs,omitempty"`
	Status  string `json:"status"`
	Old     string `json:"old"`
	New     string `json:"new"`
}

func compare(a, b *source) ([]file, error) {
	if a.single != b.single {
		return nil, errors.New("파일과 폴더는 비교할 수 없습니다")
	}
	type pair struct{ path, oldPath, aKey, bKey string }
	var pairs []pair
	if a.single { // 파일 둘: 이름이 달라도 짝짓는다
		var an, bn string
		for k := range a.shas {
			an = k
		}
		for k := range b.shas {
			bn = k
		}
		p := pair{path: bn, aKey: an, bKey: bn}
		if an != bn {
			p.oldPath = an
		}
		pairs = append(pairs, p)
	} else {
		keys := map[string]bool{}
		for k := range a.shas {
			keys[k] = true
		}
		for k := range b.shas {
			keys[k] = true
		}
		for k := range keys {
			p := pair{path: k}
			if _, ok := a.shas[k]; ok {
				p.aKey = k
			}
			if _, ok := b.shas[k]; ok {
				p.bKey = k
			}
			pairs = append(pairs, p)
		}
		sort.Slice(pairs, func(i, j int) bool { return pairs[i].path < pairs[j].path })
	}

	var needA, needB []string
	var todo []pair
	for _, p := range pairs {
		if p.aKey != "" && p.bKey != "" && a.shas[p.aKey] != "" && a.shas[p.aKey] == b.shas[p.bKey] {
			continue // 같은 git blob
		}
		if p.aKey != "" {
			needA = append(needA, p.aKey)
		}
		if p.bKey != "" {
			needB = append(needB, p.bKey)
		}
		todo = append(todo, p)
	}
	oldC, err := a.fetch(needA)
	if err != nil {
		return nil, err
	}
	newC, err := b.fetch(needB)
	if err != nil {
		return nil, err
	}
	files := []file{}
	for _, p := range todo {
		f := file{Path: p.path, OldPath: p.oldPath, Old: oldC[p.aKey], New: newC[p.bKey]}
		if p.aKey != "" {
			f.OldSrc, f.OldAbs = a.where(p.aKey)
		}
		if p.bKey != "" {
			f.NewSrc, f.NewAbs = b.where(p.bKey)
		}
		switch {
		case p.aKey == "":
			f.Status = "A"
		case p.bKey == "":
			f.Status = "D"
		case f.Old == f.New:
			continue
		default:
			f.Status = "M"
		}
		files = append(files, f)
	}
	return renames(files), nil
}

// 삭제·추가 쌍 중 이름 변경을 git 규칙(git diff -M, 기본 유사도 50%)으로 찾아 R 하나로 묶는다.
// 비교 대상이 git이 아니어도 되도록, 삭제·추가된 문서만 임시 폴더에 써서 git diff --no-index로 판정한다.
func renames(files []file) []file {
	byPath := map[string]int{} // "a/경로"(삭제) · "b/경로"(추가) → 위치
	for i, f := range files {
		if f.Status == "D" {
			byPath["a/"+f.Path] = i
		} else if f.Status == "A" {
			byPath["b/"+f.Path] = i
		}
	}
	pairs, err := gitRenames(files, byPath)
	if err != nil || len(pairs) == 0 {
		return files // git이 없거나 실패하면 삭제+추가로 둔다
	}
	drop := map[int]bool{}
	for _, p := range pairs {
		d, a := byPath[p[0]], byPath[p[1]]
		files[a].Status, files[a].OldPath, files[a].Old = "R", files[d].Path, files[d].Old
		files[a].OldSrc, files[a].OldAbs = files[d].OldSrc, files[d].OldAbs
		drop[d] = true
	}
	out := files[:0]
	for i, f := range files {
		if !drop[i] {
			out = append(out, f)
		}
	}
	return out
}

func gitRenames(files []file, byPath map[string]int) ([][2]string, error) {
	hasD, hasA := false, false
	for k := range byPath {
		hasD, hasA = hasD || k[0] == 'a', hasA || k[0] == 'b'
	}
	if !hasD || !hasA {
		return nil, nil
	}
	tmp, err := os.MkdirTemp("", "rendiff-rename-")
	if err != nil {
		return nil, err
	}
	defer os.RemoveAll(tmp)
	for k, i := range byPath {
		body := files[i].New
		if k[0] == 'a' {
			body = files[i].Old
		}
		p := filepath.Join(tmp, filepath.FromSlash(k))
		if err := os.MkdirAll(filepath.Dir(p), 0o755); err != nil {
			return nil, err
		}
		if err := os.WriteFile(p, []byte(body), 0o644); err != nil {
			return nil, err
		}
	}
	cmd := exec.Command("git", "diff", "--no-index", "--name-status", "-z", "-M", "a", "b")
	cmd.Dir = tmp
	out, err := cmd.Output()
	if ee, ok := err.(*exec.ExitError); ok && ee.ExitCode() == 1 {
		err = nil // --no-index는 차이가 있으면 1로 끝난다
	}
	if err != nil {
		return nil, err
	}
	var pairs [][2]string
	tok := splitZ(string(out))
	for i := 0; i < len(tok); i++ {
		if tok[i][0] == 'R' && i+2 < len(tok) {
			pairs = append(pairs, [2]string{tok[i+1], tok[i+2]})
			i += 2
		}
	}
	return pairs, nil
}
