// Runs the backend and frontend together in ONE terminal, and stops BOTH on Ctrl+C.
// Used by start.cmd. Only Node built-ins, no packages needed.
//
//   node scripts/dev.js
//
// - each server's output is prefixed: [backend] / [frontend]
// - keyboard input is NOT connected to the servers (nodemon would otherwise eat your keystrokes)
// - Ctrl+C (or one server crashing) stops everything, including child processes, then exits

const { spawn, execFileSync } = require('child_process');
const net = require('net');
const path = require('path');
const readline = require('readline');

const ROOT = path.join(__dirname, '..');
const IS_WIN = process.platform === 'win32';

const SERVERS = [
  { name: 'backend', cwd: path.join(ROOT, 'backend'), port: 3000, color: '\x1b[36m' },
  { name: 'frontend', cwd: path.join(ROOT, 'frontend'), port: 5173, color: '\x1b[35m' },
];
const RESET = '\x1b[0m';

const children = [];
let stopping = false;

const portFree = (port) =>
  new Promise((resolve) => {
    const s = net.createServer();
    s.once('error', () => resolve(false));
    s.once('listening', () => s.close(() => resolve(true)));
    s.listen(port, '0.0.0.0');
  });

const prefixLines = (stream, label) => {
  const rl = readline.createInterface({ input: stream });
  rl.on('line', (line) => process.stdout.write(`${label} ${line}\n`));
};

/** Kill a child and everything it started (npm -> nodemon -> node) */
const killTree = (child) => {
  if (!child.pid || child.exitCode !== null) return;
  try {
    if (IS_WIN) execFileSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
    else process.kill(-child.pid, 'SIGTERM'); // whole process group
  } catch {
    /* already gone */
  }
};

const stopAll = (code = 0, reason = '') => {
  if (stopping) return;
  stopping = true;
  if (reason) console.log(`\n${reason}`);
  console.log('Stopping backend and frontend...');
  children.forEach(killTree);
  // give taskkill / SIGTERM a moment, then leave
  setTimeout(() => {
    console.log('Stopped. (The database keeps running: "docker compose stop" to stop it.)');
    process.exit(code);
  }, 500);
};

const main = async () => {
  for (const s of SERVERS) {
    if (!(await portFree(s.port))) {
      console.error(
        `Port ${s.port} (${s.name}) is already in use: an old GeoMatch server is probably still running.\n` +
          'Close the old terminal window, or end the old "node" process in Task Manager, then run start.cmd again.'
      );
      process.exit(1);
    }
  }

  for (const s of SERVERS) {
    const label = `${s.color}[${s.name}]${RESET}`;
    const child = spawn('npm run dev', {
      cwd: s.cwd,
      shell: true, // needed on Windows to run npm.cmd
      stdio: ['ignore', 'pipe', 'pipe'], // no keyboard input for the servers
      detached: !IS_WIN, // own process group on Mac/Linux so the whole tree can be stopped
      env: { ...process.env, FORCE_COLOR: '1' },
    });
    prefixLines(child.stdout, label);
    prefixLines(child.stderr, label);
    child.on('exit', (code) => {
      if (!stopping) stopAll(code || 1, `${s.name} stopped unexpectedly (exit code ${code}).`);
    });
    children.push(child);
  }

  console.log(
    '\nGeoMatch is starting:\n' +
      '  Customer: http://localhost:5173/user\n' +
      '  Admin:    http://localhost:5173/admin\n' +
      '  (Ctrl+C stops both servers)\n'
  );
};

process.on('SIGINT', () => stopAll(0)); // Ctrl+C
process.on('SIGTERM', () => stopAll(0));
process.on('SIGBREAK', () => stopAll(0)); // Ctrl+Break / window closing on Windows

main();
