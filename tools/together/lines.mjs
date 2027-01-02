/**
 * Gives each person a network of his own on this machine, with a line that is as slow and bad as wanted and can be cut:
 * as good as several machines. Linux, needs sudo. `const net = await lines(2, { delay: 50, loss: 3 })`, then
 * `meet({ browsers: net.browsers, address: net.site })`, and `await net.close()` at the end. The page's server runs in a
 * network of its own as well: the firewall of this machine has nothing to do with any of it.
 */
import { execFileSync, spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
const { chromium } = createRequire(import.meta.url)('@playwright/test');
const ARGS = ['--use-gl=angle', '--use-angle=swiftshader', '--enable-webgl', '--ignore-gpu-blocklist', '--disable-renderer-backgrounding', '--disable-background-timer-throttling'];

// In the other network: starts a browser there and says where it listens
if (process.argv[2] === 'browser') {
  const [, , , host, port, site] = process.argv;
  const server = await chromium.launchServer({ host, port: Number(port), wsPath: 'b', args: [...ARGS, `--unsafely-treat-insecure-origin-as-secure=${site}`] });
  console.log(server.wsEndpoint());
  process.on('SIGTERM', () => server.close().then(() => process.exit()));
}

const root = (...args) => execFileSync('sudo', args, { stdio: ['ignore', 'pipe', 'pipe'] }).toString();
const quietly = (...args) => { try { root(...args); } catch { /* was not there */ } };
const TAG = 'dune';

/** `delay` and `jitter` in ms and `loss` in percent for each way, `rate` like '1mbit'. Between two people they count twice, to the server once. */
function netem({ delay = 0, jitter = 0, loss = 0, rate } = {}) {
  return ['netem', 'limit', '4000', 'delay', `${delay}ms`, ...jitter ? [`${jitter}ms`, '25%'] : [], 'loss', `${loss}%`, ...rate ? ['rate', rate] : []];
}

const PORT = 8080;
const repository = fileURLToPath(new URL('../..', import.meta.url));

/** `net` keeps two runs at the same time apart. */
export async function lines(count, line = {}, { net = 77, noDirect = false } = {}) {
  const bridge = `${TAG}${net}`, name = i => `${TAG}${net}p${i}`, host = `10.${net}.0.1`, site = `http://${host}:${PORT}`, server = count;
  const clear = () => {
    for (let i = 0; i <= count; i++) {
      try { root('sh', '-c', `kill $(ip netns pids ${name(i)}) 2>/dev/null; true`); } catch { /* nobody in it */ }
      quietly('ip', 'netns', 'del', name(i)); quietly('ip', 'link', 'del', `${name(i)}g`); quietly('ip', 'link', 'del', `${name(i)}c`); }
    quietly('ip', 'link', 'del', bridge);
  };
  clear();
  root('ip', 'link', 'add', bridge, 'type', 'bridge');
  root('ip', 'link', 'set', bridge, 'up');
  const inside = (i, ...args) => root('ip', 'netns', 'exec', name(i), ...args);
  const both = (i, change) => { change(root, `${name(i)}g`); change((...args) => inside(i, ...args), 'game'); };
  for (let i = 0; i <= count; i++) {
    const control = `10.${net + 100}.${i}`;
    root('ip', 'netns', 'add', name(i));
    // An address that comes a second later looks to the browser like another network
    inside(i, 'sysctl', '-qw', 'net.ipv6.conf.all.disable_ipv6=1', 'net.ipv6.conf.default.disable_ipv6=1');
    for (const [end, far] of [['g', 'game'], ['c', 'control']]) {
      root('ip', 'link', 'add', `${name(i)}${end}`, 'type', 'veth', 'peer', 'name', far, 'netns', name(i));
      root('ip', 'link', 'set', `${name(i)}${end}`, 'up');
      inside(i, 'ip', 'link', 'set', far, 'up');
    }
    inside(i, 'ip', 'link', 'set', 'lo', 'up');
    root('ip', 'link', 'set', `${name(i)}g`, 'master', bridge);
    inside(i, 'ip', 'addr', 'add', `${i === server ? host : `10.${net}.0.${10 + i}`}/24`, 'dev', 'game');
    root('ip', 'addr', 'add', `${control}.1/24`, 'dev', `${name(i)}c`);
    inside(i, 'ip', 'addr', 'add', `${control}.2/24`, 'dev', 'control');
    if (i === server) continue;
    both(i, (run, device) => run('tc', 'qdisc', 'add', 'dev', device, 'root', ...netem(line)));
    // Two browsers that cannot reach each other at all
    if (noDirect) inside(i, 'iptables', '-A', 'OUTPUT', '-o', 'game', '-p', 'udp', '-j', 'DROP');
  }
  const user = [`--reuid=${process.getuid()}`, `--regid=${process.getgid()}`, '--clear-groups'];
  /** Starts a program in the network of one of them, and waits for its first words. */
  const start = (i, settings, ...args) => new Promise((done, fail) => {
    const child = spawn('sudo', ['ip', 'netns', 'exec', name(i), 'setpriv', ...user, 'env', `HOME=${process.env.HOME}`, `PATH=${process.env.PATH}`, ...settings, process.execPath, ...args], { cwd: repository, stdio: ['ignore', 'pipe', 'inherit'] });
    child.stdout.once('data', text => done(String(text).trim()));
    child.once('exit', code => fail(new Error(`${args[0]} ended with ${code}`)));
  });
  const [, ...browsers] = await Promise.all([
    start(server, [`PORT=${PORT}`, 'HOST=0.0.0.0', 'STUN_PORT=3478'], 'esbuild.config.js'),
    ...Array.from({ length: count }, async (_, i) => chromium.connect(await start(i, [], fileURLToPath(import.meta.url), 'browser', `10.${net + 100}.${i}.2`, '9300', site))),
  ]);
  return {
    browsers, site,
    /** Another line for one of them */
    set: (i, next) => both(i, (run, device) => run('tc', 'qdisc', 'change', 'dev', device, 'root', ...netem(next))),
    /** Pulls the plug, or puts it in again. */
    cut: (i, isCut) => root('ip', 'link', 'set', `${name(i)}g`, isCut ? 'down' : 'up'),
    /** Closes the lid of his machine, or opens it again: everything on it stands still. */
    sleep: (i, sleeps) => root('sh', '-c', `kill -${sleeps ? 'STOP' : 'CONT'} $(ip netns pids ${name(i)})`),
    /** Bytes that one has got and sent over his line */
    bytes: i => inside(i, 'cat', '/sys/class/net/game/statistics/rx_bytes', '/sys/class/net/game/statistics/tx_bytes').trim().split('\n').map(Number),
    close: async () => {
      await Promise.all(browsers.map(browser => browser.close().catch(() => {})));
      clear();
    },
  };
}
