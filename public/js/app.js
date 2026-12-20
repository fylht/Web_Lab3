import {
  $,
  page,
  params,
  content,
  api,
  esc,
  date,
  bind,
  notice,
  nameField,
  emailField,
  passwordField,
  field,
  submit,
  tabs,
  comment,
  empty,
  money,
} from './ui.js';
import { initCart, showCart, shop } from './shop.js';
import { admin } from './admin.js';

import { initThreads, openLinkedThread, threadLink } from './comments.js';
const links = {
  index: 'Главная',
  recipes: 'Рецепты',
  shop: 'Услуги',
  about: 'О блоге',
  reviews: 'Комментарии',
  contacts: 'Обратная связь',
};
function layout(user) {
  const logo = `<a class="brand-logo" href="index.html"><img src="images/logo-icon.svg" alt="" width="34"><span class="brand-logo_text">Nexcent</span></a>`;
  $('header').innerHTML = `<div class="page-container header-content">${logo}
    <nav class="header-menu" aria-label="Основное меню"><ul class="header-menu_list">${Object.entries(
      links,
    )
      .map(
        ([id, name]) =>
          `<li><a class="header-menu_link" ${id === page ? 'aria-current="page"' : ''} href="${id}.html">${name}</a></li>`,
      )
      .join('')}</ul></nav>
    <div class="header-auth">${
      user
        ? `<a class="page-button header-auth_signup" href="account.html">Кабинет</a><button type="button" class="header-auth_login" id="logout">Выйти</button>`
        : '<a class="header-auth_login" href="login.html">Войти</a><a class="page-button header-auth_signup" href="signup.html">Регистрация</a>'
    }</div></div>`;
  if (user)
    $('#logout').onclick = async () => {
      await api('logout', 'POST');
      location.replace('index.html');
    };
  $('footer').innerHTML = `<div class="page-container footer-content">
    <div class="footer-brand">${logo}<p>© 2026 Nexcent<br>Все права защищены</p></div>
    <nav class="foot"><h2>Проект</h2><a href="about.html">О блоге</a><a href="recipes.html">Рецепты</a><a href="shop.html">Каталог услуг</a></nav>
    <nav class="foot"><h2>Помощь</h2><a href="contacts.html">Обратная связь</a><a href="reviews.html">Комментарии</a>
    <a href="privacy.txt" target="_blank" rel="noopener">Политика конфиденциальности</a><a href="privacy.txt" download="Политика.txt">Скачать документ ↓</a></nav>
    <div><h2>Новые рецепты</h2><form class="subscribe"><input type="email" name="email" required maxlength="180" aria-label="Почта для подписки" placeholder="Ваша почта"><button type="submit" aria-label="Подписаться"><img src="images/send.svg" width="21" alt=""></button></form></div>
    </div>`;
  bind($('.subscribe'), async (data, form) => {
    await api('subscribe', 'POST', data);
    form.reset();
    notice('Почта добавлена в список подписчиков.');
  });
}

function slider(user) {
  const slides = [
    [
      'Наш опыт',
      'за восемь лет',
      'Где развивать свой проект — на сайте или в социальных сетях?',
      'illustration-1.svg',
      user ? 'Личный кабинет' : 'Зарегистрироваться',
      user ? 'account' : 'signup',
    ],
    [
      'Ваше сообщество',
      'в одном месте',
      'Оформим блог, проверим сайт и поможем с планом публикаций.',
      'illustration-2.svg',
      'Посмотреть услуги',
      'shop',
    ],
    [
      'Домашняя кухня',
      'в нашем блоге',
      'Три простых рецепта для завтрака, обеда и десерта.',
      'pana.svg',
      'Выбрать рецепт',
      'recipes',
    ],
  ];
  const dots = [...document.querySelectorAll('.hero-pagination_dot')];
  let current = 0;
  function show(index) {
    current = (index + slides.length) % slides.length;
    const [title, accent, desc, image, link, url] = slides[current];
    $('.hero-content_title').innerHTML = `${title} <span class="hero-content_accent">${accent}</span>`;
    $('.hero-content_description').textContent = desc;
    $('.hero-content_image').src = 'images/' + image;
    $('.hero-content_image').alt = title + ' ' + accent;
    $('.hero-section a').textContent = link;
    $('.hero-section a').href = url + '.html';
    dots.forEach((dot, i) => {
      dot.classList.toggle('hero-pagination_dot_active', i === current);
      dot.setAttribute('aria-pressed', String(i === current));
    });
  }
  dots.forEach((dot, i) => (dot.onclick = () => show(i)));
  for (const step of [-1, 1]) {
    const b = document.createElement('button');
    b.className = 'arrow';
    b.setAttribute('aria-label', step === 1 ? 'Следующий слайд' : 'Предыдущий слайд');
    b.textContent = step === 1 ? '→' : '←';
    b.onclick = () => show(current + step);
    $('.hero-pagination')[step === 1 ? 'append' : 'prepend'](b);
  }
  show(0);
}

function auth(user) {
  if (user) return location.replace('account.html');
  const signup = page === 'signup';
  const next = ['reviews', 'contacts', 'cart', 'recipes', 'shop'].includes(params.get('next'))
    ? params.get('next')
    : 'account';
  const destination = new URLSearchParams({ next });
  const product = params.get('product_id');
  const recipe = params.get('recipe_id');
  if (next === 'shop' && /^[1-9][0-9]{0,9}$/.test(product)) destination.set('product_id', product);
  if (next === 'recipes' && /^[a-z0-9-]{1,60}$/.test(recipe)) destination.set('recipe_id', recipe);
  content.innerHTML = `<section class="auth">
    <div class="auth-art"><img src="images/${signup ? 'illustration-2' : 'pana'}.svg" alt=""></div>
    <form class="stack"><h1>${signup ? 'Регистрация' : 'Вход в аккаунт'}</h1>
    ${!signup && params.has('created') ? '<p class="success">Аккаунт создан. Для входа введите почту и пароль.</p>' : ''}
    ${signup ? nameField() : ''}${emailField()}${passwordField('Пароль', 'password', !signup)}
    ${signup ? passwordField('Повторите пароль', 'confirm_password') + `<label class="check"><input type="checkbox" name="consent" required><span>Соглашаюсь на обработку данных согласно <a href="privacy.txt" target="_blank" rel="noopener">политике конфиденциальности</a></span></label>` : ''}
    ${submit(signup ? 'Создать аккаунт' : 'Войти')}
    <p>${
      signup
        ? `Уже есть аккаунт? <a href="login.html?${esc(destination.toString())}">Войти</a>`
        : `Нет аккаунта? <a href="signup.html?${esc(destination.toString())}">Зарегистрироваться</a>`
    }</p></form></section>`;
  bind($('.auth form'), async (data) => {
    if (signup) {
      await api('register', 'POST', { ...data, consent: !!data.consent });
      location.replace('login.html?created=1&' + destination.toString());
    } else {
      await api('login', 'POST', data);
      destination.delete('next');
      location.replace(next + '.html' + (destination.size ? '?' + destination.toString() : ''));
    }
  });
}

async function discussion(user) {
  const review = page === 'reviews';
  const form = user
    ? `<form class="panel stack">
    <h2>${review ? 'Оставить комментарий' : 'Написать нам'}</h2>
    <p>${review ? 'Имя, оценка и текст будут видны всем.' : 'Обращение увидит только администратор.'}</p>
    ${field('Тема', 'subject', 'text', 'minlength="2" maxlength="100" placeholder="О чём хотите написать?"')}
    ${review ? `<fieldset><legend>Ваша оценка</legend><div class="rating">${[5, 4, 3, 2, 1].map((n) => `<label><input type="radio" name="rating" value="${n}" aria-label="${n} из 5" required><span>★</span></label>`).join('')}</div></fieldset>` : ''}
    <label>${review ? 'Комментарий' : 'Сообщение'}<textarea required name="message" minlength="10" maxlength="2000" rows="5" placeholder="Минимум 10 символов"></textarea></label>
    ${submit(review ? 'Опубликовать' : 'Отправить обращение')}</form>`
    : `<div class="panel stack"><h2>${review ? 'Хотите поделиться мнением?' : 'Написать в поддержку'}</h2>
    <p>Войдите в аккаунт, чтобы ${review ? 'опубликовать комментарий.' : 'отправить обращение и получить ответ.'}</p>
    <a class="page-button" href="login.html?next=${page}">Войти</a><a href="signup.html?next=${page}">Зарегистрироваться</a></div>`;
  const side = `<div class="support"><img src="images/illustration-2.svg" alt=""><h2>Есть идея для рецепта?</h2>
    <p>Расскажите, какие продукты у вас есть и сколько времени вы хотите потратить на готовку.</p>
    <a href="reviews.html">Перейти к комментариям →</a></div>`;
  content.innerHTML = `<div class="discussion">${review ? '<section class="stack" id="feed" aria-live="polite"></section>' : side}<aside>${form}</aside></div>`;
  let previous = '';
  async function refresh() {
    const rows = await api('feedback');
    const html =
      rows.map((row) => comment(row)).join('') || empty('Комментариев пока нет. Оставьте первый!');
    if (previous !== html) $('#feed').innerHTML = previous = html;
  }
  if (user)
    bind($('aside form'), async (data, form) => {
      await api('feedback', 'POST', {
        ...data,
        kind: review ? 'review' : 'private',
        ...(review ? { rating: Number(data.rating) } : {}),
      });
      form.reset();
      if (review) {
        await refresh();
        notice('Комментарий опубликован.');
        if (innerWidth <= 780) $('#feed').scrollIntoView();
      } else
        form.innerHTML =
          '<h2>Обращение отправлено</h2><p>Статус и ответ появятся в личном кабинете.</p><a href="account.html#feedback">Мои обращения →</a><a href="contacts.html">Написать ещё</a>';
    });
  if (review) {
    await refresh();
    setInterval(() => {
      if (!document.hidden) refresh().catch(() => {});
    }, 8000);
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) refresh().catch(() => {});
    });
  }
}

function account(user) {
  if (!user) return location.replace('login.html');
  if (sessionStorage.getItem('saved-profile')) {
    sessionStorage.removeItem('saved-profile');
    notice('Изменения сохранены.');
  }
  $('.heading p').innerHTML =
    `${esc(user.name)} · ${esc(user.email)} ${user.role === 'admin' ? '<a class="admin-link" href="admin.html">Панель управления →</a>' : ''}`;
  tabs(
    {
      profile: 'Профиль',
      feedback: 'Мои комментарии и обращения',
      orders: 'Заказы',
      actions: 'Журнал действий',
      cart: 'Корзина',
    },
    async (id, box) => {
      if (id === 'cart') return showCart(box);
      if (id === 'profile') {
        const me = await api('profile');
        box.innerHTML = `<div class="pair"><form class="panel stack" id="profile"><h2>Личные данные</h2>
        ${nameField(me.name)}${emailField(me.email)}<small>Регистрация · ${date(me.created_at)}<br>Последний вход · ${date(me.last_login)}</small>
        ${submit('Сохранить изменения')}</form>
        <form class="panel stack" id="password"><h2>Смена пароля</h2>${passwordField('Текущий пароль', 'old_password', true)}
        ${passwordField('Новый пароль')}${passwordField('Повторите новый пароль', 'confirm_password')}${submit('Изменить пароль')}</form></div>`;
        bind($('#profile', box), async (data) => {
          await api('profile', 'PUT', data);
          sessionStorage.setItem('saved-profile', '1');
          location.reload();
        });
        bind($('#password', box), async (data, form) => {
          await api('password', 'PUT', data);
          form.reset();
          notice('Пароль изменён.');
        });
      } else if (id === 'feedback') {
        const rows = await api('my-feedback');
        box.innerHTML = `<div class="stack">${rows.map((row) => comment(row)).join('') || empty('Здесь появятся ваши комментарии и переписка с поддержкой.')}</div>`;
      } else if (id === 'orders') {
        const rows = await api('orders');
        box.innerHTML = `<div class="stack">${
          Object.values(Object.groupBy(rows, (row) => row.id))
            .reverse()
            .map((items) => {
              const order = items[0];
              return `<article class="panel stack"><div class="line"><h3>Заказ № ${order.id}</h3><small>${date(order.created_at)}</small></div>
          ${items.map((i) => `<div class="line"><span>${esc(i.name)} × ${i.quantity}</span><b>${money(i.quantity * i.price)}</b></div>`).join('')}
          <strong>Итого ${money(order.total)}</strong></article>`;
            })
            .join('') || empty('У вас пока нет заказов. <a href="shop.html">К услугам →</a>')
        }</div>`;
      } else {
        const [me, rows] = await Promise.all([api('profile'), api('actions')]);
        box.innerHTML = `<div class="panel stack"><h3>Недавно смотрели</h3><p>${me.viewed.map(esc).join(' · ') || 'Просмотров пока нет'}</p>
        <h3>Поисковые запросы</h3><p>${me.searches.map((s) => `<a href="shop.html?q=${encodeURIComponent(s)}">${esc(s)}</a>`).join(' · ') || 'Запросов пока нет'}</p>
        <h3>Последние действия</h3>${rows.map((r) => `<div class="line"><span>${esc(r.action)}</span><small>${date(r.created_at)}</small></div>`).join('')}</div>`;
      }
    },
  );
}

async function start() {
  const { user } = await api('session');
  layout(user);
  await initCart(user);
  if (['index', 'recipes', 'shop'].includes(page)) await initThreads(user);
  if (page === 'index') {
    slider(user);
    // Витрина использует тот же каталог, что и панель администратора.
    const products = await api('products');
    const cards = [...document.querySelectorAll('.blog-card')];
    cards.forEach((card, i) => {
      const item = products[i];
      if (!item) {
        card.parentElement.remove();
        return;
      }
      $('img', card).src = 'images/' + item.image;
      $('h3', card).textContent = item.name;
      $('a', card).href = 'shop.html?id=' + item.id;
      $('.blog-card_content', card).insertAdjacentHTML(
        'beforeend',
        threadLink({ product_id: item.id }, item.name),
      );
    });
    if (!products.length) $('#blog').hidden = true;
  }
  if (['login', 'signup'].includes(page)) auth(user);
  if (['contacts', 'reviews'].includes(page)) await discussion(user);
  if (page === 'shop') await shop();
  if (['recipes', 'shop'].includes(page)) openLinkedThread();
  if (page === 'account') account(user);
  if (page === 'admin') admin(user);
  if (page === 'cart') showCart(content);
}
window.addEventListener('pageshow', (e) => {
  if (e.persisted) location.reload();
});
window.addEventListener('unhandledrejection', (e) => notice(e.reason.message, true));
start().catch((e) => notice(e.message, true));
