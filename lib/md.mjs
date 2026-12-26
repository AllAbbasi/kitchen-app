// Small markdown renderer tuned for the vault: headings, tables, task lists,
// callouts, wiki links. No dependencies.
const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

function inline(text) {
  let s = esc(text);
  const code = [];
  s = s.replace(/`([^`]+)`/g, (_, body) => {
    code.push(body);
    return `\u0000CODE${code.length - 1}\u0000`;
  });
  s = s.replace(/!\[([^\]]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g, (_, alt, src) => {
    const safeAlt = String(alt).replace(/"/g, '&quot;');
    return `<img src="${src}" alt="${safeAlt}" loading="lazy">`;
  });
  s = s.replace(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g, (_, target, label) => `<span class="wikilink" data-wikilink="${esc(target).replace(/"/g, '&quot;')}" role="link" tabindex="0">${label || target}</span>`);
  s = s.replace(/\[([^\]]+)\]\((https?:[^)]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>');
  s = s.replace(/(^|\s)(https?:\/\/[^\s<]+)/g, '$1<a href="$2" target="_blank" rel="noopener">$2</a>');
  s = s.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  s = s.replace(/(^|[^\w])\*([^*\n]+)\*/g, '$1<em>$2</em>');
  s = s.replace(/\u0000CODE(\d+)\u0000/g, (_, i) => `<code>${code[Number(i)]}</code>`);
  return s;
}

function isTableLine(line) {
  return /^\s*\|.*\|\s*$/.test(line);
}

function splitRow(line) {
  return line.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((c) => c.trim());
}

export function render(src) {
  const lines = src.replace(/\r\n/g, '\n').split('\n');
  const out = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];

    // frontmatter
    if (i === 0 && line.trim() === '---') {
      let j = 1;
      while (j < lines.length && lines[j].trim() !== '---') j += 1;
      i = j + 1;
      continue;
    }

    if (/^\s*$/.test(line)) { i += 1; continue; }

    if (/^```/.test(line)) {
      const buf = [];
      i += 1;
      while (i < lines.length && !/^```/.test(lines[i])) buf.push(lines[i++]);
      i += 1;
      out.push(`<pre><code>${esc(buf.join('\n'))}</code></pre>`);
      continue;
    }

    if (/^---+\s*$/.test(line)) { out.push('<hr>'); i += 1; continue; }

    const h = line.match(/^(#{1,6})\s+(.*)$/);
    if (h) {
      const level = h[1].length;
      out.push(`<h${level}>${inline(h[2])}</h${level}>`);
      i += 1;
      continue;
    }

    // callout / blockquote
    if (/^\s*>/.test(line)) {
      const buf = [];
      while (i < lines.length && /^\s*>/.test(lines[i])) buf.push(lines[i++] );
      const first = buf[0].replace(/^\s*>\s?/, '');
      const call = first.match(/^\[!(\w+)\]\s*(.*)$/);
      const body = buf.map((l) => l.replace(/^\s*>\s?/, ''));
      if (call) {
        const kind = call[1].toLowerCase();
        const title = call[2] || '';
        const rest = body.slice(1).filter((l) => l.trim());
        out.push(`<div class="callout ${kind}">${title ? `<div class="callout-title">${inline(title)}</div>` : ''}${render(rest.join('\n'))}</div>`);
      } else {
        out.push(`<blockquote>${render(body.join('\n'))}</blockquote>`);
      }
      continue;
    }

    // table
    if (isTableLine(line) && i + 1 < lines.length && /^\s*\|[\s:|-]+\|\s*$/.test(lines[i + 1])) {
      const header = splitRow(line);
      i += 2;
      const rows = [];
      while (i < lines.length && isTableLine(lines[i])) rows.push(splitRow(lines[i++]));
      out.push('<div class="table-wrap"><table><thead><tr>' + header.map((c) => `<th>${inline(c)}</th>`).join('') + '</tr></thead><tbody>' +
        rows.map((r) => '<tr>' + r.map((c) => `<td>${inline(c)}</td>`).join('') + '</tr>').join('') + '</tbody></table></div>');
      continue;
    }

    // lists
    if (/^\s*([-*]|\d+\.)\s+/.test(line)) {
      const ordered = /^\s*\d+\./.test(line);
      const items = [];
      while (i < lines.length && /^\s*([-*]|\d+\.)\s+/.test(lines[i])) {
        const raw = lines[i];
        const indent = raw.match(/^\s*/)[0].length;
        let text = raw.replace(/^\s*([-*]|\d+\.)\s+/, '');
        let cls = '';
        if (/^\[ \]\s+/.test(text)) { cls = 'task'; text = text.replace(/^\[ \]\s+/, ''); }
        else if (/^\[[xX]\]\s+/.test(text)) { cls = 'task done'; text = text.replace(/^\[[xX]\]\s+/, ''); }
        items.push(`<li class="${cls}" data-indent="${indent}">${inline(text)}</li>`);
        i += 1;
      }
      const tag = ordered ? 'ol' : 'ul';
      out.push(`<${tag} class="md-list">${items.join('')}</${tag}>`);
      continue;
    }

    // paragraph
    const buf = [];
    while (i < lines.length && !/^\s*$/.test(lines[i]) && !/^#{1,6}\s/.test(lines[i]) && !/^\s*>/.test(lines[i]) && !/^\s*([-*]|\d+\.)\s+/.test(lines[i]) && !isTableLine(lines[i]) && !/^```/.test(lines[i]) && !/^---+\s*$/.test(lines[i])) {
      buf.push(lines[i++]);
    }
    if (buf.length === 0) { i += 1; continue; }
    out.push(`<p>${inline(buf.join('\n')).replace(/\n/g, '<br>')}</p>`);
  }
  return out.join('\n');
}
