import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { inTelegram, tg } from './api.js'

const P = {
  home: 'M4 11l8-7 8 7v8a1 1 0 0 1-1 1h-4v-6H9v6H5a1 1 0 0 1-1-1z',
  plans: 'M4 7h16M4 12h16M4 17h10', link: 'M9 15l6-6M10.5 6.5l1.8-1.8a4.2 4.2 0 0 1 6 6l-1.8 1.8M13.5 17.5l-1.8 1.8a4.2 4.2 0 0 1-6-6l1.8-1.8',
  chat: 'M4 5h16v11H9l-5 4z', admin: 'M5 20V10M12 20V4M19 20v-7', user: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4.5 20c1-4 4-5.5 7.500-5.500s6.500 1.500 7.500 5.500',
  copy: 'M9 9h11v11H9zM5 15H4V4h11v1', check: 'M5 12.500l4.500 4.500L19 7.500', right: 'M9 5l7 7-7 7', left: 'M15 5l-7 7 7 7', close: 'M6 6l12 12M18 6L6 18',
  qr: 'M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h2v2h-2zM18 18h2v2h-2zM18 14h2M14 20h2', phone: 'M8 3h8a1 1 0 0 1 1 1v16a1 1 0 0 1-1 1H8a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1zM11 18h2',
  laptop: 'M5 5h14v10H5zM3 19h18', tv: 'M3 5h18v12H3zM8 21h8', download: 'M12 4v11M7 10.500l5 5 5-5M5 20h14', send: 'M5 12h14M13 6l6 6-6 6', plus: 'M12 5v14M5 12h14',
}
export const Icon = ({ n, size = 22 }) => <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={P[n]} /></svg>

export const Logo = ({ size = 32 }) => <img src="/icon.svg" width={size} height={size} alt="" />

/* The brand mark as a gauge: open ring = term, filled part = what is left, node sits in the gap. */
const ARC = 'M88.5 92.5 A46 46 0 1 1 88.5 27.5'
export function Ring({ value, children, label }) {
  return <div className="ring" role="img" aria-label={label}>
    <svg viewBox="0 0 120 120" fill="none" strokeLinecap="round">
      <path d={ARC} stroke="#fff" strokeOpacity=".2" strokeWidth="11" />
      {value > 0 && <path className="ring-fill" d={ARC} pathLength="100" strokeDasharray={Math.max(1, value * 100) + ' 200'} stroke="#fff" strokeWidth="11" />}
      <circle cx="110" cy="60" r="6.5" fill="#fff" fillOpacity={value > 0 ? 1 : .35} />
    </svg>
    <div className="ring-in">{children}</div>
  </div>
}

const Toasts = createContext(() => {})
export const useToast = () => useContext(Toasts)
export function ToastHost({ children }) {
  const [t, setT] = useState(null); const timer = useRef()
  const show = useCallback((text, bad) => { clearTimeout(timer.current); setT({ text, bad }); timer.current = setTimeout(() => setT(null), bad ? 6000 : 2600) }, [])
  return <Toasts.Provider value={show}>{children}<div className="toasts" role="status">{t && <div className={'toast' + (t.bad ? ' bad' : '')}>{t.text}</div>}</div></Toasts.Provider>
}

export function Sheet({ title, onClose, children }) {
  const ref = useRef()
  useEffect(() => { const d = ref.current; if (!d.open) d.showModal(); return () => d.close() }, [])
  return <dialog ref={ref} className="sheet" aria-label={title} onCancel={e => { e.preventDefault(); onClose() }} onClick={e => { if (e.target === ref.current) onClose() }}>
    <div className="sheet-in"><header><h2>{title}</h2><button type="button" className="icon-btn" aria-label="Закрыть" onClick={onClose}><Icon n="close" /></button></header>{children}</div>
  </dialog>
}
export const Confirm = ({ title, text, action, danger, onYes, onClose }) => {
  const [busy, setBusy] = useState(false)
  return <Sheet title={title} onClose={onClose}><p className="muted">{text}</p><div className="actions">
    <button className={'btn' + (danger ? ' danger' : '')} disabled={busy} onClick={async () => { setBusy(true); await onYes(); setBusy(false) }}>{action}</button>
    <button className="btn quiet" onClick={onClose}>Отмена</button></div></Sheet>
}

/* load data with loading / error / retry in one place */
export function useLoad(fn, deps = []) {
  const [s, setS] = useState({ data: null, err: '' }); const seq = useRef(0)
  const load = useCallback(() => { const n = ++seq.current; return fn().then(d => n === seq.current && setS({ data: d, err: '' }), e => n === seq.current && setS(p => ({ ...p, err: e.message }))) }, deps)
  useEffect(() => { load(); return () => { seq.current++ } }, [load])
  return { ...s, load }
}
export const Wait = ({ q, rows = 3 }) => q.err
  ? <div className="card empty"><p>{q.err}</p><button className="btn quiet" onClick={q.load}>Повторить</button></div>
  : <div aria-busy="true" aria-label="Загрузка">{Array.from({ length: rows }, (_, i) => <div key={i} className="skeleton" />)}</div>

export function Page({ title, back, action, children }) {
  const nav = useNavigate()
  useEffect(() => { document.title = title + ' · Cors.Connect'; window.scrollTo(0, 0) }, [title])
  useEffect(() => {
    if (!inTelegram || !back) return
    const go = () => nav(back); tg.BackButton.show(); tg.BackButton.onClick(go)
    return () => { tg.BackButton.offClick(go); tg.BackButton.hide() }
  }, [back])
  return <main className="page"><div className="page-head">{back && !inTelegram && <button className="icon-btn" aria-label="Назад" onClick={() => nav(back)}><Icon n="left" /></button>}<h1>{title}</h1>{action}</div>{children}</main>
}

export function useCopy() {
  const toast = useToast()
  return async (text, done = 'Ссылка скопирована') => { try { await navigator.clipboard.writeText(text); toast(done) } catch { toast('Не удалось скопировать. Выделите ссылку вручную.', true) } }
}
export const Switch = ({ on, onChange, label, hint, disabled }) => <label className="switch-row"><span><b>{label}</b>{hint && <small>{hint}</small>}</span>
  <input type="checkbox" role="switch" checked={on} disabled={disabled} onChange={e => onChange(e.target.checked)} /></label>
export const Field = ({ label, hint, children }) => <label className="field"><span>{label}</span>{children}{hint && <small>{hint}</small>}</label>
export const Tabs = ({ items, value, onChange, label }) => <div className="tabs" role="group" aria-label={label}>{items.map(([k, v]) => <button key={k} type="button" aria-pressed={k === value} onClick={() => onChange(k)}>{v}</button>)}</div>
