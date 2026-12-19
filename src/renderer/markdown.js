'use strict';
// A small, safe Markdown renderer for the course texts. Supported:
// paragraphs, # headings, - and 1. lists, ``` code blocks, | tables | (\| is a
// | inside a cell), > notes, `code` and ``code with ` inside``, **bold**,
// *italic*, [[Key]] for keys ([[Ctrl+C]], [[+]], [[Ctrl++]]), https:// links.
// All text is HTML-escaped first, so course files cannot inject HTML.
// Key names follow the language of the window (setLang): in German,
// [[Ctrl+C]] is shown as Strg+C, like on a German keyboard.

(function () {
  let lang = 'en';

  // Key names as printed on German keyboards; all other names stay as they are.
  const KEYS_DE = {
    ctrl: 'Strg', shift: 'Umschalt', space: 'Leertaste',
    pageup: 'Bild↑', pgup: 'Bild↑', pagedown: 'Bild↓', pgdn: 'Bild↓',
    delete: 'Entf', del: 'Entf', insert: 'Einfg', ins: 'Einfg', home: 'Pos1', end: 'Ende',
  };

  function esc(s) {
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  function setLang(l) { lang = l === 'de' ? 'de' : 'en'; }

  // 'Ctrl+Shift++' -> ['Ctrl', 'Shift', '+']: a + between two key names joins
  // them; a + at the start, at the end or right after a joining + is the plus key.
  function splitKeys(k) {
    const keys = [];
    let cur = '';
    for (let i = 0; i < k.length; i++) {
      if (k[i] === '+' && cur !== '' && i < k.length - 1) { keys.push(cur); cur = ''; } else cur += k[i];
    }
    keys.push(cur);
    return keys;
  }

  function keyName(k) {
    return (lang === 'de' && KEYS_DE[k.toLowerCase()]) || k;
  }

  // [[...]] -> keys. Not a key: POSIX classes like [[:digit:]] and bash tests
  // like [[ -f x ]] (they belong in `code`, but must never turn into keys).
  function keys(all, k) {
    if (/^:[a-z]+:$/.test(k) || /^\s|\s$/.test(k)) return all;
    return splitKeys(k).map((x) => `<kbd>${keyName(x)}</kbd>`).join('+');
  }

  function inline(s) {
    const codes = [];
    // code spans: a run of n back-ticks up to the next run of exactly n; one
    // space on both sides is padding (CommonMark), so `` `x` `` shows `x`
    let out = esc(s).replace(/(?<!`)(`+)(?!`)([\s\S]*?[^`])\1(?!`)/g, (_, ticks, c) => {
      if (c.length > 2 && c[0] === ' ' && c[c.length - 1] === ' ' && /[^ ]/.test(c)) c = c.slice(1, -1);
      codes.push(c);
      return `\u0000${codes.length - 1}\u0000`;
    });
    out = out
      .replace(/\[\[([^\]]+)\]\]/g, keys)
      .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
      .replace(/(^|[^*\w])\*([^*\s][^*]*)\*(?!\w)/g, '$1<em>$2</em>')
      .replace(/(https:\/\/[^\s<)]+[^\s<).,;:!?])/g, '<a href="$1" target="_blank" rel="noopener">$1</a>');
    // short code (an option, a path) stays on one line: no break after a hyphen
    return out.replace(/\u0000(\d+)\u0000/g, (_, i) => `<code${codes[Number(i)].length <= 24 ? ' class="nw"' : ''}>${codes[Number(i)]}</code>`);
  }

  // Cells of a table row; \| is a literal | and does not end the cell.
  function cells(row) {
    return row.replace(/\\\|/g, '\u0001').replace(/^\|/, '').replace(/\|$/, '').split('|')
      .map((c) => c.trim().replace(/\u0001/g, '|'));
  }

  function render(src) {
    const lines = String(src || '').replace(/\r\n/g, '\n').split('\n');
    const html = [];
    let i = 0;
    let para = [];
    const flush = () => {
      if (para.length) { html.push(`<p>${inline(para.join(' '))}</p>`); para = []; }
    };
    while (i < lines.length) {
      const line = lines[i];
      if (/^```/.test(line)) {
        flush();
        const buf = [];
        i++;
        while (i < lines.length && !/^```/.test(lines[i])) { buf.push(lines[i]); i++; }
        i++;
        html.push(`<pre class="code">${esc(buf.join('\n'))}</pre>`);
        continue;
      }
      if (/^\s*$/.test(line)) { flush(); i++; continue; }
      let m;
      if ((m = /^(#{1,3})\s+(.*)$/.exec(line))) {
        flush();
        const level = m[1].length + 1;
        html.push(`<h${level}>${inline(m[2])}</h${level}>`);
        i++;
        continue;
      }
      if (/^\s*\|/.test(line)) {
        flush();
        const rows = [];
        while (i < lines.length && /^\s*\|/.test(lines[i])) { rows.push(lines[i].trim()); i++; }
        let out = '<table>';
        rows.forEach((r, ri) => {
          if (/^\|?\s*:?-{2,}/.test(r)) return;
          const tag = ri === 0 ? 'th' : 'td';
          out += '<tr>' + cells(r).map((c) => `<${tag}>${inline(c)}</${tag}>`).join('') + '</tr>';
        });
        html.push(out + '</table>');
        continue;
      }
      if (/^\s*([-*]|\d+\.)\s+/.test(line)) {
        flush();
        const ordered = /^\s*\d+\./.test(line);
        const items = [];
        while (i < lines.length && /^\s*([-*]|\d+\.)\s+/.test(lines[i])) {
          let item = lines[i].replace(/^\s*([-*]|\d+\.)\s+/, '');
          i++;
          while (i < lines.length && /^\s{2,}\S/.test(lines[i]) && !/^\s*([-*]|\d+\.)\s+/.test(lines[i])) {
            item += ' ' + lines[i].trim();
            i++;
          }
          items.push(`<li>${inline(item)}</li>`);
        }
        html.push(ordered ? `<ol>${items.join('')}</ol>` : `<ul>${items.join('')}</ul>`);
        continue;
      }
      if (/^>\s?/.test(line)) {
        flush();
        const buf = [];
        while (i < lines.length && /^>\s?/.test(lines[i])) { buf.push(lines[i].replace(/^>\s?/, '')); i++; }
        html.push(`<div class="note">${render(buf.join('\n'))}</div>`);
        continue;
      }
      para.push(line.trim());
      i++;
    }
    flush();
    return html.join('\n');
  }

  window.md = { render, inline, esc, setLang };
})();
