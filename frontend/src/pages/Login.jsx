import React, { useEffect, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { pub, refCode, saveTokens } from '../api.js'
import { Field, Logo } from '../ui.jsx'
import { Docs } from './Legal.jsx'

const MODES = {
  login: ['Вход по почте', 'Войти'], register: ['Новый аккаунт', 'Получить код'], verify: ['Код из письма', 'Подтвердить почту'],
  forgot: ['Восстановление пароля', 'Получить код'], reset: ['Новый пароль', 'Сохранить и войти'],
}

/* Login through the bot: no widget, so it needs neither a BotFather domain nor telegram.org in the browser. */
function useTelegramLogin(onDone, setErr) {
  const [link, setLink] = useState(null); const timer = useRef(); const alive = useRef(true)
  useEffect(() => { alive.current = true; return () => { alive.current = false; clearTimeout(timer.current) } }, [])
  const start = async () => {
    setErr(''); clearTimeout(timer.current)
    const w = window.open('', '_blank')
    try {
      const r = await pub('POST', '/auth/deeplink/start', { ref: refCode() })
      if (w) { w.opener = null; w.location.href = r.url }
      setLink(r.url)
      const poll = async () => {
        try {
          const p = await pub('POST', '/auth/deeplink/poll', { token: r.token })
          if (!alive.current) return
          if (p.status === 'ok') { saveTokens(p); return onDone() }
        } catch (e) { if (!alive.current) return; if (e.status === 410) { setLink(null); return setErr('Время на вход вышло. Нажмите кнопку ещё раз.') } }
        timer.current = setTimeout(poll, 2000)
      }
      poll()
    } catch (e) { w?.close(); setErr(e.message) }
  }
  return { link, start, cancel: () => { clearTimeout(timer.current); setLink(null) } }
}

export default function Login({ onDone }) {
  const [google, setGoogle] = useState(false); const [mode, setMode] = useState('login')
  const [f, setF] = useState({ email: '', password: '', code: '' }); const [err, setErr] = useState(''); const [busy, setBusy] = useState(false)
  const telegram = useTelegramLogin(onDone, setErr)
  useEffect(() => { document.title = 'Вход · Cors.Connect'; pub('GET', '/auth/config').then(c => setGoogle(c.google)).catch(() => {}) }, [])
  const go = m => { setMode(m); setErr('') }
  const inp = (k, p) => <input value={f[k]} onChange={e => setF({ ...f, [k]: e.target.value })} required {...p} />
  const run = async fn => { setErr(''); setBusy(true); try { await fn() } catch (e) { setErr(e.message) } setBusy(false) }
  const submit = e => { e.preventDefault(); run(async () => {
    if (mode === 'register') { await pub('POST', '/auth/email/register', f); return go('verify') }
    if (mode === 'forgot') { await pub('POST', '/auth/password/forgot', f); setF({ ...f, password: '' }); return go('reset') }
    saveTokens(await pub('POST', { login: '/auth/email/login', verify: '/auth/email/verify', reset: '/auth/password/reset' }[mode], { ...f, ref: refCode() })); onDone()
  }) }
  const hasCode = mode === 'verify' || mode === 'reset'
  return <main className="auth">
    <header><Logo size={68} /><div><h1>Cors.Connect</h1><p className="muted">Подписка, оплата и помощь с подключением</p></div></header>
    <section className="card">
      {telegram.link ? <><div><h2>Подтвердите вход в Telegram</h2><p className="muted">Нажмите «Запустить» в боте, затем «Войти». Эта страница откроется сама.</p></div>
        <div className="actions"><a className="btn" href={telegram.link} target="_blank" rel="noreferrer">Открыть бота</a><button className="btn quiet" onClick={telegram.cancel}>Отмена</button></div></>
        : <button className="btn wide" onClick={telegram.start}>Войти через Telegram</button>}
      {google && !telegram.link && <button className="btn quiet wide" disabled={busy} onClick={() => run(async () => { location.href = (await pub('GET', '/auth/google/url')).url })}>Войти через Google</button>}
      <div className="or">или</div>
      <form onSubmit={submit}>
        <h2>{MODES[mode][0]}</h2>
        {hasCode ? <><p className="muted">{mode === 'verify' ? 'Отправили код на ' + f.email + '.' : 'Если аккаунт с почтой ' + f.email + ' есть, код уже в письме.'} Проверьте и папку «Спам».</p>
          <Field label="Код">{inp('code', { inputMode: 'numeric', autoComplete: 'one-time-code', maxLength: 6, autoFocus: true })}</Field></>
          : <Field label="Почта">{inp('email', { type: 'email', autoComplete: 'email' })}</Field>}
        {['login', 'register', 'reset'].includes(mode) && <Field label="Пароль" hint={mode !== 'login' && 'Не короче 8 символов'}>{inp('password', { type: 'password', minLength: mode === 'login' ? undefined : 8, autoComplete: mode === 'login' ? 'current-password' : 'new-password' })}</Field>}
        {err && <div className="note bad" role="alert">{err}</div>}
        <button className="btn wide" disabled={busy}>{busy ? 'Секунду…' : MODES[mode][1]}</button>
      </form>
      <div className="split">{mode === 'login' ? <><button className="text-btn" onClick={() => go('register')}>Создать аккаунт</button><button className="text-btn" onClick={() => go('forgot')}>Забыли пароль?</button></> : <button className="text-btn" onClick={() => go('login')}>Вернуться ко входу</button>}</div>
    </section>
    <div style={{ textAlign: 'center' }}><Docs>Используя кабинет, вы принимаете</Docs></div>
  </main>
}

export function OAuthCallback({ onDone }) {
  const nav = useNavigate(); const [err, setErr] = useState(''); const once = useRef(false)
  useEffect(() => {
    if (once.current) return; once.current = true
    const q = new URLSearchParams(location.search)
    if (!q.get('code')) return setErr('Вход через Google отменён.')
    pub('POST', '/auth/google/callback', { code: q.get('code'), state: q.get('state') || '', ref: refCode() }).then(async t => { saveTokens(t); await onDone(); nav('/', { replace: true }) }).catch(e => setErr(e.message))
  }, [])
  return <main className="auth"><header><Logo size={64} />{err ? <><h1>Войти не получилось</h1><p className="muted">{err}</p><Link className="btn" to="/">Ко входу</Link></> : <p className="muted" role="status">Входим через Google…</p>}</header></main>
}
