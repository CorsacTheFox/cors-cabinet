import React from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import App from './App.jsx'
import './style.css'

const tg = window.Telegram?.WebApp
if (tg?.initData) { tg.ready(); tg.expand() }
createRoot(document.getElementById('root')).render(<BrowserRouter><App /></BrowserRouter>)
