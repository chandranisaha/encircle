const fs = require('fs');
const os = require('os');
const path = require('path');

function tempDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'grab-test-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 }));
  return dir;
}

module.exports = { tempDir };
