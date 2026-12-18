const tg = window.Telegram?.WebApp
export const inTelegram = !!tg?.initData

let access = null
const RT = 'cab_refresh'

async function raw(method, path, body, token) {
  const r = await fetch('/api' + path, {
    method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  })
  const data = await r.json().catch(() => ({}))
  return { ok: r.ok, status: r.status, data }
}

export function saveTokens(t) {
  access = t.access_token
  localStorage.setItem(RT, t.refresh_token)
}
export function logout() {
  const rt = localStorage.getItem(RT)
  if (rt) raw('POST', '/auth/logout', { refresh_token: rt })
  localStorage.removeItem(RT); access = null
}
export const hasSession = () => !!localStorage.getItem(RT)

async function refresh() {
  const rt = localStorage.getItem(RT)
  if (!rt) return false
  const r = await raw('POST', '/auth/refresh', { refresh_token: rt })
  if (!r.ok) { localStorage.removeItem(RT); return false }
  saveTokens(r.data); return true
}

export async function api(method, path, body) {
  if (!access) await refresh()
  let r = await raw(method, path, body, access)
  if (r.status === 401 && await refresh()) r = await raw(method, path, body, access)
  if (!r.ok) {
    const e = new Error(errText(r.data?.detail) || 'Ошибка ' + r.status); e.status = r.status; throw e
  }
  return r.data
}
export const pub = async (method, path, body) => {
  const r = await raw(method, path, body)
  if (!r.ok) { const e = new Error(errText(r.data?.detail) || 'Ошибка ' + r.status); e.status = r.status; throw e }
  return r.data
}

const ERR = {
  'wrong email or password': 'Неверная почта или пароль', 'invalid email': 'Некорректная почта',
  'password too short': 'Пароль должен быть не короче 8 символов', 'email already registered': 'Эта почта уже зарегистрирована',
  'wrong code': 'Неверный код', 'code expired': 'Код устарел, запросите новый', 'too many attempts': 'Слишком много попыток',
  'trial already used': 'Пробный период уже использован', 'payment provider error': 'Платёжная система не ответила, попробуйте позже',
  'user blocked': 'Аккаунт заблокирован',
}
function errText(d) {
  if (!d) return ''
  if (typeof d === 'string') return ERR[d] || (d.startsWith('wait a minute') ? 'Подождите минуту перед повторной отправкой' : d)
  return Array.isArray(d) ? 'Проверьте введённые данные' : ''
}

export async function loginTelegramWebApp() {
  saveTokens(await pub('POST', '/auth/telegram/webapp', { init_data: tg.initData }))
}

export const rub = k => (k / 100).toLocaleString('ru-RU', { maximumFractionDigits: 2 }) + ' ₽'
export const date = s => new Date(s).toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' })
export const gb = b => (b / 1024 ** 3).toFixed(1) + ' ГБ'
export const days = n => n + ' ' + (n % 10 === 1 && n % 100 !== 11 ? 'день' : [2, 3, 4].includes(n % 10) && ![12, 13, 14].includes(n % 100) ? 'дня' : 'дней')
export { tg }
