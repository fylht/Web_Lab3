import express from 'express';
import helmet from 'helmet';
import { identify, requireAuth, admin, routes as auth } from './auth.js';
import { routes as feedback } from './feedback.js';
import { routes as catalog, cartRoutes } from './catalog.js';

export const app = express();
app.use(
  helmet({
    contentSecurityPolicy: { directives: { upgradeInsecureRequests: null } },
    strictTransportSecurity: false,
  }),
);
app.use(express.json({ limit: '64kb' }));
app.use(
  '/api',
  (req, res, next) => {
    res.set('Cache-Control', 'no-store');
    if (
      !['GET', 'HEAD'].includes(req.method) &&
      (!req.is('application/json') || req.get('sec-fetch-site') === 'cross-site')
    ) {
      return res.status(403).json({ error: 'Недопустимый формат запроса.' });
    }
    next();
  },
  identify,
);
app.use('/api/admin', requireAuth, admin);
auth(app);
feedback(app);
catalog(app);
cartRoutes(app);
app.use('/api', (req, res) => res.status(404).json({ error: 'Адрес не найден.' }));
app.get(['/account.html', '/admin.html'], identify, (req, res, next) => {
  res.set('Cache-Control', 'no-store');
  if (!req.user) return res.redirect('/login.html');
  if (req.path === '/admin.html' && req.user.role !== 'admin') return res.redirect('/account.html');
  next();
});
app.use(express.static('public'));
app.use((req, res) => res.status(404).send('Страница не найдена. <a href="/">На главную</a>'));
app.use((err, req, res, next) => {
  if (err.code === '23505') {
    return res.status(409).json({ error: 'Этот адрес уже используется.' });
  }
  if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'Некорректный запрос.' });
  if (err.status && err.status < 500) return res.status(err.status).json({ error: err.message });
  console.error('Ошибка запроса', err.code || err.message);
  res.status(500).json({ error: 'Не удалось выполнить операцию. Проверьте подключение к базе данных.' });
});
