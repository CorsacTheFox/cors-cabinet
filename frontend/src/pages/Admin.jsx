import React, { useEffect, useState } from 'react'
import { NavLink, Route, Routes, useParams } from 'react-router-dom'
import { api, day, days, rub, when } from '../api.js'
import { Confirm, Field, Page, Sheet, Switch, Tabs, useLoad, useToast, Wait } from '../ui.jsx'
import { Chat, STATUS, TicketRow } from './Support.jsx'

const iso = d => d.toISOString().slice(0, 10)
function Bars({ title, data, k, fmt }) {
  const by = Object.fromEntries(data.map(x => [x.date, x[k]])); const all = Array.from({ length: 30 }, (_, i) => { const d = iso(new Date(Date.now() - (29 - i) * 864e5)); return [d, by[d] || 0] }); const max = Math.max(1, ...all.map(x => x[1]))
  return <section className="card"><div className="sum"><h2>{title}</h2><span className="muted num">{fmt(all.reduce((a, x) => a + x[1], 0))}</span></div>
    <div><div className="bars" role="img" aria-label={title + ', максимум за день ' + fmt(max)}>{all.map(([d, v]) => <i key={d} className={v ? '' : 'zero'} title={day(d) + ': ' + fmt(v)} style={v ? { height: Math.max(3, v / max * 100) + '%' } : undefined} />)}</div><div className="sum"><small>{day(all[0][0])}</small><small>сегодня</small></div></div></section>
}
function Stats() {
  const q = useLoad(() => api('GET', '/admin/stats?days=30')); const s = q.data
  if (!s) return <Wait q={q} />
  const tiles = [['Выручка за 30 дней', rub(s.income_period_kopeks)], ['Активные подписки', s.active_subscriptions], ['Истекают за 3 дня', s.expiring_3d], ['Ждут ответа', s.open_tickets], ['Пользователи', s.users_total], ['Платили хоть раз', s.users_paid], ['Пробные', s.trials_active], ['На балансах', rub(s.balances_total_kopeks)]]
  return <><div className="tiles">{tiles.map(([k, v]) => <div className="tile" key={k}><small>{k}</small><b className="num">{v}</b></div>)}</div>
    <Bars title="Поступления" data={s.income_by_day} k="kopeks" fmt={rub} /><Bars title="Регистрации" data={s.signups_by_day} k="count" fmt={String} />
    <section className="card"><h2>Подписки по тарифам</h2>{s.active_by_tariff.map(x => <div className="sum" key={x.tariff}><span>{x.tariff}</span><b className="num">{x.count}</b></div>)}</section></>
}

const uname = u => u.username ? '@' + u.username : u.first_name || u.email || 'Без имени'
function UserSheet({ u, onClose, onSaved }) {
  const toast = useToast(); const [money, setMoney] = useState(''); const [note, setNote] = useState(''); const [ext, setExt] = useState(''); const [ask, setAsk] = useState(null); const [busy, setBusy] = useState(false)
  const act = async (body, msg) => { setBusy(true); try { await api('PATCH', '/admin/users/' + u.id, body); toast(msg); await onSaved() } catch (e) { toast(e.message, true) } setBusy(false); setAsk(null) }
  if (ask) return <Confirm {...ask} onClose={() => setAsk(null)} />
  const sum = Math.round(Number(money) * 100), n = Math.trunc(Number(ext)), end = u.subscription?.end_date
  return <Sheet title={uname(u)} onClose={onClose}><small>№ {u.id}{u.telegram_id ? ' · Telegram ' + u.telegram_id : ''}{u.email ? ' · ' + u.email : ''}<br />Баланс {rub(u.balance_kopeks)} · {end ? (new Date(end) > new Date() ? 'подписка до ' : 'закончилась ') + day(end) : 'без подписки'}</small>
    <div className="form"><Field label="Изменить баланс, ₽" hint="С минусом, чтобы списать"><input type="number" step="0.01" value={money} onChange={e => setMoney(e.target.value)} /></Field><Field label="Комментарий" hint="Пользователь увидит его в истории"><input value={note} onChange={e => setNote(e.target.value)} /></Field>
      <button className="btn" disabled={busy || !sum} onClick={() => setAsk({ title: 'Изменить баланс?', text: uname(u) + ': ' + (sum > 0 ? '+' : '') + rub(sum), action: 'Изменить', onYes: () => act({ balance_delta_kopeks: sum, comment: note || undefined }, 'Баланс изменён') })}>Изменить баланс</button></div>
    {u.subscription && <div className="form"><Field label="Продлить, дней"><input type="number" min="1" value={ext} onChange={e => setExt(e.target.value)} /></Field><button className="btn" disabled={busy || !(n > 0)} onClick={() => setAsk({ title: 'Продлить подписку?', text: uname(u) + ': плюс ' + days(n), action: 'Продлить', onYes: () => act({ extend_days: n }, 'Подписка продлена') })}>Продлить</button></div>}
    <Switch label="Запись в Remnawave" hint="Только для тестового режима" on={u.allow_remnawave_writes} disabled={busy} onChange={v => act({ allow_remnawave_writes: v }, 'Сохранено')} />
    <button className={'btn ' + (u.status === 'active' ? 'danger' : 'quiet')} disabled={busy} onClick={() => u.status === 'active' ? setAsk({ title: 'Заблокировать?', text: uname(u) + ' не сможет войти в кабинет. Подписка в панели не отключится.', action: 'Заблокировать', danger: true, onYes: () => act({ status: 'blocked' }, 'Заблокирован') }) : act({ status: 'active' }, 'Разблокирован')}>{u.status === 'active' ? 'Заблокировать' : 'Разблокировать'}</button></Sheet>
}
function Users() {
  const [text, setText] = useState(''); const [s, setS] = useState(''); const [id, setId] = useState(null)
  useEffect(() => { const t = setTimeout(() => setS(text.trim()), 300); return () => clearTimeout(t) }, [text])
  const q = useLoad(() => api('GET', '/admin/users?q=' + encodeURIComponent(s)), [s]); const u = q.data?.find(x => x.id === id)
  return <><input type="search" aria-label="Поиск пользователей" placeholder="Имя, почта, номер или Telegram ID" value={text} onChange={e => setText(e.target.value)} />
    {!q.data ? <Wait q={q} /> : !q.data.length ? <div className="card empty muted">Никого не нашли.</div> : <div className="rows">{q.data.map(u => { const end = u.subscription?.end_date, on = end && new Date(end) > new Date()
      return <button className="row" key={u.id} onClick={() => setId(u.id)}><span className="grow"><b>{uname(u)}</b><small>{u.email && u.username ? u.email + ' · ' : ''}{rub(u.balance_kopeks)}</small></span><span className={'tag ' + (u.status !== 'active' ? 'bad' : on ? 'ok' : '')}>{u.status !== 'active' ? 'Заблокирован' : on ? 'до ' + day(end) : end ? 'Закончилась' : 'Без подписки'}</span></button> })}</div>}
    {u && <UserSheet key={u.id} u={u} onClose={() => setId(null)} onSaved={q.load} />}</>
}
function Payments() {
  const q = useLoad(() => api('GET', '/admin/payments'))
  return !q.data ? <Wait q={q} /> : <div className="rows">{q.data.map(p => <div className="row" key={p.id}><span className="grow"><b className="num">{rub(p.amount_kopeks)}</b><small>{when(p.created_at)} · {p.user}</small></span><span className={'tag ' + (p.is_paid ? 'ok' : p.status === 'PENDING' ? 'warn' : '')}>{p.is_paid ? 'Оплачен' : p.status === 'PENDING' ? 'Ждёт оплаты' : p.status === 'CHARGEBACKED' ? 'Возврат' : 'Отменён'}</span></div>)}</div>
}

const BLANK = { name: '', description: '', prices: {}, traffic_gb: 0, device_limit: 5, squads: [], is_active: true, trial_available: false, trial_days: 3, sort: 0 }
function TariffSheet({ t, onClose, onSaved }) {
  const toast = useToast(); const [f, setF] = useState(t); const [busy, setBusy] = useState(false); const [err, setErr] = useState(''); const [squads, setSquads] = useState((t.squads || []).join('\n'))
  const [prices, setPrices] = useState(() => [...Object.entries(t.prices).map(([d, p]) => [d, String(p / 100)]), ...(t.id ? [] : [['30', '']])])
  const set = (k, v) => setF({ ...f, [k]: v }), num = (k, l, hint) => <Field label={l} hint={hint}><input type="number" min="0" required value={f[k]} onChange={e => set(k, e.target.value)} /></Field>
  const save = async e => { e.preventDefault(); setErr('')
    const rows = prices.filter(([d, p]) => d || p); if (!rows.length || rows.some(([d, p]) => !(Number.isInteger(+d) && +d > 0 && +p > 0)) || new Set(rows.map(r => +r[0])).size !== rows.length) return setErr('Проверьте цены: у каждого срока должны быть разные дни и цена больше нуля.')
    setBusy(true)
    try { const { id, legacy_id, ...b } = f; await api(id ? 'PUT' : 'POST', '/admin/tariffs' + (id ? '/' + id : ''), { ...b, traffic_gb: +b.traffic_gb, device_limit: +b.device_limit, trial_days: +b.trial_days, sort: +b.sort, prices: Object.fromEntries(rows.map(([d, p]) => [String(+d), Math.round(p * 100)])), squads: squads.split(/[\s,]+/).filter(Boolean) }); toast('Тариф сохранён'); await onSaved(); onClose() } catch (e) { setErr(e.message); setBusy(false) } }
  return <Sheet title={t.id ? 'Тариф' : 'Новый тариф'} onClose={onClose}><form onSubmit={save}>
    <Field label="Название"><input required value={f.name} onChange={e => set('name', e.target.value)} /></Field><Field label="Описание"><input value={f.description || ''} onChange={e => set('description', e.target.value)} /></Field>
    <div className="form"><b>Сроки и цены</b>{prices.map(([d, p], i) => <div key={i} style={{ display: 'flex', gap: 8 }}><input type="number" aria-label="Дней" placeholder="Дней" value={d} onChange={e => setPrices(prices.map((r, j) => j === i ? [e.target.value, r[1]] : r))} /><input type="number" step="0.01" aria-label="Цена, ₽" placeholder="Цена, ₽" value={p} onChange={e => setPrices(prices.map((r, j) => j === i ? [r[0], e.target.value] : r))} /><button type="button" className="btn quiet" aria-label="Убрать срок" onClick={() => setPrices(prices.filter((_, j) => j !== i))}>×</button></div>)}<button type="button" className="btn quiet sm" onClick={() => setPrices([...prices, ['', '']])}>Добавить срок</button></div>
    {num('device_limit', 'Устройств')}{num('traffic_gb', 'Трафик в месяц, ГБ', '0: без ограничений')}<Field label="Сквады Remnawave" hint="UUID, по одному на строку"><textarea value={squads} onChange={e => setSquads(e.target.value)} /></Field>{num('sort', 'Порядок в списке')}
    <Switch label="Показывать пользователям" on={f.is_active} onChange={v => set('is_active', v)} /><Switch label="Пробный период" on={f.trial_available} onChange={v => set('trial_available', v)} />{f.trial_available && num('trial_days', 'Дней пробного периода')}
    {err && <div className="note bad" role="alert">{err}</div>}<button className="btn" disabled={busy}>Сохранить</button></form></Sheet>
}
function TariffsAdmin() {
  const q = useLoad(() => api('GET', '/admin/tariffs')); const [edit, setEdit] = useState(null)
  return <>{!q.data ? <Wait q={q} /> : <div className="rows">{q.data.map(t => <button className="row" key={t.id} onClick={() => setEdit(t)}><span className="grow"><b>{t.name}</b><small>{Object.entries(t.prices).map(([d, p]) => days(+d) + ': ' + rub(p)).join(' · ')}</small></span>{!t.is_active && <span className="tag">Скрыт</span>}</button>)}</div>}
    <button className="btn quiet" onClick={() => setEdit(BLANK)}>Новый тариф</button>{edit && <TariffSheet t={edit} onClose={() => setEdit(null)} onSaved={q.load} />}</>
}

const SEG = { all: 'Все', active: 'С активной подпиской', expired: 'С истёкшей подпиской', no_sub: 'Без подписки' }
function Broadcasts() {
  const toast = useToast(); const q = useLoad(() => api('GET', '/admin/broadcasts')); const [f, setF] = useState({ text: '', segment: 'all', button_text: '', button_url: '' }); const [ask, setAsk] = useState(false); const [busy, setBusy] = useState(false)
  const set = k => e => setF({ ...f, [k]: e.target.value })
  const send = async dry => { setBusy(true); try { await api('POST', '/admin/broadcasts', { ...f, button_text: f.button_text || null, button_url: f.button_url || null, dry_run: dry }); toast(dry ? 'Предпросмотр отправлен в бота' : 'Рассылка началась'); if (!dry) setF({ ...f, text: '' }); q.load() } catch (e) { toast(e.message, true) } setBusy(false); setAsk(false) }
  return <><section className="card"><h2>Новый анонс</h2><Field label="Кому"><select value={f.segment} onChange={set('segment')}>{Object.entries(SEG).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field>
    <Field label="Текст" hint="Можно использовать теги Telegram: <b>, <i>, <a>"><textarea maxLength={4096} value={f.text} onChange={set('text')} /></Field><Field label="Текст кнопки"><input value={f.button_text} maxLength={64} onChange={set('button_text')} /></Field><Field label="Ссылка кнопки"><input type="url" placeholder="https://" value={f.button_url} onChange={set('button_url')} /></Field>
    <div className="actions"><button className="btn" disabled={busy || !f.text.trim()} onClick={() => setAsk(true)}>Отправить</button><button className="btn quiet" disabled={busy || !f.text.trim()} onClick={() => send(true)}>Показать мне в боте</button></div></section>
    {q.data?.length > 0 && <div className="rows">{q.data.map(b => <div className="row" key={b.id}><span className="grow"><b>{b.text.slice(0, 90)}</b><small>{SEG[b.segment]} · {when(b.created_at)} · доставлено {b.sent}, не доставлено {b.failed}</small></span><span className={'tag ' + (b.status === 'done' ? 'ok' : 'warn')}>{b.status === 'done' ? 'Готово' : 'Отправляется'}</span></div>)}</div>}
    {ask && <Confirm title="Отправить анонс?" text={'Получатели: ' + SEG[f.segment].toLowerCase() + '. Отменить отправку будет нельзя.'} action="Отправить" onClose={() => setAsk(false)} onYes={() => send(false)} />}</>
}
function Tickets() {
  const [st, setSt] = useState('open'); const q = useLoad(() => api('GET', '/admin/tickets?status=' + st), [st])
  return <><Tabs label="Статус" items={[...Object.entries(STATUS).map(([k, v]) => [k, v[0]]), ['all', 'Все']]} value={st} onChange={setSt} />{!q.data ? <Wait q={q} /> : q.data.length ? <div className="rows">{q.data.map(t => <TicketRow key={t.id} t={t} to={'/admin/tickets/' + t.id} sub={t.user + ' · ' + when(t.updated_at)} />)}</div> : <div className="card empty muted">Здесь пусто.</div>}</>
}
function TicketAdmin() {
  const { id } = useParams(); const toast = useToast(); const q = useLoad(() => api('GET', '/admin/tickets/' + id), [id]); const t = q.data
  const post = async b => { await api('POST', '/admin/tickets/' + id + '/reply', b); await q.load() }
  return <Page title={t?.title || 'Обращение'} back="/admin/tickets" action={t && t.status !== 'closed' && <button className="btn quiet sm" onClick={() => post({ close: true }).then(() => toast('Обращение закрыто'), e => toast(e.message, true))}>Закрыть</button>}>{!t ? <Wait q={q} /> : <><small>{t.user}</small><Chat messages={t.messages} mine={true} placeholder="Ответ" onSend={text => post({ text })} /></>}</Page>
}
const TABS = [['', 'Обзор', <Stats />], ['users', 'Пользователи', <Users />], ['tickets', 'Обращения', <Tickets />], ['payments', 'Платежи', <Payments />], ['tariffs', 'Тарифы', <TariffsAdmin />], ['broadcasts', 'Анонсы', <Broadcasts />]]
export default function Admin() {
  return <Routes><Route path="tickets/:id" element={<TicketAdmin />} />{TABS.map(([p, , el]) => <Route key={p} path={p} element={<Page title="Управление" back="/"><nav className="tabs" aria-label="Управление">{TABS.map(([k, v]) => <NavLink key={k} to={'/admin' + (k && '/' + k)} end>{v}</NavLink>)}</nav>{el}</Page>} />)}</Routes>
}
