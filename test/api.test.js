import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';

const { connect, sql, close } = await import('../server/db.js');
const { app } = await import('../server/app.js');

test('Сценарии лабораторной работы', async (t) => {
  t.after(async () => await close());
  await connect({ test: true });
  await t.test('Таблицы размещены в четырёх изолированных схемах', async () => {
    const rows = await sql(`SELECT n.nspname, c.relname
      FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
      WHERE c.oid IN ('accounts.users'::regclass, 'catalog.products'::regclass,
        'sales.orders'::regclass, 'content.feedback'::regclass)`);
    assert.equal(rows.length, 4);
    const expected = { users: 'accounts', products: 'catalog', orders: 'sales', feedback: 'content' };
    for (const row of rows) {
      assert.match(row.nspname, new RegExp('^test_[0-9a-f]{32}_' + expected[row.relname] + '$'));
    }
  });
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const base = 'http://127.0.0.1:' + server.address().port + '/api/';
  function client() {
    let cookie = '';
    return async (path, method = 'GET', body = {}, status = 200) => {
      const r = await fetch(base + path, {
        method,
        headers: { cookie, 'Content-Type': 'application/json' },
        body: method === 'GET' ? undefined : JSON.stringify(body),
      });
      const data = await r.json();
      assert.ok([status].flat().includes(r.status), path + ' ' + JSON.stringify(data).slice(0, 200));
      if (r.headers.has('set-cookie')) {
        assert.notEqual(path, 'register');
        cookie = r.headers.get('set-cookie').split(';')[0];
      }
      return data;
    };
  }
  const guest = client(),
    user = client(),
    admin = client();
  const stamp = Date.now();
  const email = 'student' + stamp + '@example.org';
  const reg = {
    name: 'Студент',
    email,
    password: 'test-password',
    confirm_password: 'test-password',
    consent: true,
  };
  let uid, reviewId, messageId, serviceId;
  await t.test('Регистрация без авторизации, валидация и хеш', async () => {
    for (const bad of [
      { email: 'test' },
      { password: '123' },
      { confirm_password: '123456789' },
      { consent: false },
    ])
      await user('register', 'POST', { ...reg, ...bad }, 400);
    await user('register', 'POST', { ...reg, role: 'admin' }, 201);
    await user('profile', 'GET', {}, 401);
    await user('register', 'POST', reg, 409);
    const [row] = await sql('SELECT * FROM accounts.users WHERE email=$1', [email]);
    uid = row.id;
    assert.equal(row.last_login, null);
    assert.equal(row.role, 'user');
    assert.match(row.password_hash, /^\$2[aby]\$/);
    assert.equal((await sql('SELECT id FROM accounts.user_sessions WHERE user_id=$1', [uid])).length, 0);
  });
  await t.test('Вход и проверка прав', async () => {
    await user('login', 'POST', { ...reg, password: 'bad-guess' }, 401);
    await user('login', 'POST', reg);
    assert.ok((await user('profile')).last_login);
    await user('admin/users', 'GET', {}, 403);
    await guest('admin/products', 'GET', {}, 401);
    const manager = { ...reg, email: 'manager' + stamp + '@example.org' };
    await admin('register', 'POST', manager, 201);
    await sql("UPDATE accounts.users SET role='admin' WHERE email=$1", [manager.email]);
    await admin('login', 'POST', manager);
  });
  await t.test('Публикация, приватная переписка, ответы и модерация', async () => {
    const review = {
      subject: 'Оценка',
      message: 'Спасибо за полезный материал ' + stamp,
      kind: 'review',
      rating: 5,
    };
    await guest('feedback', 'POST', review, 401);
    await user('feedback', 'POST', { ...review, rating: 6 }, 400);
    await user('feedback', 'POST', { ...review, message: 'нет' }, 400);
    reviewId = (await user('feedback', 'POST', review, 201)).id;
    messageId = (
      await user(
        'feedback',
        'POST',
        { subject: 'Помощь', message: 'Только администратору ' + stamp, kind: 'private' },
        201,
      )
    ).id;
    const feed = await guest('feedback');
    assert.ok(feed.some((f) => f.id === reviewId));
    assert.ok(!feed.some((f) => f.id === messageId || f.email));
    assert.equal((await admin('my-feedback')).length, 0);
    const answer = { reply: 'Спасибо за вопрос!', status: 'resolved', hidden: false };
    await admin('admin/feedback/' + messageId, 'PUT', answer);
    await admin('admin/feedback/' + reviewId, 'PUT', { ...answer, hidden: true });
    assert.ok(!(await guest('feedback')).some((f) => f.id === reviewId || f.id === messageId));
    assert.equal((await user('my-feedback')).find((f) => f.id === messageId).reply, answer.reply);
  });
  await t.test('Изоляция комментариев карточек, общая лента и модерация', async () => {
    const review = { kind: 'review', message: 'Хороший вариант для завтрака', rating: 5 };
    const recipe = { ...review, recipe_id: 'breakfast' };
    const product = { ...review, product_id: 1, message: 'Удобный формат консультации', rating: 4 };
    await guest('feedback', 'POST', recipe, 401);
    await user('feedback', 'POST', { ...recipe, product_id: 2 }, 400);
    await user('feedback', 'POST', { ...recipe, recipe_id: 'missing' }, 404);
    await user('feedback', 'POST', { ...review, product_id: 99999 }, 404);
    await user(
      'feedback',
      'POST',
      { kind: 'private', subject: 'Приватно', message: review.message, product_id: 1 },
      400,
    );
    await guest('feedback?recipe_id=breakfast&product_id=1', 'GET', {}, 400);
    const first = await user('feedback', 'POST', recipe, 201);
    const second = await admin('feedback', 'POST', product, 201);
    const recipeRows = await guest('feedback?recipe_id=breakfast');
    assert.equal(recipeRows.length, 1);
    assert.equal(recipeRows[0].id, first.id);
    assert.equal(recipeRows[0].card_name, 'Овсянка с яблоком');
    assert.deepEqual(await guest('feedback?recipe_id=lunch'), []);
    assert.deepEqual(await guest('feedback?product_id=2'), []);
    assert.deepEqual(
      (await guest('feedback?product_id=1')).map((r) => r.id),
      [second.id],
    );
    assert.deepEqual((await guest('feedback/summary')).map((r) => r.average).sort(), [4, 5]);
    assert.ok((await guest('feedback')).some((r) => r.id === first.id));
    assert.ok((await user('my-feedback')).some((r) => r.id === first.id));
    const reply = { status: 'resolved', reply: 'Спасибо за отзыв!', hidden: false };
    await admin('admin/feedback/' + first.id, 'PUT', reply);
    assert.equal((await guest('feedback?recipe_id=breakfast'))[0].reply, reply.reply);
    await admin('admin/feedback/' + first.id, 'PUT', { ...reply, hidden: true });
    assert.deepEqual(await guest('feedback?recipe_id=breakfast'), []);
    assert.equal((await guest('feedback/summary')).length, 1);
    assert.ok(!(await guest('feedback')).some((r) => r.id === first.id));
    assert.ok((await user('my-feedback')).some((r) => r.id === first.id && r.hidden === 1));
  });
  await t.test('Управление каталогом, поиск на русском и история сеанса', async () => {
    const p = {
      name: 'Тест ' + stamp,
      description: 'Проверяем КИРИЛЛИЦУ ' + stamp,
      category_id: 1,
      duration: '3 дня',
      image: 'pana.svg',
      price: 100,
      stock: 3,
      available: true,
    };
    serviceId = (await admin('admin/products', 'POST', p, 201)).id;
    await admin('admin/products/' + serviceId, 'PUT', { ...p, price: 200 });
    await user('search?q=%20', 'GET', {}, 400);
    assert.ok((await user('search?q=кириллицу')).some((p) => p.id === serviceId));
    assert.equal((await user('products/' + serviceId)).price, 200);
    const profile = await user('profile');
    assert.equal(profile.searches[0], 'кириллицу');
    assert.equal(profile.viewed[0], p.name);
  });
  await t.test('Корзина между сеансами, проверка цен и история заказа', async () => {
    const items = [{ product_id: serviceId, quantity: 2 }];
    await user('cart', 'PUT', { items });
    assert.equal((await admin('cart')).length, 0);
    await user('logout', 'POST');
    await user('profile', 'GET', {}, 401);
    await user('login', 'POST', reg);
    assert.equal((await user('cart'))[0].quantity, 2);
    assert.deepEqual((await user('profile')).viewed, []);
    await user('orders', 'POST', { total: 1 }, 409);
    await user('orders', 'POST', { total: 400, items: [{ product_id: serviceId, quantity: 1 }] }, 409);
    await user('orders', 'POST', { total: 400 }, 201);
    await user('orders', 'POST', { total: 400 }, 400);
    await admin('admin/products/' + serviceId, 'DELETE');
    assert.equal(Number((await user('orders'))[0].total), 400);
    assert.equal((await user('cart')).length, 0);
  });
  await t.test(
    'Отрицательные и дробные остатки запрещены. Товар без остатка нельзя купить',
    async () => {
      const sample = (await admin('admin/products')).products.find((p) => p.id === 1);
      const product = { ...sample, available: true };
      for (const stock of [-1, 0.5]) await admin('admin/products/1', 'PUT', { ...product, stock }, 400);
      await assert.rejects(sql('UPDATE catalog.products SET stock=-1 WHERE id=1'), { code: '23514' });
      await user('cart', 'PUT', { items: [{ product_id: 5, quantity: 1 }] }, 409);
      await user('cart', 'PUT', { items: [{ product_id: 1, quantity: 6 }] }, 409);
      assert.deepEqual(await user('cart'), []);
      assert.equal((await guest('products/1')).stock, 5);
    },
  );
  await t.test('Изменение запаса после добавления. Частичный заказ не оформляется', async () => {
    const items = [
      { product_id: 1, quantity: 2 },
      { product_id: 2, quantity: 2 },
    ];
    await user('cart', 'PUT', { items });
    const p = (await admin('admin/products')).products.find((p) => p.id === 2);
    await admin('admin/products/2', 'PUT', { ...p, available: true, stock: 1, original_stock: 3 });
    await admin('admin/products/2', 'PUT', { ...p, available: true, stock: 4, original_stock: 3 }, 409);
    const previous = await user('orders');
    const error = await user('orders', 'POST', { total: 15600 }, 409);
    assert.match(error.error, /доступно 1/);
    assert.equal((await user('products/1')).stock, 5);
    assert.equal((await user('products/2')).stock, 1);
    assert.deepEqual(await user('orders'), previous);
    assert.equal((await user('cart')).length, 2);
    await user('cart', 'PUT', { items: [items[0], { product_id: 2, quantity: 1 }] });
    await user('orders', 'POST', { total: 12700 }, 201);
    assert.equal((await user('products/1')).stock, 3);
    assert.equal((await user('products/2')).stock, 0);
  });
  await t.test('Два пользователя одновременно покупают последнюю единицу', async () => {
    const items = [{ product_id: 6, quantity: 1 }];
    await Promise.all([user('cart', 'PUT', { items }), admin('cart', 'PUT', { items })]);
    assert.equal((await guest('products/6')).stock, 1);
    const results = await Promise.all(
      [user, admin].map((client) => client('orders', 'POST', { total: 1800 }, [201, 409])),
    );
    assert.equal(results.filter((r) => r.id).length, 1);
    assert.equal(results.filter((r) => r.error).length, 1);
    assert.equal((await guest('products/6')).stock, 0);
    const rows = await sql('SELECT quantity FROM sales.order_items WHERE product_id=6');
    assert.deepEqual(rows, [{ quantity: 1 }]);
    const loser = results[0].error ? user : admin;
    assert.equal((await loser('cart'))[0].quantity, 1);
    await loser('orders', 'POST', { total: 1800 }, 409);
    await loser('cart', 'PUT', { items: [] });
    const p = (await admin('admin/products')).products.find((p) => p.id === 6);
    await admin('admin/products/6', 'PUT', { ...p, available: true, stock: 2 });
    assert.equal((await guest('products/6')).stock, 2);
  });
  await t.test('Профиль, смена пароля, действия и блокировка', async () => {
    await user('profile', 'PUT', { name: 'Иван', email });
    const data = {
      old_password: reg.password,
      password: 'new-password',
      confirm_password: 'new-password',
    };
    await user('password', 'PUT', { ...data, old_password: 'bad-password' }, 400);
    await user('password', 'PUT', data);
    assert.ok((await user('actions')).length >= 7);
    await user('logout', 'POST');
    await user('login', 'POST', reg, 401);
    await user('login', 'POST', { email, password: data.password });
    await admin('admin/users/' + uid, 'PUT', { role: 'user', blocked: true });
    await user('profile', 'GET', {}, 401);
    await user('login', 'POST', { email, password: data.password }, 403);
  });
});
