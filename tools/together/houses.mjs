/**
 * Houses on this machine: in each a Wi-Fi with a router that has one public address for all in it, and the server out in
 * the net behind a real Caddy, as it runs for everybody. `const net = await houses([2, 1])` is two people in one house and
 * one in another. `apart`: a Wi-Fi whose devices do not reach each other, as in a hotel. Linux, needs sudo and caddy.
 */
import { execFileSync, spawn } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
const { chromium } = createRequire(import.meta.url)('@playwright/test');

const root = (...args) => execFileSync('sudo', args, { stdio: ['ignore', 'pipe', 'pipe'] }).toString();
const quietly = (...args) => { try { root(...args); } catch { /* was not there */ } };
const repository = fileURLToPath(new URL('../..', import.meta.url));
/** Addresses that belong to nobody (RFC 5737) */
const OUT = '203.0.113', SERVER = `${OUT}.1`, site = `http://${SERVER}`;

/** `net` keeps two runs at the same time apart. */
export async function houses(people, { apart = false, net = 60 } = {}) {
  const tag = `dh${net}`, street = `${tag}s`, router = h => `${tag}r${h}`, home = i => `${tag}p${i}`, where = people.flatMap((count, h) => Array(count).fill(h)), all = [`${tag}w`, ...people.map((_, h) => router(h)), ...where.map((_, i) => home(i))];
  const clear = () => {
    for (const one of all) { try { root('sh', '-c', `kill -9 $(ip netns pids ${one}) 2>/dev/null; true`); } catch { /* nobody in it */ } quietly('ip', 'netns', 'del', one); for (const device of ['out', 'led']) quietly('ip', 'link', 'del', `${one}${device}`); }
    quietly('ip', 'link', 'del', street);
  };
  clear();
  const inside = (one, ...args) => root('ip', 'netns', 'exec', one, ...args);
  /** A cable from a bridge, in the network `at` or in this one, to somebody. */
  const cable = (one, device, bridge, address, at = null) => {
    const end = `${one}${device}`;
    root('ip', 'link', 'add', end, 'type', 'veth', 'peer', 'name', device, 'netns', one);
    if (at) root('ip', 'link', 'set', end, 'netns', at);
    const there = (...args) => at ? inside(at, ...args) : root(...args);
    if (bridge) there('ip', 'link', 'set', end, 'master', bridge);
    there('ip', 'link', 'set', end, 'up');
    inside(one, 'ip', 'addr', 'add', address, 'dev', device);
    inside(one, 'ip', 'link', 'set', device, 'up');
    return end;
  };
  root('ip', 'link', 'add', street, 'type', 'bridge');
  root('ip', 'link', 'set', street, 'up');
  for (const one of all) {
    root('ip', 'netns', 'add', one);
    inside(one, 'sysctl', '-qw', 'net.ipv6.conf.all.disable_ipv6=1', 'net.ipv6.conf.default.disable_ipv6=1');
    inside(one, 'ip', 'link', 'set', 'lo', 'up');
  }
  cable(`${tag}w`, 'out', street, `${SERVER}/24`);
  for (const end of ['--dport', '--sport']) inside(`${tag}w`, 'iptables', '-A', 'INPUT', '-i', 'lo', '-p', 'tcp', end, '8790');
  people.forEach((_, h) => {
    cable(router(h), 'out', street, `${OUT}.${10 + h}/24`);
    inside(router(h), 'ip', 'link', 'add', 'wifi', 'type', 'bridge', 'mcast_snooping', '0');
    inside(router(h), 'ip', 'addr', 'add', '192.168.1.1/24', 'dev', 'wifi');
    inside(router(h), 'ip', 'link', 'set', 'wifi', 'up');
    inside(router(h), 'sysctl', '-qw', 'net.ipv4.ip_forward=1');
    inside(router(h), 'iptables', '-t', 'nat', '-A', 'POSTROUTING', '-o', 'out', '-j', 'MASQUERADE');
    // As routers for the home do: whatever comes uninvited is dropped. An answer "nobody here" would spoil the meeting of two browsers
    for (const way of ['INPUT', 'FORWARD']) inside(router(h), 'iptables', '-A', way, '-i', 'out', '-m', 'conntrack', '!', '--ctstate', 'ESTABLISHED,RELATED', '-j', 'DROP');
  });
  const ports = where.map((h, i) => {
    const port = cable(home(i), 'game', 'wifi', `192.168.1.${20 + i}/24`, router(h));
    inside(home(i), 'ip', 'route', 'add', 'default', 'via', '192.168.1.1');
    if (apart) inside(router(h), 'bridge', 'link', 'set', 'dev', port, 'isolated', 'on');
    // From here the browser is led: nothing else goes over it
    root('ip', 'addr', 'add', `10.${net + 100}.${i}.1/24`, 'dev', cable(home(i), 'led', null, `10.${net + 100}.${i}.2/24`));
    return port;
  });

  const user = [`--reuid=${process.getuid()}`, `--regid=${process.getgid()}`, '--clear-groups'];
  /** Starts a program in the network of one of them, and waits for the words that it is ready. */
  const start = (one, settings, command, ready = /./) => new Promise((done, fail) => {
    const child = spawn('sudo', ['ip', 'netns', 'exec', one, 'setpriv', ...user, '--ambient-caps=+net_bind_service', '--inh-caps=+net_bind_service', 'env', `HOME=${process.env.HOME}`, `PATH=${process.env.PATH}`, ...settings, ...command], { cwd: repository, stdio: ['ignore', 'pipe', 'pipe'] });
    let said = '';
    for (const stream of [child.stdout, child.stderr]) stream.on('data', text => { if (ready.test(said += text)) done(said.trim()); });
    child.once('exit', code => fail(new Error(`${command.join(' ')} ended with ${code}: ${said.slice(-300)}`)));
  });
  const folder = mkdtempSync(join(tmpdir(), 'houses-'));
  writeFileSync(join(folder, 'Caddyfile'), `{\n\tadmin off\n\tauto_https off\n}\n${site} {\n\thandle /together* {\n\t\treverse_proxy 127.0.0.1:8790\n\t}\n\treverse_proxy 127.0.0.1:8080\n}\n`);
  const [, , , ...browsers] = await Promise.all([
    start(`${tag}w`, ['PORT=8080'], [process.execPath, 'esbuild.config.js'], /Open/),
    start(`${tag}w`, ['PORT=8790', 'STUN_PORT=3478', 'STUN='], [process.execPath, 'server/introduce.js'], /Introduces/),
    start(`${tag}w`, [`XDG_DATA_HOME=${folder}`, `XDG_CONFIG_HOME=${folder}`], ['caddy', 'run', '--config', join(folder, 'Caddyfile'), '--adapter', 'caddyfile'], /serving initial configuration/),
    ...where.map(async (_, i) => chromium.connect(await start(home(i), [], [process.execPath, fileURLToPath(new URL('lines.mjs', import.meta.url)), 'browser', `10.${net + 100}.${i}.2`, '9300', site], /ws:/))),
  ]);
  return {
    browsers, site,
    /** Bytes that the introducing program has got and sent so far */
    introduced: () => inside(`${tag}w`, 'iptables', '-nvxL', 'INPUT').split('\n').slice(2).filter(Boolean).reduce((sum, line) => sum + Number(line.trim().split(/\s+/)[1]), 0),
    /** Takes somebody out of his Wi-Fi without a word, or lets him in again. */
    cut: (i, isCut) => inside(router(where[i]), 'ip', 'link', 'set', ports[i], isCut ? 'down' : 'up'),
    close: async () => {
      await Promise.all(browsers.map(browser => browser.close().catch(() => {})));
      clear();
    },
  };
}
