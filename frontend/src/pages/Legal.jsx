import React, { useState } from 'react'
import { useMe } from '../App.jsx'
import { api, inTelegram, logout, pub } from '../api.js'
import { Logo, Page, useLoad, Wait } from '../ui.jsx'

const TITLES = { terms: 'Пользовательское соглашение', privacy: 'Политика конфиденциальности' }
export function Legal({ doc }) {
  const q = useLoad(() => pub('GET', '/legal/' + doc), [doc])
  const lines = (q.data?.text || '').split('\n').map(x => x.trim()).filter(x => x && x !== TITLES[doc])
  return <Page title={TITLES[doc]} back="/">{!q.data ? <Wait q={q} /> : <article className="card doc">{lines.map((x, i) => /^\d+\.\s/.test(x) ? <h2 key={i}>{x}</h2> : <p key={i}>{x}</p>)}</article>}</Page>
}
// new tab on the web so a half-filled form survives; Telegram has a single window
export const Docs = ({ children }) => { const t = inTelegram ? {} : { target: '_blank', rel: 'noreferrer' }; return <small>{children} <a href="/terms" {...t}>пользовательское соглашение</a> и <a href="/privacy" {...t}>политику конфиденциальности</a>.</small> }

export function Consent() {
  const { reload } = useMe(); const [busy, setBusy] = useState(false); const [err, setErr] = useState('')
  const ok = async () => { setBusy(true); setErr(''); try { await api('POST', '/legal/accept'); await reload() } catch (e) { setErr(e.message); setBusy(false) } }
  return <main className="auth"><header><Logo size={60} /><h1>Условия сервиса</h1></header><section className="card"><p>Чтобы пользоваться кабинетом и оплачивать подписку, нужно принять условия. В соглашении описаны и правила возврата.</p>
    <Docs>Прочитайте</Docs>{err && <div className="note bad" role="alert">{err}</div>}<button className="btn wide" disabled={busy} onClick={ok}>Принимаю условия</button>
    {!inTelegram && <button className="text-btn" onClick={() => { logout(); location.href = '/' }}>Выйти</button>}</section></main>
}
