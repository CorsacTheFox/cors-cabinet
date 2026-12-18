import React, { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { pub, saveTokens } from '../api.js'

function TelegramWidget({ bot, onDone }) {
  const ref = useRef(null)
  useEffect(() => {
    if (!bot || !ref.current) return
    window.onTgAuth = async (u) => { try { saveTokens(await pub('POST', '/auth/telegram/widget', u)); onDone() } catch (e) { alert(e.message) } }
    const s = document.createElement('script')
    s.src = 'https://telegram.org/js/telegram-widget.js?22'
    s.async = true
    s.setAttribute('data-telegram-login', bot)
    s.setAttribute('data-size', 'large')
    s.setAttribute('data-radius', '10')
    s.setAttribute('data-onauth', 'onTgAuth(user)')
    s.setAttribute('data-request-access', 'write')
    ref.current.innerHTML = ''
    ref.current.appendChild(s)
  }, [bot])
  return <div ref={ref} className="center" style={{ minHeight: 44 }} />
}

export default function Login({ onDone }) {
  const [cfg, setCfg] = useState({})
  const [mode, setMode] = useState('login') // login | register | verify | forgot | reset
  const [f, setF] = useState({ email: '', password: '', code: '' })
  const [err, setErr] = useState(''); const [info, setInfo] = useState(''); const [busy, setBusy] = useState(false)
  useEffect(() => { pub('GET', '/auth/config').then(setCfg).catch(() => {}) }, [])
  const set = k => e => setF({ ...f, [k]: e.target.value })
  const run = async (fn) => { setErr(''); setInfo(''); setBusy(true); try { await fn() } catch (e) { setErr(e.message) } setBusy(false) }

  const submit = e => { e.preventDefault(); run(async () => {
    if (mode === 'login') { saveTokens(await pub('POST', '/auth/email/login', f)); onDone() }
    if (mode === 'register') { await pub('POST', '/auth/email/register', f); setMode('verify'); setInfo('Мы отправили код на ' + f.email) }
    if (mode === 'verify') { saveTokens(await pub('POST', '/auth/email/verify', f)); onDone() }
    if (mode === 'forgot') { await pub('POST', '/auth/password/forgot', f); setMode('reset'); setInfo('Если такая почта есть, мы отправили на неё код') }
    if (mode === 'reset') { saveTokens(await pub('POST', '/auth/password/reset', f)); onDone() }
  }) }
  const google = () => run(async () => { location.href = (await pub('GET', '/auth/google/url')).url })

  return <div className="wrap" style={{ maxWidth: 420, paddingTop: 40 }}>
    <h1 className="center">Cors.Connect</h1>
    <div className="card">
      <h2>Войти через Telegram</h2>
      <TelegramWidget bot={cfg.bot_username} onDone={onDone} />
    </div>
    <div className="card">
      <form onSubmit={submit}>
        <h2>{{ login: 'Вход по почте', register: 'Регистрация', verify: 'Подтверждение почты', forgot: 'Восстановление пароля', reset: 'Новый пароль' }[mode]}</h2>
        {['login', 'register', 'forgot'].includes(mode) && <input type="email" placeholder="Почта" value={f.email} onChange={set('email')} required autoComplete="email" />}
        {['verify', 'reset'].includes(mode) && <input inputMode="numeric" placeholder="Код из письма" value={f.code} onChange={set('code')} required />}
        {['login', 'register', 'reset'].includes(mode) && <input type="password" placeholder={mode === 'login' ? 'Пароль' : 'Пароль (от 8 символов)'} value={f.password} onChange={set('password')} required autoComplete={mode === 'login' ? 'current-password' : 'new-password'} />}
        {err && <div className="err">{err}</div>}{info && <div className="okmsg">{info}</div>}
        <button className="btn block" disabled={busy}>{{ login: 'Войти', register: 'Получить код', verify: 'Подтвердить', forgot: 'Отправить код', reset: 'Сохранить и войти' }[mode]}</button>
      </form>
      <div className="row between" style={{ marginTop: 10 }}>
        {mode !== 'login' ? <a href="#" onClick={e => { e.preventDefault(); setMode('login') }}>Вход</a> : <a href="#" onClick={e => { e.preventDefault(); setMode('register') }}>Регистрация</a>}
        {mode === 'login' && <a href="#" onClick={e => { e.preventDefault(); setMode('forgot') }}>Забыли пароль?</a>}
      </div>
    </div>
    {cfg.google && <button className="btn ghost block" onClick={google} disabled={busy}>Войти через Google</button>}
  </div>
}

export function OAuthCallback({ onDone }) {
  const nav = useNavigate(); const [err, setErr] = useState('')
  useEffect(() => {
    const q = new URLSearchParams(location.search)
    pub('POST', '/auth/google/callback', { code: q.get('code'), state: q.get('state') })
      .then(async t => { saveTokens(t); await onDone(); nav('/', { replace: true }) })
      .catch(e => setErr(e.message))
  }, [])
  return <div className="wrap center">{err ? <><div className="err">{err}</div><a href="/">На главную</a></> : 'Входим…'}</div>
}
