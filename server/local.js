import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import pg from 'pg';
import { config } from './config.js';

// Отдельный экземпляр для лабораторной. Установленные службы PostgreSQL не меняются.
const windows = process.platform === 'win32';
const pgBin =
  process.env.PG_BIN ||
  (windows
    ? ['18', '17', '16', '15', '14']
        .map((v) => join(process.env.ProgramFiles || 'C:/Program Files', 'PostgreSQL', v, 'bin'))
        .find((p) => existsSync(join(p, 'pg_ctl.exe')))
    : '');
const dir = 'data/pgdata';
const key = 'data/password.txt';
function run(name, args, probe = false) {
  const cmd = pgBin ? join(pgBin, name + (windows ? '.exe' : '')) : name;
  const r = spawnSync(cmd, args, {
    windowsHide: true,
    stdio: args.includes('start') ? 'ignore' : 'pipe',
    encoding: 'utf8',
    timeout: 90000,
  });
  if (r.error?.code === 'ENOENT')
    throw Error('Не найдены утилиты PostgreSQL. Укажите PG_BIN либо подключите готовую базу в .env.');
  if (r.error) throw r.error;
  if (r.status !== 0 && !probe)
    throw Error(name + ' завершился с ошибкой. ' + r.stderr + ' Проверьте data/postgres.log.');
  return r.status === 0;
}
export async function localDatabase(stop = false) {
  if (!config.local) {
    if (stop) console.log('Внешней базой управляет её владелец.');
    return;
  }
  const opts = config.postgres;
  if (!Number.isInteger(opts.port) || opts.port < 1024 || opts.port > 65535)
    throw Error('Недопустимый DB_PORT.');
  if (stop) {
    if (existsSync(dir + '/PG_VERSION') && run('pg_ctl', ['-D', dir, 'status'], true))
      run('pg_ctl', ['-D', dir, '-m', 'fast', '-w', 'stop']);
    return;
  }
  mkdirSync('data', { recursive: true });
  if (!existsSync(dir + '/PG_VERSION')) {
    if (!existsSync(key))
      writeFileSync(key, randomBytes(32).toString('hex') + '\n', { mode: 0o600, flag: 'wx' });
    run('initdb', [
      '-D',
      dir,
      '-U',
      opts.user,
      '--pwfile=' + key,
      '--encoding=UTF8',
      '--locale=C',
      '--auth=scram-sha-256',
      '--no-instructions',
    ]);
  }
  opts.password = readFileSync(key, 'utf8').trim();
  if (!run('pg_ctl', ['-D', dir, 'status'], true)) {
    run('pg_ctl', [
      '-D',
      dir,
      '-l',
      'data/postgres.log',
      '-o',
      '-h 127.0.0.1 -p ' + opts.port,
      '-w',
      'start',
    ]);
  }
  const db = new pg.Client({ ...opts, database: 'postgres', connectionTimeoutMillis: 5000 });
  await db.connect();
  try {
    if (!(await db.query("SELECT 1 FROM pg_database WHERE datname='nexcent'")).rowCount) {
      await db.query('CREATE DATABASE nexcent');
    }
  } finally {
    await db.end();
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    await localDatabase(process.argv[2] === 'stop');
    if (config.local)
      console.log(process.argv[2] === 'stop' ? 'PostgreSQL остановлен.' : 'PostgreSQL запущен.');
  } catch (e) {
    console.error(e.message);
    process.exitCode = 1;
  }
}
