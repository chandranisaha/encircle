const { readJson, writeJson } = require('./store');

const DEFAULTS = {
  shortcut: 'Control+Q', model: 'fast', openAtLogin: true, opacity: 1, backend: 'claude', history: true, objects: true,
};
const MIN_OPACITY = 0.4;

const clampOpacity = (v) => Math.min(1, Math.max(MIN_OPACITY, Number(v) || 1));
const isObject = (v) => !!v && typeof v === 'object' && !Array.isArray(v);

function clean(raw) {
  const c = { ...DEFAULTS, ...raw };
  for (const k of ['openAtLogin', 'history', 'objects']) if (typeof c[k] !== 'boolean') c[k] = DEFAULTS[k];
  if (!['fast', 'smart'].includes(c.model)) c.model = DEFAULTS.model;
  if (!['claude', 'api'].includes(c.backend)) c.backend = DEFAULTS.backend;
  if (typeof c.shortcut !== 'string' || !c.shortcut) c.shortcut = DEFAULTS.shortcut;
  c.opacity = clampOpacity(c.opacity);
  return c;
}

function loadConfig(file, onProblem) {
  return clean(readJson(file, {}, { isValid: isObject, onProblem }));
}

function saveConfig(file, config) { writeJson(file, config, { space: 2 }); }

module.exports = { DEFAULTS, clampOpacity, loadConfig, saveConfig };
