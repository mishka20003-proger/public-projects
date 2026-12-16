// Запуск: node tests/e2e.cjs  (нужен playwright). Тестовый пароль не связан с реальным.
const { chromium } = require('playwright');
const http = require('http'), fs = require('fs'), path = require('path'), assert = require('assert');
const root = path.join(__dirname, '..');
const PW = 'test-pass-123', KEY = 'sk-test-' + 'a'.repeat(30);
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };
const server = http.createServer((q, r) => {
  const f = path.join(root, q.url === '/' ? 'index.html' : q.url.split('?')[0]);
  fs.readFile(f, (e, d) => { if (e) { r.writeHead(404); r.end(); } else { r.writeHead(200, { 'content-type': types[path.extname(f)] || 'application/octet-stream' }); r.end(d); } });
});
let n = 0; const ok = (m) => console.log(`ok ${++n} ${m}`);

(async () => {
  await new Promise((r) => server.listen(0, r));
  const base = `http://localhost:${server.address().port}/`;
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, permissions: ['clipboard-read', 'clipboard-write'] });
  const page = await ctx.newPage();
  const errors = []; page.on('pageerror', (e) => errors.push(e.message));
  const png = await page.evaluate(() => { const c = document.createElement('canvas'); c.width = c.height = 400; const g = c.getContext('2d'); const l = g.createLinearGradient(0, 0, 400, 400); l.addColorStop(0, '#ff7a18'); l.addColorStop(1, '#6a11cb'); g.fillStyle = l; g.fillRect(0, 0, 400, 400); g.fillStyle = '#fff'; g.beginPath(); g.arc(200, 170, 70, 0, 7); g.fill(); return c.toDataURL('image/png').split(',')[1]; });
  const buf = Buffer.from(png, 'base64');
  const files = Array.from({ length: 5 }, (_, i) => ({ name: `ref${i}.png`, mimeType: 'image/png', buffer: buf }));

  const reqs = []; let mode = 'ok';
  await page.route('https://api.openai.com/**', async (route) => {
    const q = route.request(); reqs.push({ url: q.url(), body: q.postDataBuffer()?.toString('latin1') || '', auth: q.headers().authorization });
    if (mode === '403') return route.fulfill({ status: 403, contentType: 'application/json', body: JSON.stringify({ error: { message: 'Your organization must be verified to use the model.' } }) });
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: [{ b64_json: png }], usage: { input_tokens: 1100, input_tokens_details: { text_tokens: 100, image_tokens: 1000 }, output_tokens: 4000 } }) });
  });

  await page.goto(base);
  // первый запуск
  await page.waitForSelector('#l-pw2:visible');
  await page.fill('#l-pw', PW); await page.fill('#l-pw2', 'other-pass'); await page.fill('#l-key', KEY); await page.click('#l-submit');
  assert(/не совпадают/.test(await page.textContent('#l-err'))); ok('несовпадающие пароли отклонены');
  await page.fill('#l-pw2', PW); await page.click('#l-submit');
  await page.waitForSelector('body:not(.locked)'); ok('пароль установлен, вход выполнен');
  const ls = await page.evaluate(() => JSON.stringify({ ...localStorage }));
  assert(!ls.includes(KEY) && ls.includes('tg.vault')); ok('ключ в localStorage только в зашифрованном виде');
  // блокировка
  await page.click('#lock-btn'); await page.waitForSelector('#l-pw:visible');
  assert(!(await page.isVisible('#l-pw2'))); ok('блокировка показывает экран пароля');
  await page.fill('#l-pw', 'wrong-pass'); await page.click('#l-submit');
  await page.waitForFunction(() => /Неверный/.test(document.querySelector('#l-err').textContent));
  assert(/Неверный пароль/.test(await page.textContent('#l-err'))); ok('неверный пароль отклонён, счётчик показан');
  await page.waitForFunction(() => !document.querySelector('#l-submit').disabled, null, { timeout: 5000 });
  await page.fill('#l-pw', PW); await page.click('#l-submit');
  await page.waitForSelector('body:not(.locked)'); ok('разблокировка верным паролем');

  // референсы: скрепка (5), вставка (1), drop (1)
  await page.setInputFiles('#file', files);
  await page.waitForFunction(() => document.querySelectorAll('.ref').length === 5);
  await page.evaluate((b64) => {
    const mk = () => { const bin = atob(b64), u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); return new File([u], 'x.png', { type: 'image/png' }); };
    const d1 = new DataTransfer(); d1.items.add(mk());
    document.querySelector('#prompt').dispatchEvent(new ClipboardEvent('paste', { clipboardData: d1, bubbles: true, cancelable: true }));
    const d2 = new DataTransfer(); d2.items.add(mk());
    window.dispatchEvent(new DragEvent('dragenter', { dataTransfer: d2, bubbles: true }));
    window.dispatchEvent(new DragEvent('drop', { dataTransfer: d2, bubbles: true, cancelable: true }));
  }, png);
  await page.waitForFunction(() => document.querySelectorAll('.ref').length === 7); ok('7 референсов: скрепка, Ctrl+V, drag-and-drop (без лимита)');
  assert.equal(await page.textContent('.ref:last-child b'), 'Image 7'); ok('подписи Image N');

  // отправка с референсами
  await page.fill('#prompt', 'Сделай как на Image 1'); await page.keyboard.press('Enter');
  await page.waitForSelector('.card img');
  const r = reqs.at(-1);
  assert(r.url.endsWith('/v1/images/edits') && r.auth === 'Bearer ' + KEY);
  assert.equal((r.body.match(/name="image\[\]"/g) || []).length, 7);
  for (const f of ['model', 'prompt', 'size', 'quality', 'n', 'output_format']) assert(r.body.includes(`name="${f}"`), f);
  assert(!r.body.includes('input_fidelity') && r.body.includes('gpt-image-2.5-sunburst')); ok('multipart: image[] ×7, model, prompt, size, quality, n, output_format');
  assert((await page.textContent('.meta')).includes('$0.1285')); ok('стоимость $0.1285 по usage');
  assert((await page.textContent('#session-cost')).includes('$0.1285')); ok('сумма за сессию');

  // без референсов -> generations (JSON)
  await page.fill('#prompt', 'Просто кот'); await page.keyboard.press('Enter');
  await page.waitForFunction(() => document.querySelectorAll('.card').length === 2);
  assert(reqs.at(-1).url.endsWith('/v1/images/generations')); ok('без референсов — /generations (JSON)');

  // ошибка 403
  mode = '403'; await page.fill('#prompt', 'ещё'); await page.keyboard.press('Enter');
  await page.waitForSelector('.error-box');
  assert((await page.textContent('.error-box')).includes('Verify Organization')); ok('403 → подсказка про верификацию организации');

  // смена модели -> качества
  await page.click('#settings-btn');
  const qs = async () => page.$$eval('#s-quality option', (o) => o.map((x) => x.value));
  assert((await qs()).includes('xhigh')); await page.selectOption('#s-quality', 'max');
  await page.selectOption('#s-model', 'gpt-image-2');
  const q2 = await qs(); assert(!q2.includes('xhigh') && !q2.includes('max') && q2.includes('auto'));
  assert.equal(await page.inputValue('#s-quality'), 'high'); ok('качества меняются при смене модели');
  await page.selectOption('#s-size', 'custom'); await page.fill('#s-custom-size', '1000x1000');
  assert((await page.textContent('#s-size-err')).includes('16')); ok('валидация своего размера');
  await page.selectOption('#s-model', 'gpt-image-2.5-sunburst'); await page.selectOption('#s-size', '1536x1024'); await page.click('#settings-close');

  assert.deepEqual(errors, []); ok('нет ошибок JS');
  // скриншоты
  mode = 'ok'; await page.fill('#prompt', 'Закат над морем, масляная живопись'); await page.keyboard.press('Enter'); await page.waitForFunction(() => document.querySelectorAll('.card').length === 3);
  await page.setInputFiles('#file', files.slice(0, 2)); await page.waitForFunction(() => document.querySelectorAll('.ref').length === 2);
  await page.screenshot({ path: path.join(root, 'docs/screenshots/desktop.png') });
  await page.setViewportSize({ width: 390, height: 800 }); await page.waitForTimeout(300);
  await page.screenshot({ path: path.join(root, 'docs/screenshots/mobile.png') });
  await page.click('#lock-btn'); await page.screenshot({ path: path.join(root, 'docs/screenshots/lock-mobile.png') });
  await browser.close(); server.close(); console.log('ВСЕ ТЕСТЫ ПРОЙДЕНЫ');
})().catch((e) => { console.error(e); process.exit(1); });
