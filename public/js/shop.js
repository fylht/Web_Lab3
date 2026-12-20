import { $, api, esc, content, params, bind, modal, notice, money, empty } from './ui.js';
import { threadLink } from './comments.js';
let user,
  cart = [],
  catalog = [],
  busy = false;
let renderCatalog = () => {};
const limit = (p) => Math.min(99, p.stock);
function stockText(p) {
  return p.stock > 0 ? 'В наличии · ' + p.stock + ' шт.' : 'Нет в наличии';
}
function stockLabel(p) {
  return `<span class="stock ${p.stock ? '' : 'out'}">${stockText(p)}</span>`;
}
function addButton(p, label = 'В корзину') {
  const count = cart.find((i) => i.product_id === p.id)?.quantity || 0;
  const full = count >= limit(p);
  return `<button class="page-button" data-add ${full ? 'disabled' : ''}>${!p.stock ? 'Распродано' : full ? 'Уже в корзине' : label}</button>`;
}
// Обновляем данные после изменений в другой сессии, не уменьшая молча количество в заказе.
async function sync(box) {
  const products = await api('products');
  const current = new Map(products.map((p) => [p.id, p]));
  catalog = catalog.map((p) => current.get(p.id)).filter(Boolean);
  if (user) cart = await api('cart');
  else
    cart = cart.flatMap((item) => {
      const p = current.get(item.product_id);
      return p ? [{ ...p, product_id: p.id, quantity: item.quantity }] : [];
    });
  cache();
  if (box?.isConnected) refreshCarts(box);
}
const key = () => 'nx-cart-' + (user?.id || 'guest');
const compact = (items) => items.map(({ product_id, quantity }) => ({ product_id, quantity }));
function cache() {
  try {
    localStorage.setItem(key(), JSON.stringify(compact(cart)));
  } catch {}
  renderCatalog();
  const count = cart.reduce((n, i) => n + i.quantity, 0);
  $('.basket span').textContent = count;
  $('.basket').setAttribute('aria-label', 'Корзина, выбранных услуг — ' + count);
}
async function save(items) {
  if (busy) return false;
  busy = true;
  try {
    cart = user ? await api('cart', 'PUT', { items: compact(items) }) : items;
    cache();
    return true;
  } finally {
    busy = false;
  }
}
function merge(items, product, n = 1) {
  const match = items.find((i) => i.product_id === product.id);
  if (!match) return [...items, { ...product, product_id: product.id, quantity: n }];
  return items.map((i) => (i === match ? { ...i, quantity: Math.min(99, i.quantity + n) } : i));
}
export async function initCart(account) {
  user = account;
  document.body.insertAdjacentHTML(
    'beforeend',
    `<button class="basket"><svg width="25" height="25" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M2 3h3l3 13h11l3-9H6"/><circle cx="10" cy="20" r="1"/><circle cx="18" cy="20" r="1"/></svg><span>0</span></button>`,
  );
  $('.basket').onclick = async () => {
    if (busy) return;
    await sync();
    const d = modal('Корзина', '<div class="cart"></div>');
    showCart($('.cart', d));
  };
  let guest = [];
  try {
    guest = JSON.parse(localStorage.getItem('nx-cart-guest') || '[]');
  } catch {}
  if (user) cart = await api('cart');
  // Гостевые позиции переносим после входа и удаляем из гостевого хранилища только при успешном сохранении.
  if (Array.isArray(guest) && guest.length) {
    catalog = await api('products');
    let items = cart;
    for (const entry of guest) {
      const product = catalog.find((p) => p.id === entry?.product_id);
      if (product && Number.isInteger(entry.quantity) && entry.quantity > 0 && entry.quantity <= 99)
        items = merge(items, product, entry.quantity);
    }
    const exceeds = items.some((i) => i.quantity > limit(i));
    if (user && exceeds) {
      // Для устаревшей гостевой корзины запрашиваем подтверждение перед покупкой.
      if (items.some((i) => cart.some((c) => c.product_id === i.product_id && c.quantity > i.stock))) {
        notice('Проверьте остатки в корзине. Гостевые позиции пока не перенесены.', true);
        cache();
        return;
      }
      items = items
        .filter((i) => i.stock)
        .map((i) => ({ ...i, quantity: Math.min(i.quantity, limit(i)) }));
      notice('Количество при входе ограничено остатком. Проверьте корзину.', true);
    }
    try {
      await save(items);
    } catch (error) {
      if (error.status !== 409) throw error;
      await sync();
      notice(error.message, true);
      return;
    }
    if (user)
      try {
        localStorage.removeItem('nx-cart-guest');
      } catch {}
  }
  cache();
}
export function showCart(box) {
  const deficit = cart.some((item) => item.quantity > item.stock);
  const total = cart.reduce((sum, i) => sum + i.price * i.quantity, 0);
  box.innerHTML = cart.length
    ? `<div class="panel stack cart-panel">
    ${cart
      .map(
        (p) => `<div class="line cart-row" data-id="${p.product_id}">
      <div><h3>${esc(p.name)}</h3><small>${money(p.price)} за шт.</small><br>${stockLabel(p)}</div>
      <div class="qty"><button data-change="-1" aria-label="Уменьшить">−</button>${p.quantity}<button data-change="1" ${p.quantity >= limit(p) ? 'disabled' : ''} aria-label="Увеличить">+</button></div>
      <b>${money(p.price * p.quantity)}</b><button data-change="0" aria-label="Удалить из корзины" class="close">×</button></div>`,
      )
      .join('')}
    <div class="line"><h2>Итого</h2><h2>${money(total)}</h2></div>
    ${deficit ? '<div class="shortage" role="alert">Товара не хватает. Уменьшите количество или удалите недоступные позиции.</div><button class="more" data-fix>Оставить только доступное количество</button>' : ''}
    ${user ? '<button id="order" ' + (deficit ? 'disabled' : '') + ' class="page-button">Оформить заказ</button>' : '<a class="page-button" href="login.html?next=cart">Войти для оформления</a>'}
    <a href="shop.html">Продолжить выбор</a></div>`
    : empty('Корзина пока пуста. <a href="shop.html">Посмотреть услуги →</a>');
  box.onclick = async (event) => {
    const button = event.target.closest('button');
    if (!button || busy) return;
    try {
      if (button.hasAttribute('data-fix')) {
        const adjusted = cart
          .filter((i) => i.stock > 0)
          .map((i) => ({ ...i, quantity: Math.min(i.stock, i.quantity) }));
        if (await save(adjusted)) refreshCarts(box);
        return;
      }
      const change = button.dataset.change;
      if (change !== undefined) {
        const id = Number(button.closest('[data-id]').dataset.id);
        const items = cart
          .map((i) =>
            i.product_id === id
              ? { ...i, quantity: change === '0' ? 0 : i.quantity + Number(change) }
              : i,
          )
          .filter((i) => i.quantity);
        if (items.some((i) => i.quantity > i.stock)) {
          // Разрешаем исправить несколько строк перед отправкой корректной корзины.
          cart = items;
          cache();
          refreshCarts(box);
        } else if (await save(items)) refreshCarts(box);
      }
      if (button.id === 'order' && !deficit) {
        busy = true;
        button.disabled = true;
        try {
          const itemsBeforeOrder = cart;
          const order = await api('orders', 'POST', { total, items: compact(cart) });
          cart = [];
          for (const p of catalog) {
            const bought = itemsBeforeOrder.find((i) => i.product_id === p.id);
            if (bought) p.stock = Math.max(0, p.stock - bought.quantity);
          }
          cache();
          refreshCarts(box);
          box.innerHTML = empty(
            `Заказ № ${order.id} оформлен. <a href="account.html#orders">Мои заказы →</a>`,
          );
        } finally {
          busy = false;
          button.disabled = false;
        }
      }
    } catch (error) {
      if (error.status === 409 || error.status === 400) await sync(box);
      const existing = $('.shortage', box);
      if (existing) {
        existing.textContent = error.message + ' Измените количество перед оформлением.';
        return;
      }
      const note = document.createElement('p');
      note.className = 'shortage';
      note.setAttribute('role', 'alert');
      note.textContent = error.message;
      box.prepend(note);
    }
  };
}
function refreshCarts(box) {
  showCart(box);
  const background = $('#content .cart-panel');
  if (background && background.parentElement !== box) showCart(background.parentElement);
  const second = $('#modal .cart');
  if (second && second !== box) showCart(second);
}
async function add(product) {
  if ((cart.find((i) => i.product_id === product.id)?.quantity || 0) >= limit(product)) return;
  try {
    if (await save(merge(cart, product))) {
      $('#modal').close();
      notice('Услуга добавлена в корзину.');
    }
  } catch (error) {
    if (error.status === 409) await sync();
    $('#modal').close();
    notice(error.message, true);
  }
}
async function details(id) {
  const p = await api('products/' + id);
  const d = modal(
    p.name,
    `<div class="stack"><img class="cover" src="images/${esc(p.image)}" alt="">
    <p>${esc(p.description)}</p><div class="line"><span>Срок · ${esc(p.duration)}</span><b>${money(p.price)}</b></div>
    ${stockLabel(p)}${threadLink({ product_id: p.id }, p.name)}${addButton(p, 'Добавить в корзину')}</div>`,
  );
  $('.page-button', d).onclick = () => add(p);
}
export async function shop() {
  content.innerHTML = `<div class="toolbar"><form class="search"><input type="search" aria-label="Поиск услуг" name="query" placeholder="Найти услугу" maxlength="100" required><button type="submit" class="page-button">Найти</button></form>
    <a href="shop.html">Сбросить</a><select aria-label="Сортировка" id="sort"><option value="id">По умолчанию</option><option value="name">По названию</option><option value="low">Сначала дешевле</option><option value="high">Сначала дороже</option></select></div>
    <div class="cards"></div>`;
  function render() {
    const comparisons = {
      name: (a, b) => a.name.localeCompare(b.name, 'ru'),
      low: (a, b) => a.price - b.price,
      high: (a, b) => b.price - a.price,
      id: (a, b) => a.id - b.id,
    };
    $('.cards').innerHTML =
      catalog
        .toSorted(comparisons[$('#sort').value])
        .map(
          (p) => `<article class="panel product" data-id="${p.id}">
      <img class="cover" src="images/${esc(p.image)}" alt=""><div class="stack">
      <small>${esc(p.category)} · ${esc(p.duration)}</small><h2>${esc(p.name)}</h2>
      ${stockLabel(p)}<div class="product-links"><button class="more" data-detail>Подробнее →</button>${threadLink({ product_id: p.id }, p.name)}</div><div class="line"><b>${money(p.price)}</b>${addButton(p)}</div>
      </div></article>`,
        )
        .join('') || empty('Услуги не найдены. Попробуйте другой запрос.');
  }
  async function load(query) {
    catalog = await api(query ? 'search?q=' + encodeURIComponent(query) : 'products');
    render();
  }
  renderCatalog = render;
  $('#sort').onchange = render;
  $('.cards').onclick = (e) => {
    const btn = e.target.closest('button');
    if (!btn) return;
    const id = Number(btn.closest('article').dataset.id);
    if (btn.hasAttribute('data-detail')) details(id);
    else add(catalog.find((p) => p.id === id));
  };
  bind($('.search'), async ({ query }) => {
    await load(query);
    history.replaceState(null, '', '?q=' + encodeURIComponent(query));
  });
  const q = params.get('q') || '';
  $('.search input').value = q;
  await load(q);
  if (params.get('id') && !params.has('product_id')) await details(Number(params.get('id')));
}
