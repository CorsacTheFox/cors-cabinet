import React, { useState } from 'react'
import { useMe } from '../App.jsx'
import { api, inTelegram, logout } from '../api.js'
import { Confirm, Page, Switch, useToast } from '../ui.jsx'

export default function Profile() {
  const { me, reload } = useMe(); const toast = useToast(); const [busy, setBusy] = useState(false); const [out, setOut] = useState(false)
  const rows = [['Telegram', me.telegram_id ? (me.username ? '@' + me.username : 'Привязан') : 'Не привязан'], ['Почта', me.email || 'Не указана'], ['Google', me.google_linked ? 'Привязан' : 'Не привязан'], ['Номер аккаунта', me.id]]
  return <Page title="Профиль" back="/">
    <div className="rows">{rows.map(([k, v]) => <div className="row" key={k}><span className="muted">{k}</span><span style={{ textAlign: 'right' }}>{v}</span></div>)}</div>
    <div className="rows"><Switch label="Напоминать об окончании" hint="Бот напишет за 3 дня и за день" on={me.notify_reminders} disabled={busy}
      onChange={async v => { setBusy(true); try { await api('PATCH', '/me', { notify_reminders: v }); await reload() } catch (e) { toast(e.message, true) } setBusy(false) }} /></div>
    {!inTelegram && <button className="btn quiet" onClick={() => setOut(true)}>Выйти</button>}
    {out && <Confirm title="Выйти из кабинета?" text="Подписка продолжит работать на ваших устройствах." action="Выйти" onClose={() => setOut(false)} onYes={() => { logout(); location.href = '/' }} />}
  </Page>
}
