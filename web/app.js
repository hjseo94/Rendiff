// Rendiff UI 셸: 파일 카드 · 사이드바 · 단축키 · 우클릭 메뉴 · 피드백 도구
const STATUS = { A: '추가', D: '삭제', M: '수정', R: '이름 변경' };
let mode = 'rendered', layout = 'unified', full = false, sel = -1; // sel: -1이면 전체 보기, 아니면 파일 번호

// 이름 변경: 폴더가 같으면 폴더는 한 번만, 바뀐 이름만 취소선 → 새 이름
function renameHtml(f) {
  const o = f.oldPath, p = f.path, od = o.slice(0, o.lastIndexOf('/') + 1), pd = p.slice(0, p.lastIndexOf('/') + 1);
  return od === pd ? `<span class="dirpart">${esc(pd)}</span><del>${esc(o.slice(od.length))}</del><span class="arrow">→</span><ins>${esc(p.slice(pd.length))}</ins>`
    : `<del>${esc(o)}</del><span class="arrow">→</span><ins>${esc(p)}</ins>`;
}

// 피드백을 걸 수 있는 블록(가장 바깥의 변경 표시)에 번호와 위치(직전 제목)를 붙인다
const cleanText = (el, keepDel) => {
  if (el.dataset.mmdSummary) return el.dataset.mmdSummary;
  const c = el.cloneNode(true);
  c.querySelectorAll('.mmd-block').forEach(m => m.replaceWith(m.dataset.mmdSummary || 'mermaid'));
  if (!keepDel) c.querySelectorAll('del').forEach(d => d.remove());
  return c.textContent.replace(/\s+/g, ' ').trim();
};
function tagBlocks(merged, i) {
  let heading = '', n = 0;
  for (const el of merged.querySelectorAll('*')) {
    const isHead = /^H[1-6]$/.test(el.tagName);
    if (el.matches('.dd-ins,.dd-del,.dd-chg,.dd-mod') && !el.parentElement.closest('.dd-ins,.dd-del,.dd-chg,.dd-mod')) {
      el.dataset.fb = i + ':' + n++;
      el.dataset.where = heading; // 제목 블록이면 그 앞 제목
    }
    if (isHead) heading = cleanText(el, el.classList.contains('dd-del'));
  }
}

function fileCard(f, i) {
  const sec = document.createElement('section'); sec.className = 'file'; sec.id = 'f' + i;
  const pureRename = f.status === 'R' && f.old === f.new;
  const srcChip = s => s ? `<span class="chip" title="${esc(s)}">${esc(s)}</span>` : '<span class="none">없음</span>';
  sec.innerHTML = `<div class="file-head"><span class="st st-${f.status}" title="${STATUS[f.status] || f.status}">${f.status}</span>
    <span class="path" title="${esc(f.oldPath ? f.oldPath + ' → ' + f.path : f.path)}">${f.status === 'R' ? renameHtml(f) : esc(f.path)}</span><span class="sp"></span><span class="count" data-n></span>
    <button class="more" title="메뉴 (오른쪽 클릭)" aria-label="파일 메뉴">⋯</button></div>
    <div class="srcrow"><span class="lbl">이전</span>${srcChip(f.oldSrc)}<span class="lbl">이후</span>${srcChip(f.newSrc)}</div>`;
  const head = sec.querySelector('.file-head');
  head.oncontextmenu = e => { e.preventDefault(); openMenu(e.pageX, e.pageY, i); };
  head.querySelector('.more').onclick = e => { const r = e.currentTarget.getBoundingClientRect(); openMenu(r.right + scrollX - 220, r.bottom + scrollY + 4, i); };
  const body = () => {
    const m = mode === 'rendered' ? rendered(f) : source(f);
    if (mode === 'rendered') tagBlocks(m, i);
    return [m, layout === 'split' ? splitView(m, f) : m];
  };
  let n = 0;
  try {
    if (pureRename) { // 내용이 같으면 본문 대신 안내. 펼치면 그때 그린다
      n = 1;
      const box = document.createElement('div'); box.className = 'renamed';
      box.innerHTML = `<div><b>이름만 바뀌었습니다</b><span>내용은 그대로입니다.</span></div><button class="btn">내용 보기</button>`;
      box.querySelector('button').onclick = () => { box.replaceWith(body()[1]); EMBED_HOOKS.forEach(h => h.afterRender?.(sec)); };
      sec.append(box);
    } else {
      const [merged, view] = body();
      n = merged.querySelectorAll(MARKS).length + (f.status === 'R' ? 1 : 0);
      sec.append(view);
    }
  } catch (e) { sec.insertAdjacentHTML('beforeend', `<div class="empty">렌더링 실패: ${esc(String(e))}</div>`); }
  sec.querySelector('[data-n]').textContent = pureRename ? '이름만' : n + '곳';
  return [sec, n];
}

function render() {
  const main = $('main'), nav = $('nav');
  $('fbtools').hidden = true; hoverEl = null; // 화면을 다시 그리면 도구 상자가 가리키던 블록이 사라진다
  $('ctx').hidden = mode === 'rendered'; // 렌더링 보기는 항상 문서 전체를 보여 준다
  EMBED_HOOKS.forEach(h => h.beforeRender?.());
  main.textContent = ''; nav.textContent = '';
  const files = DATA.files;
  if (!files.length) { $('mmdhl').hidden = true; main.innerHTML = '<div class="empty"><b>바뀐 문서가 없습니다</b>두 대상의 문서 내용이 같습니다.</div>'; return; }

  // 개수는 보기 방식마다 달라서 매번 모든 파일을 계산하고, 화면에는 고른 것만 붙인다
  const cards = files.map(fileCard);
  const total = cards.reduce((s, c) => s + c[1], 0);
  const byStatus = {};
  files.forEach(f => byStatus[f.status] = (byStatus[f.status] || 0) + 1);

  const item = (i, html) => {
    const b = document.createElement('button'); b.className = 'item' + (i < 0 ? ' all' : '');
    b.setAttribute('aria-current', sel === i); b.innerHTML = html;
    b.onclick = () => select(i);
    if (i >= 0) b.oncontextmenu = e => { e.preventDefault(); openMenu(e.pageX, e.pageY, i); };
    nav.append(b);
  };
  item(-1, `<span class="ico">≡</span><span class="name">전체 보기</span><span class="count">${total}</span>`);
  files.forEach((f, i) => {
    const slash = f.path.lastIndexOf('/'), base = p => p.slice(p.lastIndexOf('/') + 1);
    const name = f.status === 'R' ? `<span class="old">${esc(base(f.oldPath))}</span> → ${esc(base(f.path))}` : esc(base(f.path));
    const pure = f.status === 'R' && f.old === f.new;
    item(i, `<span class="st st-${f.status}" title="${STATUS[f.status] || f.status}">${f.status}</span>
      <span title="${esc(f.oldPath ? f.oldPath + ' → ' + f.path : f.path)}"><div class="name">${name}</div>${slash > 0 ? `<div class="dir">${esc(f.path.slice(0, slash))}</div>` : ''}</span>
      <span class="count">${pure ? '이름' : cards[i][1]}</span>`);
  });

  const summary = document.createElement('div'); summary.className = 'summary';
  if (sel < 0) {
    summary.innerHTML = `<b>문서 ${files.length}개</b>` + Object.entries(byStatus).map(([s, n]) =>
      `<span class="pill"><span class="st st-${s}" style="width:16px;height:16px;font-size:10px">${s}</span>${STATUS[s] || s} ${n}</span>`).join('') +
      `<span class="pill">바뀐 곳 ${total}</span>`;
    main.append(summary, ...cards.map(c => c[0]));
  } else {
    summary.innerHTML = `<b>${sel + 1} / ${files.length}</b><span class="pill">${STATUS[files[sel].status] || ''}</span><span class="pill">바뀐 곳 ${cards[sel][1]}</span>`;
    main.append(summary, cards[sel][0]);
  }
  const hasAnyMmd = EMBED_HOOKS.some(h => h.type === 'PRE:mermaid' && h.hasContent?.(files));
  $('mmdhl').hidden = mode !== 'rendered' || !hasAnyMmd;
  paintFeedback();
  if (mode === 'rendered') EMBED_HOOKS.forEach(h => h.afterRender?.(main));
}

function select(i) { sel = i; history.replaceState(null, '', i < 0 ? '#all' : '#f' + i); render(); scrollTo(0, 0); }

/* ── 복사 ── */
function toast(msg) {
  const t = $('toast'); t.textContent = msg; t.classList.add('on');
  clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove('on'), 1600);
}
async function copy(text, msg = '복사했습니다') {
  try { await navigator.clipboard.writeText(text); }
  catch { const ta = document.createElement('textarea'); ta.value = text; document.body.append(ta); ta.select(); document.execCommand('copy'); ta.remove(); }
  toast(msg);
}

/* ── 오른쪽 클릭 메뉴: 경로 복사·위치 열기 명령 복사 ── */
function openCmd(abs) {
  if (/^[A-Za-z]:\\/.test(abs)) return `explorer /select,"${abs}"`;
  return /Mac/i.test(navigator.platform) ? `open -R '${abs}'` : `xdg-open '${abs.replace(/\/[^/]*$/, '')}'`;
}
function openMenu(x, y, i) {
  const f = DATA.files[i], abs = f.newAbs || f.oldAbs, m = $('menu');
  $('fbtools').hidden = true;
  const items = [
    abs && ['전체 경로 복사', () => copy(abs), abs],
    ['상대 경로 복사', () => copy(f.path), f.path],
    f.oldSrc && ['이전 출처 복사', () => copy(f.oldSrc), f.oldSrc],
    f.newSrc && ['이후 출처 복사', () => copy(f.newSrc), f.newSrc],
    abs && ['위치 열기 명령 복사', () => copy(openCmd(abs), '명령을 복사했습니다. 터미널에 붙여 넣으면 위치가 열립니다'), openCmd(abs)],
    '-',
    sel === i ? ['전체 보기', () => select(-1)] : ['이 파일만 보기', () => select(i)],
  ].filter(Boolean);
  m.innerHTML = '';
  for (const it of items) {
    if (it === '-') { m.insertAdjacentHTML('beforeend', '<hr>'); continue; }
    const b = document.createElement('button'); b.innerHTML = `<span>${esc(it[0])}</span>${it[2] ? `<small>${esc(it[2])}</small>` : ''}`;
    b.onclick = () => { closeMenu(); it[1](); }; m.append(b);
  }
  m.hidden = false;
  m.style.left = Math.max(8, Math.min(x, scrollX + innerWidth - m.offsetWidth - 8)) + 'px';
  m.style.top = Math.min(y, scrollY + innerHeight - m.offsetHeight - 8) + 'px';
}
function closeMenu() { $('menu').hidden = true; }

/* ── 피드백: 블록마다 Revert / Comment → 모아서 복사 → 에이전트 대화창에 붙여 넣기 ── */
const FB = new Map(); // 'file:block' → { action, comment, path, where, text, kind }
let hoverEl = null;
function blockVisible(el) { return el.offsetParent && getComputedStyle(el).visibility !== 'hidden'; }
function hideTools() {
  clearTimeout(hideTools.t);
  hideTools.t = setTimeout(() => {
    if ($('fbtools').contains(document.activeElement)) return; // 코멘트 입력 중이면 유지
    $('fbtools').hidden = true; hoverEl = null;
  }, 250);
}
function placeTools(el) {
  const t = $('fbtools'), r = el.getBoundingClientRect();
  hoverEl = el; t.hidden = false; t.querySelector('.cmt').hidden = true;
  const st = FB.get(el.dataset.fb);
  t.querySelectorAll('[data-a]').forEach(b => b.setAttribute('aria-pressed', st?.action === b.dataset.a));
  t.style.top = (r.top + scrollY - t.offsetHeight - 4) + 'px';
  t.style.left = Math.max(8, r.right + scrollX - t.offsetWidth) + 'px';
}
function setFeedback(el, action, comment) {
  const id = el.dataset.fb, cur = FB.get(id);
  if (cur && cur.action === action && action !== 'Comment') FB.delete(id);
  else {
    const fi = +id.split(':')[0], f = DATA.files[fi], kind = el.matches('.dd-ins') ? 'added' : el.matches('.dd-del') ? 'deleted' : 'changed';
    const text = cleanText(el, kind === 'deleted');
    // 실제 소스 줄: 이후(B) 문서 줄을 우선, 삭제된 블록은 이전(A) 문서 줄
    const nl = el.closest('[data-l]')?.dataset.l, ol = el.closest('[data-ol]')?.dataset.ol;
    const fmt = findFormat(f.path);
    let loc = kind === 'deleted' ? (ol ? `A L${ol}` : nl ? `L${nl} 근처` : '') : (nl ? `L${nl}` : '');
    if (!loc && fmt?.findLine) loc = kind === 'deleted' ? (fmt.findLine(f.old, text) && `A L${fmt.findLine(f.old, text)}`) : (fmt.findLine(f.new, text) && `L${fmt.findLine(f.new, text)}`);
    FB.set(id, { action, comment, fi, loc, where: el.dataset.where, text: text.slice(0, 60), kind });
  }
  paintFeedback(); placeTools(el);
}
function paintFeedback() {
  document.querySelectorAll('[data-fb]').forEach(el => {
    const st = FB.get(el.dataset.fb);
    if (st) { el.dataset.fbv = st.action.toLowerCase(); el.title = st.action + (st.comment ? ': ' + st.comment : ''); }
    else { delete el.dataset.fbv; el.removeAttribute('title'); }
  });
  $('fbbar').hidden = !FB.size;
  $('fbcount').textContent = `Feedback · ${FB.size}`;
}
// 파일별로 묶고, 파일 줄에는 B 출처와 디스크 전체 경로를, 항목에는 소스 줄 번호를 넣는다
function feedbackText() {
  const out = ['[Rendiff feedback]', `A: ${DATA.old}`, `B: ${DATA.new}`];
  const byFile = new Map();
  for (const v of FB.values()) byFile.set(v.fi, [...(byFile.get(v.fi) || []), v]);
  for (const [fi, items] of [...byFile].sort((a, b) => a[0] - b[0])) {
    const f = DATA.files[fi], where = [f.newSrc || f.oldSrc, f.newAbs || f.oldAbs].filter((s, i, a) => s && a.indexOf(s) === i);
    out.push(`${f.path}${where.length ? `  (${where.join(' | ')})` : ''}`);
    for (const v of items) out.push(`  - ${v.loc ? v.loc + ' · ' : ''}${v.where || '(문서 앞부분)'} · "${v.text}" (${v.kind}): ${v.action}${v.comment ? ` "${v.comment}"` : ''}`);
  }
  return out.join('\n');
}

function next() {
  const y = innerHeight * 0.25;
  const el = [...document.querySelectorAll(MARKS)].find(e => e.offsetParent && e.getBoundingClientRect().top > y + 4);
  if (!el) return;
  scrollTo({ top: scrollY + el.getBoundingClientRect().top - y, behavior: 'smooth' });
  el.classList.add('flash'); setTimeout(() => el.classList.remove('flash'), 900);
}

if (!DATA) document.body.innerHTML = '<div class="empty"><b>데이터가 없습니다</b>rendiff로 생성한 파일을 여세요.</div>';
else if (typeof marked === 'undefined' || typeof Diff === 'undefined' || typeof DOMPurify === 'undefined')
  document.body.innerHTML = '<div class="empty"><b>내장 라이브러리를 불러오지 못했습니다</b>rendiff로 다시 만들어 주세요.</div>';
else {
  $('range').innerHTML = `<span class="chip" title="${esc(DATA.old)}">${esc(DATA.old)}</span><span class="arrow">→</span><span class="chip" title="${esc(DATA.new)}">${esc(DATA.new)}</span>`;
  document.title = `Rendiff · ${DATA.old} → ${DATA.new}`;
  const m = /^#f(\d+)$/.exec(location.hash);
  if (m && +m[1] < DATA.files.length) sel = +m[1];
  const toggle = (id, set) => $(id).onclick = e => {
    const v = e.target.closest('button')?.dataset.v; if (!v) return;
    set(v); [...$(id).children].forEach(b => b.setAttribute('aria-pressed', b.dataset.v === v)); render();
  };
  toggle('mode', v => mode = v);
  toggle('layout', v => layout = v);
  toggle('ctx', v => full = v === 'full');
  toggle('mmdhl', v => mmdHl = v);
  $('next').onclick = next;
  const toggleNav = () => {
    const collapsed = $('sidebar').parentElement.classList.toggle('nav-collapsed');
    $('navtoggle').setAttribute('aria-expanded', String(!collapsed));
  };
  $('navtoggle').onclick = toggleNav;
  document.addEventListener('click', e => {
    const btn = e.target.closest('.mmd-src-btn');
    if (!btn) return;
    const src = btn.closest('.mmd-block')?.querySelector('.mmd-src');
    if (!src) return;
    src.hidden = !src.hidden;
    btn.textContent = src.hidden ? '소스 diff' : '소스 숨기기';
  });
  addEventListener('keydown', e => {
    if (e.key === 'Escape') { closeMenu(); $('fbtools').hidden = true; }
    if ((e.key === 'n' || e.key === 'N') && !e.ctrlKey && !e.metaKey && !/INPUT|TEXTAREA/.test(e.target.tagName)) next();
    if ((e.key === 'b' || e.key === 'B') && !e.ctrlKey && !e.metaKey && !e.altKey && !/INPUT|TEXTAREA/.test(e.target.tagName)) toggleNav();
  });
  addEventListener('click', e => { if (!e.target.closest('#menu, .more')) closeMenu(); });
  addEventListener('scroll', closeMenu, { passive: true });
  // 피드백 도구 상자: 변경 블록 위에 마우스를 올리면 그 블록 위에 뜬다
  document.addEventListener('mouseover', e => {
    const el = e.target.closest('#main [data-fb]');
    if (el && blockVisible(el)) { clearTimeout(hideTools.t); if (el !== hoverEl) placeTools(el); return; }
    if (!e.target.closest('#fbtools')) hideTools(); // 블록과 도구 상자 밖으로 나가면 숨김
    else clearTimeout(hideTools.t);
  });
  $('fbtools').onclick = e => {
    const a = e.target.closest('[data-a]')?.dataset.a; if (!a || !hoverEl) return;
    if (a !== 'Comment') return setFeedback(hoverEl, a);
    const box = $('fbtools').querySelector('.cmt'); box.hidden = false;
    const inp = box.querySelector('input'); inp.value = FB.get(hoverEl.dataset.fb)?.comment || ''; inp.focus();
  };
  $('fbtools').querySelector('.cmt').onsubmit = e => {
    e.preventDefault(); const inp = e.target.querySelector('input'), v = inp.value.trim();
    inp.blur();
    if (v) setFeedback(hoverEl, 'Comment', v);
  };
  $('fbcopy').onclick = () => copy(feedbackText(), 'Feedback copied — paste it into the agent chat');
  $('fbclear').onclick = () => { FB.clear(); paintFeedback(); $('fbtools').hidden = true; };
  render();
}
