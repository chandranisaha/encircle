const js = require('@eslint/js');
const globals = require('globals');

module.exports = [
  { ignores: ['dist/', 'build/', 'src/renderer/vendor/'] },
  js.configs.recommended,
  { languageOptions: { sourceType: 'commonjs', globals: globals.node } },
  { files: ['src/renderer/**/*.js'], languageOptions: { sourceType: 'script', globals: { ...globals.browser, module: 'readonly', model: 'off' } } },
  { files: ['src/vendor-entry.js'], languageOptions: { sourceType: 'module', globals: globals.browser } },
  // Parts of these tests run inside the app's windows.
  { files: ['test/app/**/*.js'], languageOptions: { globals: globals.browser } },
];
