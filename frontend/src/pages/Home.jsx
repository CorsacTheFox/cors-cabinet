import React, { useState } from 'react'
import { Link } from 'react-router-dom'
import { useMe } from '../App.jsx'
import { api, day, days, gb, plural, rub } from '../api.js'
import { Confirm, Icon, Page, Ring, useLoad, useToast } from '../ui.jsx'

function Hero({ me }) {
  const s = me.subscription
  if (!s) return <section className="hero"><Ring value={0} label="Подписки нет"><b>0</b><span>дней</span></Ring>
    <div className="hero-body"><div><h2>{me.trial_available ? 'Попробуйте бесплатно' : 'Подписки пока нет'}</h2><p>{me.trial_available ? 'Включите пробный период, оплата не нужна.' : 'Выберите тариф, и ссылка для подключения появится здесь.'}</p></div>
      <div className="actions"><Link className="btn white" to="/tariffs">{me.trial_available ? 'Начать' : 'Выбрать тариф'}</Link></div></div></section>
  const ms = new Date(s.end_date) - Date.now(), active = s.status === 'active' && ms > 0
  const hours = Math.max(1, Math.floor(ms / 36e5)), left = Math.floor(ms / 864e5), inHours = active && left < 1
  const n = active ? (inHours ? hours : left) : 0
  const unit = inHours ? plural(n, 'час', 'часа', 'часов') : plural(n, 'день', 'дня', 'дней')
  const part = active ? Math.min(1, ms / Math.max(1, new Date(s.end_date) - new Date(s.start_date))) : 0
  const soon = active && left < 4
  return <section className={'hero' + (active ? '' : ' off')}>
    <Ring value={part} label={active ? 'Осталось ' + n + ' ' + unit : 'Подписка закончилась'}><b>{n}</b><span>{unit}</span></Ring>
    <div className="hero-body"><div><h2>{active ? (soon ? 'Подписка скоро закончится' : 'Подписка активна') : 'Подписка закончилась'}</h2>
      <p>{[s.tariff_name, s.is_trial && 'пробный период'].filter(Boolean).join(', ')}{s.tariff_name || s.is_trial ? ' · ' : ''}{active ? 'до ' : ''}{day(s.end_date)}</p></div>
      <div className="actions">{!active ? <Link className="btn white" to="/tariffs">Возобновить</Link>
        : soon ? <><Link className="btn white" to="/tariffs">Продлить</Link><Link className="btn glass" to="/instructions">Подключить</Link></>
          : <><Link className="btn white" to="/instructions">Подключить</Link><Link className="btn glass" to="/tariffs">Продлить</Link></>}</div></div>
  </section>
}

function Devices({ limit }) {
  const q = useLoad(() => api('GET', '/subscription/devices')); const [del, setDel] = useState(null); const toast = useToast()
  const name = d => d.model || d.platform || 'Устройство'
  if (!q.data && !q.err) return null
  const list = q.data?.devices || []
  return <><div className="sec"><h2>Устройства</h2>{q.data && <span className="muted num">{list.length} из {limit}</span>}</div>
    <div className="rows">{q.err && <div className="row"><span className="grow muted">Список устройств сейчас недоступен.</span><button className="btn quiet sm" onClick={q.load}>Повторить</button></div>}
      {q.data && !list.length && <Link className="row" to="/instructions"><i className="glyph"><Icon n="plus" /></i><span><b>Подключите первое устройство</b><small>Телефон, компьютер или телевизор</small></span><Icon n="right" size={18} /></Link>}
      {list.map(d => <div className="row" key={d.hwid}><i className="glyph"><Icon n={/ios|android/i.test(d.platform || '') ? 'phone' : 'laptop'} /></i><span><b>{name(d)}</b><small>{[d.platform, d.os].filter(Boolean).join(' ')}{d.app ? ' · ' + d.app : ''}</small></span><button className="icon-btn" aria-label={'Отвязать ' + name(d)} onClick={() => setDel(d)}><Icon n="close" size={18} /></button></div>)}</div>
    {del && <Confirm title={'Отвязать ' + name(del) + '?'} text="Место освободится для другого устройства. Если на этом обновить подписку, оно подключится снова." action="Отвязать" danger onClose={() => setDel(null)}
      onYes={async () => { try { await api('DELETE', '/subscription/devices/' + encodeURIComponent(del.hwid)); toast('Устройство отвязано'); q.load() } catch (e) { toast(e.message, true) } setDel(null) }} />}</>
}

export default function Home() {
  const { me } = useMe(); const s = me.subscription
  const used = s?.traffic_limit_gb ? Math.min(100, s.traffic_used_bytes / (s.traffic_limit_gb * 1024 ** 3) * 100) : 0
  return <Page title={me.first_name ? 'Привет, ' + me.first_name : 'Главная'} action={<span className="actions only-phone" style={{ flexWrap: 'nowrap' }}>{me.is_admin && <Link className="icon-btn" to="/admin" aria-label="Управление"><Icon n="admin" /></Link>}<Link className="icon-btn" to="/profile" aria-label="Профиль"><Icon n="user" /></Link></span>}>
    <Hero me={me} />
    {s?.traffic_limit_gb > 0 && <div className="card"><div className="sum"><b>Трафик за месяц</b><span className="num muted">{gb(s.traffic_used_bytes)} из {s.traffic_limit_gb} ГБ</span></div><div className="meter"><i style={{ width: used + '%' }} /></div></div>}
    <div className="rows"><Link className="row" to="/balance"><span className="grow"><small>Баланс</small><b className="num" style={{ fontSize: 20 }}>{rub(me.balance_kopeks)}</b></span><span className="btn quiet sm">Пополнить</span></Link></div>
    {s && <Devices limit={s.device_limit} />}
  </Page>
}
