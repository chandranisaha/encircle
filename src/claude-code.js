const { spawn, execFile } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const exe = process.platform === 'win32' ? 'claude.exe' : 'claude';

function versionKey(v) {
  return v.split(/[.-]/).map((n) => String(Number(n) || 0).padStart(6, '0')).join('.');
}

function bundledCandidates() {
  const roots = [];
  if (process.platform === 'win32') roots.push(path.join(process.env.LOCALAPPDATA || '', 'Claude-Data'));
  if (process.platform === 'darwin') roots.push(path.join(os.homedir(), 'Library', 'Application Support', 'Claude-Data'));
  const found = [];
  for (const root of roots) {
    let profiles = [];
    try { profiles = fs.readdirSync(root); } catch { continue; }
    for (const prof of profiles) {
      const base = path.join(root, prof, 'claude-code');
      let versions = [];
      try { versions = fs.readdirSync(base); } catch { continue; }
      for (const ver of versions) {
        let builds = [];
        try { builds = fs.readdirSync(path.join(base, ver)); } catch { continue; }
        for (const b of builds) {
          const p = path.join(base, ver, b, exe);
          if (fs.existsSync(p)) found.push({ p, key: versionKey(ver) });
        }
      }
    }
  }
  return found.sort((a, b) => (a.key < b.key ? 1 : -1)).map((f) => f.p);
}

function onPath() {
  return (process.env.PATH || '').split(path.delimiter).filter(Boolean).map((dir) => path.join(dir.replace(/"/g, ''), exe));
}

const isFile = (p) => { try { return fs.statSync(p).isFile(); } catch { return false; } };
let found = null;

// Remembers the last hit, so pressing the shortcut does not search the disk every time.
function findClaude(preferred) {
  if (preferred && isFile(preferred)) return preferred;
  if (found && isFile(found)) return found;
  const list = [
    ...onPath(),
    path.join(os.homedir(), '.local', 'bin', exe),
    '/opt/homebrew/bin/claude',
    '/usr/local/bin/claude',
    ...bundledCandidates(),
  ];
  found = list.find(isFile) || null;
  return found;
}

function cleanEnv() {
  const env = { ...process.env };
  for (const k of Object.keys(env)) {
    if (/^CLAUDE/i.test(k) || /^ANTHROPIC_/i.test(k)) delete env[k];
  }
  return env;
}

class ClaudeCodeSession {
  constructor({ bin, binArgs = [], model, system, cwd }) {
    this.bin = bin;
    this.binArgs = binArgs;
    this.model = model;
    this.system = system;
    this.cwd = cwd;
    this.proc = null;
    this.handlers = null;
    this.buf = '';
    this.stderr = '';
  }

  start() {
    fs.mkdirSync(this.cwd, { recursive: true });
    this.proc = spawn(this.bin, [
      ...this.binArgs,
      '-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--include-partial-messages',
      '--model', this.model, '--tools', '', '--strict-mcp-config', '--setting-sources', '',
      '--no-session-persistence', '--system-prompt', this.system,
    ], { cwd: this.cwd, env: cleanEnv(), stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
    this.proc.stdout.setEncoding('utf8');
    this.proc.stdout.on('data', (d) => this.onData(d));
    this.proc.stderr.setEncoding('utf8');
    this.proc.stderr.on('data', (d) => { this.stderr = (this.stderr + d).slice(-2000); });
    this.proc.stdin.on('error', () => {});
    const proc = this.proc;
    proc.on('error', (err) => this.fail(proc, err.message));
    proc.on('exit', (code) => this.fail(proc, this.stderr.trim() || `Claude Code stopped (exit ${code}).`));
  }

  alive() { return !!(this.proc && this.proc.exitCode === null && !this.proc.killed); }

  ask(content, handlers) {
    if (!this.alive()) this.start();
    this.handlers = handlers;
    this.proc.stdin.write(JSON.stringify({ type: 'user', message: { role: 'user', content } }) + '\n');
  }

  onData(chunk) {
    this.buf += chunk;
    let i;
    while ((i = this.buf.indexOf('\n')) >= 0) {
      const line = this.buf.slice(0, i).trim();
      this.buf = this.buf.slice(i + 1);
      if (!line) continue;
      let ev;
      try { ev = JSON.parse(line); } catch { continue; }
      const h = this.handlers;
      if (!h) continue;
      if (ev.type === 'stream_event' && ev.event?.type === 'content_block_delta' && ev.event.delta?.type === 'text_delta') {
        h.text(ev.event.delta.text);
      } else if (ev.type === 'result') {
        this.handlers = null;
        if (ev.is_error) h.error(String(ev.result || ev.subtype || 'Claude Code returned an error.'));
        else h.done();
      }
    }
  }

  fail(proc, message) {
    if (proc !== this.proc) return;
    const h = this.handlers;
    this.handlers = null;
    this.proc = null;
    if (h) h.error(message);
  }

  stop() {
    const h = this.handlers;
    this.handlers = null;
    const p = this.proc;
    this.proc = null;
    if (p && p.exitCode === null) { try { p.kill(); } catch { /* already gone */ } }
    if (h) h.aborted();
  }
}

function openLogin(bin) {
  if (process.platform === 'win32') {
    spawn('cmd.exe', ['/c', 'start', '"Sign in to Claude"', 'cmd', '/k', `"${bin}" auth login`], { env: cleanEnv(), detached: true, stdio: 'ignore', windowsHide: false, windowsVerbatimArguments: true }).unref();
  } else if (process.platform === 'darwin') {
    spawn('osascript', ['-e', `tell application "Terminal" to do script "'${bin}' auth login"`], { detached: true, stdio: 'ignore' }).unref();
  }
}

const AUTH_TTL = 30000;
let auth = null;

// Asks Claude Code whether an account is signed in. Signed-in answers are reused for 30 seconds.
function isLoggedIn(bin, binArgs = []) {
  if (auth && auth.bin === bin && (auth.pending || Date.now() - auth.at < AUTH_TTL)) return auth.result;
  const check = { bin, at: 0, pending: true };
  check.result = new Promise((resolve) => {
    execFile(bin, [...binArgs, 'auth', 'status'], { encoding: 'utf8', windowsHide: true, env: cleanEnv(), timeout: 15000 }, (_err, stdout) => {
      let loggedIn = false;
      try { loggedIn = !!JSON.parse(stdout).loggedIn; } catch { /* treat as signed out */ }
      check.pending = false;
      check.at = loggedIn ? Date.now() : 0;
      resolve(loggedIn);
    });
  });
  auth = check;
  return check.result;
}

function forgetLogin() { auth = null; }

module.exports = { findClaude, ClaudeCodeSession, openLogin, isLoggedIn, forgetLogin };
