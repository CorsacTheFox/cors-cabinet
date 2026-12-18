import React, { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import QRCode from 'qrcode'
import { useMe } from '../App.jsx'
import { api, date, gb, logout, rub, inTelegram, tg } from '../api.js'

function SubLink({ url }) {
  const [qr, setQr] = useState(''); const [copied, setCopied] = useState(false); const [show, setShow] = useState(false)
  useEffect(() => { if (url) QRCode.toDataURL(url, { margin: 1, width: 220 }).then(setQr) }, [url])
  const copy = async () => { await navigator.clipboard.writeText(url); setCopied(true); setTimeout(() => setCopied(false), 1500) }
  return <div>
    <div className="row" style={{ marginTop: 10 }}>
      <button className="btn" onClick={copy}>{copied ? 'Скопировано ✓' : 'Скопировать ссылку'}</button>
      <button className="btn ghost" onClick={() => setShow(!show)}>{show ? 'Скрыть QR' : 'QR-код'}</button>
      <a className="btn ghost" href={'happ://add/' + url}>Открыть в Happ</a>
    </div>
    {show && qr && <div className="center" style={{ marginTop: 12 }}><img src={qr} alt="QR" style={{ borderRadius: 10, background: '#fff', padding: 6 }} /></div>}
  </div>
}

function Devices({ limit }) {
  const [list, setList] = useState(null); const [err, setErr] = useState('')
  const load = () => api('GET', '/subscription/devices').then(d => setList(d.devices)).catch(e => setErr(e.message))
  useEffect(() => { load() }, [])
  const del = async h => { if (!confirm('Отвязать устройство?')) return; try { await api('DELETE', '/subscription/devices/' + encodeURIComponent(h)); load() } catch (e) { setErr(e.message) } }
  return <div className="card">
    <h2>Устройства {list && <span className="hint">{list.length} из {limit}</span>}</h2>
    {err && <div className="err">{err}</div>}
    {list?.length === 0 && <div className="hint">Пока ни одного устройства не подключено.</div>}
    {list?.map(d => <div key={d.hwid} className="row between" style={{ padding: '6px 0' }}>
      <div>{d.model || d.platform || 'Устройство'} <span className="hint">{d.platform} {d.os} · {d.app}</span></div>
      <button className="btn small ghost" onClick={() => del(d.hwid)}>Отвязать</button>
    </div>)}
  </div>
}

export default function Home() {
  const { me, reload } = useMe()
  const s = me.subscription
  const active = s?.status === 'active'
  const left = s ? Math.max(0, Math.ceil((new Date(s.end_date) - Date.now()) / 864e5)) : 0
  return <div className="wrap">
    <div className="row between"><h1>Привет{me.first_name ? ', ' + me.first_name : ''}!</h1>
      {!inTelegram && <a href="#" className="hint" onClick={e => { e.preventDefault(); logout(); location.href = '/' }}>Выйти</a>}</div>
    <div className="card">
      <div className="row between"><h2>Подписка</h2>{s && <span className={'badge ' + (active ? (left <= 3 ? 'warn' : 'ok') : 'bad')}>{active ? 'активна' : 'истекла'}</span>}</div>
      {!s && <><div className="hint">Подписки пока нет.</div>
        <div className="row" style={{ marginTop: 10 }}><Link className="btn" to="/tariffs">{me.trial_available ? 'Попробовать бесплатно или купить' : 'Выбрать тариф'}</Link></div></>}
      {s && <>
        <div>{s.tariff_name || 'Тариф'}{s.is_trial ? ' (пробный)' : ''}</div>
        <div className="hint">{active ? 'До ' + date(s.end_date) + ' · осталось ' + left + ' дн.' : 'Закончилась ' + date(s.end_date)}</div>
        <div className="hint">Трафик: {gb(s.traffic_used_bytes)}{s.traffic_limit_gb ? ' из ' + s.traffic_limit_gb + ' ГБ' : ' (без лимита)'}</div>
        <div className="row" style={{ marginTop: 10 }}><Link className="btn" to="/tariffs">{active ? 'Продлить' : 'Возобновить'}</Link><Link className="btn ghost" to="/instructions">Как подключить</Link></div>
        {s.subscription_url && active && <SubLink url={s.subscription_url} />}
      </>}
    </div>
    <div className="card row between">
      <div><h2 style={{ margin: 0 }}>Баланс</h2><div className="stat">{rub(me.balance_kopeks)}</div></div>
      <Link className="btn ghost" to="/balance">Пополнить / история</Link>
    </div>
    {s && <Devices limit={s.device_limit} />}
    <div className="card row between">
      <div>Напоминания об окончании подписки</div>
      <button className="btn small ghost" onClick={async () => { await api('PATCH', '/me', { notify_reminders: !me.notify_reminders }); reload() }}>{me.notify_reminders ? 'Вкл' : 'Выкл'}</button>
    </div>
  </div>
}
