import React, { useEffect, useRef, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { api, when } from '../api.js'
import { Field, Icon, Page, useLoad, useToast, Wait } from '../ui.jsx'

export const STATUS = { open: ['Ждёт ответа', 'warn'], answered: ['Есть ответ', 'ok'], closed: ['Закрыто', ''] }
export const TicketRow = ({ t, to, sub }) => <Link className="row" to={to}><span className="grow"><b>{t.title}</b><small>{sub || when(t.updated_at)}</small></span><span className={'tag ' + STATUS[t.status]?.[1]}>{STATUS[t.status]?.[0]}</span></Link>

export default function Support() {
  const q = useLoad(() => api('GET', '/support/tickets'))
  return <Page title="Поддержка" action={q.data?.length > 0 && <Link className="btn sm" to="/support/new"><Icon n="plus" size={18} />Написать</Link>}>
    {!q.data ? <Wait q={q} /> : q.data.length ? <div className="rows">{q.data.map(t => <TicketRow key={t.id} t={t} to={'/support/' + t.id} />)}</div>
      : <div className="card empty"><i className="glyph"><Icon n="chat" /></i><div><h2>Чем помочь?</h2><p className="muted">Расскажите, что случилось. Ответ придёт сюда и в Telegram, если он привязан.</p></div><Link className="btn" to="/support/new">Написать в поддержку</Link></div>}
  </Page>
}

const TOPICS = ['Не подключается', 'Низкая скорость', 'Вопрос по оплате', 'Другое']
export function NewTicket() {
  const nav = useNavigate(); const [title, setTitle] = useState(TOPICS[0]); const [text, setText] = useState(''); const [err, setErr] = useState(''); const [busy, setBusy] = useState(false)
  const send = async e => { e.preventDefault(); setBusy(true); setErr(''); try { nav('/support/' + (await api('POST', '/support/tickets', { title, text: text.trim() })).id, { replace: true }) } catch (e) { setErr(e.message); setBusy(false) } }
  return <Page title="Новое обращение" back="/support"><form className="card" onSubmit={send}>
    <Field label="Тема"><select value={title} onChange={e => setTitle(e.target.value)}>{TOPICS.map(t => <option key={t}>{t}</option>)}</select></Field>
    <Field label="Что случилось" hint={title === TOPICS[0] || title === TOPICS[1] ? 'Укажите устройство, приложение и оператора или Wi-Fi' : undefined}><textarea required maxLength={4000} value={text} onChange={e => setText(e.target.value)} /></Field>
    {err && <div className="note bad" role="alert">{err}</div>}<button className="btn wide" disabled={busy || !text.trim()}>{busy ? 'Отправляем…' : 'Отправить'}</button></form></Page>
}

export function Chat({ messages, mine, onSend, placeholder }) {
  const [text, setText] = useState(''); const [busy, setBusy] = useState(false); const end = useRef(); const toast = useToast()
  useEffect(() => { end.current?.scrollIntoView({ block: 'end' }) }, [messages.length])
  const send = async e => { e.preventDefault(); if (!text.trim()) return; setBusy(true); try { await onSend(text.trim()); setText('') } catch (e) { toast(e.message, true) } setBusy(false) }
  return <><div className="msgs" aria-live="polite">{messages.map((m, i) => <div key={i} className={'msg' + (m.from_admin === mine ? '' : ' them')}>{m.text || 'Фото отправлено в Telegram'}<time>{when(m.created_at)}</time></div>)}</div>
    <form className="composer" onSubmit={send}><textarea aria-label="Сообщение" placeholder={placeholder} maxLength={4000} value={text} onChange={e => setText(e.target.value)} /><button className="btn" aria-label="Отправить" disabled={busy || !text.trim()}><Icon n="send" /></button></form><div ref={end} /></>
}
export function TicketView() {
  const { id } = useParams(); const q = useLoad(() => api('GET', '/support/tickets/' + id), [id]); const t = q.data
  useEffect(() => { const i = setInterval(q.load, 15000); return () => clearInterval(i) }, [q.load])
  return <Page title={t?.title || 'Обращение'} back="/support" action={t && <span className={'tag ' + STATUS[t.status]?.[1]}>{STATUS[t.status]?.[0]}</span>}>
    {!t ? <Wait q={q} /> : <Chat messages={t.messages} mine={false} placeholder={t.status === 'closed' ? 'Напишите, чтобы открыть снова' : 'Сообщение'} onSend={async text => { await api('POST', '/support/tickets/' + id + '/messages', { text }); await q.load() }} />}</Page>
}
