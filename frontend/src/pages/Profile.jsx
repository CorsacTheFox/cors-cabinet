import React, { useState } from 'react'
import { useMe } from '../App.jsx'
import { Link } from 'react-router-dom'
import { api, days, inTelegram, rub, logout, setTheme, themeMode } from '../api.js'
import { Confirm, Icon, Page, Switch, useToast } from '../ui.jsx'

export default function Profile() {
  const { me, reload } = useMe(); const toast = useToast(); const [busy, setBusy] = useState(false); const [out, setOut] = useState(false); const [mode, setMode] = useState(themeMode)
  const rows = [['Telegram', me.telegram_id ? (me.username ? '@' + me.username : 'Привязан') : 'Не привязан'], ['Почта', me.email || 'Не указана'], ['Google', me.google_linked ? 'Привязан' : 'Не привязан'], ...(me.promo_group ? [['Скидка', me.promo_group.name + ', до ' + me.promo_group.max_discount + '%']] : []), ['Номер аккаунта', me.id]]
  return <Page title="Профиль" back="/">
    <div className="rows">{rows.map(([k, v]) => <div className="row" key={k}><span className="muted">{k}</span><span style={{ textAlign: 'right' }}>{v}</span></div>)}</div>
    <div className="rows"><Switch label="Напоминать об окончании" hint="Бот напишет за 3 дня и за день" on={me.notify_reminders} disabled={busy}
      onChange={async v => { setBusy(true); try { await api('PATCH', '/me', { notify_reminders: v }); await reload() } catch (e) { toast(e.message, true) } setBusy(false) }} />{me.autopay && <Switch label="Автопродление" hint={'За 3 дня до конца спишем с баланса ' + rub(me.autopay.price_kopeks) + ' за ' + days(me.autopay.days)} on={me.autopay.on} disabled={busy}
      onChange={async v => { setBusy(true); try { await api('PATCH', '/me', { autopay: v }); await reload() } catch (e) { toast(e.message, true) } setBusy(false) }} />}<label className="row"><span className="grow"><b>Тема</b></span><select style={{ width: 'auto' }} value={mode} onChange={e => { setMode(e.target.value); setTheme(e.target.value) }}><option value="auto">Как в системе</option><option value="light">Светлая</option><option value="dark">Тёмная</option></select></label></div>
    <div className="rows"><Link className="row" to="/terms"><span className="grow">Пользовательское соглашение</span><Icon n="right" size={18} /></Link><Link className="row" to="/privacy"><span className="grow">Политика конфиденциальности</span><Icon n="right" size={18} /></Link></div>
    {!inTelegram && <button className="btn quiet" onClick={() => setOut(true)}>Выйти</button>}
    {out && <Confirm title="Выйти из кабинета?" text="Подписка продолжит работать на ваших устройствах." action="Выйти" onClose={() => setOut(false)} onYes={() => { logout(); location.href = '/' }} />}
  </Page>
}
