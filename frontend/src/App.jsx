import React, { useEffect, useState, createContext, useContext } from 'react'
import { Routes, Route, NavLink, Navigate, useNavigate } from 'react-router-dom'
import { api, hasSession, inTelegram, loginTelegramWebApp } from './api.js'
import Login, { OAuthCallback } from './pages/Login.jsx'
import Home from './pages/Home.jsx'
import Tariffs from './pages/Tariffs.jsx'
import Instructions from './pages/Instructions.jsx'
import Support, { TicketView, NewTicket } from './pages/Support.jsx'
import Balance, { PaymentResult } from './pages/Balance.jsx'
import Admin from './pages/Admin.jsx'

export const Ctx = createContext(null)
export const useMe = () => useContext(Ctx)

export default function App() {
  const [me, setMe] = useState(undefined)
  const [err, setErr] = useState('')
  const reload = async () => {
    try { setMe(await api('GET', '/me')) } catch (e) { setMe(null); if (e.status !== 401) setErr(e.message) }
  }
  useEffect(() => {
    (async () => {
      if (location.pathname.startsWith('/auth/oauth/callback')) { setMe(null); return }
      if (inTelegram) { try { await loginTelegramWebApp() } catch (e) { setErr(e.message) } }
      if (inTelegram || hasSession()) await reload(); else setMe(null)
    })()
  }, [])
  if (me === undefined) return <div className="wrap center hint">Загрузка…</div>
  return (
    <Ctx.Provider value={{ me, reload, setMe }}>
      {err && <div className="wrap err">{err}</div>}
      <Routes>
        <Route path="/auth/oauth/callback" element={<OAuthCallback onDone={reload} />} />
        {!me ? <Route path="*" element={<Login onDone={reload} />} /> : <>
          <Route path="/" element={<Home />} />
          <Route path="/tariffs" element={<Tariffs />} />
          <Route path="/instructions" element={<Instructions />} />
          <Route path="/support" element={<Support />} />
          <Route path="/support/new" element={<NewTicket />} />
          <Route path="/support/:id" element={<TicketView />} />
          <Route path="/balance" element={<Balance />} />
          <Route path="/payment/:result" element={<PaymentResult />} />
          {me.is_admin && <Route path="/admin/*" element={<Admin />} />}
          <Route path="*" element={<Navigate to="/" />} />
        </>}
      </Routes>
      {me && <nav className="nav">
        <NavLink to="/" end><span className="ico">🏠</span>Главная</NavLink>
        <NavLink to="/tariffs"><span className="ico">💎</span>Тарифы</NavLink>
        <NavLink to="/instructions"><span className="ico">📖</span>Подключение</NavLink>
        <NavLink to="/support"><span className="ico">💬</span>Поддержка</NavLink>
        {me.is_admin && <NavLink to="/admin"><span className="ico">⚙️</span>Админ</NavLink>}
      </nav>}
    </Ctx.Provider>
  )
}
