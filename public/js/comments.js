import { $, api, bind, comment, esc, modal, notice, page, params, submit } from './ui.js';

const totals = new Map();
let viewer = null;
const keyOf = (row) => (row.product_id ? 'product-' + row.product_id : 'recipe-' + row.recipe_id);
const destination = (target) => (target.product_id ? 'shop' : 'recipes');
const queryOf = (target) => new URLSearchParams(target).toString();

function counter(target) {
  const summary = totals.get(keyOf(target));
  const score = summary?.average
    ? `<span class="thread-score">★ ${Number(summary.average).toFixed(1).replace('.', ',')}</span>`
    : '';
  return `<svg aria-hidden="true" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"><path d="M5 4h14a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2h-9l-5 4v-4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2Z"/><path d="M7 9h10M7 13h7"/></svg>Комментарии <span class="thread-count">${summary?.count || 0}</span>${score}`;
}
export function threadLink(target, name) {
  const url = destination(target) + '.html?' + queryOf(target);
  return `<a class="thread-link" href="${esc(url)}" data-thread="${keyOf(target)}" data-title="${esc(name)}" aria-label="Комментарии к карточке «${esc(name)}»">${counter(target)}</a>`;
}
function updateButtons(target) {
  document.querySelectorAll('.thread-link').forEach((button) => {
    if (button.dataset.thread === keyOf(target)) button.innerHTML = counter(target);
  });
}

function composer(target) {
  const next = destination(target) + '&amp;' + queryOf(target);
  if (!viewer)
    return `<div class="thread-login"><p>Для публикации комментария войдите в аккаунт.</p>
    <a class="page-button" href="login.html?next=${next}">Войти</a>
    <a class="more" href="signup.html?next=${next}">Регистрация</a></div>`;
  return `<form class="stack thread-form">
    <fieldset><legend>Ваша оценка</legend><div class="rating">${[5, 4, 3, 2, 1].map((n) => `<label><input type="radio" name="rating" value="${n}" aria-label="${n} из 5" required><span>★</span></label>`).join('')}</div></fieldset>
    <label>Комментарий<textarea name="message" rows="3" required minlength="10" maxlength="2000" placeholder="${target.product_id ? 'Расскажите о своём опыте' : 'Как у вас получилось блюдо?'} Минимум 10 символов"></textarea></label>
    <small>Имя, оценка и комментарий будут видны всем.</small>
    ${submit('Опубликовать')}</form>`;
}

async function openThread(target, title) {
  const dialog = modal(
    title,
    `<div class="thread">
    <div class="thread-meta"><strong>Комментарии</strong><span aria-live="polite"></span></div>
    <section class="thread-list" aria-label="Комментарии к карточке"></section>
    ${composer(target)}</div>`,
  );
  dialog.scrollTop = 0;
  const root = $('.thread', dialog);
  const list = $('.thread-list', root);
  const status = $('.thread-meta span', root);
  const query = queryOf(target);
  let request = 0;
  async function refresh() {
    const current = ++request;
    const rows = await api('feedback?' + query);
    if (!root.isConnected || current !== request || !dialog.open) return;
    const count = rows.length;
    const average = count ? rows.reduce((sum, r) => sum + r.rating, 0) / count : 0;
    totals.set(keyOf(target), { count, average });
    updateButtons(target);
    $('.thread-meta strong', root).textContent = 'Комментарии (' + count + ')';
    status.textContent = count ? '★ ' + average.toFixed(1).replace('.', ',') + ' из 5' : '';
    const html = count
      ? rows.map((row) => comment(row, true)).join('')
      : '<p class="thread-empty">Здесь пока нет комментариев. Оставьте первый!</p>';
    if (list.innerHTML !== html) list.innerHTML = html;
  }
  const timer = setInterval(() => {
    if (!document.hidden) refresh().catch(() => {});
  }, 8000);
  dialog.addEventListener(
    'close',
    () => {
      clearInterval(timer);
      const url = new URL(location.href);
      if (url.searchParams.has('recipe_id') || url.searchParams.has('product_id')) {
        url.searchParams.delete('recipe_id');
        url.searchParams.delete('product_id');
        history.replaceState(null, '', url);
      }
    },
    { once: true },
  );
  if (viewer)
    bind($('form', root), async (data, form) => {
      await api('feedback', 'POST', {
        ...target,
        kind: 'review',
        message: data.message,
        rating: Number(data.rating),
      });
      form.reset();
      if (!dialog.open || !root.isConnected) return;
      await refresh();
      dialog.scrollTop = 0;
      list.scrollTop = 0;
    });
  await refresh();
}
export async function initThreads(user) {
  viewer = user;
  const summary = await api('feedback/summary');
  for (const entry of summary) totals.set(keyOf(entry), entry);
  for (const card of document.querySelectorAll('.recipe-card')) {
    card.insertAdjacentHTML(
      'beforeend',
      threadLink({ recipe_id: card.id }, $('.recipe-card_title', card).textContent.trim()),
    );
  }
  document.addEventListener('click', (event) => {
    const button = event.target.closest('.thread-link');
    if (!button || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    const [type, ...parts] = button.dataset.thread.split('-');
    const target =
      type === 'product' ? { product_id: Number(parts[0]) } : { recipe_id: parts.join('-') };
    openThread(target, button.dataset.title).catch((e) => notice(e.message, true));
  });
}

// После входа или перехода из общей ленты открываем исходное обсуждение.
export function openLinkedThread() {
  const target = page === 'shop' ? params.get('product_id') : params.get('recipe_id');
  if (!target) return;
  const key = (page === 'shop' ? 'product-' : 'recipe-') + target;
  const link = [...document.querySelectorAll('.thread-link')].find((a) => a.dataset.thread === key);
  if (link) link.click();
  else notice('Карточка недоступна.', true);
}
