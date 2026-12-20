import { z } from 'zod';
import { sql, atomic, lock, images, saveProduct } from './db.js';

import { requireAuth, parse, idOf, check, log } from './auth.js';

const product = z.object({
  name: z.string().trim().min(2).max(120),
  description: z.string().trim().min(10).max(1500),
  category_id: z.number().int().positive(),
  price: z.number().int().min(1).max(1000000),
  image: z.enum(images),
  duration: z.string().trim().min(2).max(120),
  available: z.boolean(),
  stock: z.number().int().min(0).max(2147483647),
  original_stock: z.number().int().nonnegative().optional(),
});
const selectProducts = `SELECT p.*,c.name AS category,
 (SELECT property_value FROM catalog.product_properties WHERE product_id=p.id AND property_name='Срок' LIMIT 1) AS duration
 FROM catalog.products p JOIN catalog.categories c ON p.category_id=c.id`;

async function remember(req, key, value) {
  if (!req.session) return;
  const list = [value, ...req.session[key].filter((old) => old !== value)].slice(0, 5);
  const statement =
    key === 'viewed'
      ? 'UPDATE accounts.user_sessions SET viewed=$1 WHERE id=$2'
      : 'UPDATE accounts.user_sessions SET searches=$1 WHERE id=$2';
  await sql(statement, [JSON.stringify(list), req.session.sid]);
}

export function routes(app) {
  app.get('/api/products', async (req, res) => {
    res.json(await sql(selectProducts + ' WHERE p.available=1 ORDER BY p.id'));
  });
  app.get('/api/search', async (req, res) => {
    const query = parse(z.string().trim().min(1).max(100), req.query.q);
    // Явное преобразование кириллицы сохраняет поиск без учёта регистра даже в локали C.
    const found = await sql(
      selectProducts +
        ` WHERE p.available=1 AND
      strpos(lower(translate(p.name || ' ' || p.description,
      'АБВГДЕЁЖЗИЙКЛМНОПРСТУФХЦЧШЩЪЫЬЭЮЯ','абвгдеёжзийклмнопрстуфхцчшщъыьэюя')), $1)>0 ORDER BY p.id`,
      [query.toLowerCase()],
    );
    await remember(req, 'searches', query);
    res.json(found);
  });
  app.get('/api/products/:id', async (req, res) => {
    const id = idOf(req.params.id);
    const [item] = await sql(selectProducts + ' WHERE p.available=1 AND p.id=$1', [id]);
    check(item, 'Услуга недоступна.', 404);
    await remember(req, 'viewed', item.name);
    res.json(item);
  });
  app.get('/api/admin/products', async (req, res) => {
    const products = await sql(selectProducts + ' ORDER BY p.id DESC');
    res.json({ products, images, categories: await sql('SELECT * FROM catalog.categories ORDER BY id') });
  });
  async function edit(req, res) {
    const data = parse(product, req.body);
    const id = req.params.id ? idOf(req.params.id) : null;
    const saved = await atomic(async (q) => {
      check(
        (await q('SELECT id FROM catalog.categories WHERE id=$1', [data.category_id])).length,
        'Категория не найдена.',
      );
      if (id) {
        const [current] = await q('SELECT stock FROM catalog.products WHERE id=$1 FOR UPDATE', [id]);
        check(current, 'Услуга не найдена.', 404);
        check(
          data.original_stock === undefined || data.original_stock === current.stock,
          'Остаток изменился. Обновите страницу перед сохранением.',
          409,
        );
      }
      const result = await saveProduct(q, data, id);
      if (!data.available) await q('DELETE FROM sales.cart_items WHERE product_id=$1', [result]);
      await log(q, req.user.id, (id ? 'Изменение' : 'Добавление') + ' услуги № ' + result, 'admin.html');
      return result;
    });
    res.status(id ? 200 : 201).json({ id: saved });
  }
  app.post('/api/admin/products', edit);
  app.put('/api/admin/products/:id', edit);
  app.delete('/api/admin/products/:id', async (req, res) => {
    const id = idOf(req.params.id);
    await atomic(async (q) => {
      const result = await q('DELETE FROM catalog.products WHERE id=$1', [id]);
      check(result.rowCount, 'Услуга не найдена.', 404);
      await log(q, req.user.id, 'Удаление услуги № ' + id, 'admin.html');
    });
    res.json({ ok: true });
  });
}

const cartQuery = `SELECT p.id AS product_id,p.name,p.price,p.image,p.stock,c.quantity
 FROM sales.cart_items c JOIN catalog.products p ON p.id=c.product_id
 WHERE c.user_id=$1 AND p.available=1 ORDER BY p.id`;
async function snapshot(q, userId) {
  const cart = await q(cartQuery, [userId]);
  const items = cart.map(({ product_id, quantity }) => ({ product_id, quantity }));
  await q('UPDATE accounts.user_sessions SET cart=$1 WHERE user_id=$2', [JSON.stringify(items), userId]);
  return cart;
}

function requireStock(product, quantity) {
  check(
    product.stock >= quantity,
    '«' + product.name + '» — доступно ' + product.stock + ' шт., в корзине ' + quantity + ' шт.',
    409,
  );
}

export function cartRoutes(app) {
  app.get('/api/cart', requireAuth, async (req, res) => res.json(await sql(cartQuery, [req.user.id])));
  app.put('/api/cart', requireAuth, async (req, res) => {
    const { items } = parse(
      z.object({
        items: z
          .array(
            z.object({
              product_id: z.number().int().positive(),
              quantity: z.number().int().min(1).max(99),
            }),
          )
          .max(100),
      }),
      req.body,
    );
    const userId = req.user.id;
    check(new Set(items.map((i) => i.product_id)).size === items.length, 'В корзине есть повторы.');
    const cart = await atomic(async (q) => {
      await q('SELECT id FROM accounts.users WHERE id=$1' + lock, [userId]);
      await q('DELETE FROM sales.cart_items WHERE user_id=$1', [userId]);
      for (const item of items.toSorted((a, b) => a.product_id - b.product_id)) {
        const [p] = await q('SELECT id,name,stock FROM catalog.products WHERE id=$1 AND available=1' + lock, [
          item.product_id,
        ]);
        check(p, 'Состав каталога изменился. Обновите страницу.', 409);
        requireStock(p, item.quantity);
        await q('INSERT INTO sales.cart_items(user_id,product_id,quantity) VALUES($1,$2,$3)', [
          userId,
          p.id,
          item.quantity,
        ]);
      }
      return snapshot(q, userId);
    });
    res.json(cart);
  });
  app.post('/api/orders', requireAuth, async (req, res) => {
    const userId = req.user.id;
    const result = await atomic(async (q) => {
      // Повторный клик не создаст второй заказ. Цены подставляет сервер.
      await q('SELECT id FROM accounts.users WHERE id=$1' + lock, [userId]);
      // Блокируем товары в порядке id. Конкурирующий заказ дождётся завершения
      // первой транзакции и проверит уже обновлённый остаток.
      const items = await q(cartQuery + ' FOR UPDATE OF p', [userId]);
      check(items.length, 'Корзина пуста.');
      for (const item of items) requireStock(item, item.quantity);
      // Не оформляем заказ из устаревшей вкладки, даже если итоговая сумма совпадает.
      if (req.body.items !== undefined) {
        const requested = parse(
          z
            .array(
              z.object({
                product_id: z.number().int().positive(),
                quantity: z.number().int().min(1).max(99),
              }),
            )
            .max(100),
          req.body.items,
        );
        const quantities = new Map(requested.map((i) => [i.product_id, i.quantity]));
        check(
          requested.length === items.length &&
            items.every((i) => quantities.get(i.product_id) === i.quantity),
          'Состав корзины изменился. Проверьте заказ ещё раз.',
          409,
        );
      }
      const total = items.reduce((sum, p) => sum + p.price * p.quantity, 0);
      check(req.body.total === total, 'Сумма изменилась. Проверьте корзину ещё раз.', 409);
      const [{ id: insertId }] = await q(
        'INSERT INTO sales.orders(user_id,total) VALUES($1,$2) RETURNING id',
        [userId, total],
      );
      for (const p of items) {
        // Списание и создание заказа выполняются в одной транзакции.
        const updated = await q('UPDATE catalog.products SET stock=stock-$1 WHERE id=$2 AND stock>=$1', [
          p.quantity,
          p.product_id,
        ]);
        check(updated.rowCount === 1, 'Недостаточно товара. Обновите корзину.', 409);
        await q(
          'INSERT INTO sales.order_items(order_id,product_id,name,price,quantity) VALUES($1,$2,$3,$4,$5)',
          [insertId, p.product_id, p.name, p.price, p.quantity],
        );
      }
      await q('DELETE FROM sales.cart_items WHERE user_id=$1', [userId]);
      await snapshot(q, userId);
      await log(q, userId, 'Оформление заказа № ' + insertId, 'cart.html');
      return { id: insertId, total };
    });
    res.status(201).json(result);
  });
  app.get('/api/orders', requireAuth, async (req, res) => {
    const rows = await sql(
      `SELECT o.id,o.created_at,o.total,i.name,i.quantity,i.price FROM sales.orders o
      JOIN sales.order_items i ON i.order_id=o.id WHERE o.user_id=$1 ORDER BY o.id DESC,i.id`,
      [req.user.id],
    );
    res.json(rows);
  });
}
