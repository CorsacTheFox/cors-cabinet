import React, { createContext, lazy, Suspense, useContext, useEffect, useState } from 'react'
import { Navigate, NavLink, Route, Routes } from 'react-router-dom'
import { api, hasSession, inTelegram, loginTelegramWebApp } from './api.js'
import { Icon, Logo, ToastHost } from './ui.jsx'
import Login, { OAuthCallback } from './pages/Login.jsx'
import Home from './pages/Home.jsx'
import Tariffs from './pages/Tariffs.jsx'
import Connect from './pages/Instructions.jsx'
import Support, { NewTicket, TicketView } from './pages/Support.jsx'
import Balance, { PaymentResult } from './pages/Balance.jsx'
import Profile from './pages/Profile.jsx'
const Admin = lazy(() => import('./pages/Admin.jsx'))

const Ctx = createContext(null)
export const useMe = () => useContext(Ctx)

const Nav = ({ me }) => <nav className="nav" aria-label="Разделы">
  <div className="brand"><Logo />Cors.Connect</div>
  <NavLink to="/" end><Icon n="home" />Главная</NavLink>
  <NavLink to="/tariffs"><Icon n="plans" />Тарифы</NavLink>
  <NavLink to="/instructions"><Icon n="link" />Подключить</NavLink>
  <NavLink to="/support"><Icon n="chat" />Поддержка</NavLink>
  {me.is_admin && <NavLink to="/admin" className="wide"><Icon n="admin" />Управление</NavLink>}
  <NavLink to="/profile" className="wide end"><Icon n="user" />Профиль</NavLink>
</nav>

export default function App() {
  const [me, setMe] = useState(undefined)
  const [err, setErr] = useState('')
  const reload = async () => {
    try { setMe(await api('GET', '/me')); setErr('') } catch (e) { if (e.status === 401) setMe(null); else setErr(e.message) }
  }
  const boot = async () => {
    setErr('')
    if (location.pathname === '/auth/oauth/callback') return setMe(null)
    if (inTelegram) { try { await loginTelegramWebApp() } catch (e) { return setErr(e.message) } }
    if (inTelegram || hasSession()) await reload(); else setMe(null)
  }
  useEffect(() => { boot() }, [])
  if (me === undefined) return <div className="auth"><header><Logo size={64} />{err ? <><h1>Не удалось открыть кабинет</h1><p className="muted">{err}</p><button className="btn" onClick={boot}>Повторить</button></> : <p className="muted" role="status">Открываем кабинет…</p>}</header></div>
  return <Ctx.Provider value={{ me, reload }}><ToastHost><div className={'shell' + (me ? ' in' : '')}>
    {me && <Nav me={me} />}
    <Suspense fallback={null}><Routes>
      <Route path="/auth/oauth/callback" element={<OAuthCallback onDone={reload} />} />
      <Route path="/payment/:result" element={<PaymentResult />} />
      {!me ? <Route path="*" element={<Login onDone={reload} />} /> : <>
        <Route path="/" element={<Home />} /><Route path="/tariffs" element={<Tariffs />} /><Route path="/instructions" element={<Connect />} />
        <Route path="/support" element={<Support />} /><Route path="/support/new" element={<NewTicket />} /><Route path="/support/:id" element={<TicketView />} />
        <Route path="/balance" element={<Balance />} /><Route path="/profile" element={<Profile />} />
        {me.is_admin && <Route path="/admin/*" element={<Admin />} />}
        <Route path="*" element={<Navigate to="/" replace />} /></>}
    </Routes></Suspense>
  </div></ToastHost></Ctx.Provider>
}
