import React, { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useMe } from '../App.jsx'
import { api, days, openPayment, rub } from '../api.js'
import { Icon, Page, Tabs, useLoad, useToast, Wait } from '../ui.jsx'

const MIN_PAY = 10000
export default function Tariffs() {
  const { me, reload } = useMe(); const nav = useNavigate(); const toast = useToast()
  const q = useLoad(() => api('GET', '/tariffs')); const [tid, setTid] = useState(null); const [d, setD] = useState(30); const [busy, setBusy] = useState(false); const [err, setErr] = useState('')
  const cur = me.subscription, active = cur?.status === 'active'
  const list = q.data || []
  const t = list.find(x => x.id === tid) || list.find(x => x.id === cur?.tariff_id) || (me.trial_available && list.find(x => x.trial_available)) || list[0]
  const p = t?.periods.find(x => x.days === d) || t?.periods[0]
  useEffect(() => { setErr('') }, [tid, d])
  if (!q.data) return <Page title="Тарифы"><Wait q={q} /></Page>
  if (!t || !p) return <Page title="Тарифы"><div className="card empty"><h2>Сейчас нет доступных тарифов</h2><p className="muted">Напишите в поддержку, мы поможем.</p></div></Page>

  const monthly = x => x.price_kopeks / x.days * 30
  const base = t.periods.find(x => x.days === 30)
  const save = x => base && x.days > 30 ? Math.floor((1 - monthly(x) / monthly(base)) * 100) : 0
  const fromBalance = Math.min(me.balance_kopeks, p.price_kopeks), due = p.price_kopeks - fromBalance, pay = due ? Math.max(due, MIN_PAY) : 0
  const same = active && cur.tariff_id === t.id, switching = active && !same
  const act = async fn => { setErr(''); setBusy(true); try { await fn() } catch (e) { setErr(e.message) } setBusy(false) }
  const buy = () => act(async () => {
    const r = await api('POST', '/subscription/buy', { tariff_id: t.id, days: p.days })
    if (r.status === 'paid') { await reload(); toast('Подписка оформлена'); nav('/') } else openPayment(r, nav)
  })
  const trial = () => act(async () => { await api('POST', '/subscription/trial', { tariff_id: t.id }); await reload(); toast('Пробный период включён'); nav('/instructions') })

  return <Page title={same ? 'Продление' : 'Тарифы'}>
    {list.length > 1 && <Tabs label="Тариф" items={list.map(x => [x.id, x.name])} value={t.id} onChange={setTid} />}
    {me.trial_available && t.trial_available && <section className="card"><div><h2>{days(t.trial_days)} бесплатно</h2><p className="muted">Проверьте, как всё работает. Оплата не нужна.</p></div><button className="btn" disabled={busy} onClick={trial}>Включить пробный период</button></section>}
    <section className="card">
      {t.description && <p className="muted">{t.description}</p>}
      <ul className="facts"><li><Icon n="check" size={18} />До {t.device_limit} устройств</li><li><Icon n="check" size={18} />{t.traffic_gb ? t.traffic_gb + ' ГБ в месяц' : 'Трафик без ограничений'}</li></ul>
      <fieldset className="periods" aria-label="Срок">{t.periods.map(x => <label className="period" key={x.days}><input type="radio" name="period" checked={x.days === p.days} onChange={() => setD(x.days)} />
        <span className="name">{days(x.days)}{save(x) > 0 && <span className="tag ok">−{save(x)}%</span>}</span>
        <span className="price num"><b>{rub(x.price_kopeks)}</b>{x.days > 30 && <small>{rub(Math.round(monthly(x) / 100) * 100)} / 30 дн.</small>}</span></label>)}</fieldset>
    </section>
    <section className="card">
      {switching && <div className="note">Новый тариф начнётся сразу. Оставшиеся дни «{cur.tariff_name || 'текущего тарифа'}» не переносятся.</div>}
      {fromBalance > 0 && <><div className="sum muted"><span>{t.name}, {days(p.days)}</span><span className="num">{rub(p.price_kopeks)}</span></div><div className="sum muted"><span>С баланса</span><span className="num">−{rub(fromBalance)}</span></div></>}
      <div className="sum total"><span>К оплате</span><span className="num">{rub(pay)}</span></div>
      {pay > due && <small>Минимальный платёж {rub(MIN_PAY)}. Лишние {rub(pay - due)} останутся на балансе.</small>}
      {err && <div className="note bad" role="alert">{err}</div>}
      <button className="btn wide" disabled={busy} onClick={buy}>{busy ? 'Секунду…' : pay ? 'Оплатить через СБП' : 'Оплатить с баланса'}</button>
    </section>
  </Page>
}
