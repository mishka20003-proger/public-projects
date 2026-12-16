import * as api from './api.js';
import * as cr from './crypto.js';
import * as st from './storage.js';
import { $, el, icon, toast, money, secs, uid, b64ToBlob, mimeOf, download, toPng, prepareImage } from './ui.js';

const S = { key: null, settings: st.loadSettings(), chats: [], cur: null, refs: [], busy: false, ctrl: null, session: 0, urls: [], idle: null, mode: 'setup', lockTimer: null };
const app = $('#app'), prompt = $('#prompt'), feed = $('#feed');

/* ---------- иконки статических кнопок ---------- */
const setIcon = (sel, n, s) => ($(sel).innerHTML = icon(n, s));
setIcon('#collapse', 'sidebar'); setIcon('#menu', 'menu'); setIcon('#attach', 'paperclip', 20);
setIcon('#lock-btn', 'lock'); setIcon('#settings-btn', 'settings'); setIcon('#settings-close', 'x');
setIcon('.logo', 'logo', 26);
$('#new-chat').innerHTML = icon('plus') + '<span>Новый чат</span>';
const sendIcon = () => { $('#send').innerHTML = icon(S.busy ? 'stop' : 'send', 20); $('#send').title = S.busy ? 'Стоп' : 'Отправить'; };
sendIcon();

/* ---------- тема ---------- */
function applyTheme() {
  document.documentElement.dataset.theme = S.settings.theme;
  setIcon('#theme-btn', S.settings.theme === 'dark' ? 'sun' : 'moon');
}
$('#theme-btn').onclick = () => { S.settings.theme = S.settings.theme === 'dark' ? 'light' : 'dark'; st.saveSettings(S.settings); applyTheme(); };

/* ---------- блокировка / вход ---------- */
function showLock(mode) {
  S.mode = mode; S.key = null; S.ctrl?.abort();
  document.body.classList.add('locked');
  $('#settings').hidden = true; $('#lightbox').hidden = true;
  const setup = mode === 'setup';
  $('#lock-title').textContent = setup ? 'Первый запуск' : 'Приложение заблокировано';
  $('#lock-sub').textContent = setup ? 'Придумайте пароль и вставьте API-ключ OpenAI. Ключ будет зашифрован в браузере.' : 'Введите пароль, чтобы расшифровать ключ.';
  document.querySelectorAll('.setup-only').forEach((n) => (n.hidden = !setup));
  $('#l-pw').autocomplete = setup ? 'new-password' : 'current-password';
  for (const id of ['#l-pw', '#l-pw2', '#l-key']) $(id).value = '';
  $('#l-err').textContent = ''; tickLock(); $('#l-pw').focus();
  clearTimeout(S.idle); updateStatus();
}
function tickLock() {
  clearInterval(S.lockTimer);
  const left = st.getFails().until - Date.now();
  const b = $('#l-submit');
  if (S.mode !== 'unlock' || left <= 0) { b.disabled = false; b.textContent = 'Продолжить'; return; }
  const upd = () => {
    const l = Math.ceil((st.getFails().until - Date.now()) / 1000);
    if (l <= 0) { clearInterval(S.lockTimer); b.disabled = false; b.textContent = 'Продолжить'; return; }
    b.disabled = true; b.textContent = `Подождите ${l} с`;
  };
  upd(); S.lockTimer = setInterval(upd, 500);
}
$('#lock-form').onsubmit = async (e) => {
  e.preventDefault();
  const pw = $('#l-pw').value, err = $('#l-err'); err.textContent = '';
  if (S.mode === 'setup') {
    const key = $('#l-key').value.trim();
    if (pw.length < 8) return (err.textContent = 'Пароль — не короче 8 символов.');
    if (pw !== $('#l-pw2').value) return (err.textContent = 'Пароли не совпадают.');
    if (key.length < 20) return (err.textContent = 'Вставьте API-ключ OpenAI (sk-…).');
    $('#l-submit').disabled = true;
    st.saveVault(await cr.encryptSecret(key, pw), $('#l-remember').checked);
    unlocked(key);
  } else {
    const f = st.getFails();
    if (f.until > Date.now()) return;
    $('#l-submit').disabled = true;
    try { unlocked(await cr.decryptSecret(st.loadVault(), pw)); st.setFails({ n: 0, until: 0 }); }
    catch {
      const n = f.n + 1;
      st.setFails({ n, until: Date.now() + Math.min(2 ** (n - 1), 60) * 1000 });
      err.textContent = `Неверный пароль. Неудачных попыток: ${n}.`;
      $('#l-pw').value = ''; tickLock();
    }
  }
};
function unlocked(key) {
  S.key = key; document.body.classList.remove('locked');
  $('#l-pw').value = $('#l-pw2').value = $('#l-key').value = '';
  $('#s-remember').checked = st.vaultIsPersistent();
  updateStatus(); resetIdle(); prompt.focus();
}
function updateStatus() {
  const p = $('#key-status'), on = !!S.key;
  p.className = 'pill ' + (on ? 'ok' : '');
  p.innerHTML = icon(on ? 'unlock' : 'lock', 14) + (on ? ' Ключ загружен' : ' Заблокировано');
}
$('#lock-btn').onclick = () => showLock('unlock');
function resetIdle() {
  clearTimeout(S.idle);
  if (!S.key) return;
  S.idle = setTimeout(() => (S.busy ? resetIdle() : showLock('unlock')), Math.max(1, S.settings.autolock) * 60000);
}
for (const ev of ['pointerdown', 'keydown', 'wheel', 'touchstart']) addEventListener(ev, resetIdle, { passive: true });

/* ---------- настройки ---------- */
const $m = $('#s-model'), $q = $('#s-quality'), $sz = $('#s-size');
const curModel = () => (S.settings.model === 'custom' ? S.settings.customModel.trim() || api.MODELS[0] : S.settings.model);
function fillSettings() {
  const s = S.settings;
  $m.replaceChildren(...api.MODELS.map((m) => el('option', { value: m }, m + (m === api.MODELS[0] ? ' (по умолчанию)' : '')), el('option', { value: 'custom' }, 'Другая модель…')));
  $sz.replaceChildren(...api.SIZES.map((v) => el('option', { value: v }, v)), el('option', { value: 'custom' }, 'Свой размер…'));
  $m.value = s.model; $('#s-custom-model').value = s.customModel; $sz.value = s.sizePreset; $('#s-custom-size').value = s.customSize;
  $('#s-n').value = s.n; $('#s-format').value = s.format; $('#s-down').checked = s.downscale; $('#s-maxpx').value = s.maxPx; $('#s-autolock').value = s.autolock;
  fillQualities(); toggleCustom();
}
function fillQualities() {
  const list = api.qualitiesFor(curModel());
  if (!list.includes(S.settings.quality)) S.settings.quality = 'high';
  $q.replaceChildren(...list.map((v) => el('option', { value: v }, v)));
  $q.value = S.settings.quality;
}
function toggleCustom() {
  $('#s-custom-model').hidden = S.settings.model !== 'custom';
  $('#s-custom-size').hidden = S.settings.sizePreset !== 'custom';
  $('#s-size-err').textContent = S.settings.sizePreset === 'custom' && S.settings.customSize ? api.validateSize(S.settings.customSize) || '' : '';
}
function readSettings() {
  const s = S.settings;
  s.model = $m.value; s.customModel = $('#s-custom-model').value; s.quality = $q.value; s.sizePreset = $sz.value; s.customSize = $('#s-custom-size').value;
  s.n = Math.min(4, Math.max(1, parseInt($('#s-n').value) || 1)); s.format = $('#s-format').value;
  s.downscale = $('#s-down').checked; s.maxPx = Math.max(256, parseInt($('#s-maxpx').value) || 1536);
  s.autolock = Math.max(1, parseInt($('#s-autolock').value) || 30);
  st.saveSettings(s);
}
$m.onchange = () => { readSettings(); fillQualities(); readSettings(); toggleCustom(); };
$('#s-custom-model').oninput = () => { readSettings(); fillQualities(); readSettings(); };
for (const id of ['#s-quality', '#s-size', '#s-custom-size', '#s-n', '#s-format', '#s-down', '#s-maxpx', '#s-autolock'])
  $(id).addEventListener('change', () => { readSettings(); toggleCustom(); resetIdle(); });
$('#s-custom-size').addEventListener('input', () => { readSettings(); toggleCustom(); });
$('#settings-btn').onclick = () => ($('#settings').hidden = false);
$('#settings-close').onclick = () => ($('#settings').hidden = true);
$('#settings').onclick = (e) => { if (e.target.id === 'settings') $('#settings').hidden = true; };

$('#s-remember').onchange = (e) => { const v = st.loadVault(); if (v) st.saveVault(v, e.target.checked); };
$('#s-save-sec').onclick = async () => {
  const msg = $('#s-sec-msg'); msg.textContent = '';
  const old = $('#s-pw-old').value, np = $('#s-pw-new').value, nk = $('#s-key-new').value.trim();
  if (!np && !nk) return (msg.textContent = 'Введите новый пароль или новый ключ.');
  if (np && np.length < 8) return (msg.textContent = 'Новый пароль — не короче 8 символов.');
  let key;
  try { key = await cr.decryptSecret(st.loadVault(), old); } catch { return (msg.textContent = 'Текущий пароль неверный.'); }
  st.saveVault(await cr.encryptSecret(nk || key, np || old), $('#s-remember').checked);
  S.key = nk || key;
  for (const id of ['#s-pw-old', '#s-pw-new', '#s-key-new']) $(id).value = '';
  toast('Сохранено');
};
$('#s-forget').onclick = () => {
  if (!confirm('Удалить зашифрованный ключ и пароль из этого браузера? Историю это не затронет.')) return;
  st.clearVault(); showLock('setup');
};

/* ---------- референсы ---------- */
const MAX_FILE = 50 * 1024 * 1024;
async function addFiles(files) {
  for (const f of files) {
    if (f.type && !f.type.startsWith('image/')) { toast(`«${f.name}» — не картинка.`); continue; }
    if (f.size > MAX_FILE) { toast(`«${f.name}» больше 50 МБ — уменьшите файл.`); continue; }
    try {
      const blob = await prepareImage(f, S.settings.downscale ? S.settings.maxPx : 0);
      const name = blob === f ? f.name || `image-${S.refs.length + 1}.png` : (f.name || 'image').replace(/\.\w+$/, '') + '.jpg';
      S.refs.push({ id: uid(), blob, name, url: URL.createObjectURL(blob) });
    } catch {
      toast(`Не удалось прочитать «${f.name}». Браузер не декодирует этот формат (например, HEIC) — сохраните картинку как JPEG или PNG.`, 7000);
    }
  }
  renderRefs();
}
function addBlobRef(blob, name) { S.refs.push({ id: uid(), blob, name, url: URL.createObjectURL(blob) }); renderRefs(); prompt.focus(); toast('Добавлено в референсы'); }
function renderRefs() {
  $('#refs').replaceChildren(...S.refs.map((r, i) => el('div', { class: 'ref' }, el('img', { src: r.url, alt: '' }), el('b', {}, `Image ${i + 1}`),
    el('button', { title: 'Убрать', icon: 'x', onclick: () => { URL.revokeObjectURL(r.url); S.refs = S.refs.filter((x) => x !== r); renderRefs(); } }))));
  $('#refs').querySelectorAll('button').forEach((b) => (b.innerHTML = icon('x', 12)));
}
$('#attach').onclick = () => $('#file').click();
$('#file').onchange = (e) => { addFiles([...e.target.files]); e.target.value = ''; };
let dragN = 0;
const hasFiles = (e) => e.dataTransfer?.types?.includes('Files');
addEventListener('dragenter', (e) => { if (hasFiles(e) && S.key) { dragN++; $('#drop').hidden = false; } });
addEventListener('dragleave', () => { dragN = Math.max(0, dragN - 1); if (!dragN) $('#drop').hidden = true; });
addEventListener('dragover', (e) => { if (hasFiles(e)) e.preventDefault(); });
addEventListener('drop', (e) => { e.preventDefault(); dragN = 0; $('#drop').hidden = true; if (S.key && e.dataTransfer?.files?.length) addFiles([...e.dataTransfer.files]); });
addEventListener('paste', (e) => {
  if (!S.key) return;
  const fs = [...(e.clipboardData?.items || [])].filter((i) => i.kind === 'file' && i.type.startsWith('image/')).map((i) => i.getAsFile());
  if (fs.length) { e.preventDefault(); addFiles(fs); }
});

/* ---------- ввод ---------- */
const autosize = () => { prompt.style.height = 'auto'; prompt.style.height = Math.min(prompt.scrollHeight, 200) + 'px'; };
prompt.oninput = autosize;
prompt.onkeydown = (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); send(); } };
$('#send').onclick = () => (S.busy ? S.ctrl?.abort() : send());
addEventListener('keydown', (e) => { if (e.key === 'Escape') { $('#lightbox').hidden = true; $('#settings').hidden = true; } });
$('#lightbox').onclick = () => ($('#lightbox').hidden = true);

function params() {
  const s = S.settings, size = s.sizePreset === 'custom' ? s.customSize.trim() : s.sizePreset;
  const e = api.validateSize(size);
  if (e) { toast('Размер: ' + e); $('#settings').hidden = false; return null; }
  return { model: curModel(), quality: s.quality, size, n: s.n, format: s.format };
}
function send() {
  if (S.busy) return;
  const text = prompt.value.trim();
  if (!text) return toast('Введите промпт');
  const p = params(); if (!p) return;
  const refs = S.refs.map((r) => ({ blob: r.blob, name: r.name }));
  S.refs.forEach((r) => URL.revokeObjectURL(r.url)); S.refs = []; renderRefs();
  prompt.value = ''; autosize();
  run(text, refs, p);
}

/* ---------- генерация ---------- */
async function run(text, refs, p) {
  if (!S.key) return;
  if (!S.cur) newChat();
  const chat = S.cur;
  const um = { role: 'user', prompt: text, refs, p };
  if (!chat.messages.length) chat.title = text.slice(0, 48);
  chat.messages.push(um);
  $('#empty').hidden = true;
  feed.append(userEl(um));
  const t0 = performance.now(), timer = el('span', {}, '0.0 с');
  const ph = el('div', { class: 'msg-ai ph-wrap' }, el('div', { class: 'gen-line' }, timer, ` · ${p.model} · генерация…`),
    el('div', { class: 'grid' }, ...Array.from({ length: p.n }, () => el('div', { class: 'ph' }))));
  feed.append(ph); scrollEnd();
  const iv = setInterval(() => (timer.textContent = secs((performance.now() - t0) / 1000)), 100);
  S.busy = true; S.ctrl = new AbortController(); sendIcon();
  let am;
  try {
    const r = await api.generate({ key: S.key, prompt: text, refs, params: p, signal: S.ctrl.signal });
    S.session += r.cost; $('#session-cost').textContent = 'Сессия: ' + money(S.session);
    am = { role: 'assistant', images: r.images.map((b) => b64ToBlob(b, mimeOf(p.format))), p, secs: r.secs, cost: r.cost };
  } catch (e) {
    am = { role: 'assistant', error: e.name === 'AbortError' ? 'Генерация остановлена.' : e.message };
  }
  clearInterval(iv); S.busy = false; S.ctrl = null; sendIcon();
  chat.messages.push(am); chat.updated = Date.now();
  if (S.cur === chat) { ph.replaceWith(aiEl(am, um)); scrollEnd(); }
  await st.putChat(chat); await refreshChats();
}

/* ---------- отрисовка ленты ---------- */
const scrollEnd = () => ($('#feed-wrap').scrollTop = $('#feed-wrap').scrollHeight);
const url = (blob) => { const u = URL.createObjectURL(blob); S.urls.push(u); return u; };
function userEl(m) {
  return el('div', { class: 'msg-user' },
    m.refs.length ? el('div', { class: 'thumbs' }, m.refs.map((r, i) => el('div', { class: 'thumb' }, el('img', { src: url(r.blob), alt: '' }), el('b', {}, `Image ${i + 1}`)))) : null,
    el('div', { class: 'bubble' }, m.prompt));
}
function aiEl(m, um) {
  if (m.error) return el('div', { class: 'msg-ai' }, el('div', { class: 'error-box' }, m.error), el('div', {}, el('button', { class: 'btn small', onclick: () => run(um.prompt, um.refs, um.p) }, 'Повторить')));
  const ext = { jpeg: 'jpg' }[m.p.format] || m.p.format;
  const cards = m.images.map((b, i) => {
    const u = url(b);
    const act = (ic, title, fn) => el('button', { class: 'icon-btn', title, onclick: fn }, '');
    const btn = (ic, title, fn) => { const x = act(ic, title, fn); x.innerHTML = icon(ic); return x; };
    return el('div', { class: 'card' },
      el('img', { src: u, alt: 'Результат', onclick: () => { $('#lightbox img').src = u; $('#lightbox').hidden = false; } }),
      el('div', { class: 'actions' },
        btn('download', 'Скачать', () => download(b, `image-${Date.now()}-${i + 1}.${ext}`)),
        btn('copy', 'Копировать', async () => { try { await navigator.clipboard.write([new ClipboardItem({ 'image/png': await toPng(b) })]); toast('Скопировано'); } catch { toast('Браузер не разрешил копирование.'); } }),
        btn('expand', 'Открыть крупно', () => { $('#lightbox img').src = u; $('#lightbox').hidden = false; }),
        btn('reuse', 'Использовать как референс', () => addBlobRef(b, `result-${i + 1}.${ext}`)),
        btn('retry', 'Повторить с теми же параметрами', () => run(um.prompt, um.refs, um.p))));
  });
  return el('div', { class: 'msg-ai' }, el('div', { class: `grid${cards.length === 1 ? ' one' : ''}` }, cards),
    el('div', { class: 'meta' }, el('span', {}, m.p.model), el('span', {}, m.p.size), el('span', {}, m.p.quality), el('span', {}, secs(m.secs)), el('span', { class: 'cost' }, money(m.cost))));
}
function renderFeed() {
  S.urls.forEach(URL.revokeObjectURL); S.urls = [];
  feed.replaceChildren();
  let lastUser;
  for (const m of S.cur?.messages || []) { if (m.role === 'user') { lastUser = m; feed.append(userEl(m)); } else feed.append(aiEl(m, lastUser)); }
  $('#empty').hidden = feed.childElementCount > 0; scrollEnd();
}

/* ---------- история ---------- */
function newChat() { S.cur = { id: uid(), title: 'Новый чат', updated: Date.now(), messages: [] }; }
async function refreshChats() { S.chats = await st.listChats(); renderSidebar(); }
function renderSidebar() {
  $('#chat-list').replaceChildren(...S.chats.map((c) => {
    const del = el('button', { class: 'icon-btn', title: 'Удалить чат', onclick: async (e) => { e.stopPropagation(); await st.deleteChat(c.id); if (S.cur?.id === c.id) { newChat(); renderFeed(); } await refreshChats(); } });
    del.innerHTML = icon('trash', 15);
    return el('div', { class: 'chat-item' + (S.cur?.id === c.id ? ' active' : ''), onclick: () => { if (S.busy) return toast('Дождитесь окончания генерации'); S.cur = c; renderFeed(); renderSidebar(); app.classList.remove('sidebar-open'); } }, el('span', {}, c.title), del);
  }));
}
$('#new-chat').onclick = () => { if (S.busy) return toast('Дождитесь окончания генерации'); newChat(); renderFeed(); renderSidebar(); app.classList.remove('sidebar-open'); prompt.focus(); };
$('#clear-history').onclick = async () => { if (!confirm('Удалить всю историю генераций?')) return; await st.clearChats(); newChat(); renderFeed(); await refreshChats(); };
$('#collapse').onclick = () => app.classList.add('collapsed');
$('#menu').onclick = () => { if (matchMedia('(max-width:760px)').matches) app.classList.add('sidebar-open'); else app.classList.remove('collapsed'); };
$('#scrim').onclick = () => app.classList.remove('sidebar-open');

/* ---------- старт ---------- */
applyTheme(); fillSettings(); newChat(); updateStatus();
showLock(st.loadVault() ? 'unlock' : 'setup');
refreshChats().then(renderFeed);
