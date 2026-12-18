// Host from this laptop in one command: the room server and a Cloudflare quick tunnel to it, then the address to give
// the game. Needs cloudflared (free, no account): https://github.com/cloudflare/cloudflared
//   cd server && npm run host            (or: node server/host.mjs; PORT=9000 to change the port)
import { spawn, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.PORT ||= '8080';
const PORT = process.env.PORT;

// cloudflared: on the PATH, or where a no-admin install puts it
const cloudflared = [path.join(os.homedir(), '.local/bin/cloudflared')].find((p) => fs.existsSync(p))
  || (() => { try { return execFileSync('which', ['cloudflared']).toString().trim(); } catch { return ''; } })();
if (!cloudflared) {
  console.error(`cloudflared isn't installed. Install it (no admin needed) with:

  mkdir -p ~/.local/bin && curl -fsSL -o ~/.local/bin/cloudflared https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-amd64 && chmod +x ~/.local/bin/cloudflared
`);
  process.exit(1);
}

// The game's GitHub Pages address, from this repo's GitHub remote (PAGES_URL to give another)
function pagesUrl() {
  if (process.env.PAGES_URL) return process.env.PAGES_URL.replace(/\/?$/, '/');
  try {
    const remote = execFileSync('git', ['remote', 'get-url', 'origin'], { cwd: path.dirname(new URL(import.meta.url).pathname) }).toString();
    const m = /github\.com[:/]([^/]+)\/([^/.\s]+)/.exec(remote);
    if (m) return `https://${m[1].toLowerCase()}.github.io/${m[2]}/`;
  } catch { /* no git */ }
  return null;
}

await import('./dev-server.mjs');

const tunnel = spawn(cloudflared, ['tunnel', '--no-autoupdate', '--url', `http://localhost:${PORT}`], { stdio: ['ignore', 'pipe', 'pipe'] });
let told = false;
const watch = (chunk) => {
  const m = /https:\/\/[a-z0-9-]+\.trycloudflare\.com/.exec(chunk.toString());
  if (!m || told) return;
  told = true;
  const wss = m[0].replace('https://', 'wss://');
  const pages = pagesUrl();
  console.log(`
Hosting. Keep this window open and the laptop awake. Ctrl+C stops it.

  Rooms server:        ${wss}
  Play from here:      ${m[0]}/
${pages ? `  Play from GitHub:    ${pages}?server=${wss}\n` : ''}
Open one of those, then Together -> Host a room. This address changes every time you start hosting.
`);
};
tunnel.stdout.on('data', watch);
tunnel.stderr.on('data', watch);
tunnel.on('exit', (code) => { console.error(`The tunnel stopped (${code}).`); process.exit(1); });
const stop = () => { tunnel.kill(); process.exit(0); };
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
