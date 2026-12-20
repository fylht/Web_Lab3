import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { config } from './config.js';
import { localDatabase } from './local.js';

let pool, testSchemas;
const schemas = ['accounts', 'catalog', 'sales', 'content'];

// В тестах те же запросы работают с отдельными временными схемами.
// Заменяются только квалификаторы таблиц из исходного SQL, не параметры пользователя.
function testSql(text) {
  if (!testSchemas) return text;
  return text.replace(/\b(accounts|catalog|sales|content)\./g,
    (_, name) => testSchemas[name] + '.');
}
export const lock = ' FOR UPDATE';

// Для выборок и RETURNING возвращаем строки, для остальных запросов — результат с rowCount.
function queryOn(client) {
  return async (text, params = []) => {
    const result = await client.query(testSql(text), params);
    return result.fields?.length ? result.rows : result;
  };
}
export const sql = (text, params) => queryOn(pool)(text, params);

export async function atomic(action) {
  const connection = await pool.connect();
  try {
    await connection.query('BEGIN');
    const result = await action(queryOn(connection));
    await connection.query('COMMIT');
    return result;
  } catch (error) {
    await connection.query('ROLLBACK');
    throw error;
  } finally {
    connection.release();
  }
}
export async function close() {
  if (!pool) return;
  try {
    // Имена создаются сервером, из запроса пользователя они не поступают.
    if (testSchemas) {
      for (const name of Object.values(testSchemas)) {
        await pool.query('DROP SCHEMA IF EXISTS "' + name + '" CASCADE');
      }
    }
  } finally {
    await pool.end();
    pool = null;
    testSchemas = null;
  }
}
export async function connect({ test = false } = {}) {
  await localDatabase();
  const prefix = 'test_' + randomUUID().replaceAll('-', '') + '_';
  testSchemas = test ? Object.fromEntries(schemas.map(name => [name, prefix + name])) : null;
  pool = new pg.Pool({
    ...config.postgres,
    max: 10,
    connectionTimeoutMillis: 6000,
  });
  await sql('SELECT 1');
  const migration = readFileSync(new URL('../sql/migrate-schemas.sql', import.meta.url), 'utf8');
  const schema = readFileSync(new URL('../sql/schema.sql', import.meta.url), 'utf8');
  await atomic(async (q) => {
    if (test) {
      for (const name of Object.values(testSchemas)) {
        await q('CREATE SCHEMA "' + name + '"');
      }
    } else {
      await q(migration);
    }
    await q(schema);
    await q('DELETE FROM accounts.user_sessions WHERE expires_at <= $1', [Date.now()]);
    // При повторном запуске не восстанавливаем израсходованные остатки.
    if ((await q('SELECT id FROM catalog.manufacturers LIMIT 1')).length) return;
    await q("INSERT INTO catalog.manufacturers(name) VALUES ('Nexcent')");
    await q(
      "INSERT INTO catalog.categories(name,alias) VALUES ('Дизайн','design'),('Продвижение','promotion'),('Обучение','education')",
    );
    for (const product of initial) await saveProduct(q, product);
  });
}

export const images = [
  'marketing/first.png',
  'marketing/second.png',
  'marketing/third.png',
  'illustration-1.svg',
  'illustration-2.svg',
  'pana.svg',
];
const initial = [
  [
    1,
    'Оформление блога',
    4900,
    'Подберём палитру и шрифты, подготовим обложку и шаблоны для трёх рубрик.',
    '5 дней',
  ],
  [
    2,
    'Аудит сайта',
    2900,
    'Проверим навигацию и поиск, разберём мобильную версию и пришлём список правок с примерами.',
    '2 дня',
  ],
  [
    3,
    'Курс по созданию сайта',
    7900,
    'За шесть занятий вы соберёте свой первый сайт, от структуры главной страницы до публикации.',
    '3 недели',
  ],
  [
    1,
    'Страница для курса',
    12500,
    'Спроектируем страницу с программой занятий, карточками преподавателей и формой записи.',
    '10 дней',
  ],
  [
    2,
    'Контент-план',
    3500,
    'Изучим аудиторию и составим календарь публикаций на месяц с темами и форматами материалов.',
    '4 дня',
  ],
  [
    3,
    'Консультация редактора',
    1800,
    'Обсудим ваш проект по видеосвязи, разберём статью и ответим на вопросы о работе с текстом.',
    '1 час',
  ],
].map(([category_id, name, price, description, duration], i) => ({
  category_id,
  name,
  price,
  description,
  duration,
  image: images[i],
  stock: [5, 3, 10, 2, 0, 1][i],
  available: true,
}));

export async function saveProduct(q, product, id) {
  const { category_id, name, price, image, description, duration, available } = product;
  const fields = [
    category_id,
    name,
    price,
    image,
    description,
    description.slice(0, 200),
    Number(available),
    product.stock,
    name,
    description.slice(0, 220),
    name + ' — Nexcent',
  ];
  if (id) {
    await q(
      'UPDATE catalog.products SET category_id=$1,name=$2,price=$3,image=$4,description=$5,short_description=$6,available=$7,stock=$8,meta_keywords=$9,meta_description=$10,meta_title=$11 WHERE id=$12',
      [...fields, id],
    );
    await q('DELETE FROM catalog.product_properties WHERE product_id=$1', [id]);
    await q('DELETE FROM catalog.product_images WHERE product_id=$1', [id]);
  } else {
    const alias = 'service-' + crypto.randomUUID();
    id = (
      await q(
        'INSERT INTO catalog.products(category_id,name,price,image,description,short_description,available,stock,meta_keywords,meta_description,meta_title,manufacturer_id,alias) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,1,$12) RETURNING id',
        [...fields, alias],
      )
    )[0].id;
  }
  await q(
    "INSERT INTO catalog.product_properties(product_id,property_name,property_value) VALUES($1,'Срок',$2)",
    [id, duration],
  );
  await q('INSERT INTO catalog.product_images(product_id,image,title) VALUES($1,$2,$3)', [id, image, name]);
  return id;
}
