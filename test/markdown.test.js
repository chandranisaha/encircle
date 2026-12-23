const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const window = { Vendor: { marked: require('marked').marked, katex: require('katex'), hljs: require('highlight.js/lib/common') } };
vm.runInNewContext(fs.readFileSync(path.join(__dirname, '..', 'src', 'renderer', 'markdown.js'), 'utf8'), { window });
const { render } = window.Markdown;

test('renders every maths style', () => {
  for (const src of ['$x^2$', '$$x^2$$', '\\(x^2\\)', '\\[x^2\\]']) assert.match(render(src), /class="katex/, src);
});

test('leaves prices and code alone', () => {
  assert.strictEqual(render('It costs $5 or $10 today.').trim(), '<p>It costs $5 or $10 today.</p>');
  assert.match(render('`$a$`'), /<code>\$a\$<\/code>/);
  assert.doesNotMatch(render('```sh\necho $a $b$\n```'), /katex/);
});

test('shows HTML as text instead of running it', () => {
  const out = render('<img src=x onerror=alert(1)>\n\ntext <script>alert(1)</script>');
  assert.doesNotMatch(out, /<(img|script)/);
});

test('highlights known languages and accepts unknown and unfinished ones', () => {
  assert.match(render('```js\nconst a = 1;\n```'), /hljs-keyword/);
  assert.match(render('```nonsense\na < b\n```'), /a &lt; b/);
  assert.match(render('```py\nprint('), /class="code"/);
});
