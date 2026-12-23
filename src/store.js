const fs = require('fs');
const path = require('path');

const backupOf = (file) => `${file}.bak`;

// Antivirus and search indexers can hold a file for a moment, which makes a rename fail on Windows.
function rename(from, to) {
  for (let attempt = 0; ; attempt++) {
    try { fs.renameSync(from, to); return; } catch (err) {
      if (attempt >= 5 || !['EPERM', 'EBUSY', 'EACCES'].includes(err.code)) throw err;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20);
    }
  }
}

function parse(file, isValid) {
  const value = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (!isValid(value)) throw new Error('unexpected content');
  return value;
}

// Reads a JSON file. If it is damaged, sets it aside and falls back to the last good copy.
function readJson(file, fallback, { isValid = () => true, onProblem = () => {} } = {}) {
  try { return parse(file, isValid); } catch (err) {
    if (err.code !== 'ENOENT') {
      onProblem(`${path.basename(file)} could not be read (${err.message})`);
      try { rename(file, `${file}.damaged`); } catch { /* leave it where it is */ }
    }
  }
  try {
    const value = parse(backupOf(file), isValid);
    onProblem(`${path.basename(file)} restored from backup`);
    return value;
  } catch { return fallback; }
}

// Writes to a temporary file and swaps it in, so a crash can never leave a half-written file.
// Pass backup: false when the old content must not survive, such as after deleting history.
function writeJson(file, value, { backup = true, space } = {}) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  const fd = fs.openSync(tmp, 'w');
  try {
    fs.writeFileSync(fd, JSON.stringify(value, null, space));
    fs.fsyncSync(fd);
  } finally { fs.closeSync(fd); }
  if (backup && fs.existsSync(file)) rename(file, backupOf(file));
  rename(tmp, file);
  if (!backup) for (const old of [backupOf(file), `${file}.damaged`]) fs.rmSync(old, { force: true });
}

module.exports = { readJson, writeJson };
