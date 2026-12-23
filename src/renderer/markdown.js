// Turns Claude's Markdown into HTML, with maths and highlighted code. Used by the answer window and the dashboard.
window.Markdown = (({ marked, katex, hljs }) => {
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  marked.use({
    gfm: true,
    breaks: false,
    renderer: {
      html({ text }) { return esc(text); },
      code({ text, lang }) {
        const language = (lang || '').trim().split(/\s+/)[0].toLowerCase();
        let body;
        try {
          body = language && hljs.getLanguage(language) ? hljs.highlight(text, { language, ignoreIllegals: true }).value : esc(text);
        } catch { body = esc(text); }
        return `<div class="code"><div class="code-head"><span>${esc(language || 'text')}</span><button data-copy>Copy</button></div><pre><code class="hljs">${body}</code></pre></div>`;
      },
    },
  });

  function math(tex, displayMode) {
    try { return katex.renderToString(tex, { displayMode, throwOnError: false, output: 'html', strict: 'ignore' }); } catch { return esc(tex); }
  }

  // Maths is rendered first and swapped back in at the end, so Markdown cannot mangle it. Code is left alone.
  function render(src) {
    const held = [];
    const hold = (html) => `@@MATH${held.push(html) - 1}@@`;
    const parts = String(src ?? '').split(/(```[\s\S]*?(?:```|$)|~~~[\s\S]*?(?:~~~|$)|`[^`\n]*`)/g);
    const prepared = parts.map((part, i) => {
      if (i % 2 === 1) return part;
      return part
        .replace(/\$\$([\s\S]+?)\$\$/g, (_, t) => hold(math(t.trim(), true)))
        .replace(/\\\[([\s\S]+?)\\\]/g, (_, t) => hold(math(t.trim(), true)))
        .replace(/\\\(([\s\S]+?)\\\)/g, (_, t) => hold(math(t.trim(), false)))
        .replace(/(^|[^\\$\w])\$(?!\s)([^$\n]+?)(?<!\s)\$(?![\w$])/g, (_, pre, t) => pre + hold(math(t, false)));
    }).join('');
    return marked.parse(prepared).replace(/@@MATH(\d+)@@/g, (whole, n) => held[Number(n)] ?? whole);
  }

  // Makes links and code Copy buttons work inside an element that holds rendered Markdown.
  function wire(el, copy) {
    el.addEventListener('click', (e) => {
      const button = e.target.closest('[data-copy]');
      if (button) { copy(button.closest('.code').querySelector('code').innerText); return; }
      const link = e.target.closest('a[href]');
      if (link) { e.preventDefault(); window.open(link.href); }
    });
  }

  return { render, wire, esc };
})(window.Vendor);
