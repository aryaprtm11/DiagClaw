// Node 22+. A single SMTP connection, without AUTH, sender, recipient or DATA.
import { lookup } from 'node:dns/promises';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { connect, isIP } from 'node:net';
import { connect as secure } from 'node:tls';
import { parseEnv } from 'node:util';

const [target, portArg, helloArg] = process.argv.slice(2);
if (target === '--help') {
  console.log('node scripts/check-smtp.mjs [smtp-host [465|587 [ehlo-host]]]');
  process.exit(0);
}

let socket;
let stage = 'config';
const start = Date.now();
let since = start;
function passed(detail = '') {
  console.log('OK   ' + stage + ' (' + (Date.now() - since) + ' ms) ' + detail);
  since = Date.now();
}

async function reply(expected, command) {
  if (command) socket.write(command + '\r\n');
  let response = '';
  for await (const chunk of socket.iterator({ destroyOnReturn: false })) {
    response += chunk.toString('ascii');
    if (response.length > 65536) throw new Error('reply_too_large');
    if (!response.endsWith('\r\n')) continue;
    const final = response.trimEnd().split('\r\n').at(-1);
    if (/^\d{3}-/.test(final)) continue;
    const code = /^(\d{3})(?: |$)/.exec(final)?.[1];
    if (code !== expected) throw new Error(code ? 'smtp_code=' + code : 'invalid_reply');
    passed('SMTP ' + code);
    return response;
  }
  throw new Error('connection_closed');
}

function timedOut() {
  this.destroy(new Error('timeout'));
}

async function handshake(host) {
  stage = 'tls';
  socket.setTimeout(0);
  socket = secure({
    socket, servername: host, rejectUnauthorized: true, minVersion: 'TLSv1.2'
  });
  socket.setTimeout(30000, timedOut);
  await once(socket, 'secureConnect');
  socket.setTimeout(15000);
  passed(socket.getProtocol() + ', certificate verified');
}

try {
  let file = {};
  if (!target && !process.env.DIAGCLAW_SMTP_HOST) {
    try {
      file = parseEnv(readFileSync(new URL('../.env', import.meta.url), 'utf8'));
    } catch (err) {
      if (err.code !== 'ENOENT') throw new Error('cannot_read_env');
    }
  }
  const host = target || process.env.DIAGCLAW_SMTP_HOST || file.DIAGCLAW_SMTP_HOST;
  const port = Number(portArg || process.env.DIAGCLAW_SMTP_PORT || file.DIAGCLAW_SMTP_PORT || 587);
  const origin = process.env.DIAGCLAW_PUBLIC_URL || file.DIAGCLAW_PUBLIC_URL;
  const hello = helloArg || (origin ? new URL(origin).hostname : 'localhost');
  const hostname = /^[a-z0-9][a-z0-9.-]{0,252}$/i;
  if (!host || !hostname.test(host) || isIP(host) || !hostname.test(hello) || ![465, 587].includes(port)) {
    throw new Error('expected_smtp_hostname_and_port_465_or_587');
  }
  console.log('SMTP ' + host + ':' + port + ' / ' + (port === 465 ? 'TLS' : 'STARTTLS') + ' / no login or delivery');
  stage = 'dns';
  const addresses = await lookup(host, { all: true });
  passed([...new Set(addresses.map(a => 'IPv' + a.family))].join(', '));
  stage = 'connect';
  socket = connect({ host, port });
  socket.setTimeout(5000, timedOut);
  await once(socket, 'connect');
  socket.setTimeout(15000);
  passed(socket.remoteFamily);
  if (port === 465) await handshake(host);
  stage = 'greeting';
  await reply('220');
  stage = 'hello';
  const extensions = await reply('250', 'EHLO ' + hello);
  if (port === 587) {
    stage = 'starttls';
    if (!/^250[ -]STARTTLS\b/im.test(extensions)) throw new Error('starttls_not_advertised');
    await reply('220', 'STARTTLS');
    await handshake(host);
    stage = 'hello_after_tls';
    await reply('250', 'EHLO ' + hello);
  }
  socket.end('QUIT\r\n');
  console.log('SMTP ready in ' + (Date.now() - start) + ' ms');
} catch (err) {
  const reason = err.code || (/^[a-z0-9_]+(?:=\d{3})?$/.test(err.message) ? err.message : 'unexpected_error');
  console.error('FAIL stage=' + stage + ' reason=' + reason + ' (' + (Date.now() - since) + ' ms)');
  process.exitCode = 1;
} finally {
  socket?.destroy();
}
