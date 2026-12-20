import {
  $,
  api,
  tabs,
  field,
  bind,
  modal,
  submit,
  esc,
  notice,
  money,
  empty,
  states,
  date,
} from './ui.js';

const editButton = '<button class="more" data-edit>Изменить</button>';
function listRows(box, rows, render, edit) {
  box.innerHTML =
    rows.map((row) => `<div class="panel line" data-id="${row.id}">${render(row)}</div>`).join('') ||
    empty('Записей пока нет.');
  box.onclick = (event) => {
    const button = event.target.closest('[data-edit]');
    if (button) edit(rows.find((r) => r.id === Number(button.closest('[data-id]').dataset.id)));
  };
}
function editor(title, body, save) {
  const d = modal(title, `<form class="stack">${body}${submit('Сохранить')}</form>`);
  bind($('form', d), async (data) => {
    await save(data);
    d.close();
    notice('Изменения сохранены.');
  });
  return d;
}
function options(entries, selected) {
  return entries
    .map(
      ([id, name]) =>
        `<option value="${esc(id)}" ${id === selected ? 'selected' : ''}>${esc(name)}</option>`,
    )
    .join('');
}
async function products(box) {
  const { products: rows, images, categories } = await api('admin/products');
  box.innerHTML = `<div class="toolbar"><button class="page-button" id="new">Добавить услугу</button>
    <select aria-label="Сортировка"><option value="id">Сначала новые</option><option value="price">По цене</option><option value="stock">По остатку</option><option value="name">По названию</option><option value="category">По категории</option></select></div><div class="stack"></div>`;
  const sort = $('select', box);
  function render() {
    const key = sort.value;
    const sorted = rows.toSorted((a, b) =>
      key === 'id'
        ? b.id - a.id
        : key === 'price' || key === 'stock'
          ? a[key] - b[key]
          : a[key].localeCompare(b[key], 'ru'),
    );
    listRows(
      $('.stack', box),
      sorted,
      (
        p,
      ) => `<div><h3>${esc(p.name)}</h3><small>${esc(p.category)} · ${p.available ? 'В каталоге' : 'Скрыто'}</small></div>
      <span class="stock ${p.stock ? '' : 'out'}">Остаток · ${p.stock} шт.</span><b>${money(p.price)}</b>${editButton}`,
      edit,
    );
  }
  function edit(p = { available: true, stock: 0 }) {
    const path = 'admin/products' + (p.id ? '/' + p.id : '');
    const d = editor(
      p.id ? 'Редактирование услуги' : 'Новая услуга',
      `
      ${field('Название', 'name', 'text', 'minlength="2" maxlength="120"', p.name)}
      <label>Описание<textarea name="description" rows="3" minlength="10" maxlength="1500" required>${esc(p.description)}</textarea></label>
      <div class="pair">${field('Цена, ₽', 'price', 'number', 'min="1" max="1000000" step="1"', p.price)}
      ${field('Срок', 'duration', 'text', 'minlength="2" maxlength="120"', p.duration)}</div>
      ${field('Количество в наличии, шт.', 'stock', 'number', 'min="0" max="2147483647" step="1"', p.stock)}
      <label>Категория<select name="category_id">${options(
        categories.map((c) => [c.id, c.name]),
        p.category_id,
      )}</select></label>
      <label>Изображение<select name="image">${options(
        images.map((img, i) => [
          img,
          ['Работа над блогом', 'Рабочий стол', 'Ноутбук', 'Разработка', 'Обсуждение', 'Приложение'][i],
        ]),
        p.image,
      )}</select></label>
      <label class="check"><input type="checkbox" name="available" ${p.available ? 'checked' : ''}>Показывать в каталоге</label>
      ${p.id ? '<button type="button" class="danger">Удалить услугу</button>' : ''}`,
      async (data) => {
        await api(path, p.id ? 'PUT' : 'POST', {
          ...data,
          price: Number(data.price),
          stock: Number(data.stock),
          original_stock: p.id ? p.stock : undefined,
          category_id: Number(data.category_id),
          available: !!data.available,
        });
        await products(box);
      },
    );
    if (p.id)
      $('.danger', d).onclick = async () => {
        if (!confirm('Удалить услугу из каталога и корзин? История заказов сохранится.')) return;
        await api(path, 'DELETE');
        d.close();
        await products(box);
      };
  }
  $('#new', box).onclick = () => edit();
  sort.onchange = render;
  render();
}
async function people(box, user) {
  box.className = 'stack';
  const rows = await api('admin/users');
  listRows(
    box,
    rows,
    (
      p,
    ) => `<div><h3>${esc(p.name)}</h3><p>${esc(p.email)}</p><small>Последний вход · ${date(p.last_login)}</small></div>
    <b>${p.blocked ? 'Заблокирован' : p.role === 'admin' ? 'Администратор' : 'Пользователь'}</b>${p.id === user.id ? 'Вы' : editButton}`,
    (p) =>
      editor(
        p.name,
        `<label>Роль<select name="role">${options(
          [
            ['user', 'Пользователь'],
            ['admin', 'Администратор'],
          ],
          p.role,
        )}</select></label>
      <label class="check"><input name="blocked" type="checkbox" ${p.blocked ? 'checked' : ''}>Заблокировать вход</label>
      <small>После сохранения сеансы этого пользователя завершатся.</small>`,
        async (data) => {
          await api('admin/users/' + p.id, 'PUT', { role: data.role, blocked: !!data.blocked });
          await people(box, user);
        },
      ),
  );
}
async function feedback(box, kind) {
  box.className = 'stack';
  const rows = (await api('admin/feedback')).filter((r) => r.kind === kind);
  listRows(
    box,
    rows,
    (r) => `<div><small>${esc(r.name)} · ${esc(r.email)} · ${date(r.created_at)}</small>
    <h3>${r.product_id ? 'Услуга · ' : r.recipe_id ? 'Рецепт · ' : ''}${esc(r.card_name || r.subject)} ${r.rating ? '· ' + r.rating + ' ★' : ''}</h3><p class="message">${esc(r.message)}</p>
    <small>${states[r.status]}${r.hidden ? ' · Скрыто' : ''}</small></div><button class="more" data-edit>Ответить и изменить</button>`,
    (r) =>
      editor(
        r.card_name || r.subject,
        `<p class="message">${esc(r.message)}</p>
      <label>Статус<select name="status">${options(Object.entries(states), r.status)}</select></label>
      <label>${kind === 'review' ? 'Публичный ответ' : 'Ответ автору'}<textarea rows="4" name="reply" maxlength="1500">${esc(r.reply)}</textarea></label>
      ${kind === 'review' ? `<label class="check"><input name="hidden" type="checkbox" ${r.hidden ? 'checked' : ''}>Скрыть из карточки и общей ленты</label>` : ''}`,
        async (data) => {
          await api('admin/feedback/' + r.id, 'PUT', { ...data, hidden: !!data.hidden });
          await feedback(box, kind);
        },
      ),
  );
}
export function admin(user) {
  if (user?.role !== 'admin') return location.replace('account.html');
  tabs(
    { products: 'Услуги', people: 'Пользователи', review: 'Комментарии', private: 'Обращения' },
    async (id, box) =>
      id === 'products' ? products(box) : id === 'people' ? people(box, user) : feedback(box, id),
  );
}
