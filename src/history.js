const fs = require('fs');
const path = require('path');
const { readJson, writeJson } = require('./store');

const MAX = 500;

// The local history: one history.json with the conversations and one PNG per capture.
// makeThumb(dataUrl) returns { thumb, width, height }.
function createHistory({ dataDir, makeThumb, onProblem = () => {}, max = MAX }) {
  const dir = path.join(dataDir, 'history');
  const file = path.join(dataDir, 'history.json');
  const imagePath = (id) => path.join(dir, `${id}.png`);
  let entries = null;

  function load() {
    if (!entries) entries = readJson(file, [], { isValid: Array.isArray, onProblem });
    return entries;
  }

  function save(options) {
    try { writeJson(file, entries, options); } catch (err) { onProblem(`history.json could not be saved (${err.message})`); }
  }

  const find = (id) => load().find((e) => e.id === id);
  const deleteImage = (id) => { try { fs.unlinkSync(imagePath(id)); } catch { /* already gone */ } };

  function create({ image, question, model, backend }) {
    load();
    const id = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(imagePath(id), Buffer.from(image.split(',')[1], 'base64'));
    const entry = { id, ts: Date.now(), model, backend, question, ...makeThumb(image), turns: [], favorite: false };
    entries.unshift(entry);
    for (const old of entries.splice(max)) deleteImage(old.id);
    save();
    return entry;
  }

  function addTurn(id, turn) {
    const e = find(id);
    if (!e) return false;
    e.turns.push(turn);
    e.updated = Date.now();
    save();
    return true;
  }

  function get(id) {
    const e = find(id);
    if (!e) return null;
    let image = null;
    try { image = `data:image/png;base64,${fs.readFileSync(imagePath(id)).toString('base64')}`; } catch { /* missing */ }
    return { ...e, image };
  }

  function remove(id) {
    entries = load().filter((e) => e.id !== id);
    deleteImage(id);
    save({ backup: false });
  }

  function clear() {
    for (const e of load()) deleteImage(e.id);
    entries = [];
    save({ backup: false });
  }

  function toggleFavorite(id) {
    const e = find(id);
    if (!e) return false;
    e.favorite = !e.favorite;
    save();
    return e.favorite;
  }

  function list() {
    return load().map(({ id, ts, model, backend, question, thumb, width, height, turns, favorite }) => ({
      id, ts, model, backend, question, thumb, width, height, favorite,
      answer: turns[0]?.a || '', text: turns.map((t) => `${t.q}\n${t.a}`).join('\n'), turnCount: turns.length,
      firstMs: turns[0]?.firstMs ?? null,
    }));
  }

  function stats(now = new Date()) {
    const all = load();
    const dayStart = (back) => new Date(now.getFullYear(), now.getMonth(), now.getDate() - back).getTime();
    const firsts = all.flatMap((e) => e.turns.map((t) => t.firstMs)).filter((v) => typeof v === 'number').sort((a, b) => a - b);
    const days = [];
    for (let i = 6; i >= 0; i--) {
      const from = dayStart(i);
      const to = dayStart(i - 1);
      days.push({ day: from, count: all.filter((e) => e.ts >= from && e.ts < to).length });
    }
    return {
      total: all.length,
      today: all.filter((e) => e.ts >= dayStart(0)).length,
      week: all.filter((e) => e.ts >= dayStart(6)).length,
      followups: all.reduce((n, e) => n + Math.max(0, e.turns.length - 1), 0),
      medianFirstMs: firsts.length ? firsts[Math.floor(firsts.length / 2)] : null,
      fast: all.filter((e) => e.model !== 'smart').length,
      smart: all.filter((e) => e.model === 'smart').length,
      days,
    };
  }

  return { create, addTurn, get, remove, clear, list, stats, toggleFavorite };
}

module.exports = { createHistory };
