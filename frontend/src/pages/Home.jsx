import React, { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { useMe } from '../App.jsx'
import { api, day, gb, plural, rub, when } from '../api.js'
import { Confirm, Count, Daily, Icon, Page, Ring, useCopy, useLoad, useToast } from '../ui.jsx'
import { TYPES } from './Balance.jsx'
import { Qr } from './Instructions.jsx'

function Status({ me, traffic, devices }) {
  const s = me.subscription, ms = s ? new Date(s.end_date) - Date.now() : 0, active = s?.status === 'active' && ms > 0
  const left = Math.floor(ms / 864e5), inHours = active && left < 1, soon = active && left < 4
  const n = !active ? 0 : inHours ? Math.max(1, Math.floor(ms / 36e5)) : left
  const unit = inHours ? plural(n, 'час', 'часа', 'часов') : plural(n, 'день', 'дня', 'дней')
  const part = active ? Math.min(1, ms / Math.max(1, new Date(s.end_date) - new Date(s.start_date))) : 0
  const title = !s ? (me.trial_available ? 'Попробуйте бесплатно' : 'Подписки пока нет') : active ? (soon ? 'Подписка скоро закончится' : 'Подписка активна') : 'Подписка закончилась'
  const used = traffic?.used_bytes ?? s?.traffic_used_bytes ?? 0, limit = s?.traffic_limit_gb
  const kv = s && [['Тариф', (s.tariff_name || 'Без названия') + (s.is_trial ? ' (пробный)' : '')], [active ? 'Действует до' : 'Закончилась', day(s.end_date)], ['Начало периода', day(s.start_date)],
    limit ? ['Израсходовано', gb(used) + ' из ' + limit + ' ГБ'] : ['Трафик за 30 дней', traffic ? gb(traffic.month_bytes) : 'Нет данных'], ['Устройства', (devices ? devices.length : '…') + ' из ' + s.device_limit], ['Последняя активность', traffic?.online_at ? when(traffic.online_at) : 'Нет данных']]
  return <section className="card status"><div className="status-top"><Ring value={part} warn={soon} label={active ? 'Осталось ' + n + ' ' + unit : 'Подписка не активна'}><b><Count to={n} /></b><span>{unit}</span></Ring>
    <div className="status-body"><div><h2>{title}</h2><p className="muted">{!s ? (me.trial_available ? 'Включите пробный период, оплата не нужна.' : 'Выберите тариф, и ссылка для подключения появится здесь.') : active ? (soon ? 'Продлите сейчас, оставшиеся дни сохранятся.' : 'Можно подключить ещё устройства или продлить заранее.') : 'Продлите её, чтобы VPN снова заработал.'}</p></div>
      <div className="actions">{!active ? <Link className="btn" to="/tariffs">{!s && me.trial_available ? 'Начать' : s ? 'Возобновить' : 'Выбрать тариф'}</Link>
        : soon ? <><Link className="btn" to="/tariffs">Продлить</Link><Link className="btn quiet" to="/instructions">Подключить</Link></>
          : <><Link className="btn" to="/instructions">Подключить</Link><Link className="btn quiet" to="/tariffs">Продлить</Link></>}</div></div></div>
    {kv && <dl className="kv">{kv.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>}
    {limit > 0 && <div className="meter"><i style={{ width: Math.min(100, used / (limit * 1024 ** 3) * 100) + '%' }} /></div>}</section>
}

function Access({ url }) {
  const copy = useCopy(); const [qr, setQr] = useState(false)
  return <section className="card"><h2>Ссылка подписки</h2><p className="muted">Одна ссылка для всех ваших устройств. Не передавайте её другим.</p><div className="code">{url}</div>
    <div className="actions"><button className="btn" onClick={() => copy(url)}><Icon n="copy" size={18} />Скопировать</button><button className="btn quiet" onClick={() => setQr(true)}><Icon n="qr" size={18} />QR-код</button></div>{qr && <Qr url={url} onClose={() => setQr(false)} />}</section>
}

const names = new Intl.DisplayNames(['ru'], { type: 'region' })
function Servers({ q }) {
  const list = q.data?.servers
  return <section className="card"><div className="head"><h2>Серверы</h2>{list && <small>нагрузка сейчас</small>}</div>
    {!list?.length ? <p className="muted">{q.data || q.err ? 'Состояние серверов сейчас недоступно.' : 'Загружаем…'}</p> : <div className="srv">{list.map(x => <div key={x.country}><div className="sum"><span><i className={'dot' + (x.online ? '' : ' off')} />{names.of(x.country)}</span><span className="muted num">{!x.online ? 'Недоступен' : (x.load < 50 ? 'Свободно' : x.load < 80 ? 'Средне' : 'Занято') + ', ' + x.load + '%'}</span></div><div className="meter" aria-hidden="true"><i style={{ width: (x.online ? x.load : 0) + '%' }} /></div></div>)}</div>}</section>
}

function Traffic({ q }) {
  const d = q.data?.traffic?.daily?.map(x => ({ date: x.date, value: x.bytes }))
  const total = d?.reduce((a, x) => a + x.value, 0)
  return <section className="card">{total ? <Daily title="Трафик за 14 дней" data={d} fmt={gb} summary={'всего ' + gb(total)} /> : <><h2>Трафик за 14 дней</h2><p className="muted">{!q.data && !q.err ? 'Загружаем…' : q.err || !q.data.traffic ? 'Статистика сейчас недоступна.' : 'За это время подключений не было.'}</p></>}</section>
}

function Devices({ limit, q }) {
  const [del, setDel] = useState(null); const toast = useToast()
  const name = d => d.model || d.platform || 'Устройство'
  const list = q.data?.devices || []
  return <section className="rows"><div className="row head"><h2>Устройства</h2>{q.data && <span className="muted num">{list.length} из {limit}</span>}</div>
    {!q.data && !q.err && <div className="row muted">Загружаем…</div>}{q.err && <div className="row"><span className="grow muted">Список устройств сейчас недоступен.</span><button className="btn quiet sm" onClick={q.load}>Повторить</button></div>}
      {q.data && !list.length && <Link className="row" to="/instructions"><i className="glyph"><Icon n="plus" /></i><span><b>Подключите первое устройство</b><small>Телефон, компьютер или телевизор</small></span><Icon n="right" size={18} /></Link>}
      {list.map(d => <div className="row" key={d.hwid}><i className="glyph"><Icon n={/ios|android/i.test(d.platform || '') ? 'phone' : 'laptop'} /></i><span><b>{name(d)}</b><small>{[d.platform, d.os].filter(Boolean).join(' ')}{d.app ? ' · ' + d.app : ''}{d.last_seen ? ' · ' + when(d.last_seen) : ''}</small></span><button className="icon-btn" aria-label={'Отвязать ' + name(d)} onClick={() => setDel(d)}><Icon n="close" size={18} /></button></div>)}
    {del && <Confirm title={'Отвязать ' + name(del) + '?'} text="Место освободится для другого устройства. Если на этом обновить подписку, оно подключится снова." action="Отвязать" danger onClose={() => setDel(null)}
      onYes={async () => { try { await api('DELETE', '/subscription/devices/' + encodeURIComponent(del.hwid)); toast('Устройство отвязано'); q.load() } catch (e) { toast(e.message, true) } setDel(null) }} />}</section>
}

function Recent() {
  const q = useLoad(() => api('GET', '/transactions'))
  return <section className="rows"><div className="row head"><h2>Операции</h2><Link to="/balance">Все</Link></div>
    {!q.data ? <div className="row muted">{q.err ? 'История сейчас недоступна.' : 'Загружаем…'}</div> : !q.data.length ? <div className="row muted">Пополнений и покупок пока нет.</div> : q.data.slice(0, 4).map(t => <div className="row" key={t.id}><span className="grow">{TYPES[t.type] || 'Операция'}<small>{when(t.created_at)}</small></span><b className="num" style={{ color: t.amount_kopeks > 0 ? 'var(--ok)' : undefined }}>{t.amount_kopeks > 0 ? '+' : ''}{rub(t.amount_kopeks)}</b></div>)}</section>
}

export default function Home() {
  const { me } = useMe(); const s = me.subscription, url = s?.status === 'active' ? s.subscription_url : null
  const ov = useLoad(() => api('GET', '/overview')), dv = useLoad(() => api('GET', '/subscription/devices'))
  useEffect(() => { const i = setInterval(() => document.hidden || ov.load(), 60000); return () => clearInterval(i) }, [])
  return <Page wide title={me.first_name ? 'Привет, ' + me.first_name : 'Главная'} action={<span className="actions only-phone" style={{ flexWrap: 'nowrap' }}>{me.is_admin && <Link className="icon-btn" to="/admin" aria-label="Управление"><Icon n="admin" /></Link>}<Link className="icon-btn" to="/profile" aria-label="Профиль"><Icon n="user" /></Link></span>}>
    <div className="dash"><div><Status me={me} traffic={ov.data?.traffic} devices={dv.data?.devices} /><section className="card"><div className="sum"><div><small>Баланс</small><b className="num" style={{ fontSize: 22 }}>{rub(me.balance_kopeks)}</b></div><Link className="btn" to="/balance"><Icon n="plus" size={18} />Пополнить</Link></div></section>{s && <Traffic q={ov} />}{s && <Devices limit={s.device_limit} q={dv} />}</div>
      <div>{url && <Access url={url} />}<Servers q={ov} /><div className="rows"><Link className="row" to="/referral"><i className="glyph"><Icon n="gift" /></i><span className="grow"><b>Пригласить друга</b><small>Бонус на баланс вам и другу</small></span><Icon n="right" size={18} /></Link></div><Recent /></div></div>
  </Page>
}
