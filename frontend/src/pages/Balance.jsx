import React, { useEffect, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { useMe } from '../App.jsx'
import { api, date, rub } from '../api.js'
import { openPayment } from './Tariffs.jsx'

const TYPES = { deposit: 'Пополнение', subscription_payment: 'Оплата подписки', referral_reward: 'Реферальный бонус', manual: 'Корректировка', gift_payment: 'Подарок', withdrawal: 'Вывод' }

export default function Balance() {
  const { me } = useMe()
  const [sum, setSum] = useState(300); const [tx, setTx] = useState([]); const [err, setErr] = useState('')
  useEffect(() => { api('GET', '/transactions').then(setTx) }, [])
  const pay = async () => { setErr(''); try { openPayment((await api('POST', '/balance/topup', { amount_kopeks: Math.round(sum * 100) })).payment_url) } catch (e) { setErr(e.message) } }
  return <div className="wrap">
    <h1>Баланс: {rub(me.balance_kopeks)}</h1>
    <div className="card">
      <h2>Пополнить через СБП</h2>
      <div className="row">{[150, 300, 500, 1000].map(v => <button key={v} className={'btn small' + (sum === v ? '' : ' ghost')} onClick={() => setSum(v)}>{v} ₽</button>)}</div>
      <input type="number" min="100" value={sum} onChange={e => setSum(+e.target.value)} style={{ marginTop: 10 }} />
      {err && <div className="err">{err}</div>}
      <button className="btn block" onClick={pay} disabled={sum < 100}>Пополнить на {sum} ₽</button>
    </div>
    <div className="card"><h2>История</h2>
      {tx.length === 0 && <div className="hint">Операций пока нет.</div>}
      <table><tbody>{tx.map(t => <tr key={t.id}><td>{date(t.created_at)}<div className="hint">{TYPES[t.type] || t.type}{t.description ? ' · ' + t.description : ''}</div></td>
        <td style={{ textAlign: 'right', color: t.amount_kopeks > 0 ? 'var(--ok)' : undefined }}>{t.amount_kopeks > 0 ? '+' : ''}{rub(t.amount_kopeks)}</td></tr>)}</tbody></table>
    </div>
  </div>
}

export function PaymentResult() {
  const { result } = useParams(); const { reload } = useMe()
  const pid = new URLSearchParams(location.search).get('p')
  const [st, setSt] = useState(null)
  useEffect(() => {
    if (!pid || result !== 'success') return
    let n = 0
    const tick = async () => {
      try { const p = await api('GET', '/payments/' + pid); setSt(p); if (p.is_paid) { reload(); return } } catch { }
      if (++n < 40) setTimeout(tick, 3000)
    }
    tick()
  }, [])
  return <div className="wrap center" style={{ paddingTop: 40 }}>
    {result !== 'success' ? <><h1>Оплата не прошла</h1><p className="hint">Деньги не списаны. Попробуйте ещё раз.</p></> :
      st?.is_paid ? <><h1>✅ Оплата получена</h1><p className="hint">{rub(st.amount_kopeks)} зачислено.</p></> :
        <><h1>Проверяем оплату…</h1><p className="hint">Обычно это занимает до минуты.</p></>}
    <Link className="btn" to="/">На главную</Link>
  </div>
}
