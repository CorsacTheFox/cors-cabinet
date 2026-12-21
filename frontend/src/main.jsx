import React from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import '@fontsource-variable/onest'
import './style.css'
import App from './App.jsx'
import { applyTheme, initTelegram } from './api.js'

applyTheme()
initTelegram().finally(() => createRoot(document.getElementById('root')).render(<BrowserRouter><App /></BrowserRouter>))
