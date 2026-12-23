const test = require('node:test');
const assert = require('node:assert');
const { Conversation, BRIEF_LABEL, BRIEF_PROMPT } = require('../src/conversation');

const png = (s) => `data:image/png;base64,${s}`;

function setup(options = {}) {
  const events = [];
  const saved = [];
  const streams = [];
  const c = new Conversation({
    image: png('FIRST'), question: 'What is this?', model: 'fast', ...options,
    startStream: (_c, h) => { const s = { h, abort: () => h.aborted() }; streams.push(s); return s; },
    emit: (ch, data) => events.push([ch, data]),
    save: (_c, turn) => saved.push(turn),
  });
  const answer = (text) => { const { h } = streams[streams.length - 1]; h.text(text); h.done(); };
  const lastEvent = () => events[events.length - 1];
  return { c, events, saved, streams, answer, lastEvent };
}

test('asks, answers and saves', () => {
  const { c, saved, answer, lastEvent } = setup();
  c.run();
  assert.strictEqual(c.busy, true);
  answer('A cat.');
  assert.strictEqual(c.busy, false);
  assert.strictEqual(lastEvent()[0], 'answer:done');
  assert.strictEqual(saved[0].q, 'What is this?');
  assert.strictEqual(saved[0].a, 'A cat.');
});

test('an answer keeps the model it was asked with', () => {
  const { c, saved, answer, lastEvent } = setup();
  c.run();
  c.model = 'smart';
  answer('A cat.');
  assert.strictEqual(lastEvent()[1].model, 'fast');
  assert.strictEqual(saved[0].model, 'fast');
});

test('a follow-up can carry images, and only PNGs are accepted', () => {
  const { c, answer } = setup();
  c.run(); answer('A cat.');
  c.followUp('  And these? ', [png('A'), 'https://example.com/x.png', png('B')]);
  assert.deepStrictEqual(c.last.content.map((b) => b.source?.data || b.text), ['A', 'B', 'And these?']);
  assert.strictEqual(c.followUp('too soon'), false);
});

test('a failed question is replaced by the next one', () => {
  const { c, streams, answer } = setup();
  c.run();
  streams[0].h.error('offline');
  c.followUp('Second try');
  assert.strictEqual(c.messages.length, 1);
  assert.deepStrictEqual(c.last.content.map((b) => b.source?.data || b.text), ['FIRST', 'Second try']);
  answer('ok');
  c.followUp('fails'); streams[streams.length - 1].h.error('offline');
  c.followUp('works');
  assert.deepStrictEqual(c.messages.map((m) => m.role), ['user', 'assistant', 'user']);
  assert.strictEqual(c.last.content, 'works');
});

test('an error raised while starting does not leave it busy', () => {
  const { c } = setup();
  c.startStream = (_c, h) => { h.error('no program'); return { abort() {} }; };
  c.run();
  assert.strictEqual(c.busy, false);
  assert.strictEqual(c.retry(), true);
});

test('stopping keeps partial text, and says so when there is none', () => {
  const { c, streams, saved, lastEvent } = setup();
  c.run();
  c.stop();
  assert.deepStrictEqual(lastEvent(), ['answer:error', { message: 'Stopped.' }]);
  c.retry();
  streams[1].h.text('Half');
  c.stop();
  assert.strictEqual(saved[0].a, 'Half');
  streams[1].h.text(' late');
  assert.strictEqual(saved.length, 1);
});

test('an empty answer is an error, a cut-off one is marked', () => {
  const { c, streams, lastEvent } = setup();
  c.run(); streams[0].h.done();
  assert.strictEqual(lastEvent()[0], 'answer:error');
  c.retry(); streams[1].h.text('Long'); streams[1].h.done({ truncated: true });
  assert.strictEqual(lastEvent()[1].truncated, true);
});

test('shortening is saved under its label and restored from history', () => {
  const { c, saved, answer } = setup();
  assert.strictEqual(c.brief(), false);
  c.run(); answer('Long answer');
  c.brief(); answer('Short');
  assert.strictEqual(saved[1].q, BRIEF_LABEL);
  const again = setup({ turns: saved }).c;
  assert.deepStrictEqual(again.messages, c.messages);
  assert.strictEqual(again.messages[2].content, BRIEF_PROMPT);
});

test('a new process gets the whole conversation', () => {
  const { c, answer } = setup();
  assert.strictEqual(c.contentForNewProcess(), c.last.content);
  c.run(); answer('A cat.');
  c.followUp('And this?', [png('EXTRA')]);
  const blocks = c.contentForNewProcess();
  assert.deepStrictEqual(blocks.slice(0, 2).map((b) => b.source.data), ['FIRST', 'EXTRA']);
  assert.match(blocks[2].text, /Question: What is this\?\n\nYour answer: A cat\.\n\nNew follow-up \(with the extra image attached\): And this\?$/);
});
