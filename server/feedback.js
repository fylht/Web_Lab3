import { z } from 'zod';
import { sql, atomic } from './db.js';
import { parse, requireAuth, idOf, log, check, email } from './auth.js';

// Ссылки на карточку не обязательны для прежних общих отзывов.
const targetFields = {
  product_id: z.number().int().positive().max(2147483647).optional(),
  recipe_id: z
    .string()
    .regex(/^[a-z0-9-]{1,60}$/)
    .optional(),
};
const schema = z
  .object({
    ...targetFields,
    subject: z.string().trim().min(2).max(100).optional(),
    message: z.string().trim().min(10).max(2000),
    kind: z.enum(['review', 'private']),
    rating: z.number().int().min(1).max(5).optional(),
  })
  .strict()
  .refine((data) => {
    const targets = Number(!!data.product_id) + Number(!!data.recipe_id);
    if (data.kind === 'private') return !targets && !data.rating && !!data.subject;
    return !!data.rating && (targets === 1 || (!targets && !!data.subject));
  });

const publicJoin = ` FROM content.feedback f JOIN accounts.users u ON u.id=f.user_id
  LEFT JOIN catalog.products p ON p.id=f.product_id LEFT JOIN content.recipes r ON r.id=f.recipe_id
  WHERE f.kind='review' AND f.hidden=0 AND (f.product_id IS NULL OR p.available=1)`;

export function routes(app) {
  app.post('/api/subscribe', async (req, res) => {
    const address = parse(email, req.body.email);
    await sql('INSERT INTO accounts.subscriptions(email) VALUES($1)', [address]);
    res.status(201).json({ ok: true });
  });
  app.post('/api/feedback', requireAuth, async (req, res) => {
    const data = parse(schema, req.body);
    const { kind, message, rating, product_id, recipe_id } = data;
    const review = kind === 'review';
    const id = await atomic(async (q) => {
      let subject = data.subject;
      let page = review ? 'reviews.html' : 'contacts.html';
      // Название берём из базы. Переименование карточки не изменяет её идентификатор.
      if (product_id || recipe_id) {
        const [card] = product_id
          ? await q('SELECT name FROM catalog.products WHERE id=$1 AND available=1 FOR SHARE', [product_id])
          : await q('SELECT name FROM content.recipes WHERE id=$1 FOR SHARE', [recipe_id]);
        check(card, 'Карточка недоступна.', 404);
        subject = card.name.slice(0, 100);
        page = product_id ? 'shop.html?product_id=' + product_id : 'recipes.html?recipe_id=' + recipe_id;
      }
      const [row] = await q(
        `INSERT INTO content.feedback(user_id,kind,subject,message,rating,product_id,recipe_id)
        VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
        [req.user.id, kind, subject, message, rating ?? null, product_id ?? null, recipe_id ?? null],
      );
      await log(q, req.user.id, review ? 'Публикация комментария' : 'Обращение в поддержку', page);
      return row.id;
    });
    res.status(201).json({ id });
  });

  // Один запрос для счётчиков всех карточек, без выгрузки самих текстов.
  app.get('/api/feedback/summary', async (req, res) => {
    res.json(
      await sql(`SELECT f.product_id,f.recipe_id,count(*)::int AS count,
      round(avg(f.rating),1)::float AS average ${publicJoin}
      AND (f.product_id IS NOT NULL OR f.recipe_id IS NOT NULL)
      GROUP BY f.product_id,f.recipe_id`),
    );
  });
  app.get('/api/feedback', async (req, res) => {
    const query = parse(
      z
        .object({
          product_id: z
            .string()
            .regex(/^[1-9]\d{0,9}$/)
            .optional(),
          recipe_id: targetFields.recipe_id,
        })
        .strict()
        .refine((d) => !(d.product_id && d.recipe_id)),
      req.query,
    );
    const filter = query.product_id
      ? ' AND f.product_id=$1'
      : query.recipe_id
        ? ' AND f.recipe_id=$1'
        : '';
    const values = query.product_id
      ? [idOf(query.product_id)]
      : query.recipe_id
        ? [query.recipe_id]
        : [];
    res.json(
      await sql(
        `SELECT f.id,u.name,f.subject,f.message,f.rating,f.created_at,f.reply,
      f.product_id,f.recipe_id,coalesce(p.name,r.name) AS card_name
      ${publicJoin} ${filter} ORDER BY f.id DESC`,
        values,
      ),
    );
  });
  app.get('/api/my-feedback', requireAuth, async (req, res) => {
    res.json(
      await sql(
        `SELECT f.*,coalesce(p.name,r.name) AS card_name,p.available
      FROM content.feedback f LEFT JOIN catalog.products p ON f.product_id=p.id LEFT JOIN content.recipes r ON f.recipe_id=r.id
      WHERE f.user_id=$1 ORDER BY f.id DESC`,
        [req.user.id],
      ),
    );
  });
  app.get('/api/admin/feedback', async (req, res) => {
    res.json(
      await sql(`SELECT f.*,u.name,u.email,coalesce(p.name,r.name) AS card_name
      FROM content.feedback f JOIN accounts.users u ON u.id=f.user_id LEFT JOIN catalog.products p ON f.product_id=p.id
      LEFT JOIN content.recipes r ON f.recipe_id=r.id ORDER BY f.id DESC`),
    );
  });
  app.put('/api/admin/feedback/:id', async (req, res) => {
    const { status, hidden, reply } = parse(
      z.object({
        status: z.enum(['new', 'in_progress', 'resolved']),
        hidden: z.boolean(),
        reply: z.string().trim().max(1500),
      }),
      req.body,
    );
    const result = await sql('UPDATE content.feedback SET status=$1,hidden=$2,reply=$3 WHERE id=$4', [
      status,
      Number(hidden),
      reply || null,
      idOf(req.params.id),
    ]);
    check(result.rowCount, 'Запись не найдена.', 404);
    res.json({ ok: true });
  });
  app.get('/api/admin/users', async (req, res) => {
    res.json(
      await sql('SELECT id,name,email,role,blocked,created_at,last_login FROM accounts.users ORDER BY id DESC'),
    );
  });
  app.put('/api/admin/users/:id', async (req, res) => {
    const { role, blocked } = parse(
      z.object({ role: z.enum(['user', 'admin']), blocked: z.boolean() }),
      req.body,
    );
    const id = idOf(req.params.id);
    check(id !== req.user.id, 'Нельзя изменить собственные права.');
    await atomic(async (q) => {
      const result = await q('UPDATE accounts.users SET role=$1,blocked=$2 WHERE id=$3', [
        role,
        Number(blocked),
        id,
      ]);
      check(result.rowCount, 'Пользователь не найден.', 404);
      await q('DELETE FROM accounts.user_sessions WHERE user_id=$1', [id]);
      await log(q, req.user.id, 'Изменение прав пользователя № ' + id, 'admin.html');
    });
    res.json({ ok: true });
  });
}
