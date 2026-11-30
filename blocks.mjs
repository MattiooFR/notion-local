// Splits a Markdown page into Notion-like blocks WITHOUT losing a byte:
// join(parseDoc(md)) === md, always. The live editor rewrites only the blocks you touch.
const EMOJI = /^((?:\p{Extended_Pictographic}|\p{Regional_Indicator})(?:️|‍\p{Extended_Pictographic}️?|\p{Emoji_Modifier}|\p{Regional_Indicator})*[ \t]*)/u;
export const LINK_ONLY = /^\[([^\]]*)\]\(((?:[^()\n]|\([^()\n]*\))+)\)\s*$/;
const IMG_ONLY = /^!\[[^\]]*\]\((?:[^()\n]|\([^()\n]*\))+\)\s*$/;
const HR = /^ {0,3}([-*_])(?: *\1){2,}\s*$/;
const HEAD = /^( {0,3}(#{1,6})[ \t]+)(.*)$/;
const ITEM = /^(\s*(?:[-*+]|\d{1,9}[.)])[ \t]+)(\[[ xX]\](?:[ \t]+|$))?(.*)$/;
const EMPTY_ITEM = /^\s*(?:[-*+]|\d{1,9}[.)])\s*$/;
const FENCE = /^(\s*)(`{3,}|~{3,})(.*)$/;
const HTML = /^\s*<(?:\/?(?:div|p|img|table|thead|tbody|tr|td|th|details|summary|iframe|figure|figcaption|form|script|style|section|article|video|audio|source|center|h[1-6]|ul|ol|li|button|input|label|svg|path|header|footer|nav|main|link|meta|html|head|body|blockquote|pre|hr|br|aside)\b|!--|!DOCTYPE)/i;
const indentOf = (l) => l.match(/^\s*/)[0].replace(/\t/g, '    ').length;
const blank = (l) => l.trim() === '';

// head = title line + (for a database row) its "Property: value" lines + the blank lines after
export function splitHead(md, cols) {
  const lines = md.split('\n');
  let i = 0, title = null;
  if (/^# /.test(lines[0])) { title = lines[0].slice(2); i = 1; }
  if (cols) {
    let k = i;
    while (k < lines.length && blank(lines[k])) k++;
    const start = k;
    while (k < lines.length) {
      const m = lines[k].match(/^([^:]{1,80}): (.*)$/);
      if (!m || !cols.includes(m[1])) break;
      k++;
    }
    if (k > start) i = k;
  }
  while (i < lines.length && blank(lines[i])) i++;
  const head = i >= lines.length ? md : lines.slice(0, i).join('\n') + (i ? '\n' : '');
  return { head, title, body: md.slice(head.length) };
}

// kindOf(href) -> 'db' | 'page' | 'file' | 'url' | null : what a link alone on its line points to
export function parse(text, kindOf = () => null) {
  const lines = text.split('\n');
  const off = []; let o = 0;
  for (const l of lines) { off.push(o); o += l.length + 1; }
  const eol = (i) => off[i] + lines[i].length;
  const n = lines.length;
  const out = [];
  let i = 0;
  while (i < n && blank(lines[i])) i++;
  const lead = i < n ? text.slice(0, off[i]) : text;

  const startsOther = (l, inItem) => blank(l) || FENCE.test(l) || /^\s*\$\$/.test(l) || HEAD.test(l) || HR.test(l) || ITEM.test(l) || (!inItem && EMPTY_ITEM.test(l))
    || /^\s*>/.test(l) || /^\s*<\/?aside>/.test(l);
  const push = (start, end, b) => { // lines [start, end) then the blank lines after
    let k = end;
    while (k < n && blank(lines[k])) k++;
    const stop = eol(end - 1);
    b.raw = text.slice(off[start], stop);
    b.sep = text.slice(stop, k < n ? off[k] : text.length);
    b.indent ??= indentOf(lines[start]);
    out.push(b);
    return k;
  };

  while (i < n) {
    const l = lines[i];
    let m;
    if ((m = l.match(FENCE))) {
      let j = i + 1;
      const close = new RegExp('^\\s*' + m[2][0] + '{' + m[2].length + ',}\\s*$');
      while (j < n && !close.test(lines[j])) j++;
      const closed = j < n;
      const pad = m[1].length;
      const code = lines.slice(i + 1, j).map((x) => x.replace(new RegExp('^\\s{0,' + pad + '}'), '')).join('\n');
      i = push(i, Math.min(j + 1, n), closed ? { type: 'code', lang: m[3].trim(), text: code } : { type: 'raw' });
      continue;
    }
    if (/^\s*\$\$/.test(l)) {
      const one = l.match(/^\s*\$\$(.+?)\$\$\s*$/);
      if (one) { i = push(i, i + 1, { type: 'eq', text: one[1].trim() }); continue; }
      let j = i + 1;
      while (j < n && !/^\s*\$\$\s*$/.test(lines[j])) j++;
      if (/^\s*\$\$\s*$/.test(l) && j < n) { i = push(i, j + 1, { type: 'eq', text: lines.slice(i + 1, j).join('\n').trim() }); continue; }
      i = push(i, i + 1, { type: 'raw' }); continue;
    }
    if (/^\s*<aside>\s*$/.test(l)) {
      let j = i + 1;
      while (j < n && !/^\s*<\/aside>\s*$/.test(lines[j]) && !/^\s*<aside>\s*$/.test(lines[j])) j++;
      const clean = j < n && /^\s*<\/aside>/.test(lines[j]) && j > i + 1 && !lines.slice(i + 1, j).some((x) => /<\/aside>/.test(x));
      if (clean) {
        const inner = text.slice(off[i + 1], off[j]);
        const p = parse(inner, kindOf);
        const c = p.blocks[0];
        if (c && c.type === 'p') { const e = c.text.match(EMOJI); if (e && e[1].trim()) { c.prefix += e[1]; c.text = c.text.slice(e[1].length); c.icon = e[1].trim(); } }
        else if (c && /^\s*<img\b/.test(c.raw)) c.iconImg = true;
        i = push(i, j + 1, { type: 'callout', open: text.slice(off[i], off[i + 1]) + p.lead, close: text.slice(off[j], eol(j)), children: p.blocks });
        continue;
      }
      j = Math.min(j + 1, n);
      i = push(i, j, { type: 'raw' }); continue;
    }
    if (/^\s*<\/aside>/.test(l)) { i = push(i, i + 1, { type: 'raw', hidden: true }); continue; }
    if ((m = l.match(HEAD))) { i = push(i, i + 1, { type: 'h' + Math.min(m[2].length, 3), prefix: m[1], text: m[3] }); continue; }
    if (HR.test(l)) { i = push(i, i + 1, { type: 'hr' }); continue; }
    if (/^\s*>/.test(l)) {
      let j = i + 1;
      while (j < n && /^\s*>/.test(lines[j])) j++;
      const inner = lines.slice(i, j).map((x) => x.replace(/^\s*> ?/, ''));
      const simple = !inner.some((x) => blank(x) || startsOther(x) || HTML.test(x)) || (inner.length === 1 && blank(inner[0]));
      i = push(i, j, simple ? { type: 'quote', prefix: '> ', text: inner.join('\n') } : { type: 'raw' });
      continue;
    }
    if ((m = l.match(ITEM)) || EMPTY_ITEM.test(l)) {
      const pre = m ? m[1] + (m[2] || '') : l, rest = m ? m[3] : '';
      const type = m && m[2] ? 'todo' : /^\s*\d/.test(l) ? 'num' : 'bullet';
      if (/^(?:`{3}|~{3}|\$\$|\||<(?!u>|span|br|mark|https?:)|#{1,6} |> |[-*+] |\d+\. )/.test(rest) || HR.test(rest)) {
        let j = i + 1;
        if (/^(`{3}|~{3})/.test(rest)) { while (j < n && !FENCE.test(lines[j])) j++; j = Math.min(j + 1, n); }
        i = push(i, j, { type: 'raw' }); continue;
      }
      let j = i + 1; const cont = [];
      while (j < n && m && !startsOther(lines[j], true) && !HTML.test(lines[j]) && !/^\s*\|/.test(lines[j])) { cont.push(lines[j].trim()); j++; }
      i = push(i, j, { type, prefix: pre, checked: type === 'todo' && /\[[xX]\]/.test(m[2]), text: [rest, ...cont].join('\n') });
      continue;
    }
    if (/^\s*\|/.test(l) && i + 1 < n && /^\s*\|[\s:|-]+\|?\s*$/.test(lines[i + 1])) {
      let j = i + 2;
      while (j < n && /^\s*\|/.test(lines[j])) j++;
      const rows = lines.slice(i, j).map((r) => r.trim().replace(/^\|/, '').replace(/\|$/, '').split(/(?<!\\)\|/).map((c) => c.trim()));
      i = push(i, j, { type: 'table', delim: lines[i + 1], rows: [rows[0], ...rows.slice(2)] });
      continue;
    }
    if (HTML.test(l)) {
      let j = i + 1;
      while (j < n && !blank(lines[j]) && !/^\s*<\/?aside>/.test(lines[j])) j++;
      i = push(i, j, { type: 'raw' }); continue;
    }
    if (/^(sort|filters): ?$/.test(l)) { // settings of a linked view left without its view
      let j = i + 1;
      while (j < n && !blank(lines[j])) j++;
      i = push(i, j, { type: 'raw', hidden: true }); continue;
    }
    // paragraph, or a link / image alone on its line
    let j = i + 1;
    while (j < n && !startsOther(lines[j]) && !/^\s*(?:=+|-+)\s*$/.test(lines[j])) j++;
    if (j < n && /^\s*(?:=+|-+)\s*$/.test(lines[j]) && !blank(lines[j])) { i = push(i, j + 1, { type: 'raw' }); continue; } // setext title
    if (j === i + 1) {
      const t = l.trim();
      if (IMG_ONLY.test(t)) { i = push(i, j, { type: 'media' }); continue; }
      const a = t.match(LINK_ONLY), kind = a && kindOf(a[2].trim());
      if (kind === 'db') { // with the sort / filter paragraphs that follow
        while (true) {
          let k = j; while (k < n && blank(lines[k])) k++;
          if (k >= n || !/^(sort|filters): ?$/.test(lines[k])) break;
          while (k < n && !blank(lines[k])) k++;
          j = k;
        }
        i = push(i, j, { type: 'db' }); continue;
      }
      if (kind) { i = push(i, j, { type: 'link', kind }); continue; }
    }
    const pre = l.match(/^\s*/)[0];
    i = push(i, j, { type: 'p', prefix: pre, text: lines.slice(i, j).map((x) => x.trim()).join('\n') });
  }
  return { lead, blocks: out };
}

export function join({ lead, blocks }) {
  return lead + blocks.map((b) => (b.type === 'callout' ? b.open + join({ lead: '', blocks: b.children }) + b.close : b.raw) + b.sep).join('');
}
