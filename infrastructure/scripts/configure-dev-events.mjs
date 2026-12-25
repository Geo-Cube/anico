import { spawn, execFileSync } from 'node:child_process';
import net from 'node:net';
import { once } from 'node:events';
import { connect } from '@nats-io/transport-node';
import { jetstreamManager } from '@nats-io/jetstream';
import { environmentArgument, secret } from './private-config.mjs';
import { devEventsCredentialsSchema, eventStreams } from '../src/dev-events.ts';
import { reconcileEventStreams } from '../src/event-streams.ts';

let tunnel, connection;
try {
  const { environment, args } = environmentArgument();
  const verify = args.includes('--verify');
  const [host = 'anico-server'] = args.filter((arg) => arg !== '--verify');
  const container = `anico-${environment}-events`;
  if (!/^[a-zA-Z0-9][a-zA-Z0-9.-]*$/.test(host)) throw new Error();
  const c = devEventsCredentialsSchema.parse(
    secret(`${environment}EventsCredentials`),
  );
  const ip = execFileSync(
    'ssh',
    [
      '-o',
      'BatchMode=yes',
      '-o',
      'ConnectTimeout=10',
      host,
      `docker inspect --format '{{(index .NetworkSettings.Networks "${container}").IPAddress}}' ${container}`,
    ],
    { encoding: 'utf8', timeout: 15000, stdio: ['ignore', 'pipe', 'pipe'] },
  ).trim();
  if (!net.isIP(ip) || !/^(172\.(1[6-9]|2\d|3[01])\.|10\.|192\.168\.)/.test(ip))
    throw new Error();
  const listener = net.createServer();
  listener.listen(0, '127.0.0.1');
  await once(listener, 'listening');
  const port = listener.address().port;
  await new Promise((resolve) => listener.close(resolve));
  tunnel = spawn(
    'ssh',
    [
      '-N',
      '-o',
      'BatchMode=yes',
      '-o',
      'ExitOnForwardFailure=yes',
      '-o',
      'ConnectTimeout=10',
      '-L',
      `127.0.0.1:${port}:${ip}:4222`,
      host,
    ],
    { stdio: 'ignore' },
  );
  tunnel.on('error', () => {});
  for (let attempt = 0; attempt < 20; attempt++) {
    try {
      connection = await connect({
        servers: `nats://127.0.0.1:${port}`,
        user: 'events-admin',
        pass: c.adminPassword,
        timeout: 1000,
        reconnect: false,
      });
      break;
    } catch {
      if (tunnel.exitCode !== null) throw new Error();
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
  }
  if (!connection) throw new Error();
  const manager = await jetstreamManager(connection, { timeout: 5000 });
  console.log(
    JSON.stringify(
      await reconcileEventStreams(manager, eventStreams, { verify }),
    ),
  );
} catch {
  console.error(
    'Event stream configuration failed; private values hidden. Check SSH, broker health and existing stream configuration.',
  );
  process.exitCode = 1;
} finally {
  await connection?.close();
  if (tunnel) {
    const exited = once(tunnel, 'exit').catch(() => {});
    if (tunnel.exitCode === null) tunnel.kill('SIGTERM');
    await Promise.race([
      exited,
      new Promise((resolve) => {
        const timer = setTimeout(() => {
          tunnel.kill('SIGKILL');
          resolve();
        }, 2000);
        timer.unref();
      }),
    ]);
  }
}
