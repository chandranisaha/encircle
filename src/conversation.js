const BRIEF_PROMPT = 'Summarize your previous answer in one or two short lines of plain text. No preamble, no lists, no headings.';
const BRIEF_LABEL = 'Summary in 1-2 lines';
const MAX_IMAGES = 4;
const PNG_PREFIX = 'data:image/png;base64,';

const imageBlock = (dataUrl) => ({ type: 'image', source: { type: 'base64', media_type: 'image/png', data: dataUrl.split(',')[1] } });
const textBlock = (text) => ({ type: 'text', text });
const imagesOf = (content) => (typeof content === 'string' ? [] : content.filter((c) => c.type === 'image'));

function textOf(content) {
  if (typeof content === 'string') return content;
  return content.filter((c) => c.type === 'text').map((c) => c.text).join('\n');
}

// One conversation about one capture: the messages so far, and the turn that is running.
//   startStream(conversation, handlers) starts a reply and returns { abort }
//   emit(channel, data) talks to the answer window
//   save(conversation, turn) stores a finished turn
class Conversation {
  constructor({ image, question, model, turns, historyId = null, startStream, emit, save }) {
    Object.assign(this, { image, question, model, historyId, startStream, emit, save });
    this.messages = [{ role: 'user', content: [imageBlock(image), textBlock(question)] }];
    for (const [i, t] of (turns || []).entries()) {
      if (i > 0) this.messages.push({ role: 'user', content: t.prompt || t.q });
      this.messages.push({ role: 'assistant', content: t.a });
    }
    this.turn = null;
    this.turnSeq = 0;
  }

  get busy() { return !!this.turn; }
  get last() { return this.messages[this.messages.length - 1]; }

  // A question that never got an answer is replaced by the next one.
  dropUnanswered() {
    if (this.last.role === 'user' && this.messages.length > 1) this.messages.pop();
  }

  followUp(text, images = []) {
    const question = String(text || '').trim();
    if (!question || this.busy) return false;
    const blocks = (Array.isArray(images) ? images : [])
      .filter((d) => typeof d === 'string' && d.startsWith(PNG_PREFIX)).slice(0, MAX_IMAGES).map(imageBlock);
    this.dropUnanswered();
    if (this.last.role === 'user') this.last.content = [this.last.content[0], ...blocks, textBlock(question)];
    else this.messages.push({ role: 'user', content: blocks.length ? [...blocks, textBlock(question)] : question });
    this.run();
    return true;
  }

  brief() {
    if (this.busy) return false;
    this.dropUnanswered();
    if (this.last.role === 'user') return false;
    this.messages.push({ role: 'user', content: BRIEF_PROMPT });
    this.run();
    return true;
  }

  retry() {
    if (this.busy || this.last.role !== 'user') return false;
    this.run();
    return true;
  }

  run() {
    const turn = { id: ++this.turnSeq, model: this.model, started: Date.now(), firstMs: null, text: '', stream: null };
    this.turn = turn;
    const mine = () => this.turn === turn;
    const fail = (message, extra = {}) => { this.turn = null; this.emit('answer:error', { message, ...extra }); };
    const finish = ({ truncated = false } = {}) => {
      this.turn = null;
      const ms = Date.now() - turn.started;
      const isBrief = this.last.content === BRIEF_PROMPT;
      const q = isBrief ? BRIEF_LABEL : this.lastQuestion();
      this.messages.push({ role: 'assistant', content: turn.text });
      this.emit('answer:done', { firstMs: turn.firstMs, ms, model: turn.model, truncated });
      this.save(this, { q, prompt: isBrief ? BRIEF_PROMPT : null, a: turn.text, firstMs: turn.firstMs, ms, model: turn.model, ts: Date.now() });
    };
    this.emit('answer:start', {});
    const stream = this.startStream(this, {
      text: (delta) => {
        if (!mine()) return;
        if (turn.firstMs === null) turn.firstMs = Date.now() - turn.started;
        turn.text += delta;
        this.emit('answer:delta', { delta });
      },
      done: (result) => {
        if (!mine()) return;
        if (turn.text) finish(result); else fail('Claude sent back an empty answer. Try rewording the question.');
      },
      error: (message, extra) => { if (mine()) fail(message, extra); },
      aborted: () => {
        if (!mine()) return;
        if (turn.text) finish(); else fail('Stopped.');
      },
    });
    turn.stream = stream;
  }

  lastQuestion() { return textOf(this.last.content); }

  stop() { this.turn?.stream?.abort(); }

  // What to send to a Claude Code process that has not seen this conversation yet.
  contentForNewProcess() {
    if (this.messages.length === 1) return this.last.content;
    const extra = imagesOf(this.last.content);
    const past = this.messages.slice(0, -1).map((m, i) => {
      const who = m.role === 'assistant' ? 'Your answer' : i === 0 ? 'Question' : 'Follow-up';
      return `${who}: ${textOf(m.content)}`;
    }).join('\n\n');
    return [
      ...imagesOf(this.messages[0].content), ...extra,
      textBlock(`Earlier in this conversation about the first image:\n\n${past}\n\nNew follow-up${extra.length ? ' (with the extra image attached)' : ''}: ${this.lastQuestion()}`),
    ];
  }
}

module.exports = { Conversation, BRIEF_LABEL, BRIEF_PROMPT };
