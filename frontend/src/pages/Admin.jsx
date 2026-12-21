import React, { useEffect, useState } from 'react'
import { NavLink, Route, Routes, useParams } from 'react-router-dom'
import { useMe } from '../App.jsx'
import { api, day, days, gb, rub, when } from '../api.js'
import { Confirm, Daily, Field, Page, Sheet, Switch, Tabs, useLoad, useToast, Wait } from '../ui.jsx'
import { Operation } from './Balance.jsx'
import { Chat, STATUS, TicketRow } from './Support.jsx'

const iso = d => d.toISOString().slice(0, 10)
function Bars({ title, data, k, fmt }) {
  const by = Object.fromEntries(data.map(x => [x.date, x[k]])); const all = Array.from({ length: 30 }, (_, i) => { const date = iso(new Date(Date.now() - (29 - i) * 864e5)); return { date, value: by[date] || 0 } })
  return <section className="card"><Daily title={title} data={all} fmt={fmt} summary={'всего ' + fmt(all.reduce((a, x) => a + x.value, 0))} /></section>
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
function History({ q }) {
  const [all, setAll] = useState(false); const list = q.data
  return <section style={{ display: 'grid', gap: 10 }}><h3>История операций</h3>{!list ? <Wait q={q} rows={2} /> : !list.length ? <p className="muted">Операций пока нет.</p> : <>
    <div className="rows">{(all ? list : list.slice(0, 5)).map(t => <Operation key={t.id} t={t} />)}</div>
    {!all && list.length > 5 && <button className="btn quiet wide" onClick={() => setAll(true)}>Показать все ({list.length})</button>}</>}</section>
}
export const tgLink = u => u.username ? 'https://t.me/' + u.username : u.telegram_id ? 'tg://user?id=' + u.telegram_id : null
function Card({ q, uid, onChanged }) {
  const toast = useToast(); const [del, setDel] = useState(null); const c = q.data
  if (!c) return <Wait q={q} rows={3} />
  const s = c.subscription, p = c.panel, link = tgLink(c), kv = rows => <dl className="kv">{rows.filter(Boolean).map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v ?? '—'}</dd></div>)}</dl>
  const login = [c.telegram_id && 'Telegram', c.email && ('почта' + (c.email_verified ? '' : ' (не подтв.)')), c.google && 'Google'].filter(Boolean).join(', ')
  return <>
    <section style={{ display: 'grid', gap: 10 }}><h3>Профиль</h3>{kv([
      ['Имя', [c.first_name, c.last_name].filter(Boolean).join(' ') || null],
      ['Telegram', c.telegram_id ? <>{link ? <a href={link} target="_blank" rel="noreferrer">{c.username ? '@' + c.username : 'открыть чат'}</a> : null}<small>ID {c.telegram_id}{c.bot_blocked ? ' · бот заблокирован' : ''}</small></> : null],
      ['Почта', c.email], ['Вход', login || null],
      ['Регистрация', day(c.created_at)], ['Был в кабинете', c.last_activity ? when(c.last_activity) : null],
      ['Пополнил всего', rub(c.deposited_kopeks)], ['Потратил на подписки', rub(c.spent_kopeks)],
      ['Промогруппа', c.promo_group || 'Обычная'],
      ['Пригласил его', c.referred_by ? '№ ' + c.referred_by.id + ' ' + (c.referred_by.name || '') : null],
      ['Приглашено', c.referrals + (c.referral_earned_kopeks ? ' · ' + rub(c.referral_earned_kopeks) : '')],
      ['Remnawave', c.panel_id ? '№ ' + c.panel_id : null]])}</section>
    {s && <section style={{ display: 'grid', gap: 10 }}><h3>Подписка</h3>{kv([
      ['Тариф', (s.tariff || '—') + (s.is_trial ? ' (пробный)' : '')],
      ['Действует', day(s.start_date) + ' — ' + day(s.end_date)],
      ['Статус', p?.status ? s.status + ' · панель ' + p.status : s.status],
      ['Устройства', (c.devices ? c.devices.length : '?') + ' из ' + (p?.device_limit ?? s.device_limit)],
      ['Трафик', p ? gb(p.used_bytes) + (s.traffic_limit_gb ? ' из ' + s.traffic_limit_gb + ' ГБ' : '') : null],
      ['Трафик за всё время', p?.lifetime_bytes != null ? gb(p.lifetime_bytes) : null],
      ['Последнее подключение', p?.online_at ? when(p.online_at) : null],
      ['Автопродление', s.autopay ? 'Включено' : 'Выключено'],
      p?.user_agent && ['Последний клиент', p.user_agent]])}
      {s.subscription_url && <button className="btn quiet sm" onClick={() => navigator.clipboard.writeText(s.subscription_url).then(() => toast('Ссылка скопирована'))}>Скопировать ссылку подписки</button>}</section>}
    {c.panel_id && <section style={{ display: 'grid', gap: 10 }}><h3>Устройства</h3>{!c.devices ? <p className="muted">Панель сейчас недоступна.</p> : !c.devices.length ? <p className="muted">Устройств нет.</p> :
      <div className="rows">{c.devices.map(d => <div className="row" key={d.hwid}><span className="grow"><b>{d.model || d.platform || 'Устройство'}</b><small>{[d.platform, d.os, d.app].filter(Boolean).join(' · ')}{d.last_seen ? ' · ' + when(d.last_seen) : ''}</small></span><button className="btn quiet sm" onClick={() => setDel(d)}>Отвязать</button></div>)}</div>}</section>}
    {del && <Confirm title="Отвязать устройство?" text={(del.model || del.platform || 'Устройство') + ' перестанет занимать слот.'} action="Отвязать" danger onClose={() => setDel(null)}
      onYes={async () => { try { await api('DELETE', '/admin/users/' + uid + '/devices/' + encodeURIComponent(del.hwid)); toast('Устройство отвязано'); await onChanged() } catch (e) { toast(e.message, true) } setDel(null) }} />}
  </>
}
function UserSheet({ u, onClose, onSaved }) {
  const { me } = useMe()
  const groups = useLoad(() => api('GET', '/admin/promo-groups')); const hist = useLoad(() => api('GET', '/admin/users/' + u.id + '/history'), [u.id]); const card = useLoad(() => api('GET', '/admin/users/' + u.id + '/card'), [u.id])
  const toast = useToast(); const [money, setMoney] = useState(''); const [note, setNote] = useState(''); const [ext, setExt] = useState(''); const [ask, setAsk] = useState(null); const [busy, setBusy] = useState(false)
  const act = async (body, msg) => { setBusy(true); try { await api('PATCH', '/admin/users/' + u.id, body); toast(msg); await Promise.all([onSaved(), hist.load(), card.load()]) } catch (e) { toast(e.message, true) } setBusy(false); setAsk(null) }
  if (ask) return <Confirm {...ask} onClose={() => setAsk(null)} />
  const sum = Math.round(Number(money) * 100), n = Math.trunc(Number(ext)), end = u.subscription?.end_date
  return <Sheet title={uname(u)} onClose={onClose}><small>№ {u.id}{u.telegram_id ? ' · Telegram ' + u.telegram_id : ''}{u.email ? ' · ' + u.email : ''}<br />Баланс {rub(u.balance_kopeks)} · {end ? (new Date(end) > new Date() ? 'подписка до ' : 'закончилась ') + day(end) : 'без подписки'}</small>
    <Card q={card} uid={u.id} onChanged={card.load} />
    <History q={hist} />
    <div className="form"><Field label="Изменить баланс, ₽" hint="С минусом, чтобы списать"><input type="number" step="0.01" value={money} onChange={e => setMoney(e.target.value)} /></Field><Field label="Комментарий" hint="Пользователь увидит его в истории"><input value={note} onChange={e => setNote(e.target.value)} /></Field>
      <button className="btn" disabled={busy || !sum} onClick={() => setAsk({ title: 'Изменить баланс?', text: uname(u) + ': ' + (sum > 0 ? '+' : '') + rub(sum), action: 'Изменить', onYes: () => act({ balance_delta_kopeks: sum, comment: note || undefined }, 'Баланс изменён') })}>Изменить баланс</button></div>
    {u.subscription && <div className="form"><Field label="Продлить, дней"><input type="number" min="1" value={ext} onChange={e => setExt(e.target.value)} /></Field><button className="btn" disabled={busy || !(n > 0)} onClick={() => setAsk({ title: 'Продлить подписку?', text: uname(u) + ': плюс ' + days(n), action: 'Продлить', onYes: () => act({ extend_days: n }, 'Подписка продлена') })}>Продлить</button></div>}
    {groups.data && <Field label="Промогруппа"><select disabled={busy} value={u.promo_group_id ?? groups.data.find(g => g.is_default)?.id ?? ''} onChange={e => act({ promo_group_id: +e.target.value }, 'Группа изменена')}>{groups.data.map(g => <option key={g.id} value={g.id}>{g.name}</option>)}</select></Field>}
    {me.test_mode && <Switch label="Запись в Remnawave" hint="Только для тестового режима" on={u.allow_remnawave_writes} disabled={busy} onChange={v => act({ allow_remnawave_writes: v }, 'Сохранено')} />}
    <button className={'btn ' + (u.status === 'active' ? 'danger' : 'quiet')} disabled={busy} onClick={() => u.status === 'active' ? setAsk({ title: 'Заблокировать?', text: uname(u) + ' не сможет войти в кабинет. Подписка в панели не отключится.', action: 'Заблокировать', danger: true, onYes: () => act({ status: 'blocked' }, 'Заблокирован') }) : act({ status: 'active' }, 'Разблокирован')}>{u.status === 'active' ? 'Заблокировать' : 'Разблокировать'}</button></Sheet>
}
function Users() {
  const [text, setText] = useState(''); const [s, setS] = useState(''); const [id, setId] = useState(null); const [st, setSt] = useState(''); const [bal, setBal] = useState('')
  const [more, setMore] = useState([]); const [page, setPage] = useState(1); const [lastLen, setLastLen] = useState(0); const [busy, setBusy] = useState(false)
  useEffect(() => { const t = setTimeout(() => setS(text.trim()), 300); return () => clearTimeout(t) }, [text])
  const url = p => '/admin/users?' + new URLSearchParams({ q: s, status: st, balance: bal, page: p })
  const q = useLoad(async () => { const d = await api('GET', url(1)); setMore([]); setPage(1); setLastLen(d.length); return d }, [s, st, bal])
  const list = q.data && [...q.data, ...more], hasMore = lastLen === 50
  const next = async () => { setBusy(true); try { const d = await api('GET', url(page + 1)); setMore([...more, ...d]); setPage(page + 1); setLastLen(d.length) } finally { setBusy(false) } }
  const u = list?.find(x => x.id === id)
  return <><input type="search" aria-label="Поиск пользователей" placeholder="Имя, почта, номер или Telegram ID" value={text} onChange={e => setText(e.target.value)} />
    <div style={{ display: 'flex', gap: 8 }}><select aria-label="Статус" value={st} onChange={e => setSt(e.target.value)}><option value="">Все статусы</option><option value="active">Активная подписка</option><option value="trial">Пробный период</option><option value="expired">Подписка закончилась</option><option value="none">Без подписки</option><option value="blocked">Заблокирован в кабинете</option><option value="bot_blocked">Заблокировал бота</option></select>
      <select aria-label="Баланс" value={bal} onChange={e => setBal(e.target.value)}><option value="">Любой баланс</option><option value="positive">Больше нуля</option><option value="zero">Ноль</option><option value="negative">Меньше нуля</option></select></div>
    {!q.data ? <Wait q={q} /> : !list.length ? <div className="card empty muted">Никого не нашли.</div> : <><div className="rows">{list.map(u => { const end = u.subscription?.end_date, on = end && new Date(end) > new Date()
      return <button className="row" key={u.id} onClick={() => setId(u.id)}><span className="grow"><b>{uname(u)}</b><small>{u.email && u.username ? u.email + ' · ' : ''}{rub(u.balance_kopeks)}</small></span><span className={'tag ' + (u.status !== 'active' ? 'bad' : on ? 'ok' : '')}>{u.status !== 'active' ? 'Заблокирован' : on ? 'до ' + day(end) : end ? 'Закончилась' : 'Без подписки'}</span></button> })}</div>
      {hasMore && <button className="btn quiet wide" disabled={busy} onClick={next}>{busy ? 'Загружаем…' : 'Показать ещё'}</button>}<small>Показано: {list.length}</small></>}
    {u && <UserSheet key={u.id} u={u} onClose={() => setId(null)} onSaved={q.load} />}</>
}
function Payments() {
  const q = useLoad(() => api('GET', '/admin/payments'))
  return !q.data ? <Wait q={q} /> : <div className="rows">{q.data.map(p => <div className="row" key={p.id}><span className="grow"><b className="num">{rub(p.amount_kopeks)}</b><small>{when(p.created_at)} · {p.user}</small></span><span className={'tag ' + (p.is_paid ? 'ok' : p.status === 'PENDING' ? 'warn' : '')}>{p.is_paid ? 'Оплачен' : p.status === 'PENDING' ? 'Ждёт оплаты' : p.status === 'CHARGEBACKED' ? 'Возврат' : 'Отменён'}</span></div>)}</div>
}

const BLANK = { name: '', description: '', prices: {}, traffic_gb: 0, device_limit: 5, squads: [], is_active: true, trial_available: false, trial_days: 3, sort: 0 }
function SquadPick({ value, onChange }) {
  const q = useLoad(() => api('GET', '/admin/squads')); const list = q.data || []
  const gone = q.data ? value.filter(id => !list.some(x => x.uuid === id)) : []
  const item = (id, name, note) => <label className="check" key={id}><input type="checkbox" checked={value.includes(id)} onChange={e => onChange(e.target.checked ? [...value, id] : value.filter(x => x !== id))} /><span className="grow">{name}</span>{note && <small>{note}</small>}</label>
  return <fieldset className="checks"><legend>Сквады Remnawave</legend>
    {!q.data ? (q.err ? <div className="check"><span className="grow muted">Не удалось загрузить сквады. Выбор не изменится.</span><button type="button" className="btn quiet sm" onClick={q.load}>Повторить</button></div> : <div className="check muted">Загружаем…</div>)
      : <>{list.map(x => item(x.uuid, x.name, x.members != null && x.members + ' чел.'))}{gone.map(id => item(id, 'Удалён из панели', id.slice(0, 8)))}{!list.length && !gone.length && <div className="check muted">В панели нет сквадов.</div>}</>}
    {q.data && !value.length && <small>Без сквада у подписки не будет серверов.</small>}</fieldset>
}
function TariffSheet({ t, onClose, onSaved }) {
  const toast = useToast(); const [f, setF] = useState(t); const [busy, setBusy] = useState(false); const [err, setErr] = useState(''); const [squads, setSquads] = useState(t.squads || [])
  const [prices, setPrices] = useState(() => [...Object.entries(t.prices).map(([d, p]) => [d, String(p / 100)]), ...(t.id ? [] : [['30', '']])])
  const set = (k, v) => setF({ ...f, [k]: v }), num = (k, l, hint) => <Field label={l} hint={hint}><input type="number" min="0" required value={f[k]} onChange={e => set(k, e.target.value)} /></Field>
  const save = async e => { e.preventDefault(); setErr('')
    const rows = prices.filter(([d, p]) => d || p); if (!rows.length || rows.some(([d, p]) => !(Number.isInteger(+d) && +d > 0 && +p > 0)) || new Set(rows.map(r => +r[0])).size !== rows.length) return setErr('Проверьте цены: у каждого срока должны быть разные дни и цена больше нуля.')
    setBusy(true)
    try { const { id, legacy_id, ...b } = f; await api(id ? 'PUT' : 'POST', '/admin/tariffs' + (id ? '/' + id : ''), { ...b, traffic_gb: +b.traffic_gb, device_limit: +b.device_limit, trial_days: +b.trial_days, sort: +b.sort, prices: Object.fromEntries(rows.map(([d, p]) => [String(+d), Math.round(p * 100)])), squads }); toast('Тариф сохранён'); await onSaved(); onClose() } catch (e) { setErr(e.message); setBusy(false) } }
  return <Sheet title={t.id ? 'Тариф' : 'Новый тариф'} onClose={onClose}><form onSubmit={save}>
    <Field label="Название"><input required value={f.name} onChange={e => set('name', e.target.value)} /></Field><Field label="Описание"><input value={f.description || ''} onChange={e => set('description', e.target.value)} /></Field>
    <div className="form"><b>Сроки и цены</b>{prices.map(([d, p], i) => <div key={i} style={{ display: 'flex', gap: 8 }}><input type="number" aria-label="Дней" placeholder="Дней" value={d} onChange={e => setPrices(prices.map((r, j) => j === i ? [e.target.value, r[1]] : r))} /><input type="number" step="0.01" aria-label="Цена, ₽" placeholder="Цена, ₽" value={p} onChange={e => setPrices(prices.map((r, j) => j === i ? [r[0], e.target.value] : r))} /><button type="button" className="btn quiet" aria-label="Убрать срок" onClick={() => setPrices(prices.filter((_, j) => j !== i))}>×</button></div>)}<button type="button" className="btn quiet sm" onClick={() => setPrices([...prices, ['', '']])}>Добавить срок</button></div>
    {num('device_limit', 'Устройств')}{num('traffic_gb', 'Трафик в месяц, ГБ', '0: без ограничений')}<SquadPick value={squads} onChange={setSquads} />{num('sort', 'Порядок в списке')}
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
  const toast = useToast(); const q = useLoad(() => api('GET', '/admin/broadcasts')); const [f, setF] = useState(() => ({ segment: 'all', button_text: '', button_url: '', text: sessionStorage.getItem('cab_draft') || '' })); const [ask, setAsk] = useState(false); const [busy, setBusy] = useState(false)
  const set = k => e => setF({ ...f, [k]: e.target.value })
  useEffect(() => { sessionStorage.setItem('cab_draft', f.text) }, [f.text]) // survives signing in again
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
function GroupSheet({ g, onClose, onSaved }) {
  const toast = useToast(); const [name, setName] = useState(g.name); const [busy, setBusy] = useState(false); const [err, setErr] = useState('')
  const [rows, setRows] = useState(() => Object.entries(g.discounts).map(([d, p]) => [d, String(p)]).concat(g.id ? [] : [['30', '']]))
  const put = (i, j, v) => setRows(rows.map((r, k) => k === i ? r.map((x, n) => n === j ? v : x) : r))
  const save = async e => { e.preventDefault(); setErr(''); const ok = rows.filter(([d, p]) => d || p)
    if (ok.some(([d, p]) => !(Number.isInteger(+d) && +d > 0 && Number.isInteger(+p) && p !== '' && +p >= 0 && +p <= 100)) || new Set(ok.map(r => +r[0])).size !== ok.length) return setErr('Проверьте скидки: сроки не повторяются, процент от 0 до 100.')
    setBusy(true); try { await api(g.id ? 'PUT' : 'POST', '/admin/promo-groups' + (g.id ? '/' + g.id : ''), { name: name.trim(), discounts: Object.fromEntries(ok.map(([d, p]) => [String(+d), +p])) }); toast('Группа сохранена'); await onSaved(); onClose() } catch (e) { setErr(e.status === 409 ? 'Группа с таким названием уже есть.' : e.message); setBusy(false) } }
  return <Sheet title={g.id ? 'Промогруппа' : 'Новая промогруппа'} onClose={onClose}><form onSubmit={save}><Field label="Название"><input required maxLength={128} value={name} onChange={e => setName(e.target.value)} /></Field>
    <div className="form"><b>Скидка по срокам</b>{rows.map(([d, p], i) => <div key={i} style={{ display: 'flex', gap: 8 }}><input type="number" aria-label="Дней" placeholder="Дней" value={d} onChange={e => put(i, 0, e.target.value)} /><input type="number" aria-label="Скидка, %" placeholder="Скидка, %" value={p} onChange={e => put(i, 1, e.target.value)} /><button type="button" className="btn quiet" aria-label="Убрать срок" onClick={() => setRows(rows.filter((_, j) => j !== i))}>×</button></div>)}<button type="button" className="btn quiet sm" onClick={() => setRows([...rows, ['', '']])}>Добавить срок</button></div>
    {err && <div className="note bad" role="alert">{err}</div>}<button className="btn" disabled={busy}>Сохранить</button></form></Sheet>
}
function RefForm({ q }) {
  const toast = useToast(); const r = q.data.rules; const [f, setF] = useState({ enabled: r.enabled, percent: r.percent, min: r.min_topup_kopeks / 100, friend: r.friend_bonus_kopeks / 100, inviter: r.inviter_bonus_kopeks / 100 }); const [busy, setBusy] = useState(false)
  const num = (k, l, max) => <Field label={l}><input type="number" min="0" max={max} required value={f[k]} onChange={e => setF({ ...f, [k]: e.target.value })} /></Field>, kop = v => Math.round(v * 100)
  return <form className="card" onSubmit={async e => { e.preventDefault(); setBusy(true); try { await api('PUT', '/admin/referral', { enabled: f.enabled, percent: Math.round(f.percent), min_topup_kopeks: kop(f.min), friend_bonus_kopeks: kop(f.friend), inviter_bonus_kopeks: kop(f.inviter) }); toast('Правила сохранены'); q.load() } catch (e) { toast(e.message, true) } setBusy(false) }}>
    <h2>Реферальная программа</h2><Switch label="Включена" on={f.enabled} onChange={v => setF({ ...f, enabled: v })} />{num('percent', 'Комиссия с пополнений, %', 100)}{num('min', 'Первое пополнение для бонуса от, ₽')}{num('inviter', 'Бонус пригласившему, ₽')}{num('friend', 'Бонус другу, ₽')}<button className="btn" disabled={busy}>Сохранить</button></form>
}
function Promo() {
  const g = useLoad(() => api('GET', '/admin/promo-groups')), q = useLoad(() => api('GET', '/admin/referral')); const [edit, setEdit] = useState(null)
  return <>{!g.data ? <Wait q={g} rows={1} /> : <div className="rows"><div className="row head"><h2>Промогруппы</h2><button className="btn quiet sm" onClick={() => setEdit({ name: '', discounts: {} })}>Новая группа</button></div>{g.data.map(x => <button className="row" key={x.id} onClick={() => setEdit(x)}><span className="grow"><b>{x.name}</b><small>{Object.entries(x.discounts).map(([d, p]) => days(+d) + ': ' + p + '%').join(' · ') || 'Без скидок'}</small></span><span className="tag">{x.users} чел.</span></button>)}</div>}
    {!q.data ? <Wait q={q} rows={1} /> : <><div className="tiles"><div className="tile"><small>Приглашено</small><b className="num">{q.data.invited}</b></div><div className="tile"><small>Выплачено бонусов</small><b className="num">{rub(q.data.paid_kopeks)}</b></div></div><RefForm q={q} />
      {q.data.top.length > 0 && <div className="rows"><div className="row head"><h2>Кто приглашает</h2></div>{q.data.top.map(x => <div className="row" key={x.user}><span className="grow">{x.user}<small>платящих друзей: {x.friends}</small></span><b className="num">{rub(x.earned_kopeks)}</b></div>)}</div>}</>}
    {edit && <GroupSheet g={edit} onClose={() => setEdit(null)} onSaved={g.load} />}</>
}
function DocForm({ id, title }) {
  const q = useLoad(() => api('GET', '/legal/' + id)); const toast = useToast(); const [text, setText] = useState(null); const [busy, setBusy] = useState(false); const v = text ?? q.data?.text
  if (v === undefined) return <Wait q={q} rows={1} />
  return <section className="card"><Field label={title}><textarea style={{ minHeight: 260 }} value={v} onChange={e => setText(e.target.value)} /></Field><button className="btn" disabled={busy || text === null || !text.trim()} onClick={async () => { setBusy(true); try { await api('PUT', '/admin/settings/legal_' + id, { value: text }); await q.load(); setText(null); toast('Документ сохранён') } catch (e) { toast(e.message, true) } setBusy(false) }}>Сохранить</button></section>
}
const Documents = () => <><DocForm id="terms" title="Пользовательское соглашение" /><DocForm id="privacy" title="Политика конфиденциальности" /></>
const TABS = [['', 'Обзор', <Stats />], ['users', 'Пользователи', <Users />], ['tickets', 'Обращения', <Tickets />], ['payments', 'Платежи', <Payments />], ['tariffs', 'Тарифы', <TariffsAdmin />], ['promo', 'Промогруппы', <Promo />], ['broadcasts', 'Анонсы', <Broadcasts />], ['docs', 'Документы', <Documents />]]
export default function Admin() {
  useEffect(() => { document.querySelector('.tabs > .active')?.scrollIntoView({ inline: 'center', block: 'nearest' }) })
  return <Routes><Route path="tickets/:id" element={<TicketAdmin />} />{TABS.map(([p, , el]) => <Route key={p} path={p} element={<Page wide title="Управление" back="/"><nav className="tabs" aria-label="Управление">{TABS.map(([k, v]) => <NavLink key={k} to={'/admin' + (k && '/' + k)} end>{v}</NavLink>)}</nav>{el}</Page>} />)}</Routes>
}
