const isMmdFile = p => /\.(mmd|mermaid)$/i.test(p || '');
function isMermaidEl(n) {
  if (!n || n.nodeType !== 1) return false;
  const cls = n.getAttribute('class') || '';
  if (n.tagName === 'PRE') {
    if (/\bmermaid\b/i.test(cls)) return true;
    if (n.children.length === 1 && n.children[0].tagName === 'CODE' &&
        /\blanguage-mermaid\b/i.test(n.children[0].getAttribute('class') || '')) return true;
  }
  return n.tagName === 'DIV' && /\bmermaid\b/i.test(cls) && !n.querySelector('svg') && n.children.length === 0;
}
/* ── Mermaid 다이어그램 파싱·구조 diff (flowchart/graph · sequenceDiagram · classDiagram 구조 강조 + 전 타입 렌더링·소스 diff) ── */
let mmdInitDone = false, mmdSeq = 0, mmdSvgId = 0, mmdJobSeq = 0, mmdHl = 'both';
const MMD_JOBS = new Map();

function mmdPalette() {
  const dark = typeof matchMedia === 'function' && matchMedia('(prefers-color-scheme: dark)').matches;
  return dark ? {
    panel: '#161a20',
    add: { fill: '#12291c', stroke: '#4ade80', color: '#4ade80', dash: '', edgeDash: '' },
    del: { fill: '#2d1517', stroke: '#f87171', color: '#f87171', dash: '4 3', edgeDash: '5 3' },
    mod: { fill: '#2b2210', stroke: '#fbbf24', color: '#fbbf24', dash: '', edgeDash: '' },
    sameStroke: '#6b7280'
  } : {
    panel: '#ffffff',
    add: { fill: '#e7f6ec', stroke: '#15803d', color: '#15803d', dash: '', edgeDash: '' },
    del: { fill: '#fdecec', stroke: '#b91c1c', color: '#b91c1c', dash: '4 3', edgeDash: '5 3' },
    mod: { fill: '#fdf3e3', stroke: '#b45309', color: '#b45309', dash: '', edgeDash: '' },
    sameStroke: '#9ca3af'
  };
}

function mmdNodeStyle(id, c, neutralFill) {
  return `\n  style ${id} fill:${neutralFill || c.fill},stroke:${c.stroke},stroke-width:2px${c.dash ? `,stroke-dasharray:${c.dash}` : ''},color:${c.color}`;
}

function mmdEdgeStyle(i, c, sameStroke) {
  if (!c) return `\n  linkStyle ${i} stroke:${sameStroke},stroke-width:1.5px`;
  return `\n  linkStyle ${i} stroke:${c.stroke},stroke-width:3px${c.edgeDash ? `,stroke-dasharray:${c.edgeDash}` : ''}`;
}

function htmlTokenDiff(curText, peerText, side) {
  const cur = curText || '', peer = peerText || '';
  if (!peer || cur === peer) return esc(cur);
  const parts = Diff.diffWords(side === 'old' ? cur : peer, side === 'old' ? peer : cur);
  return parts.map(p => {
    if (side === 'old' && p.added) return '';
    if (side === 'new' && p.removed) return '';
    if ((side === 'old' && p.removed) || (side === 'new' && p.added)) return `<span class="mmd-tok">${esc(p.value)}</span>`;
    return `<span class="mmd-same-tok">${esc(p.value)}</span>`;
  }).join('');
}

function setForeignLabelHtml(gEl, html) {
  const p = gEl.querySelector('foreignObject p') || gEl.querySelector('.nodeLabel, .edgeLabel');
  if (p) p.innerHTML = html;
}

function svgTokenDiff(textEl, peerText, side, color, extraTag) {
  if (!textEl) return;
  const cur = textEl.textContent || '';
  const firstTs = textEl.querySelector('tspan');
  const xAttr = firstTs?.getAttribute('x'), dyAttr = firstTs?.getAttribute('dy');
  const ns = 'http://www.w3.org/2000/svg';
  const segs = [];
  if (peerText !== null && peerText !== undefined && cur !== peerText) {
    for (const p of Diff.diffWords(side === 'old' ? cur : peerText, side === 'old' ? peerText : cur)) {
      if (side === 'old' && p.added) continue;
      if (side === 'new' && p.removed) continue;
      segs.push({ text: p.value, hl: (side === 'old' && p.removed) || (side === 'new' && p.added) });
    }
  } else if (cur) {
    segs.push({ text: cur, hl: !extraTag });
  }
  if (extraTag) segs.push({ text: (cur ? ' ' : '') + extraTag, hl: true });
  textEl.textContent = '';
  textEl.style.fill = color;
  segs.forEach((sg, idx) => {
    const ts = document.createElementNS(ns, 'tspan');
    if (idx === 0) {
      if (xAttr !== null && xAttr !== undefined) ts.setAttribute('x', xAttr);
      if (dyAttr !== null && dyAttr !== undefined) ts.setAttribute('dy', dyAttr);
    }
    ts.style.fill = color;
    if (sg.hl) {
      ts.style.fontWeight = '700';
      ts.style.textDecoration = 'underline';
    } else {
      ts.style.opacity = '0.82';
    }
    ts.textContent = sg.text;
    textEl.appendChild(ts);
  });
}

function matchEdges2Pass(bList, aList, exactKey, pairKey) {
  const bState = new Array(bList.length).fill('');
  const aState = new Array(aList.length).fill('');
  const bPeer = new Array(bList.length).fill(-1);
  const aPeer = new Array(aList.length).fill(-1);
  const aExact = new Map();
  aList.forEach((e, i) => {
    const k = exactKey(e);
    if (!aExact.has(k)) aExact.set(k, []);
    aExact.get(k).push(i);
  });
  bList.forEach((e, i) => {
    const q = aExact.get(exactKey(e));
    if (q && q.length) { bState[i] = 'same'; aState[q.shift()] = 'same'; }
  });
  const aPairs = new Map();
  aList.forEach((e, i) => {
    if (aState[i]) return;
    const k = pairKey(e);
    if (!aPairs.has(k)) aPairs.set(k, []);
    aPairs.get(k).push(i);
  });
  let delEdges = 0, addEdges = 0, modEdges = 0;
  bList.forEach((e, i) => {
    if (bState[i]) return;
    const q = aPairs.get(pairKey(e));
    if (q && q.length) {
      const j = q.shift();
      bState[i] = 'mod'; aState[j] = 'mod';
      bPeer[i] = j; aPeer[j] = i;
      modEdges++;
    } else { bState[i] = 'del'; delEdges++; }
  });
  aList.forEach((_, i) => {
    if (!aState[i]) { aState[i] = 'add'; addEdges++; }
  });
  return { bState, aState, bPeer, aPeer, delEdges, addEdges, modEdges };
}

function stripMermaidPreamble(code) {
  let s = (code || '').replace(/^\uFEFF/, '').replace(/^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/, '');
  s = s.replace(/%%\{[\s\S]*?\}%%/g, '');
  const lines = s.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const t = lines[i].trim();
    if (!t || t.startsWith('%%')) continue;
    return lines.slice(i).join('\n');
  }
  return '';
}

function mermaidKind(code) {
  const rest = stripMermaidPreamble(code);
  const first = (rest.split(/\r?\n/)[0] || '').trim();
  if (!first) return 'diagram';
  if (/^(flowchart|graph)(?:\s|;|$)/i.test(first)) return 'flowchart';
  const m = first.match(/^([A-Za-z][A-Za-z0-9_-]*)/);
  return m ? m[1] : 'diagram';
}

function splitMermaidStatements(code) {
  let s = (code || '').replace(/^\uFEFF/, '').replace(/^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/, '');
  s = s.replace(/%%\{[\s\S]*?\}%%/g, '');
  const stmts = [];
  for (const rawLine of s.split(/\r?\n/)) {
    let line = '', inQ = false, qCh = '';
    for (let i = 0; i < rawLine.length; i++) {
      const ch = rawLine[i];
      if (inQ) {
        line += ch;
        if (ch === '\\' && i + 1 < rawLine.length) { line += rawLine[++i]; continue; }
        if (ch === qCh) inQ = false;
        continue;
      }
      if (ch === '"' || ch === "'") { inQ = true; qCh = ch; line += ch; continue; }
      if (ch === '%' && rawLine[i + 1] === '%') break;
      line += ch;
    }
    let cur = '', dRound = 0, dSq = 0, dCurly = 0;
    inQ = false; qCh = '';
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (inQ) {
        cur += ch;
        if (ch === '\\' && i + 1 < line.length) { cur += line[++i]; continue; }
        if (ch === qCh) inQ = false;
        continue;
      }
      if (ch === '"' || ch === "'") { inQ = true; qCh = ch; cur += ch; continue; }
      if (ch === '(') dRound++; else if (ch === ')' && dRound > 0) dRound--;
      else if (ch === '[') dSq++; else if (ch === ']' && dSq > 0) dSq--;
      else if (ch === '{') dCurly++; else if (ch === '}' && dCurly > 0) dCurly--;
      else if (ch === ';' && !dRound && !dSq && !dCurly) {
        if (cur.trim()) stmts.push(cur.trim());
        cur = '';
        continue;
      }
      cur += ch;
    }
    if (cur.trim()) stmts.push(cur.trim());
  }
  return stmts;
}

const FLOW_SHAPES = [
  ['(((', ')))', 'double-circle'],
  ['((', '))', 'circle'],
  ['([', '])', 'stadium'],
  ['[[', ']]', 'subroutine'],
  ['[(', ')]', 'cyl'],
  ['[/', '/]', 'lean-r'],
  ['[\\', '\\]', 'lean-l'],
  ['{{', '}}', 'hex'],
  ['(', ')', 'round'],
  ['[', ']', 'rect'],
  ['{', '}', 'diamond'],
  ['>', ']', 'asym']
];

function parseFlowchart(code) {
  const nodes = new Map();
  const edges = [];
  const upsertNode = (id, label, shape) => {
    const prev = nodes.get(id);
    if (!prev) nodes.set(id, { id, label: label || '', shape: shape || '' });
    else {
      if (label) prev.label = label;
      if (shape) prev.shape = shape;
    }
  };
  const skipWs = (s, i) => { while (i < s.length && /\s/.test(s[i])) i++; return i; };
  const isIdChar = c => /[A-Za-z0-9_]/.test(c);
  const normLabel = raw => {
    const t = raw.trim();
    if (t.length >= 2 && ((t[0] === '"' && t[t.length - 1] === '"') || (t[0] === "'" && t[t.length - 1] === "'"))) {
      return t.slice(1, -1).trim();
    }
    return t;
  };
  const readId = (s, pos) => {
    if (pos >= s.length || !isIdChar(s[pos])) return null;
    let i = pos + 1;
    while (i < s.length) {
      if (isIdChar(s[i])) i++;
      else if (s[i] === '-' && i + 1 < s.length && isIdChar(s[i + 1])) i++;
      else break;
    }
    return { id: s.slice(pos, i), next: i };
  };
  const readShape = (s, pos) => {
    if (s.startsWith('@{', pos)) {
      let i = pos + 2, depth = 1, inQ = false, qCh = '';
      while (i < s.length && depth > 0) {
        const ch = s[i++];
        if (inQ) {
          if (ch === '\\' && i < s.length) { i++; continue; }
          if (ch === qCh) inQ = false;
          continue;
        }
        if (ch === '"' || ch === "'") { inQ = true; qCh = ch; continue; }
        if (ch === '{') depth++; else if (ch === '}') depth--;
      }
      if (depth === 0) {
        const body = s.slice(pos + 2, i - 1);
        const lm = body.match(/(?:^|,)\s*label\s*:\s*(?:"((?:\\.|[^"])*)"|'((?:\\.|[^'])*)'|([^,}]+))/);
        const sm = body.match(/(?:^|,)\s*shape\s*:\s*([A-Za-z0-9_-]+)/);
        const lbl = lm ? (lm[1] ?? lm[2] ?? lm[3] ?? '').trim() : '';
        return { label: lbl, shape: sm ? sm[1] : 'v11', next: i };
      }
      return null;
    }
    for (const [open, close, shape] of FLOW_SHAPES) {
      if (!s.startsWith(open, pos)) continue;
      const altClose = open === '[/' ? '\\]' : open === '[\\' ? '/]' : null;
      let i = pos + open.length, inQ = false, qCh = '';
      while (i < s.length) {
        const ch = s[i];
        if (inQ) {
          if (ch === '\\' && i + 1 < s.length) { i += 2; continue; }
          if (ch === qCh) inQ = false;
          i++; continue;
        }
        if (ch === '"' || ch === "'") { inQ = true; qCh = ch; i++; continue; }
        if (s.startsWith(close, i)) {
          return { label: normLabel(s.slice(pos + open.length, i)), shape, next: i + close.length };
        }
        if (altClose && s.startsWith(altClose, i)) {
          const shp = open === '[/' ? 'trap' : 'trap-alt';
          return { label: normLabel(s.slice(pos + open.length, i)), shape: shp, next: i + altClose.length };
        }
        i++;
      }
    }
    return null;
  };
  const readNode = (s, pos) => {
    pos = skipWs(s, pos);
    const idR = readId(s, pos);
    if (!idR) return null;
    let next = idR.next, label = '', shape = '';
    const shpR = readShape(s, next);
    if (shpR) { label = shpR.label; shape = shpR.shape; next = shpR.next; }
    const clsM = s.slice(next).match(/^:::[A-Za-z0-9_-]+/);
    if (clsM) next += clsM[0].length;
    upsertNode(idR.id, label, shape);
    return { id: idR.id, next };
  };
  const readNodeGroup = (s, pos) => {
    const first = readNode(s, pos);
    if (!first) return null;
    const ids = [first.id];
    let next = first.next;
    while (true) {
      const p = skipWs(s, next);
      if (s[p] !== '&') break;
      const more = readNode(s, p + 1);
      if (!more) break;
      ids.push(more.id);
      next = more.next;
    }
    return { ids, next };
  };
  const readEdge = (s, pos) => {
    pos = skipWs(s, pos);
    const rest = s.slice(pos);
    let m;
    if ((m = rest.match(/^(?:<)?(?:--+>|---+|-\.+->|-\.+-|==+>|===+|~~~+|--+[ox]|-\.+-[ox]|==+[ox]|o--+o|x--+x)(?:\|([^|]*)\|)?/))) {
      const arrow = m[1] !== undefined ? m[0].slice(0, m[0].indexOf('|')) : m[0];
      return { arrow, label: (m[1] || '').trim(), next: pos + m[0].length };
    }
    if ((m = rest.match(/^--\s*([^\s->][^\n]*?)\s*(-->|---|--o|--x)/))) {
      return { arrow: m[2], label: m[1].trim(), next: pos + m[0].length };
    }
    if ((m = rest.match(/^-\.\s*([^\s.\n][^\n]*?)\s*(\.->|\.-|\.-[ox])/))) {
      return { arrow: '-' + m[2], label: m[1].trim(), next: pos + m[0].length };
    }
    if ((m = rest.match(/^==\s*([^\s=\n][^\n]*?)\s*(==>|===|==[ox])/))) {
      return { arrow: m[2], label: m[1].trim(), next: pos + m[0].length };
    }
    return null;
  };

  const skipKw = /^(?:flowchart|graph|subgraph|end|direction|style|linkStyle|classDef|class|click|accTitle|accDescr)(?=\s|$|:)/i;
  for (const stmt of splitMermaidStatements(code)) {
    if (skipKw.test(stmt)) continue;
    let g = readNodeGroup(stmt, 0);
    if (!g) continue;
    let pos = g.next;
    while (true) {
      const e = readEdge(stmt, pos);
      if (!e) break;
      const g2 = readNodeGroup(stmt, e.next);
      if (!g2) break;
      for (const from of g.ids) {
        for (const to of g2.ids) {
          edges.push({ from, to, arrow: e.arrow, label: e.label, index: edges.length });
        }
      }
      g = g2;
      pos = g2.next;
    }
  }
  return { nodes, edges };
}

function highlightFlowchartSvg(svg, spec, hlMode) {
  if (!svg || !spec || hlMode === 'off') return;
  const useNode = hlMode === 'node' || hlMode === 'both';
  const useEdge = hlMode === 'edge' || hlMode === 'both';
  if (useNode && spec.modNodes) {
    for (const g of svg.querySelectorAll('g.node[id*="flowchart-"]')) {
      const id = g.getAttribute('id') || '';
      for (const [nid, peerLbl] of spec.modNodes) {
        if (id.startsWith('flowchart-' + nid + '-') || id.includes('-flowchart-' + nid + '-')) {
          const cur = (g.querySelector('.nodeLabel')?.textContent || '').trim();
          if (cur && peerLbl && cur !== peerLbl) {
            setForeignLabelHtml(g, htmlTokenDiff(cur, peerLbl, spec.side));
          }
          break;
        }
      }
    }
  }
  if (useEdge && spec.edgeLabels) {
    const lbls = [...svg.querySelectorAll('.edgeLabels > g.edgeLabel')];
    if (lbls.length === spec.edgeLabels.length) {
      spec.edgeLabels.forEach((info, i) => {
        if (!info) return;
        const g = lbls[i];
        const cur = (g.textContent || '').trim();
        if (!cur) return;
        if (info.st === 'mod') {
          setForeignLabelHtml(g, `<span class="mmd-row mmd-row-mod">${htmlTokenDiff(cur, info.peer, spec.side)}</span>`);
        } else if (info.st === 'add') {
          setForeignLabelHtml(g, `<span class="mmd-row mmd-row-add">${esc(cur)}</span>`);
        } else if (info.st === 'del') {
          setForeignLabelHtml(g, `<span class="mmd-row mmd-row-del">${esc(cur)}</span>`);
        }
      });
    }
  }
}

function diffFlowchart(oldCode, newCode) {
  const b = parseFlowchart(oldCode);
  const a = parseFlowchart(newCode);
  const pal = mmdPalette();

  let bNodeCss = '', aNodeCss = '', delNodes = 0, addNodes = 0, modNodes = 0;
  const bModNodes = new Map(), aModNodes = new Map();
  for (const [id, bn] of b.nodes) {
    const an = a.nodes.get(id);
    if (!an) {
      bNodeCss += mmdNodeStyle(id, pal.del);
      delNodes++;
    } else {
      const bLbl = bn.label || bn.id, aLbl = an.label || an.id;
      if (bLbl !== aLbl || (bn.shape && an.shape && bn.shape !== an.shape)) {
        bNodeCss += mmdNodeStyle(id, pal.mod, pal.panel);
        aNodeCss += mmdNodeStyle(id, pal.mod, pal.panel);
        bModNodes.set(id, aLbl);
        aModNodes.set(id, bLbl);
        modNodes++;
      }
    }
  }
  for (const [id] of a.nodes) {
    if (!b.nodes.has(id)) {
      aNodeCss += mmdNodeStyle(id, pal.add);
      addNodes++;
    }
  }

  const { bState, aState, bPeer, aPeer, delEdges, addEdges, modEdges } = matchEdges2Pass(
    b.edges, a.edges,
    e => `${e.from}\0${e.arrow}\0${e.label}\0${e.to}`,
    e => `${e.from}\0${e.to}`
  );
  let bEdgeCss = '', aEdgeCss = '';
  const bEdgeLbls = bState.map((st, i) => {
    bEdgeCss += mmdEdgeStyle(i, st === 'del' ? pal.del : st === 'mod' ? pal.mod : null, pal.sameStroke);
    return st === 'same' ? null : { st, peer: bPeer[i] >= 0 ? a.edges[bPeer[i]].label : '' };
  });
  const aEdgeLbls = aState.map((st, i) => {
    aEdgeCss += mmdEdgeStyle(i, st === 'add' ? pal.add : st === 'mod' ? pal.mod : null, pal.sameStroke);
    return st === 'same' ? null : { st, peer: aPeer[i] >= 0 ? b.edges[aPeer[i]].label : '' };
  });

  return {
    labels: ['노드', '엣지'],
    bNodeCss, aNodeCss, bEdgeCss, aEdgeCss,
    bPost: (svg, hl) => highlightFlowchartSvg(svg, { side: 'old', modNodes: bModNodes, edgeLabels: bEdgeLbls }, hl),
    aPost: (svg, hl) => highlightFlowchartSvg(svg, { side: 'new', modNodes: aModNodes, edgeLabels: aEdgeLbls }, hl),
    counts: { delNodes, addNodes, modNodes, delEdges, addEdges, modEdges }
  };
}

function stripMermaidLines(code) {
  let s = (code || '').replace(/^\uFEFF/, '').replace(/^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/, '');
  s = s.replace(/%%\{[\s\S]*?\}%%/g, '');
  return s.split(/\r?\n/).map(raw => {
    let line = '', inQ = false, qCh = '';
    for (let i = 0; i < raw.length; i++) {
      const ch = raw[i];
      if (inQ) {
        line += ch;
        if (ch === '\\' && i + 1 < raw.length) { line += raw[++i]; continue; }
        if (ch === qCh) inQ = false;
        continue;
      }
      if (ch === '"' || ch === "'") { inQ = true; qCh = ch; line += ch; continue; }
      if (ch === '%' && raw[i + 1] === '%') break;
      line += ch;
    }
    return line.trim();
  }).filter(Boolean);
}

function parseSequence(code) {
  const participants = new Map();
  const messages = [];
  const upsertP = (id, label, kind) => {
    const k = id.trim();
    if (!k) return;
    const prev = participants.get(k);
    if (!prev) participants.set(k, { id: k, label: label || '', kind: kind || 'participant' });
    else {
      if (label) prev.label = label;
      if (kind && prev.kind === 'participant') prev.kind = kind;
    }
  };
  const skipKw = /^(?:sequenceDiagram|box|end|Note|loop|alt|else|opt|par|and|critical|option|break|rect|activate|deactivate|autonumber|link|links|title|destroy|accTitle|accDescr)(?=\s|$|:)/i;
  for (const line of stripMermaidLines(code)) {
    const pm = line.match(/^(?:create\s+)?(participant|actor)\s+(.+?)(?:\s+as\s+(.+))?$/i);
    if (pm) {
      upsertP(pm[2], (pm[3] || '').trim(), pm[1].toLowerCase());
      continue;
    }
    if (skipKw.test(line)) continue;
    const mm = line.match(/^(.+?)\s*(<<-->>|<<->>|-->>|->>|-->|->|--x|-x|--\)|-\))([+-]?)\s*([^:]+?)\s*:\s*(.*)$/);
    if (mm) {
      const from = mm[1].trim(), arrow = mm[2], to = mm[4].trim(), label = mm[5].trim();
      upsertP(from, '', '');
      upsertP(to, '', '');
      messages.push({ from, arrow, to, label });
    }
  }
  return { participants, messages };
}

function highlightSequenceSvg(svg, spec, hlMode) {
  if (!svg || !spec || hlMode === 'off') return;
  const pal = mmdPalette();
  const useNode = hlMode === 'node' || hlMode === 'both';
  const useEdge = hlMode === 'edge' || hlMode === 'both';
  if (useNode && spec.participantInfo) {
    for (const el of svg.querySelectorAll('rect.actor[name], g.actor-man[name]')) {
      const info = spec.participantInfo.get(el.getAttribute('name'));
      if (!info || info.st === 'same') continue;
      const c = pal[info.st];
      if (!c) continue;
      const texts = el.tagName.toLowerCase() === 'rect'
        ? [...(el.parentElement?.querySelectorAll('text') || [])]
        : [...el.querySelectorAll('text')];
      if (el.tagName.toLowerCase() === 'rect') {
        el.style.fill = info.st === 'mod' ? pal.panel : c.fill;
        el.style.stroke = c.stroke;
        el.style.strokeWidth = '2px';
        if (c.dash) el.style.strokeDasharray = c.dash;
      } else {
        el.querySelectorAll('line, circle').forEach(s => {
          s.style.stroke = c.stroke;
          s.style.strokeWidth = '2px';
          if (c.dash) s.style.strokeDasharray = c.dash;
        });
      }
      texts.forEach(t => {
        if (info.st === 'mod') {
          svgTokenDiff(t, info.peerLabel, spec.side, c.color, info.kindTag || '');
        } else {
          t.style.fill = c.color;
          if (info.st === 'add') t.style.fontWeight = '700';
          if (info.st === 'del') t.style.textDecoration = 'line-through';
        }
      });
    }
  }
  if (useEdge && spec.messageInfos) {
    const lines = [...svg.querySelectorAll('.messageLine0, .messageLine1')];
    const texts = [...svg.querySelectorAll('.messageText')];
    const matchLines = lines.length === spec.messageInfos.length;
    const matchTexts = texts.length === spec.messageInfos.length;
    spec.messageInfos.forEach((info, i) => {
      const line = matchLines ? lines[i] : null;
      const txt = matchTexts ? texts[i] : null;
      if (info.st === 'same') {
        if (line) { line.style.stroke = pal.sameStroke; line.style.opacity = '0.6'; }
        if (txt) { txt.style.opacity = '0.65'; }
        return;
      }
      const c = pal[info.st];
      if (!c) return;
      if (line) {
        line.style.stroke = c.stroke;
        line.style.strokeWidth = '2.5px';
        if (c.edgeDash) line.style.strokeDasharray = c.edgeDash;
      }
      if (txt) {
        if (info.st === 'mod') {
          svgTokenDiff(txt, info.peerLabel, spec.side, c.color, info.arrowTag || '');
        } else {
          txt.style.fill = c.color;
          if (info.st === 'add') txt.style.fontWeight = '700';
          if (info.st === 'del') txt.style.textDecoration = 'line-through';
        }
      }
    });
  }
}

function diffSequence(oldCode, newCode) {
  const b = parseSequence(oldCode);
  const a = parseSequence(newCode);
  const bPart = new Map(), aPart = new Map();
  let delNodes = 0, addNodes = 0, modNodes = 0;
  for (const [id, bp] of b.participants) {
    const ap = a.participants.get(id);
    const bLbl = bp.label || bp.id;
    if (!ap) { bPart.set(id, { st: 'del' }); delNodes++; }
    else {
      const aLbl = ap.label || ap.id;
      if (bLbl !== aLbl || bp.kind !== ap.kind) {
        const kindDiff = bp.kind !== ap.kind;
        bPart.set(id, { st: 'mod', peerLabel: aLbl, kindTag: kindDiff ? `[${bp.kind}]` : '' });
        aPart.set(id, { st: 'mod', peerLabel: bLbl, kindTag: kindDiff ? `[${ap.kind}]` : '' });
        modNodes++;
      } else {
        bPart.set(id, { st: 'same' });
        aPart.set(id, { st: 'same' });
      }
    }
  }
  for (const [id] of a.participants) {
    if (!b.participants.has(id)) { aPart.set(id, { st: 'add' }); addNodes++; }
  }
  const { bState, aState, bPeer, aPeer, delEdges, addEdges, modEdges } = matchEdges2Pass(
    b.messages, a.messages,
    m => `${m.from}\0${m.arrow}\0${m.label}\0${m.to}`,
    m => `${m.from}\0${m.to}`
  );
  const bMsgs = bState.map((st, i) => {
    if (st !== 'mod') return { st };
    const peer = a.messages[bPeer[i]];
    return { st: 'mod', peerLabel: peer.label, arrowTag: b.messages[i].arrow !== peer.arrow ? `[${b.messages[i].arrow}]` : '' };
  });
  const aMsgs = aState.map((st, i) => {
    if (st !== 'mod') return { st };
    const peer = b.messages[aPeer[i]];
    return { st: 'mod', peerLabel: peer.label, arrowTag: a.messages[i].arrow !== peer.arrow ? `[${a.messages[i].arrow}]` : '' };
  });
  return {
    labels: ['참여자', '메시지'],
    bNodeCss: '', aNodeCss: '', bEdgeCss: '', aEdgeCss: '',
    bPost: (svg, hl) => highlightSequenceSvg(svg, { side: 'old', participantInfo: bPart, messageInfos: bMsgs }, hl),
    aPost: (svg, hl) => highlightSequenceSvg(svg, { side: 'new', participantInfo: aPart, messageInfos: aMsgs }, hl),
    counts: { delNodes, addNodes, modNodes, delEdges, addEdges, modEdges }
  };
}

function fmtClassMemberDisplay(raw) {
  const t = (raw || '').replace(/\s+/g, ' ').trim();
  const m = t.match(/^([+#~-]?\s*[^(]+\([^)]*\))\s+(?!:)(\S.*)$/);
  return m ? `${m[1]} : ${m[2]}` : t;
}

function parseMemberInfo(raw, isMethod) {
  const disp = fmtClassMemberDisplay(raw);
  let s = disp, vis = '';
  const vm = s.match(/^([+#~-])\s*/);
  if (vm) { vis = vm[1]; s = s.slice(vm[0].length); }
  s = s.replace(/[*$]$/, '').trim();
  if (isMethod) {
    const m = s.match(/^([A-Za-z0-9_$]+)\s*\(([^)]*)\)(?:\s*:\s*(.*))?$/);
    if (m) return { disp, vis, name: m[1], typeSig: `(${m[2].trim()}):${(m[3] || '').trim()}` };
    return { disp, vis, name: s, typeSig: '' };
  }
  const cm = s.match(/^([A-Za-z0-9_$]+)\s*:\s*(.+)$/);
  if (cm) return { disp, vis, name: cm[1], typeSig: cm[2].trim() };
  const tm = s.match(/^(.*\S)\s+([A-Za-z0-9_$]+)$/);
  if (tm) return { disp, vis, name: tm[2], typeSig: tm[1].trim() };
  return { disp, vis, name: s, typeSig: '' };
}

function strSim(a, b) {
  if (!a && !b) return 1;
  if (!a || !b) return 0;
  let same = 0;
  for (const p of Diff.diffChars(a, b)) if (!p.added && !p.removed) same += p.value.length;
  return 2 * same / (a.length + b.length);
}

function diffMemberList(bRawList, aRawList, isMethod) {
  const bItems = bRawList.map(r => parseMemberInfo(r, isMethod));
  const aItems = aRawList.map(r => parseMemberInfo(r, isMethod));
  const bRes = new Array(bItems.length).fill(null);
  const aRes = new Array(aItems.length).fill(null);

  // Pass 1: exact display match
  const aExact = new Map();
  aItems.forEach((it, j) => {
    if (!aExact.has(it.disp)) aExact.set(it.disp, []);
    aExact.get(it.disp).push(j);
  });
  bItems.forEach((it, i) => {
    const q = aExact.get(it.disp);
    if (q && q.length) {
      const j = q.shift();
      bRes[i] = { st: 'same', peer: '' };
      aRes[j] = { st: 'same', peer: '' };
    }
  });

  // Pass 2: same member name (type / visibility / signature changed)
  const aByName = new Map();
  aItems.forEach((it, j) => {
    if (aRes[j] || !it.name) return;
    if (!aByName.has(it.name)) aByName.set(it.name, []);
    aByName.get(it.name).push(j);
  });
  let del = 0, add = 0, mod = 0;
  bItems.forEach((it, i) => {
    if (bRes[i] || !it.name) return;
    const q = aByName.get(it.name);
    if (q && q.length) {
      const j = q.shift();
      bRes[i] = { st: 'mod', peer: aItems[j].disp };
      aRes[j] = { st: 'mod', peer: it.disp };
      mod++;
    }
  });

  // Pass 3: renamed member (same visibility & typeSig with similar identifier, or high overall similarity)
  bItems.forEach((bi, i) => {
    if (bRes[i]) return;
    let bestJ = -1, bestScore = 0;
    aItems.forEach((aj, j) => {
      if (aRes[j]) return;
      const sameSig = bi.vis === aj.vis && bi.typeSig && bi.typeSig === aj.typeSig;
      const nameSim = strSim(bi.name, aj.name);
      const fullSim = strSim(bi.disp, aj.disp);
      const score = (sameSig && nameSim >= 0.4) ? 0.7 + nameSim * 0.3 : (fullSim >= 0.68 ? fullSim : 0);
      if (score > bestScore) { bestScore = score; bestJ = j; }
    });
    if (bestJ >= 0) {
      bRes[i] = { st: 'mod', peer: aItems[bestJ].disp };
      aRes[bestJ] = { st: 'mod', peer: bi.disp };
      mod++;
    } else {
      bRes[i] = { st: 'del', peer: '' };
      del++;
    }
  });
  aItems.forEach((_, j) => {
    if (!aRes[j]) { aRes[j] = { st: 'add', peer: '' }; add++; }
  });
  return { bRes, aRes, del, add, mod };
}

function parseClassDiagram(code) {
  const classes = new Map();
  const relations = [];
  const cleanId = raw => {
    const s = (raw || '').trim().replace(/`/g, '');
    const gm = s.match(/^([^~]+)~([^~]*)~$/);
    return gm ? { id: gm[1].trim(), generic: gm[2].trim() } : { id: s, generic: '' };
  };
  const upsertCls = (rawId, label, generic) => {
    const { id, generic: g2 } = cleanId(rawId);
    if (!id) return null;
    const g = generic || g2;
    let c = classes.get(id);
    if (!c) { c = { id, label: label || '', generic: g || '', annotation: '', fields: [], methods: [] }; classes.set(id, c); }
    else {
      if (label) c.label = label;
      if (g) c.generic = g;
    }
    return c;
  };
  const addMember = (cls, raw) => {
    const t = raw.replace(/\s+/g, ' ').trim();
    if (!t) return;
    const am = t.match(/^<<([^>]+)>>$/);
    if (am) cls.annotation = am[1].trim();
    else if (t.includes('(') && t.includes(')')) cls.methods.push(t);
    else cls.fields.push(t);
  };
  const skipKw = /^(?:classDiagram(?:-v2)?|direction|style|cssClass|classDef|link|click|callback|note|namespace|accTitle|accDescr)(?=\s|$|:)/i;
  let curCls = null;
  for (const line of stripMermaidLines(code)) {
    if (curCls) {
      const closeIdx = line.indexOf('}');
      if (closeIdx >= 0) {
        const before = line.slice(0, closeIdx).trim();
        if (before) addMember(curCls, before);
        curCls = null;
      } else {
        addMember(curCls, line);
      }
      continue;
    }
    if (line === '}') continue;
    if (skipKw.test(line)) continue;

    const cm = line.match(/^class\s+([A-Za-z0-9_~`-]+)(?:\s*\["([^"]+)"\])?(?:\s*:::[A-Za-z0-9_-]+)?(?:\s*(\{)(.*))?$/);
    if (cm) {
      const cls = upsertCls(cm[1], (cm[2] || '').trim(), '');
      if (cm[3] === '{' && cls) {
        const rest = (cm[4] || '').trim();
        const closeIdx = rest.indexOf('}');
        if (closeIdx >= 0) {
          const inner = rest.slice(0, closeIdx).trim();
          if (inner) inner.split(';').forEach(m => addMember(cls, m));
        } else {
          if (rest) addMember(cls, rest);
          curCls = cls;
        }
      }
      continue;
    }

    const anm = line.match(/^<<([^>]+)>>\s+([A-Za-z0-9_~`-]+)/);
    if (anm) {
      const cls = upsertCls(anm[2], '', '');
      if (cls) cls.annotation = anm[1].trim();
      continue;
    }

    const rm = line.match(/^([A-Za-z0-9_~`-]+)\s*(?:"([^"]*)"\s*)?(<\|--|--\|>|<\|\.\.|\.\.\|>|\*-->|<--\*|o-->|<--o|\*--|--\*|o--|--o|<-->|-->|<--|\.\.>|<\.\.|\(\)--|--\(\)|--|\.\.)\s*(?:"([^"]*)"\s*)?([A-Za-z0-9_~`-]+)(?:\s*:\s*(.*))?$/);
    if (rm) {
      const f = upsertCls(rm[1], '', ''), t = upsertCls(rm[5], '', '');
      if (f && t) {
        relations.push({
          from: f.id, to: t.id, arrow: rm[3],
          fromCard: (rm[2] || '').trim(), toCard: (rm[4] || '').trim(),
          label: (rm[6] || '').trim()
        });
      }
      continue;
    }

    const mm = line.match(/^([A-Za-z0-9_~`-]+)\s*:\s*(.+)$/);
    if (mm) {
      const cls = upsertCls(mm[1], '', '');
      if (cls) addMember(cls, mm[2]);
    }
  }
  return { classes, relations };
}

function highlightClassSvg(svg, spec, hlMode) {
  if (!svg || !spec || hlMode === 'off') return;
  const pal = mmdPalette();
  const useNode = hlMode === 'node' || hlMode === 'both';
  const useEdge = hlMode === 'edge' || hlMode === 'both';

  if (useNode && spec.modClasses) {
    for (const g of svg.querySelectorAll('g.node[id*="classId-"]')) {
      const domId = g.getAttribute('id') || '';
      let cSpec = null;
      for (const [cid, info] of spec.modClasses) {
        if (domId.startsWith('classId-' + cid + '-') || domId.includes('-classId-' + cid + '-')) { cSpec = info; break; }
      }
      if (!cSpec) continue;
      // 클래스 박스 외곽선·구분선은 주황, 내부 배경은 중립 유지
      g.querySelectorAll('.outer-path path').forEach(p => {
        p.style.fill = pal.panel;
        p.style.stroke = pal.mod.stroke;
        p.style.strokeWidth = '2px';
      });
      g.querySelectorAll('.divider path').forEach(p => {
        p.style.stroke = pal.mod.stroke;
        p.style.strokeOpacity = '0.45';
      });
      g.querySelectorAll('.label-group .nodeLabel, .annotation-group .nodeLabel').forEach(el => {
        el.style.color = pal.mod.color;
      });
      if (cSpec.peerTitle) {
        const lg = g.querySelector('.label-group g.label');
        const curT = (lg?.textContent || '').trim();
        if (lg && curT && curT !== cSpec.peerTitle) {
          setForeignLabelHtml(lg, htmlTokenDiff(curT, cSpec.peerTitle, spec.side));
        }
      }
      const paintGroup = (sel, list) => {
        const rows = [...g.querySelectorAll(sel + ' > g.label')];
        if (rows.length !== list.length) return;
        rows.forEach((rowEl, idx) => {
          const it = list[idx];
          if (!it) return;
          if (it.st === 'same') { rowEl.style.opacity = '0.65'; return; }
          const cur = (rowEl.textContent || '').trim();
          if (it.st === 'add') setForeignLabelHtml(rowEl, `<span class="mmd-row mmd-row-add">${esc(cur)}</span>`);
          else if (it.st === 'del') setForeignLabelHtml(rowEl, `<span class="mmd-row mmd-row-del">${esc(cur)}</span>`);
          else if (it.st === 'mod') setForeignLabelHtml(rowEl, `<span class="mmd-row mmd-row-mod">${htmlTokenDiff(cur, it.peer, spec.side)}</span>`);
        });
      };
      paintGroup('.members-group', cSpec.fields);
      paintGroup('.methods-group', cSpec.methods);
    }
  }

  if (useEdge && spec.relationInfos) {
    let paths = [...svg.querySelectorAll('path.relation')];
    if (!paths.length) paths = [...svg.querySelectorAll('.edgePaths path')];
    if (paths.length === spec.relationInfos.length) {
      spec.relationInfos.forEach((info, i) => {
        const p = paths[i];
        if (info.st === 'same') {
          p.style.stroke = pal.sameStroke;
          p.style.strokeWidth = '1.5px';
          p.style.opacity = '0.65';
          return;
        }
        const c = pal[info.st];
        if (!c) return;
        p.style.stroke = c.stroke;
        p.style.strokeWidth = '2.5px';
        if (c.edgeDash) p.style.strokeDasharray = c.edgeDash;
      });
    }
    const edgeLbls = [...svg.querySelectorAll('.edgeLabels > g.edgeLabel')];
    if (edgeLbls.length === spec.relationInfos.length) {
      spec.relationInfos.forEach((info, i) => {
        const g = edgeLbls[i];
        const cur = (g?.textContent || '').trim();
        if (!cur || info.st === 'same') return;
        if (info.st === 'mod') setForeignLabelHtml(g, `<span class="mmd-row mmd-row-mod">${htmlTokenDiff(cur, info.peerLabel, spec.side)}</span>`);
        else if (info.st === 'add') setForeignLabelHtml(g, `<span class="mmd-row mmd-row-add">${esc(cur)}</span>`);
        else if (info.st === 'del') setForeignLabelHtml(g, `<span class="mmd-row mmd-row-del">${esc(cur)}</span>`);
      });
    }
  }
}

function diffClassDiagram(oldCode, newCode) {
  const b = parseClassDiagram(oldCode);
  const a = parseClassDiagram(newCode);
  const pal = mmdPalette();
  const titleOf = c => (c.label || c.id) + (c.generic ? `<${c.generic}>` : '');
  const sig = c => `${c.label}\0${c.generic}\0${c.annotation}\0${c.fields.map(fmtClassMemberDisplay).join('\n')}\0${c.methods.map(fmtClassMemberDisplay).join('\n')}`;
  const validStyleId = id => /^[A-Za-z0-9_-]+$/.test(id);

  let bNodeCss = '', aNodeCss = '', delNodes = 0, addNodes = 0, modNodes = 0;
  let delMembers = 0, addMembers = 0, modMembers = 0;
  const bModClasses = new Map(), aModClasses = new Map();

  for (const [id, bc] of b.classes) {
    const ac = a.classes.get(id);
    if (!ac) {
      if (validStyleId(id)) bNodeCss += mmdNodeStyle(id, pal.del);
      delNodes++;
    } else if (sig(bc) !== sig(ac)) {
      modNodes++;
      const fd = diffMemberList(bc.fields, ac.fields, false);
      const md = diffMemberList(bc.methods, ac.methods, true);
      delMembers += fd.del + md.del;
      addMembers += fd.add + md.add;
      modMembers += fd.mod + md.mod;
      const bT = titleOf(bc), aT = titleOf(ac);
      bModClasses.set(id, { fields: fd.bRes, methods: md.bRes, peerTitle: bT !== aT ? aT : '' });
      aModClasses.set(id, { fields: fd.aRes, methods: md.aRes, peerTitle: bT !== aT ? bT : '' });
    }
  }
  for (const [id] of a.classes) {
    if (!b.classes.has(id)) {
      if (validStyleId(id)) aNodeCss += mmdNodeStyle(id, pal.add);
      addNodes++;
    }
  }

  const { bState, aState, bPeer, aPeer, delEdges, addEdges, modEdges } = matchEdges2Pass(
    b.relations, a.relations,
    r => `${r.from}\0${r.arrow}\0${r.fromCard}\0${r.toCard}\0${r.label}\0${r.to}`,
    r => `${r.from}\0${r.to}`
  );
  const bRels = bState.map((st, i) => ({ st, peerLabel: bPeer[i] >= 0 ? a.relations[bPeer[i]].label : '' }));
  const aRels = aState.map((st, i) => ({ st, peerLabel: aPeer[i] >= 0 ? b.relations[aPeer[i]].label : '' }));

  return {
    labels: ['클래스', '관계'],
    subCounts: (delMembers || addMembers || modMembers) ? { label: '멤버', del: delMembers, add: addMembers, mod: modMembers } : null,
    bNodeCss, aNodeCss, bEdgeCss: '', aEdgeCss: '',
    bPost: (svg, hl) => highlightClassSvg(svg, { side: 'old', modClasses: bModClasses, relationInfos: bRels }, hl),
    aPost: (svg, hl) => highlightClassSvg(svg, { side: 'new', modClasses: aModClasses, relationInfos: aRels }, hl),
    counts: { delNodes, addNodes, modNodes, delEdges, addEdges, modEdges }
  };
}

function diffMermaid(diagKind, oldCode, newCode) {
  if (diagKind === 'flowchart') return diffFlowchart(oldCode, newCode);
  if (/^sequenceDiagram$/i.test(diagKind)) return diffSequence(oldCode, newCode);
  if (/^classDiagram(?:-v2)?$/i.test(diagKind)) return diffClassDiagram(oldCode, newCode);
  return null;
}

function buildInlineSourceDiff(oldCode, newCode) {
  const parts = Diff.diffLines(oldCode || '', newCode || '');
  let html = '';
  for (const p of parts) {
    const cls = p.added ? 'mmd-l-add' : p.removed ? 'mmd-l-del' : 'mmd-l-ctx';
    const prefix = p.added ? '+ ' : p.removed ? '- ' : '  ';
    const lines = p.value.replace(/\n$/, '').split('\n');
    for (const l of lines) {
      html += `<div class="mmd-l ${cls}">${prefix}${esc(l)}</div>`;
    }
  }
  return html;
}

const lineRange = s => {
  const t = (s || '').replace(/\n+$/, '');
  if (!t) return '';
  const n = (t.match(/\n/g) || []).length + 1;
  return n === 1 ? '1' : `1-${n}`;
};

function makeMermaidBlock(oldCode, newCode, kind, ol, nl, ownMark = true) {
  const bCode = (oldCode || '').trim(), aCode = (newCode || '').trim();
  const oldKind = bCode ? mermaidKind(bCode) : '';
  const newKind = aCode ? mermaidKind(aCode) : '';
  const diagKind = newKind || oldKind || 'diagram';
  const sameKind = kind !== 'chg' || oldKind.toLowerCase() === newKind.toLowerCase();
  const fc = sameKind && kind !== 'same' ? diffMermaid(diagKind, kind === 'ins' ? '' : bCode, kind === 'del' ? '' : aCode) : null;

  const wrap = document.createElement('div');
  wrap.className = 'mmd-block' + (ownMark && kind !== 'same' ? ` dd-${kind}` : '');
  if (ol) wrap.dataset.ol = ol;
  if (nl) wrap.dataset.l = nl;

  let statText = '변경 없음', sumDetail = '';
  if (kind === 'same') {
    statText = '변경 없음';
  } else if (fc) {
    const c = fc.counts, [nLbl, eLbl] = fc.labels;
    const fmt = (d, a, m) => {
      const p = [];
      if (d) p.push('-' + d);
      if (a) p.push('+' + a);
      if (m) p.push('~' + m);
      return p.length ? p.join('/') : '0';
    };
    if (!c.delNodes && !c.addNodes && !c.modNodes && !c.delEdges && !c.addEdges && !c.modEdges) {
      statText = '소스 변경 (구조 동일)';
      sumDetail = ' (소스 변경)';
    } else {
      const sub = fc.subCounts ? ` · ${fc.subCounts.label} ${fmt(fc.subCounts.del, fc.subCounts.add, fc.subCounts.mod)}` : '';
      statText = `${nLbl} ${fmt(c.delNodes, c.addNodes, c.modNodes)}${sub} · ${eLbl} ${fmt(c.delEdges, c.addEdges, c.modEdges)}`;
      sumDetail = ` (${statText})`;
    }
  } else {
    statText = kind === 'ins' ? '다이어그램 추가' : kind === 'del' ? '다이어그램 삭제' : '렌더링 + 소스 비교';
    sumDetail = kind === 'chg' ? ' (수정)' : '';
  }
  wrap.dataset.mmdSummary = `mermaid ${diagKind}${sumDetail}`;

  const showSrc = !fc && kind !== 'same';
  const bar = document.createElement('div');
  bar.className = 'mmd-bar';
  bar.innerHTML = `<span class="mmd-kind">${esc(diagKind)}</span><span class="mmd-stat">${esc(statText)}</span><span class="sp"></span>` +
    (kind === 'same' ? '' : `<button type="button" class="mmd-src-btn">${showSrc ? '소스 숨기기' : '소스 diff'}</button>`);
  wrap.append(bar);

  const pairDiv = document.createElement('div');
  pairDiv.className = 'mmd-pair' + (kind === 'same' ? ' single' : '');
  const mkPane = (cls, title, meta, code, nodeCss, edgeCss, post) => {
    const p = document.createElement('div');
    p.className = 'mmd-pane ' + cls;
    if (kind !== 'same') {
      p.innerHTML = `<div class="mmd-pane-head"><span>${title}</span>${meta ? `<span class="chip">${esc(meta)}</span>` : ''}</div>`;
    }
    const slot = document.createElement('div');
    slot.className = 'mmd-slot';
    if (code) {
      const jid = 'j' + (++mmdJobSeq);
      MMD_JOBS.set(jid, { code, nodeCss: nodeCss || '', edgeCss: edgeCss || '', post: post || null });
      slot.dataset.mmdJob = jid;
      slot.innerHTML = '<span class="mmd-loading">Mermaid 렌더링 중...</span>';
    } else {
      slot.innerHTML = '<span class="mmd-loading">(없음)</span>';
    }
    p.append(slot);
    return p;
  };

  if (kind === 'same') {
    pairDiv.append(mkPane('mmd-pane-new', '', '', aCode || bCode, '', '', null));
  } else if (kind === 'ins') {
    const meta = fc ? `추가 ${fc.labels[0]} ${fc.counts.addNodes} · 추가 ${fc.labels[1]} ${fc.counts.addEdges}` : '신규';
    pairDiv.append(mkPane('mmd-pane-old', '이전', '없음', '', '', '', null));
    pairDiv.append(mkPane('mmd-pane-new', '이후', meta, aCode, fc?.aNodeCss, fc?.aEdgeCss, fc?.aPost));
  } else if (kind === 'del') {
    const meta = fc ? `삭제 ${fc.labels[0]} ${fc.counts.delNodes} · 삭제 ${fc.labels[1]} ${fc.counts.delEdges}` : '삭제됨';
    pairDiv.append(mkPane('mmd-pane-old', '이전', meta, bCode, fc?.bNodeCss, fc?.bEdgeCss, fc?.bPost));
    pairDiv.append(mkPane('mmd-pane-new', '이후', '없음', '', '', '', null));
  } else {
    const bMeta = fc ? `삭제 ${fc.counts.delNodes}/${fc.counts.delEdges}` + (fc.counts.modNodes + fc.counts.modEdges ? ` · 수정 ${fc.counts.modNodes}/${fc.counts.modEdges}` : '') : '';
    const aMeta = fc ? `추가 ${fc.counts.addNodes}/${fc.counts.addEdges}` + (fc.counts.modNodes + fc.counts.modEdges ? ` · 수정 ${fc.counts.modNodes}/${fc.counts.modEdges}` : '') : '';
    pairDiv.append(mkPane('mmd-pane-old', '이전', bMeta, bCode, fc?.bNodeCss, fc?.bEdgeCss, fc?.bPost));
    pairDiv.append(mkPane('mmd-pane-new', '이후', aMeta, aCode, fc?.aNodeCss, fc?.aEdgeCss, fc?.aPost));
  }
  wrap.append(pairDiv);

  if (kind !== 'same') {
    const srcDiv = document.createElement('div');
    srcDiv.className = 'mmd-src';
    srcDiv.hidden = !showSrc;
    srcDiv.innerHTML = buildInlineSourceDiff(kind === 'ins' ? '' : bCode, kind === 'del' ? '' : aCode);
    wrap.append(srcDiv);
  }
  return wrap;
}

function ensureMermaid() {
  if (typeof mermaid === 'undefined') return false;
  if (!mmdInitDone) {
    const dark = typeof matchMedia === 'function' && matchMedia('(prefers-color-scheme: dark)').matches;
    mermaid.initialize({ startOnLoad: false, theme: dark ? 'dark' : 'default', securityLevel: 'strict' });
    mmdInitDone = true;
  }
  return true;
}

async function renderAllMermaid(root) {
  const seq = ++mmdSeq;
  const slots = [...(root || document).querySelectorAll('.mmd-slot[data-mmd-job]')].filter(blockVisible);
  if (!slots.length) return;
  if (!ensureMermaid()) {
    for (const slot of slots) slot.innerHTML = '<div class="mmd-err">Mermaid 라이브러리를 불러오지 못했습니다.</div>';
    return;
  }
  for (const slot of slots) {
    if (seq !== mmdSeq) return;
    const job = MMD_JOBS.get(slot.dataset.mmdJob);
    if (!job) continue;
    let code = job.code;
    if (job.nodeCss || job.edgeCss) {
      if (mmdHl === 'node' || mmdHl === 'both') code += job.nodeCss;
      if (mmdHl === 'edge' || mmdHl === 'both') code += job.edgeCss;
    }
    const id = 'mmd-svg-' + (++mmdSvgId);
    try {
      const res = await mermaid.render(id, code);
      if (seq !== mmdSeq) return;
      slot.innerHTML = res.svg;
      if (typeof res.bindFunctions === 'function') res.bindFunctions(slot);
      if (job.post) {
        const svgEl = slot.querySelector('svg');
        if (svgEl) job.post(svgEl, mmdHl);
      }
    } catch (err) {
      document.getElementById('d' + id)?.remove();
      document.getElementById(id)?.remove();
      if (seq !== mmdSeq) return;
      slot.innerHTML = `<div class="mmd-err">Mermaid 렌더링 오류:\n${esc(err?.message || String(err))}</div>`;
      const blk = slot.closest('.mmd-block');
      const srcBox = blk?.querySelector('.mmd-src');
      const srcBtn = blk?.querySelector('.mmd-src-btn');
      if (srcBox) srcBox.hidden = false;
      if (srcBtn) srcBtn.textContent = '소스 숨기기';
    }
  }
}

registerFormat({
  id: 'mermaid',
  match: isMmdFile,
  render(f) {
    const out = document.createElement('div');
    out.className = 'view doc mmd-file';
    const kind = f.status === 'A' ? 'ins' : f.status === 'D' ? 'del' : f.old === f.new ? 'same' : 'chg';
    out.append(makeMermaidBlock(f.old, f.new, kind, lineRange(f.old), lineRange(f.new), true));
    return out;
  },
});

registerEmbedHook({
  type: 'PRE:mermaid',
  minSim: 0.15,
  match: isMermaidEl,
  pair(d, n, out) {
    out.append(makeMermaidBlock(d.textContent, n.textContent, 'chg', d.dataset.ol || '', n.dataset.l || '', true));
  },
  postProcess(out) {
    for (const el of [...out.querySelectorAll('pre, div.mermaid')]) {
      if (!isMermaidEl(el)) continue;
      const del = el.classList.contains('dd-del'), ins = el.classList.contains('dd-ins');
      const inDel = !del && !!el.closest('.dd-del'), inIns = !ins && !!el.closest('.dd-ins');
      const kind = (del || inDel) ? 'del' : (ins || inIns) ? 'ins' : 'same';
      const code = el.textContent;
      el.replaceWith(makeMermaidBlock(kind === 'ins' ? '' : code, kind === 'del' ? '' : code, kind, el.dataset.ol || '', el.dataset.l || '', del || ins || kind === 'same'));
    }
  },
  beforeRender() { MMD_JOBS.clear(); },
  afterRender(root) { renderAllMermaid(root); },
  hasContent(files) { return MMD_JOBS.size > 0 || files.some(f => isMmdFile(f.path) || isMmdFile(f.oldPath)); },
});