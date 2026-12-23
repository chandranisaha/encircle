// Stands in for the Claude Code command line in tests. Speaks the same streaming JSON.
const args = process.argv.slice(2);
if (args[0] === 'auth') {
  console.log(JSON.stringify({ loggedIn: process.env.FAKE_LOGGED_OUT !== '1' }));
  process.exit(0);
}
const say = (o) => process.stdout.write(`${JSON.stringify(o)}\n`);
let buf = '';
process.stdin.on('data', (d) => {
  buf += d;
  let i;
  while ((i = buf.indexOf('\n')) >= 0) {
    const { message } = JSON.parse(buf.slice(0, i));
    buf = buf.slice(i + 1);
    const text = typeof message.content === 'string' ? message.content : message.content.filter((c) => c.type === 'text').map((c) => c.text).join('\n');
    if (text.includes('please crash')) { process.stderr.write('it broke'); process.exit(3); }
    if (text.includes('please fail')) { say({ type: 'result', is_error: true, result: 'Not logged in' }); continue; }
    const delta = (t) => say({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: t } } });
    if (text.includes('please format')) {
      delta('It uses $E = mc^2$, see [the docs](https://example.com/docs).\n\n```js\nconst answer = 42;\n```\n');
      say({ type: 'result', is_error: false });
      continue;
    }
    delta('You said: ');
    if (text.includes('please hang')) continue;
    delta(text);
    say({ type: 'result', is_error: false });
  }
});
