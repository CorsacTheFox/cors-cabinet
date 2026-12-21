// Telegram SDK is loaded only inside Telegram: telegram.org may be unreachable for a web user without a working VPN.
export let tg = null
export let inTelegram = false

export async function initTelegram() {
  const launched = location.hash.includes('tgWebApp') || !!window.TelegramWebviewProxy || !!sessionStorage.getItem('__telegram__initParams')
  if (!launched) return
  await new Promise(done => {
    const s = document.createElement('script')
    s.src = 'https://telegram.org/js/telegram-web-app.js'
    s.onload = s.onerror = done
    setTimeout(done, 8000)
    document.head.appendChild(s)
  })
  const w = window.Telegram?.WebApp
  if (!w?.initData) return
  tg = w; inTelegram = true
  tg.ready(); tg.expand(); applyTheme()
  tg.onEvent?.('themeChanged', applyTheme)
}

// mode: auto (follows the system, or Telegram inside the mini app) / light / dark, chosen in the profile
const listeners = new Set()
const saved = localStorage.getItem('cab_theme')
export let themeMode = saved === 'dark' || saved === 'light' ? saved : 'auto'
const dark = matchMedia('(prefers-color-scheme: dark)')
const resolve = () => themeMode !== 'auto' ? themeMode : tg?.colorScheme === 'dark' || (!tg?.colorScheme && dark.matches) ? 'dark' : 'light'
export let theme = resolve()
dark.addEventListener?.('change', () => applyTheme())
export function setTheme(mode) { themeMode = mode; localStorage.setItem('cab_theme', mode); applyTheme() }
export function applyTheme() {
  const t = theme = resolve(); document.documentElement.dataset.theme = t
  const bg = t === 'dark' ? '#0A0D16' : '#F6F8FC'
  document.querySelector('meta[name=theme-color]')?.setAttribute('content', bg)
  try { tg?.setHeaderColor(bg); tg?.setBackgroundColor(bg) } catch { /* old client */ }
  listeners.forEach(f => f(t))
}
export const onTheme = f => { f(theme); listeners.add(f); return () => listeners.delete(f) }

// invite code from ?ref=…, kept until an account is created; Telegram passes its own in start_param
const fromUrl = new URLSearchParams(location.search).get('ref')
if (fromUrl && /^[\w-]{3,64}$/.test(fromUrl)) localStorage.setItem('cab_ref', fromUrl)
export const refCode = () => tg?.initDataUnsafe?.start_param || localStorage.getItem('cab_ref') || undefined

let access = null
let refreshing = null
const RT = 'cab_refresh'

async function raw(method, path, body, token) {
  let r
  try {
    r = await fetch('/api' + path, {
      method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    })
  } catch { const e = new Error('Нет связи с сервером. Проверьте интернет и повторите.'); e.status = 0; throw e }
  return { ok: r.ok, status: r.status, data: await r.json().catch(() => ({})) }
}

export function saveTokens(t) { access = t.access_token; localStorage.setItem(RT, t.refresh_token) }
export function logout() {
  const rt = localStorage.getItem(RT)
  if (rt) raw('POST', '/auth/logout', { refresh_token: rt }).catch(() => {})
  localStorage.removeItem(RT); access = null
}
export const hasSession = () => !!localStorage.getItem(RT)

// single flight: refresh tokens rotate, so two parallel refreshes would log the user out
const refresh = () => refreshing ||= doRefresh().finally(() => { refreshing = null })
async function doRefresh() {
  const rt = localStorage.getItem(RT)
  if (rt) {
    const r = await raw('POST', '/auth/refresh', { refresh_token: rt })
    if (r.ok) { saveTokens(r.data); return true }
    if (r.status !== 401 && r.status !== 403) return false
    const other = localStorage.getItem(RT)
    if (other && other !== rt) return doRefresh() // another tab has already got a new one
    localStorage.removeItem(RT)
  }
  access = null
  if (inTelegram) { try { await loginTelegramWebApp(); return true } catch { /* ask to sign in below */ } }
  return false
}
let onExpired = () => {}
export const whenSessionExpires = f => { onExpired = f }

function unwrap(r) {
  if (r.ok) return r.data
  const e = new Error(errText(r.data?.detail, r.status)); e.status = r.status; throw e
}
export async function api(method, path, body) {
  if (!access) await refresh()
  let r = await raw(method, path, body, access)
  if (r.status === 401 && await refresh()) r = await raw(method, path, body, access)
  if (r.status === 401 && !hasSession()) onExpired()
  return unwrap(r)
}
export const pub = async (method, path, body) => unwrap(await raw(method, path, body))

const ERR = {
  'invalid token': 'Сессия закончилась. Войдите заново.', 'no token': 'Сессия закончилась. Войдите заново.',
  'panel unavailable': 'Панель Remnawave не ответила. Попробуйте ещё раз.',
  'wrong email or password': 'Неверная почта или пароль.', 'invalid email': 'Проверьте адрес почты.',
  'password too short': 'Пароль должен быть не короче 8 символов.', 'email already registered': 'Эта почта уже зарегистрирована. Войдите или восстановите пароль.',
  'wrong code': 'Код не подходит. Проверьте цифры из письма.', 'code expired': 'Код устарел. Запросите новый.',
  'too many attempts': 'Слишком много попыток. Запросите новый код.', 'trial already used': 'Вы уже пользовались пробным периодом.',
  'payment provider error': 'Платёжная система не ответила. Попробуйте ещё раз через минуту.', 'terms not accepted': 'Сначала примите пользовательское соглашение. Обновите страницу, чтобы его открыть.', 'user blocked': 'Аккаунт заблокирован. Напишите в поддержку.',
  'wait a minute before requesting another code': 'Новый код можно запросить через минуту.', 'google exchange failed': 'Google не подтвердил вход. Попробуйте ещё раз.',
  'TEST_MODE: panel writes disabled for this user': 'Кабинет работает в тестовом режиме: отвязка устройств для этого аккаунта выключена.',
}
function errText(d, status) {
  if (typeof d === 'string' && ERR[d]) return ERR[d]
  if (Array.isArray(d)) return 'Проверьте введённые данные.'
  return status >= 500 ? 'На сервере что-то сломалось. Попробуйте ещё раз чуть позже.' : typeof d === 'string' && d ? d : 'Не получилось. Попробуйте ещё раз.'
}

export async function loginTelegramWebApp() { saveTokens(await pub('POST', '/auth/telegram/webapp', { init_data: tg.initData, ref: refCode() })) }

// payment page opens outside the mini app, so the app itself waits for the result
export function openPayment(r, nav) {
  if (inTelegram) { tg.openLink(r.payment_url); nav('/payment/wait?p=' + r.payment_id) } else location.href = r.payment_url
}
export function openApp(link) {
  if (inTelegram) tg.openLink(location.origin + '/go.html#' + encodeURIComponent(link)); else location.href = link
}

export const rub = k => (k / 100).toLocaleString('ru-RU', { minimumFractionDigits: k % 100 ? 2 : 0, maximumFractionDigits: 2 }) + ' ₽'
export const day = s => new Date(s).toLocaleDateString('ru-RU', { day: 'numeric', month: 'long', year: 'numeric' }).replace(/ г\.$/, '')
export const when = s => new Date(s).toLocaleString('ru-RU', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
export const gb = b => (b / 1024 ** 3).toLocaleString('ru-RU', { maximumFractionDigits: 1 }) + ' ГБ'
export const plural = (n, a, b, c) => n % 10 === 1 && n % 100 !== 11 ? a : n % 10 >= 2 && n % 10 <= 4 && !(n % 100 >= 12 && n % 100 <= 14) ? b : c
export const days = n => n + ' ' + plural(n, 'день', 'дня', 'дней')
