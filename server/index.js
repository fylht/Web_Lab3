import { config } from './config.js';
import { connect, close } from './db.js';
import { app } from './app.js';

try {
  await connect();
  const server = app.listen(config.port, config.host, () => {
    console.log(
      'База подключена (' + config.engine + '). Сайт открыт на http://127.0.0.1:' + config.port,
    );
  });
  server.on('error', async (error) => {
    console.error('Не удалось запустить сайт. Проверьте порт.', error.code);
    await close();
    process.exitCode = 1;
  });
} catch (error) {
  console.error(
    'Ошибка подключения или настройки БД. Проверьте .env и доступность сервера.',
    [error.code, error.message].filter(Boolean).join(': '),
  );
  await close();
  process.exitCode = 1;
}
