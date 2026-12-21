import React, { useEffect, useRef, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { useMe } from '../App.jsx'
import { api, openPayment, rub, when } from '../api.js'
import { Field, Logo, Page, Tabs, useLoad, Wait } from '../ui.jsx'
import { Docs } from './Legal.jsx'

export const TYPES = { deposit: 'Пополнение', subscription_payment: 'Подписка', referral_reward: 'Бонус за приглашение', manual: 'Корректировка', gift_payment: 'Подарок', withdrawal: 'Вывод' }
// Bedolaga stored some charges without a minus, so the sign comes from the type
const SPENT = ['subscription_payment', 'gift_payment', 'withdrawal']
export const Operation = ({ t }) => {
  if (t.type === 'payment') return <div className="row"><span className="grow"><b>Пополнение не оплачено</b><small>{when(t.created_at)} · {t.status === 'PENDING' ? 'ждёт оплаты' : t.status === 'CHARGEBACKED' ? 'возврат' : 'отменено'}</small></span><b className="num" style={{ color: 'var(--muted)', fontWeight: 400 }}>{rub(t.amount_kopeks)}</b></div>
  const sum = SPENT.includes(t.type) ? -Math.abs(t.amount_kopeks) : t.amount_kopeks
  return <div className="row"><span className="grow"><b>{TYPES[t.type] || 'Операция'}</b><small>{when(t.created_at)}{t.description ? ' · ' + t.description : ''}</small></span><b className="num" style={{ color: sum > 0 ? 'var(--ok)' : undefined }}>{sum > 0 ? '+' : ''}{rub(sum)}</b></div>
}
export default function Balance() {
  const { me } = useMe(); const nav = useNavigate(); const q = useLoad(() => api('GET', '/transactions'))
  const [sum, setSum] = useState('300'); const [busy, setBusy] = useState(false); const [err, setErr] = useState('')
  const n = Number(sum), ok = n >= 1 && n <= 50000
  const pay = async e => { e.preventDefault(); setBusy(true); setErr(''); try { openPayment(await api('POST', '/balance/topup', { amount_kopeks: Math.round(n * 100) }), nav) } catch (e) { setErr(e.message) } setBusy(false) }
  return <Page title="Баланс" back="/">
    <form className="card" onSubmit={pay}><div><small>Сейчас на счёте</small><div className="num" style={{ fontSize: 34, fontWeight: 700, letterSpacing: '-.02em' }}>{rub(me.balance_kopeks)}</div></div>
      <Tabs label="Сумма" items={['150', '300', '500', '1000'].map(v => [v, v + ' ₽'])} value={sum} onChange={setSum} />
      <Field label="Сумма, ₽" hint="От 1 до 50 000 ₽"><input type="number" inputMode="decimal" min="1" max="50000" step="0.01" value={sum} onChange={e => setSum(e.target.value)} required /></Field>
      {err && <div className="note bad" role="alert">{err}</div>}
      <button className="btn wide" disabled={busy || !ok}>{busy ? 'Секунду…' : 'Пополнить через СБП'}</button><Docs>Оплачивая, вы принимаете</Docs></form>
    <div className="sec"><h2>История</h2></div>
    {!q.data ? <Wait q={q} /> : !q.data.length ? <div className="card empty muted">Здесь появятся пополнения и покупки.</div> :
      <div className="rows">{q.data.map(t => <Operation key={t.id} t={t} />)}</div>}
  </Page>
}

/* /payment/success|failed is where the provider returns the browser; /payment/wait is the mini app waiting alongside */
export function PaymentResult() {
  const { result } = useParams(); const { me, reload } = useMe(); const pid = new URLSearchParams(location.search).get('p')
  const [st, setSt] = useState(result === 'failed' ? 'failed' : 'wait'); const [sum, setSum] = useState(0); const timer = useRef()
  useEffect(() => {
    if (!me || !pid || result === 'failed') return
    let n = 0, alive = true
    const tick = async () => {
      try { const p = await api('GET', '/payments/' + encodeURIComponent(pid)); if (!alive) return; setSum(p.amount_kopeks)
        if (p.is_paid) { setSt('paid'); return reload() } if (p.status !== 'PENDING') return setSt('failed') } catch { /* keep waiting */ }
      if (alive) { if (++n === 20) setSt('long'); timer.current = setTimeout(tick, n < 20 ? 3000 : 10000) }
    }
    tick(); return () => { alive = false; clearTimeout(timer.current) }
  }, [])
  const [h, text] = !me && st !== 'failed' ? ['Вернитесь в кабинет', 'Статус оплаты появится там, где вы её начали. Если платили из Telegram, просто вернитесь в бота.'] : {
    wait: ['Ждём оплату', 'Как только банк подтвердит платёж, страница обновится.'], long: ['Банк ещё не подтвердил платёж', 'Иногда это занимает до 10 минут. Страницу можно закрыть, деньги зачислятся сами.'],
    paid: ['Оплата прошла', rub(sum) + ' получены.'], failed: ['Оплата не прошла', 'Попробуйте ещё раз. Если деньги списались, напишите в поддержку.'],
  }[st]
  return <main className="auth"><header role="status"><Logo size={68} /><div><h1>{h}</h1><p className="muted" style={{ marginTop: 8 }}>{text}</p></div></header>
    <div className="actions">{st === 'failed' && me && <Link className="btn" to="/tariffs">К тарифам</Link>}<Link className={'btn' + (st === 'paid' || !me ? '' : ' quiet')} to="/">{me ? 'На главную' : 'Открыть кабинет'}</Link></div></main>
}
