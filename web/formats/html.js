// HTML 포맷 렌더러 (.html, .htm)
// HTML 문서는 줄 정보가 없어서, 블록 글이 처음 나오는 줄을 찾는다.
function lineOf(src, text) {
  const probe = text.replace(/\s+/g, ' ').trim().slice(0, 30);
  if (!probe) return '';
  const lines = src.split('\n');
  for (let i = 0; i < lines.length; i++) if (lines[i].replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').includes(probe)) return String(i + 1);
  return '';
}

registerFormat({
  id: 'html',
  match: p => /\.html?$/i.test(p || ''),
  render(f) {
    return renderDomDiff(f.old, f.new);
  },
  findLine: lineOf,
});
