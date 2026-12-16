// Запросы к OpenAI Images API. Всё идёт напрямую из браузера.
export const RATES = { textIn: 5, imageIn: 8, imageOut: 30 }; // $ за 1 млн токенов
export const API_BASE = 'https://api.openai.com/v1/images';

export const MODELS = ['gpt-image-2.5-sunburst', 'gpt-image-2.5-flare', 'gpt-image-2'];
export const SIZES = ['1024x1024', '1536x1024', '1024x1536', '1280x720', '1920x1088', '2560x1440', 'auto'];
const Q25 = ['low', 'medium', 'high', 'xhigh', 'max', 'auto'];
const Q2 = ['low', 'medium', 'high', 'auto'];
export const qualitiesFor = (model) => (/2\.5|sunburst|flare/.test(model) ? Q25 : Q2);

export function validateSize(s) {
  if (s === 'auto') return null;
  const m = /^(\d+)\s*[xх×]\s*(\d+)$/i.exec(String(s).trim());
  if (!m) return 'Формат: ШИРИНАxВЫСОТА, например 1344x768';
  const w = +m[1], h = +m[2];
  if (w % 16 || h % 16) return 'Обе стороны должны быть кратны 16';
  if (Math.max(w, h) > 3840) return 'Максимальная сторона — 3840';
  if (Math.max(w, h) / Math.min(w, h) > 3) return 'Соотношение сторон — не более 3:1';
  if (w * h < 655360 || w * h > 8294400) return 'Всего пикселей: от 655 360 до 8 294 400';
  return null;
}

export function calcCost(u) {
  if (!u) return 0;
  const d = u.input_tokens_details || {};
  const img = d.image_tokens || 0;
  const txt = d.text_tokens ?? Math.max(0, (u.input_tokens || 0) - img);
  return (txt * RATES.textIn + img * RATES.imageIn + (u.output_tokens || 0) * RATES.imageOut) / 1e6;
}

export class ApiError extends Error {}

function humanError(status, data) {
  const e = data?.error || {};
  const raw = e.message || '';
  const code = e.code || e.type || '';
  const tail = raw ? `\n\nОтвет OpenAI: ${raw}` : '';
  if (status === 401) return 'Неверный API-ключ. Проверьте ключ и при необходимости замените его в настройках.' + tail;
  if (status === 403 || /verif/i.test(raw))
    return 'Доступ к модели закрыт: организация не верифицирована. Откройте platform.openai.com → Settings → Organization → General → Verify Organization, пройдите проверку и подождите до 15 минут.' + tail;
  if (status === 402 || /insufficient_quota|billing|credit/i.test(code + raw))
    return 'Недостаточно средств: баланс равен нулю или исчерпан лимит. Пополните баланс в platform.openai.com → Settings → Billing.' + tail;
  if (status === 429) return 'Превышен лимит запросов. Подождите минуту и повторите, либо снизьте частоту запросов.' + tail;
  if (code === 'moderation_blocked' || /safety/i.test(raw)) return 'Запрос отклонён фильтром безопасности. Измените промпт или референсы.' + tail;
  if (status >= 500) return 'Сервер OpenAI временно недоступен. Повторите попытку позже.' + tail;
  return `Ошибка ${status}.${tail}`;
}

const extOf = (b) => ({ 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' }[b.type] || 'png');

export async function generate({ key, prompt, refs, params, signal }) {
  const { model, size, quality, n, format } = params;
  const headers = { Authorization: `Bearer ${key}` };
  let init;
  let url = `${API_BASE}/generations`;
  if (refs.length) {
    url = `${API_BASE}/edits`;
    const fd = new FormData();
    fd.append('model', model); fd.append('prompt', prompt); fd.append('size', size);
    fd.append('quality', quality); fd.append('n', String(n)); fd.append('output_format', format);
    refs.forEach((r, i) => fd.append('image[]', r.blob, r.name || `image-${i + 1}.${extOf(r.blob)}`));
    init = { method: 'POST', headers, body: fd, signal };
  } else {
    init = {
      method: 'POST', signal, headers: { ...headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({ model, prompt, size, quality, n, output_format: format }),
    };
  }
  const t0 = performance.now();
  let res;
  try { res = await fetch(url, init); }
  catch (e) {
    if (e.name === 'AbortError') throw e;
    throw new ApiError('Нет связи с api.openai.com. Проверьте интернет и повторите.');
  }
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new ApiError(humanError(res.status, data));
  if (!data?.data?.length) throw new ApiError('OpenAI вернул пустой ответ.');
  return { images: data.data.map((d) => d.b64_json), usage: data.usage, secs: (performance.now() - t0) / 1000, cost: calcCost(data.usage) };
}
