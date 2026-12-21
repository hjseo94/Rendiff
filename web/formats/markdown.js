// Markdown 포맷 렌더러 (.md, .markdown)
// 블록(토큰)마다 따로 렌더링해서 맨 바깥 요소에 원본 줄 범위(data-ol / data-l)를 붙인다.
function mdWithLines(src, attr) {
  const tokens = marked.lexer(src), tpl = document.createElement('template');
  let line = 1, html = '';
  for (const t of tokens) {
    const start = line, raw = t.raw || '';
    line += (raw.match(/\n/g) || []).length;
    if (t.type === 'space') continue;
    const end = start + (raw.replace(/\n+$/, '').match(/\n/g) || []).length;
    tpl.innerHTML = marked.parser(Object.assign([t], { links: tokens.links }));
    for (const el of tpl.content.children) el.setAttribute(attr, start === end ? start : `${start}-${end}`);
    html += tpl.innerHTML;
  }
  return html;
}

registerFormat({
  id: 'markdown',
  match: p => /\.(md|markdown)$/i.test(p || ''),
  render(f) {
    return renderDomDiff(mdWithLines(f.old, 'data-ol'), mdWithLines(f.new, 'data-l'));
  },
});
