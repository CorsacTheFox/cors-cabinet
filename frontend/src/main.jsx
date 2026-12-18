import React from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import '@fontsource-variable/onest'
import './style.css'
import App from './App.jsx'
import { initTelegram, setTheme, theme } from './api.js'

setTheme(theme)
initTelegram().finally(() => createRoot(document.getElementById('root')).render(<BrowserRouter><App /></BrowserRouter>))
