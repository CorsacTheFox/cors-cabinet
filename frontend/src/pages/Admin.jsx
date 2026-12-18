import React, { useEffect, useState } from 'react'
import { NavLink, Route, Routes, useParams, Link } from 'react-router-dom'
import { api, date, rub } from '../api.js'

function Bars({ data, val }) {
  const max = Math.max(1, ...data.map(val))
  return <div className="bars">{data.map((d, i) => <div key={i} title={d.date + ': ' + val(d)} style={{ height: (val(d) / max * 100) + '%' }} />)}</div>
}

function Stats() {
  const [s, setS] = useState(null)
  useEffect(() => { api('GET', '/admin/stats?days=30').then(setS) }, [])
  if (!s) return <div className="hint">Загрузка…</div>
  const tiles = [['Пользователей', s.users_total], ['Платящих', s.users_paid], ['Активных подписок', s.active_subscriptions],
    ['Пробных', s.trials_active], ['Истекают за 3 дня', s.expiring_3d], ['Выручка за 30 дн.', rub(s.income_period_kopeks)],
    ['На балансах', rub(s.balances_total_kopeks)], ['Открытых тикетов', s.open_tickets]]
  return <>
    <div className="grid2">{tiles.map(([k, v]) => <div key={k} className="card"><div className="hint">{k}</div><div className="stat">{v}</div></div>)}</div>
    <div className="card"><h2>Поступления по дням</h2><Bars data={s.income_by_day} val={d => d.kopeks} /></div>
    <div className="card"><h2>Регистрации по дням</h2><Bars data={s.signups_by_day} val={d => d.count} /></div>
    <div className="card"><h2>Активные по тарифам</h2>{s.active_by_tariff.map(x => <div key={x.tariff} className="row between"><span>{x.tariff}</span><b>{x.count}</b></div>)}</div>
  </>
}

function Users() {
  const [q, setQ] = useState(''); const [list, setList] = useState([]); const [open, setOpen] = useState(null)
  const load = () => api('GET', '/admin/users?q=' + encodeURIComponent(q)).then(setList)
  useEffect(() => { const t = setTimeout(load, 300); return () => clearTimeout(t) }, [q])
  const act = async (u, body) => { try { await api('PATCH', '/admin/users/' + u.id, body); load() } catch (e) { alert(e.message) } }
  return <>
    <input placeholder="Поиск: id, @username, почта, telegram id" value={q} onChange={e => setQ(e.target.value)} />
    {list.map(u => <div key={u.id} className="card">
      <div className="row between" onClick={() => setOpen(open === u.id ? null : u.id)} style={{ cursor: 'pointer' }}>
        <div>#{u.id} {u.username ? '@' + u.username : u.first_name || u.email || ''}<div className="hint">{u.email} {u.telegram_id ? 'tg:' + u.telegram_id : ''}</div></div>
        <div style={{ textAlign: 'right' }}>{rub(u.balance_kopeks)}<div className="hint">{u.subscription ? (new Date(u.subscription.end_date) > new Date() ? 'до ' : 'истекла ') + date(u.subscription.end_date) : 'без подписки'}</div></div>
      </div>
      {open === u.id && <div className="row" style={{ marginTop: 10 }}>
        <button className="btn small ghost" onClick={() => { const v = prompt('Изменить баланс на (₽, можно минус):'); if (v) act(u, { balance_delta_kopeks: Math.round(+v * 100), comment: prompt('Комментарий') || undefined }) }}>Баланс ±</button>
        <button className="btn small ghost" onClick={() => { const v = prompt('Продлить на дней:'); if (v) act(u, { extend_days: +v }) }}>Продлить</button>
        <button className="btn small ghost" onClick={() => act(u, { status: u.status === 'active' ? 'blocked' : 'active' })}>{u.status === 'active' ? 'Заблокировать' : 'Разблокировать'}</button>
        <button className="btn small ghost" onClick={() => act(u, { allow_remnawave_writes: !u.allow_remnawave_writes })}>Тест-запись в панель: {u.allow_remnawave_writes ? 'да' : 'нет'}</button>
      </div>}
    </div>)}
  </>
}

function Tariffs() {
  const [list, setList] = useState([]); const [edit, setEdit] = useState(null); const [err, setErr] = useState('')
  const load = () => api('GET', '/admin/tariffs').then(setList)
  useEffect(() => { load() }, [])
  const blank = { name: '', description: '', prices: { 30: 0 }, traffic_gb: 0, device_limit: 5, squads: [], is_active: true, trial_available: false, trial_days: 3, sort: 0 }
  const save = async () => {
    setErr('')
    try {
      const body = { ...edit, prices: Object.fromEntries(edit._prices.split(',').map(x => x.trim()).filter(Boolean).map(x => { const [d, p] = x.split(':'); return [d.trim(), Math.round(+p * 100)] })),
        squads: edit._squads.split(',').map(x => x.trim()).filter(Boolean) }
      delete body._prices; delete body._squads; delete body.id; delete body.legacy_id
      await api(edit.id ? 'PUT' : 'POST', '/admin/tariffs' + (edit.id ? '/' + edit.id : ''), body); setEdit(null); load()
    } catch (e) { setErr(e.message) }
  }
  const open = t => setEdit({ ...t, _prices: Object.entries(t.prices).map(([d, p]) => d + ':' + p / 100).join(', '), _squads: (t.squads || []).join(', ') })
  const F = (k, type = 'text') => <input type={type} value={edit[k] ?? ''} onChange={e => setEdit({ ...edit, [k]: type === 'number' ? +e.target.value : e.target.value })} />
  return <>
    {!edit && <button className="btn" onClick={() => open(blank)} style={{ marginBottom: 10 }}>Новый тариф</button>}
    {edit && <div className="card">
      <div className="hint">Название</div>{F('name')}
      <div className="hint">Описание</div>{F('description')}
      <div className="hint">Цены: дни:рубли через запятую, например 30:259, 90:649</div>
      <input value={edit._prices} onChange={e => setEdit({ ...edit, _prices: e.target.value })} />
      <div className="hint">Трафик, ГБ в месяц (0 = безлимит)</div>{F('traffic_gb', 'number')}
      <div className="hint">Устройств</div>{F('device_limit', 'number')}
      <div className="hint">Сквады Remnawave (UUID через запятую)</div>
      <input value={edit._squads} onChange={e => setEdit({ ...edit, _squads: e.target.value })} />
      <div className="hint">Порядок</div>{F('sort', 'number')}
      <label className="row"><input type="checkbox" style={{ width: 'auto', margin: 0 }} checked={edit.is_active} onChange={e => setEdit({ ...edit, is_active: e.target.checked })} /> Активен</label>
      <label className="row"><input type="checkbox" style={{ width: 'auto', margin: 0 }} checked={edit.trial_available} onChange={e => setEdit({ ...edit, trial_available: e.target.checked })} /> Пробный период, дней:</label>{F('trial_days', 'number')}
      {err && <div className="err">{err}</div>}
      <div className="row"><button className="btn" onClick={save}>Сохранить</button><button className="btn ghost" onClick={() => setEdit(null)}>Отмена</button></div>
    </div>}
    {list.map(t => <div key={t.id} className="card row between"><div>{t.name} {!t.is_active && <span className="badge bad">выкл</span>}
      <div className="hint">{Object.entries(t.prices).map(([d, p]) => d + ' дн. — ' + rub(p)).join(' · ')}</div></div>
      <button className="btn small ghost" onClick={() => open(t)}>Изменить</button></div>)}
  </>
}

function Broadcasts() {
  const [f, setF] = useState({ text: '', segment: 'all', button_text: '', button_url: '' }); const [list, setList] = useState([]); const [msg, setMsg] = useState('')
  const load = () => api('GET', '/admin/broadcasts').then(setList)
  useEffect(() => { load() }, [])
  const send = async dry => {
    if (!dry && !confirm('Отправить рассылку сегменту «' + f.segment + '»?')) return
    const r = await api('POST', '/admin/broadcasts', { ...f, button_text: f.button_text || null, button_url: f.button_url || null, dry_run: dry })
    setMsg(dry ? 'Предпросмотр отправлен вам в бот' : 'Рассылка #' + r.id + ' запущена'); load()
  }
  const set = k => e => setF({ ...f, [k]: e.target.value })
  return <>
    <div className="card">
      <h2>Новый анонс</h2>
      <textarea placeholder="Текст (поддерживается HTML-разметка Telegram: <b>, <i>, <a href>)" value={f.text} onChange={set('text')} />
      <select value={f.segment} onChange={set('segment')}>
        <option value="all">Все пользователи бота</option><option value="active">С активной подпиской</option>
        <option value="expired">С истёкшей подпиской</option><option value="no_sub">Без подписки</option></select>
      <input placeholder="Текст кнопки (необязательно)" value={f.button_text} onChange={set('button_text')} />
      <input placeholder="Ссылка кнопки (ссылка на кабинет откроется как mini app)" value={f.button_url} onChange={set('button_url')} />
      {msg && <div className="okmsg">{msg}</div>}
      <div className="row"><button className="btn ghost" onClick={() => send(true)} disabled={!f.text}>Предпросмотр себе</button><button className="btn" onClick={() => send(false)} disabled={!f.text}>Отправить</button></div>
    </div>
    {list.map(b => <div key={b.id} className="card"><div className="row between"><b>#{b.id} · {b.segment}</b><span className="hint">{b.status} · ✓{b.sent} ✗{b.failed}</span></div>
      <div className="hint" style={{ whiteSpace: 'pre-wrap' }}>{b.text.slice(0, 200)}</div></div>)}
  </>
}

function Tickets() {
  const [st, setSt] = useState('open'); const [list, setList] = useState([])
  useEffect(() => { api('GET', '/admin/tickets?status=' + st).then(setList) }, [st])
  return <>
    <div className="tabs">{[['open', 'Ждут ответа'], ['answered', 'Отвечены'], ['closed', 'Закрыты'], ['all', 'Все']].map(([k, v]) =>
      <button key={k} className={'btn small' + (st === k ? '' : ' ghost')} onClick={() => setSt(k)}>{v}</button>)}</div>
    {list.map(t => <Link key={t.id} to={'/admin/tickets/' + t.id} className="card" style={{ display: 'block', color: 'inherit' }}>#{t.id} {t.title}<div className="hint">{t.user} · {date(t.updated_at)}</div></Link>)}
  </>
}

function TicketAdmin() {
  const { id } = useParams(); const [t, setT] = useState(null); const [text, setText] = useState('')
  const load = () => api('GET', '/admin/tickets/' + id).then(setT)
  useEffect(() => { load() }, [id])
  const send = async close => { await api('POST', '/admin/tickets/' + id + '/reply', { text, close }); setText(''); load() }
  if (!t) return null
  return <>
    <Link to="/admin/tickets" className="hint">← Тикеты</Link><h2>#{t.id} {t.title}</h2><div className="hint">{t.user}</div>
    <div className="card">{t.messages.map((m, i) => <div key={i} className={'msg ' + (m.from_admin ? 'me' : 'them')}>{m.text}<div className="hint" style={{ fontSize: 11 }}>{date(m.created_at)}</div></div>)}</div>
    <div className="card"><textarea value={text} onChange={e => setText(e.target.value)} placeholder="Ответ" />
      <div className="row"><button className="btn" onClick={() => send(false)} disabled={!text}>Ответить</button><button className="btn ghost" onClick={() => send(true)}>{text ? 'Ответить и закрыть' : 'Закрыть'}</button></div></div>
  </>
}

function Payments() {
  const [list, setList] = useState([])
  useEffect(() => { api('GET', '/admin/payments').then(setList) }, [])
  return <div className="card"><table><tbody>{list.map(p => <tr key={p.id}><td>#{p.id}<div className="hint">{date(p.created_at)}</div></td><td>{p.user}</td>
    <td style={{ textAlign: 'right' }}>{rub(p.amount_kopeks)}<div><span className={'badge ' + (p.is_paid ? 'ok' : p.status === 'PENDING' ? 'warn' : 'bad')}>{p.status}</span></div></td></tr>)}</tbody></table></div>
}

export default function Admin() {
  const tabs = [['', 'Аналитика'], ['users', 'Пользователи'], ['payments', 'Платежи'], ['tariffs', 'Тарифы'], ['broadcasts', 'Анонсы'], ['tickets', 'Тикеты']]
  return <div className="wrap">
    <h1>Админка</h1>
    <div className="tabs">{tabs.map(([k, v]) => <NavLink key={k} to={'/admin/' + k} end className={({ isActive }) => 'btn small' + (isActive ? '' : ' ghost')}>{v}</NavLink>)}</div>
    <Routes>
      <Route index element={<Stats />} /><Route path="users" element={<Users />} /><Route path="payments" element={<Payments />} />
      <Route path="tariffs" element={<Tariffs />} /><Route path="broadcasts" element={<Broadcasts />} />
      <Route path="tickets" element={<Tickets />} /><Route path="tickets/:id" element={<TicketAdmin />} />
    </Routes>
  </div>
}
