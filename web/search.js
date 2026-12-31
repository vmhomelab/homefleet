// Schnellsuche: Strg+K oder Cmd+K. list() liefert Einträge { n, s, g, w, go, ask }; ask verlangt ein zweites Enter.
export function createSearch({ box, esc, list, start }) {
  const low = (t) => String(t || '').toLowerCase(), input = box.querySelector('input'), out = box.querySelector('[role=listbox]'), none = box.querySelector('.none'); let all = [], hits = [], at = 0, armed = -1;
  const score = (x, q) => { const n = low(x.n), t = n + ' ' + low(x.s) + ' ' + low(x.w); let p = x.p || 0; for (const w of q) { if (!t.includes(w)) return 0; p += n === w ? 12 : n.startsWith(w) ? 8 : n.includes(' ' + w) || n.includes('-' + w) ? 5 : n.includes(w) ? 3 : 1; } return p; };
  function find() {
    const q = low(input.value).split(/\s+/).filter(Boolean); hits = q.length ? all.map((x) => [score(x, q), x]).filter(([p]) => p > 0).sort((a, b) => b[0] - a[0] || a[1].n.length - b[1].n.length).slice(0, 40).map(([, x]) => x) : all.filter((x) => x.first).slice(0, 14); at = 0; armed = -1; paint();
  }
  function paint() {
    out.innerHTML = hits.map((x, i) => `<div role="option" id="fo-${i}" aria-selected="${i === at}" class="${armed === i ? 'arm' : ''}"><b>${armed === i ? 'Press Enter again: ' : ''}${esc(x.n)}</b><small>${esc(x.s)}</small><em>${esc(x.g)}</em></div>`).join(''); none.hidden = hits.length > 0; if (hits.length) input.setAttribute('aria-activedescendant', 'fo-' + at); else input.removeAttribute('aria-activedescendant'); out.children[at]?.scrollIntoView({ block: 'nearest' });
  }
  function run(i) { const x = hits[i]; if (!x) return; at = i; if (x.ask && armed !== i) { armed = i; return paint(); } box.close(); x.go(); }
  function open() { if (box.open || !start()) return; all = list(); input.value = ''; find(); box.showModal(); input.focus(); }
  input.oninput = find; input.onkeydown = (e) => { if (e.isComposing) return; const n = hits.length; if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); if (n) { at = (at + (e.key === 'ArrowDown' ? 1 : n - 1)) % n; armed = -1; paint(); } } else if (e.key === 'Enter') { e.preventDefault(); if (!e.repeat) run(at); } };
  out.onclick = (e) => { const o = e.target.closest('[role=option]'); if (o) { run([...out.children].indexOf(o)); if (box.open) input.focus(); } }; box.onclick = (e) => { if (e.target === box) box.close(); }; box.onkeydown = (e) => { if (e.key === 'Escape') e.stopPropagation(); };
  addEventListener('keydown', (e) => { if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && low(e.key) === 'k') { e.preventDefault(); box.open ? box.close() : open(); } }); return { open };
}
