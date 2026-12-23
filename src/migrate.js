const fs = require('fs');
const path = require('path');

// The app used to be called grab. On the first start under the new name, copies the old settings and history over.
// The old folder is only read. An API key cannot come along: it was encrypted for the old app.
function copyOldData({ from, to, log = () => {} }) {
  const has = (dir, name) => fs.existsSync(path.join(dir, name));
  if (has(to, 'config.json') || has(to, 'history.json')) return false;
  if (!has(from, 'config.json') && !has(from, 'history.json')) return false;
  try {
    fs.mkdirSync(to, { recursive: true });
    if (has(from, 'history')) fs.cpSync(path.join(from, 'history'), path.join(to, 'history'), { recursive: true });
    if (has(from, 'history.json')) fs.copyFileSync(path.join(from, 'history.json'), path.join(to, 'history.json'));
    if (has(from, 'config.json')) {
      const { apiKeyEnc, apiKeyDpapi, ...config } = JSON.parse(fs.readFileSync(path.join(from, 'config.json'), 'utf8'));
      fs.writeFileSync(path.join(to, 'config.json'), JSON.stringify(config, null, 2));
      if (apiKeyEnc || apiKeyDpapi) log('the saved API key has to be entered again');
    }
    log('settings and history copied from grab');
    return true;
  } catch (err) {
    log(`could not copy everything from grab: ${err.message}`);
    return false;
  }
}

module.exports = { copyOldData };
