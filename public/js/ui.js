export const $ = (selector, parent = document) => parent.querySelector(selector);
export const page = document.body.dataset.page;
export const content = $('#content');
export const params = new URLSearchParams(location.search);
export const money = (n) => Number(n).toLocaleString('ru-RU') + ' ₽';
export const date = (s) =>
  s
    ? new Date(s).toLocaleString('ru-RU', {
        dateStyle: 'medium',
        timeStyle: 'short',
      })
    : 'Ещё не входил';
export const esc = (value) =>
  String(value ?? '').replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
  );
export async function api(path, method = 'GET', body = {}) {
  const options = {
    method,
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
  };
  if (method !== 'GET') options.body = JSON.stringify(body);
  const response = await fetch('/api/' + path, options);
  const data = await response.json();
  if (!response.ok)
    throw Object.assign(Error(data.error || 'Не удалось выполнить запрос.'), {
      status: response.status,
    });
  return data;
}
let timer;
export function notice(text, error = false) {
  const box = $('#notice');
  box.textContent = text;
  box.hidden = false;
  box.classList.toggle('error', error);
  clearTimeout(timer);
  timer = setTimeout(() => (box.hidden = true), 4000);
}
export function modal(title, body) {
  const dialog = $('#modal');
  dialog.innerHTML = `<div class="line"><h2 id="modal-title">${esc(title)}</h2><button class="close" aria-label="Закрыть" type="button">×</button></div>${body}`;
  $('.close', dialog).onclick = () => dialog.close();
  dialog.onclick = (event) => {
    const rect = dialog.getBoundingClientRect();
    if (
      event.target === dialog &&
      (event.clientX < rect.left ||
        event.clientX > rect.right ||
        event.clientY < rect.top ||
        event.clientY > rect.bottom)
    )
      dialog.close();
  };
  if (!dialog.open) dialog.showModal();
  return dialog;
}
export function field(label, name, type = 'text', extra = '', value = '') {
  return `<label>${label}<input type="${type}" name="${name}" value="${esc(value)}" required ${extra}></label>`;
}
export const emailField = (value = '') =>
  field(
    'Электронная почта',
    'email',
    'email',
    'autocomplete="email" maxlength="180" placeholder="name@example.ru"',
    value,
  );
export const nameField = (value = '') =>
  field(
    'Имя',
    'name',
    'text',
    'autocomplete="name" minlength="2" maxlength="60" placeholder="Ваше имя"',
    value,
  );
export const passwordField = (label, name = 'password', current = false) =>
  field(
    label,
    name,
    'password',
    `minlength="8" maxlength="72" autocomplete="${current ? 'current' : 'new'}-password" placeholder="Минимум 8 символов"`,
  );
export const submit = (text) =>
  `<p role="alert" class="form-error"></p><button class="page-button" type="submit">${text}</button>`;

// Одинаковая проверка обязательных полей для всех форм, в том числе в диалогах.
export function bind(form, handler) {
  form.noValidate = true;
  const error = $('.form-error', form);
  form.onsubmit = async (event) => {
    event.preventDefault();
    const button = $('[type=submit]', form);
    if (button.disabled) return;
    if (error) error.textContent = '';
    try {
      const data = Object.fromEntries(new FormData(form));
      for (const input of form.querySelectorAll('input,textarea,select')) {
        const val = input.type === 'password' ? input.value : input.value.trim();
        const fail = (msg) => {
          input.focus();
          throw Error(msg);
        };
        if (input.type === 'radio' && input.required && !data[input.name])
          fail('Выберите оценку от 1 до 5.');
        if (input.required && (!val || (input.type === 'checkbox' && !input.checked)))
          fail(input.type === 'checkbox' ? 'Подтвердите согласие.' : 'Заполните обязательное поле.');
        if (input.type === 'email' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(val))
          fail('Введите почту в формате name@example.ru.');
        if (
          input.type === 'password' &&
          (val.trim().length < 8 || new TextEncoder().encode(val).length > 72)
        )
          fail('Пароль должен содержать от 8 символов и занимать до 72 байт.');
        if (input.minLength > 0 && val.length < input.minLength)
          fail('Минимум символов в этом поле — ' + input.minLength + '.');
        if (!input.validity.valid) fail('Проверьте значение поля.');
        if (input.name && input.type !== 'radio' && input.type !== 'checkbox') data[input.name] = val;
      }
      if ('confirm_password' in data && data.confirm_password !== data.password)
        throw Error('Пароли не совпадают.');
      button.disabled = true;
      await handler(data, form);
    } catch (e) {
      if (error) error.textContent = e.message;
      else notice(e.message, true);
    } finally {
      button.disabled = false;
    }
  };
}
export function tabs(labels, render) {
  const select = () => {
    const active = Object.hasOwn(labels, location.hash.slice(1))
      ? location.hash.slice(1)
      : Object.keys(labels)[0];
    content.innerHTML = `<nav class="tabs">${Object.entries(labels)
      .map(([key, title]) => `<a href="#${key}" class="${key === active ? 'active' : ''}">${title}</a>`)
      .join('')}</nav><div id="tab"></div>`;
    render(active, $('#tab')).catch((e) => notice(e.message, true));
  };
  window.addEventListener('hashchange', select);
  select();
}
export const empty = (msg) => `<p class="empty">${msg}</p>`;
export const states = { new: 'Новое', in_progress: 'В работе', resolved: 'Решено' };
export function comment(row, insideCard = false) {
  const title = esc(row.card_name || row.subject);
  const target = row.product_id
    ? 'shop.html?product_id=' + row.product_id
    : row.recipe_id
      ? 'recipes.html?recipe_id=' + encodeURIComponent(row.recipe_id)
      : null;
  const heading =
    target && row.available !== 0
      ? `<a class="more" href="${esc(target)}">${row.product_id ? 'Услуга' : 'Рецепт'} · ${title}</a>`
      : title;
  return `<article class="panel comment">
    <div class="line"><strong>${esc(row.name || (row.kind === 'review' ? 'Комментарий' : 'Обращение'))}</strong>
    <small>${date(row.created_at)}</small></div>
    ${row.rating ? `<div class="stars" aria-label="Оценка ${row.rating} из 5">${'★'.repeat(row.rating)}<span>${'★'.repeat(5 - row.rating)}</span></div>` : ''}
    ${insideCard ? '' : `<h3>${heading}</h3>`}<p class="message">${esc(row.message)}</p>
    ${row.status ? `<small>${states[row.status]}${row.hidden ? ' · Скрыто' : ''}</small>` : ''}
    ${row.reply ? `<blockquote><strong>Ответ администратора</strong><p class="message">${esc(row.reply)}</p></blockquote>` : ''}
  </article>`;
}
