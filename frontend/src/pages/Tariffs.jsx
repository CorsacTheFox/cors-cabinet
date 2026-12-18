import React, { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useMe } from '../App.jsx'
import { api, days, rub, tg, inTelegram } from '../api.js'

export function openPayment(url) {
  if (inTelegram) tg.openLink(url); else location.href = url
}

export default function Tariffs() {
  const { me, reload } = useMe(); const nav = useNavigate()
  const [list, setList] = useState([]); const [sel, setSel] = useState({}); const [err, setErr] = useState(''); const [busy, setBusy] = useState(false)
  useEffect(() => { api('GET', '/tariffs').then(l => { setList(l); const t = l.find(x => x.id === me.subscription?.tariff_id) || l[0]; if (t) setSel({ t: t.id, d: t.periods.find(p => p.days === 30)?.days || t.periods[0]?.days }) }) }, [])
  const tariff = list.find(t => t.id === sel.t); const period = tariff?.periods.find(p => p.days === sel.d)
  const cur = me.subscription
  const changing = cur && cur.status === 'active' && cur.tariff_id && cur.tariff_id !== sel.t

  const buy = async () => {
    setErr(''); setBusy(true)
    try {
      const r = await api('POST', '/subscription/buy', { tariff_id: sel.t, days: sel.d })
      if (r.status === 'paid') { await reload(); nav('/') } else openPayment(r.payment_url)
    } catch (e) { setErr(e.message) }
    setBusy(false)
  }
  const trial = async (id) => { setErr(''); try { await api('POST', '/subscription/trial', { tariff_id: id }); await reload(); nav('/instructions') } catch (e) { setErr(e.message) } }
  const short = period ? Math.max(0, period.price_kopeks - me.balance_kopeks) : 0

  return <div className="wrap">
    <h1>Тарифы</h1>
    {list.map(t => <div key={t.id} className="card" style={{ outline: sel.t === t.id ? '2px solid var(--accent)' : 'none', cursor: 'pointer' }}
      onClick={() => setSel({ t: t.id, d: t.periods.some(p => p.days === sel.d) ? sel.d : t.periods[0]?.days })}>
      <div className="row between"><h2>{t.name}</h2>{cur?.tariff_id === t.id && cur.status === 'active' && <span className="badge ok">ваш тариф</span>}</div>
      {t.description && <div className="hint">{t.description}</div>}
      <div className="hint">До {t.device_limit} устройств · {t.traffic_gb ? t.traffic_gb + ' ГБ в месяц' : 'безлимитный трафик'}</div>
      {sel.t === t.id && <div className="periods">{t.periods.map(p => <div key={p.days} className={'period' + (sel.d === p.days ? ' sel' : '')} onClick={e => { e.stopPropagation(); setSel({ t: t.id, d: p.days }) }}>
        <b>{days(p.days)}</b>{rub(p.price_kopeks)}<div className="hint">{rub(Math.round(p.price_kopeks / p.days * 30))}/мес</div></div>)}</div>}
      {me.trial_available && t.trial_available && <button className="btn ghost small" onClick={e => { e.stopPropagation(); trial(t.id) }}>Пробный период {days(t.trial_days)} бесплатно</button>}
    </div>)}
    {period && <div className="card">
      {changing && <div className="hint" style={{ marginBottom: 8 }}>⚠️ Смена тарифа: новый срок начнётся сейчас, остаток текущей подписки не переносится.</div>}
      <div className="row between"><div>К оплате</div><b>{rub(period.price_kopeks)}</b></div>
      {me.balance_kopeks > 0 && <div className="row between hint"><div>С баланса</div><div>−{rub(Math.min(me.balance_kopeks, period.price_kopeks))}</div></div>}
      {err && <div className="err">{err}</div>}
      <button className="btn block" style={{ marginTop: 10 }} onClick={buy} disabled={busy}>{short ? 'Оплатить ' + rub(Math.max(short, 10000)) + ' через СБП' : 'Оплатить с баланса'}</button>
      {short > 0 && short < 10000 && <div className="hint" style={{ marginTop: 6 }}>Минимальный платёж — 100 ₽, остаток останется на балансе.</div>}
    </div>}
  </div>
}
