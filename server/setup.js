import { connect, sql, close } from './db.js';
try {
  await connect();
  if (process.argv[2] === 'admin') {
    const email = (process.argv[3] || '').trim().toLowerCase();
    const [user] = await sql('SELECT id FROM accounts.users WHERE email=$1', [email]);
    if (!user)
      throw Error(
        'Сначала зарегистрируйте этот адрес на сайте. Пример команды: npm run admin -- name@example.ru',
      );
    await sql("UPDATE accounts.users SET role='admin',blocked=0 WHERE id=$1", [user.id]);
    console.log('Права администратора выданы. Обновите страницу.');
  } else console.log('База готова.');
} catch (error) {
  console.error([error.code, error.message].filter(Boolean).join(': '));
  process.exitCode = 1;
} finally {
  await close();
}
