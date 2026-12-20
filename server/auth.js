import { randomBytes, createHash } from 'node:crypto';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { rateLimit } from 'express-rate-limit';
import { sql, atomic, lock } from './db.js';

export function check(condition, message, status = 400) {
  if (!condition) throw Object.assign(new Error(message), { status });
}
export function parse(schema, values) {
  const result = schema.safeParse(values);
  check(result.success, 'Проверьте заполнение полей.');
  return result.data;
}
export const idOf = (value) => parse(z.coerce.number().int().positive().max(2147483647), value);
export const email = z.string().trim().email().max(180).toLowerCase();
const profile = z.object({ name: z.string().trim().min(2).max(60), email });
const password = z
  .string()
  .min(8)
  .max(72)
  .refine((p) => Buffer.byteLength(p) <= 72 && p.trim().length >= 8);
const credentials = z.object({ email, password });
const newPassword = z.object({ password, confirm_password: z.string() });
const ttl = 7 * 86400000;
const cookie = { httpOnly: true, sameSite: 'lax', path: '/', secure: process.env.COOKIE_SECURE === '1' };
const digest = (value) => createHash('sha256').update(value).digest('hex');
export const log = (q, userId, action, page) =>
  q('INSERT INTO accounts.user_actions(user_id,action,page) VALUES($1,$2,$3)', [userId, action, page]);

// Идентификатор из cookie сравнивается с хешем, а права берутся из актуальной строки users.
export async function identify(req, res, next) {
  const token = req.headers.cookie?.match(/(?:^|;\s*)nx_sid=([a-f0-9]{64})(?:;|$)/)?.[1];
  if (token) {
    const [row] = await sql(
      `SELECT u.id,u.name,u.email,u.role,u.created_at,u.last_login,
      s.id AS sid,s.viewed,s.searches FROM accounts.users u JOIN accounts.user_sessions s ON u.id=s.user_id
      WHERE s.session_token=$1 AND s.expires_at>$2 AND u.blocked=0`,
      [digest(token), Date.now()],
    );
    if (row) {
      const { sid, viewed, searches, ...user } = row;
      req.user = user;
      req.session = { sid, viewed: JSON.parse(viewed), searches: JSON.parse(searches) };
    }
  }
  next();
}
export function requireAuth(req, res, next) {
  check(req.user, 'Войдите в аккаунт.', 401);
  next();
}
export function admin(req, res, next) {
  check(req.user?.role === 'admin', 'Доступ только для администратора.', 403);
  next();
}
export function routes(app) {
  const limit = rateLimit({
    windowMs: 600000,
    limit: 40,
    message: { error: 'Слишком много попыток. Повторите позже.' },
  });
  app.post('/api/register', limit, async (req, res) => {
    check(!req.user, 'Сначала выйдите из аккаунта.', 409);
    const data = parse(profile.merge(newPassword).extend({ consent: z.literal(true) }), req.body);
    check(data.password === data.confirm_password, 'Пароли не совпадают.');
    const hash = await bcrypt.hash(data.password, 12);
    await sql('INSERT INTO accounts.users(name,email,password_hash) VALUES($1,$2,$3)', [
      data.name,
      data.email,
      hash,
    ]);
    // Не выдаём cookie и не обновляем last_login при регистрации.
    res.status(201).json({ message: 'Аккаунт создан. Введите почту и пароль для входа.' });
  });
  app.post('/api/login', limit, async (req, res) => {
    const data = parse(credentials, req.body);
    const [u] = await sql('SELECT * FROM accounts.users WHERE email=$1', [data.email]);
    check(
      u && (await bcrypt.compare(data.password, u.password_hash)),
      'Неверная почта или пароль.',
      401,
    );
    check(!u.blocked, 'Доступ к аккаунту приостановлен.', 403);
    const token = randomBytes(32).toString('hex');
    await atomic(async (q) => {
      const [current] = await q('SELECT password_hash,blocked FROM accounts.users WHERE id=$1' + lock, [u.id]);
      check(
        current && !current.blocked && current.password_hash === u.password_hash,
        'Повторите вход.',
        401,
      );
      if (req.session) await q('DELETE FROM accounts.user_sessions WHERE id=$1', [req.session.sid]);
      await q('DELETE FROM accounts.user_sessions WHERE expires_at<=$1', [Date.now()]);
      const cart = await q('SELECT product_id,quantity FROM sales.cart_items WHERE user_id=$1', [u.id]);
      await q(
        `INSERT INTO accounts.user_sessions(user_id,session_token,ip_address,user_agent,expires_at,searches,viewed,cart)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8)`,
        [
          u.id,
          digest(token),
          req.ip || '',
          (req.get('user-agent') || '').slice(0, 255),
          Date.now() + ttl,
          '[]',
          '[]',
          JSON.stringify(cart),
        ],
      );
      await q('UPDATE accounts.users SET last_login=CURRENT_TIMESTAMP WHERE id=$1', [u.id]);
      await log(q, u.id, 'Вход в аккаунт', 'login.html');
    });
    res.cookie('nx_sid', token, { ...cookie, maxAge: ttl }).json({ id: u.id });
  });
  app.post('/api/logout', requireAuth, async (req, res) => {
    await atomic(async (q) => {
      await log(q, req.user.id, 'Выход из аккаунта', 'account.html');
      await q('DELETE FROM accounts.user_sessions WHERE id=$1', [req.session.sid]);
    });
    res.clearCookie('nx_sid', cookie).json({ ok: true });
  });
  app.get('/api/session', (req, res) => res.json({ user: req.user || null }));
  app.get('/api/profile', requireAuth, (req, res) =>
    res.json({
      ...req.user,
      ...{
        searches: req.session.searches,
        viewed: req.session.viewed,
      },
    }),
  );
  app.put('/api/profile', requireAuth, async (req, res) => {
    const data = parse(profile, req.body);
    await atomic(async (q) => {
      await q('UPDATE accounts.users SET name=$1,email=$2 WHERE id=$3', [data.name, data.email, req.user.id]);
      await log(q, req.user.id, 'Изменение профиля', 'account.html');
    });
    res.json(data);
  });
  app.put('/api/password', requireAuth, limit, async (req, res) => {
    const data = parse(newPassword.extend({ old_password: password }), req.body);
    check(data.password === data.confirm_password, 'Пароли не совпадают.');
    check(data.password !== data.old_password, 'Новый пароль совпадает с текущим.');
    const [u] = await sql('SELECT password_hash FROM accounts.users WHERE id=$1', [req.user.id]);
    check(await bcrypt.compare(data.old_password, u.password_hash), 'Текущий пароль неверен.');
    const hash = await bcrypt.hash(data.password, 12);
    await atomic(async (q) => {
      const result = await q('UPDATE accounts.users SET password_hash=$1 WHERE id=$2 AND password_hash=$3', [
        hash,
        req.user.id,
        u.password_hash,
      ]);
      check(result.rowCount, 'Повторите вход.', 409);
      await q('DELETE FROM accounts.user_sessions WHERE user_id=$1 AND id<>$2', [req.user.id, req.session.sid]);
      await log(q, req.user.id, 'Смена пароля', 'account.html');
    });
    res.json({ ok: true });
  });
  app.get('/api/actions', requireAuth, async (req, res) => {
    res.json(
      await sql(
        'SELECT action,page,created_at FROM accounts.user_actions WHERE user_id=$1 ORDER BY id DESC LIMIT 100',
        [req.user.id],
      ),
    );
  });
}
