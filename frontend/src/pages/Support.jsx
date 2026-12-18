import React, { useEffect, useRef, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { api, date } from '../api.js'

const ST = { open: ['ждёт ответа', 'warn'], answered: ['есть ответ', 'ok'], closed: ['закрыто', ''] }

export default function Support() {
  const [list, setList] = useState(null)
  useEffect(() => { api('GET', '/support/tickets').then(setList) }, [])
  return <div className="wrap">
    <div className="row between"><h1>Поддержка</h1><Link className="btn" to="/support/new">Новое обращение</Link></div>
    {list?.length === 0 && <div className="card hint">Обращений пока нет. Можно также просто написать боту в Telegram.</div>}
    {list?.map(t => <Link key={t.id} to={'/support/' + t.id} className="card row between" style={{ color: 'inherit', display: 'flex' }}>
      <div>#{t.id} {t.title}<div className="hint">{date(t.updated_at)}</div></div>
      <span className={'badge ' + ST[t.status]?.[1]}>{ST[t.status]?.[0]}</span></Link>)}
  </div>
}

export function NewTicket() {
  const nav = useNavigate(); const [f, setF] = useState({ title: '', text: '' }); const [err, setErr] = useState(''); const [busy, setBusy] = useState(false)
  const send = async e => { e.preventDefault(); setBusy(true); setErr('')
    try { const r = await api('POST', '/support/tickets', { title: f.title || f.text.slice(0, 60), text: f.text }); nav('/support/' + r.id, { replace: true }) } catch (e) { setErr(e.message) }
    setBusy(false) }
  return <div className="wrap"><h1>Новое обращение</h1>
    <form className="card" onSubmit={send}>
      <input placeholder="Тема (необязательно)" value={f.title} maxLength={200} onChange={e => setF({ ...f, title: e.target.value })} />
      <textarea placeholder="Опишите проблему: устройство, приложение, что именно не работает" value={f.text} required maxLength={4000} onChange={e => setF({ ...f, text: e.target.value })} />
      {err && <div className="err">{err}</div>}
      <button className="btn block" disabled={busy}>Отправить</button>
    </form></div>
}

export function TicketView() {
  const { id } = useParams(); const [t, setT] = useState(null); const [text, setText] = useState(''); const end = useRef(null)
  const load = () => api('GET', '/support/tickets/' + id).then(setT)
  useEffect(() => { load(); const i = setInterval(load, 15000); return () => clearInterval(i) }, [id])
  useEffect(() => { end.current?.scrollIntoView() }, [t?.messages?.length])
  const send = async e => { e.preventDefault(); if (!text.trim()) return; await api('POST', '/support/tickets/' + id + '/messages', { text }); setText(''); load() }
  if (!t) return <div className="wrap hint">Загрузка…</div>
  return <div className="wrap">
    <Link to="/support" className="hint">← Все обращения</Link>
    <h1>#{t.id} {t.title}</h1>
    <div className="card">{t.messages.map(m => <div key={m.id} className={'msg ' + (m.from_admin ? 'them' : 'me')}>
      {m.from_admin && <div className="hint">Поддержка</div>}{m.text}<div className="hint" style={{ fontSize: 11, opacity: .8 }}>{date(m.created_at)}</div></div>)}<div ref={end} /></div>
    <form className="card" onSubmit={send}>
      <textarea placeholder={t.status === 'closed' ? 'Обращение закрыто. Напишите, чтобы открыть снова' : 'Сообщение'} value={text} onChange={e => setText(e.target.value)} maxLength={4000} />
      <button className="btn block">Отправить</button>
    </form>
  </div>
}
