// 공통 유틸 · DOM 트리 diff 엔진 · 포맷 레지스트리
// 새 포맷 추가: web/formats/<name>.js를 만들고 registerFormat({ id, match, render, findLine? })를 호출한다.
const $ = id => document.getElementById(id);
const esc = s => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const BLOCK = new Set('ADDRESS ARTICLE ASIDE BLOCKQUOTE DD DETAILS DIV DL DT FIELDSET FIGCAPTION FIGURE FOOTER FORM H1 H2 H3 H4 H5 H6 HEADER HR LI MAIN NAV OL P PRE SECTION SUMMARY TABLE TBODY TD TFOOT TH THEAD TR UL'.split(' '));
const MARKS = '.dd-ins,.dd-del,.dd-chg,.dd-mod,.src ins,.src del';

const FORMATS = [];
const EMBED_HOOKS = [];
function registerFormat(fmt) { FORMATS.push(fmt); }
function registerEmbedHook(hook) { EMBED_HOOKS.push(hook); }
function findFormat(path) { return FORMATS.find(f => f.match(path)); }

// 다른 사람 브랜치의 문서를 여는 도구이므로 스크립트·이벤트 속성·인라인 style은 반드시 제거
function sanitizeHtml(html) {
  return DOMPurify.sanitize(html, { FORBID_TAGS: ['style', 'link', 'meta'], FORBID_ATTR: ['style'], RETURN_DOM: true });
}

const kids = el => [...el.childNodes].filter(n => n.nodeType === 1 || (n.nodeType === 3 && n.textContent.trim()));
const key = n => n.nodeType === 1 ? n.outerHTML.replace(/ data-o?l="[^"]*"/g, '') : n.textContent.trim(); // 줄 번호가 달라도 같은 블록
const matchEmbedHook = n => EMBED_HOOKS.find(h => h.match(n));
const type = n => {
  if (n.nodeType !== 1) return '#text';
  const h = matchEmbedHook(n);
  return h ? h.type : n.tagName;
};
const isContainer = n => n.nodeType === 1 && [...n.children].some(c => BLOCK.has(c.tagName));
const words = (a, b) => Diff.diffWords(a, b).map(p => p.added ? `<ins>${esc(p.value)}</ins>` : p.removed ? `<del>${esc(p.value)}</del>` : esc(p.value)).join('');

function similarity(x, y) {
  const norm = n => n.textContent.replace(/\s+/g, ' ').trim(); // 들여쓰기 공백이 점수를 부풀리지 않게
  const a = norm(x), b = norm(y);
  if (!a && !b) return 1;
  let same = 0;
  for (const p of Diff.diffChars(a, b)) if (!p.added && !p.removed) same += p.value.length;
  return 2 * same / (a.length + b.length);
}

function mark(n, cls) {
  if (n.nodeType === 3) { const s = document.createElement('span'); s.className = cls; s.textContent = n.textContent; return s; }
  const c = n.cloneNode(true); c.classList.add(cls); return c;
}

function pair(d, n, out) {
  if (n.nodeType === 3) { const s = document.createElement('span'); s.className = 'dd-chg'; s.innerHTML = words(d.textContent, n.textContent); out.append(s); return; }
  const h = matchEmbedHook(d);
  if (h && h.match(n)) { h.pair(d, n, out); return; }
  const shell = n.cloneNode(false);
  if (isContainer(d) || isContainer(n)) diffChildren(d, n, shell);
  else if (d.textContent === n.textContent) { shell.innerHTML = n.innerHTML; shell.classList.add('dd-mod'); }
  // ponytail: 수정된 잎 블록은 텍스트로만 diff → 블록 안의 굵게·링크는 사라짐. 필요하면 인라인 노드 단위 diff로 확장
  else { shell.innerHTML = words(d.textContent, n.textContent); shell.classList.add('dd-chg'); }
  out.append(shell);
}

// 자식 노드를 outerHTML 기준으로 정렬하고, 삭제+추가가 붙어 있으면 같은 태그끼리 짝지어 재귀
function diffChildren(oldEl, newEl, out) {
  const a = kids(oldEl), b = kids(newEl);
  const parts = Diff.diffArrays(a.map(key), b.map(key));
  let ai = 0, bi = 0;
  for (let p = 0; p < parts.length; p++) {
    const part = parts[p], len = part.value.length;
    if (!part.added && !part.removed) { for (let i = 0; i < len; i++) out.append(b[bi++].cloneNode(true)); ai += len; continue; }
    let dels = [], adds = [];
    if (part.removed) { dels = a.slice(ai, ai += len); if (parts[p + 1]?.added) { const l2 = parts[++p].value.length; adds = b.slice(bi, bi += l2); } }
    else adds = b.slice(bi, bi += len);
    // 순서는 지키면서, 삭제된 블록마다 뒤쪽 추가 블록 중 가장 비슷한 것과 짝짓는다.
    // 앞에 새 섹션이 끼어들어도 기존 섹션끼리 맞물린다.
    // ponytail: 블록 수 × 블록 수 × diffChars. 아주 큰 문서 전체가 한 덩어리로 바뀌면 느려질 수 있음
    // 개수와 종류가 순서대로 같으면(표 셀·리스트 항목 수정) 위치대로 짝짓는다
    if (dels.length === adds.length && dels.every((d, i) => type(d) === type(adds[i]))) {
      dels.forEach((d, i) => pair(d, adds[i], out));
      continue;
    }
    let j = 0;
    for (const d of dels) {
      const h = matchEmbedHook(d);
      let best = -1, bestScore = h?.minSim ?? 0.5;
      for (let k = j; k < adds.length; k++) {
        if (type(adds[k]) !== type(d)) continue;
        const s = similarity(d, adds[k]);
        if (s > bestScore) { bestScore = s; best = k; }
      }
      if (best < 0) { out.append(mark(d, 'dd-del')); continue; }
      while (j < best) out.append(mark(adds[j++], 'dd-ins'));
      pair(d, adds[j++], out);
    }
    while (j < adds.length) out.append(mark(adds[j++], 'dd-ins'));
  }
}

// 공통 DOM diff 헬퍼: HTML 문자열 변환 함수를 받아 정화 → DOM diff → 임베드 블록 후처리
function renderDomDiff(oldHtml, newHtml) {
  const out = document.createElement('div');
  out.className = 'view doc';
  diffChildren(sanitizeHtml(oldHtml), sanitizeHtml(newHtml), out);
  for (const h of EMBED_HOOKS) h.postProcess?.(out);
  return out;
}

function rendered(f) {
  const fmt = findFormat(f.path);
  if (fmt) return fmt.render(f);
  return source(f);
}

// 소스 보기: 단어 diff, 바뀌지 않은 긴 구간은 앞뒤 3줄만 남기고 접음
function source(f) {
  const pre = document.createElement('pre'); pre.className = 'view src';
  pre.innerHTML = Diff.diffWordsWithSpace(f.old, f.new).map((p, i, all) => {
    if (p.added) return `<ins>${esc(p.value)}</ins>`;
    if (p.removed) return `<del>${esc(p.value)}</del>`;
    const lines = p.value.split('\n'), head = i === 0 ? 0 : 3, tail = i === all.length - 1 ? 0 : 3;
    if (full || lines.length <= head + tail + 4) return esc(p.value);
    return esc(lines.slice(0, head + 1).join('\n')) + `<span class="skip">… ${lines.length - head - tail - 1}줄 같음 …</span>` + esc(lines.slice(-tail - 1).join('\n'));
  }).join('');
  return pre;
}

// 분할 보기: 합쳐진 diff를 두 벌 만들어 왼쪽은 추가를, 오른쪽은 삭제를 숨긴다(CSS).
// 숨긴 블록은 자리를 남겨 두므로 양쪽 위치가 대략 맞는다.
function splitView(merged, f) {
  const wrap = document.createElement('div'); wrap.className = 'split';
  for (const [cls, label, ref, node] of [['side-old', '이전', f.oldSrc || '(없음)', merged], ['side-new', '이후', f.newSrc || '(없음)', merged.cloneNode(true)]]) {
    const side = document.createElement('div'); side.className = 'side ' + cls;
    side.innerHTML = `<div class="side-head">${label}<span class="chip" title="${esc(ref)}">${esc(ref)}</span></div>`;
    side.append(node); wrap.append(side);
  }
  return wrap;
}
