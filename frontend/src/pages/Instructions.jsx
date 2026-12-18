import React, { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import QRCode from 'qrcode'
import { useMe } from '../App.jsx'
import { openApp } from '../api.js'
import { Icon, Page, Sheet, Tabs, useCopy } from '../ui.jsx'

// same apps and links as the subscription page config in the panel
const INCY = 'https://github.com/INCY-DEV/incy-platforms/releases/download/latest/', HAPP = 'https://github.com/Happ-proxy/happ-desktop/releases/latest/download/', APK = 'https://github.com/Happ-proxy/happ-android/releases/latest/download/Happ.apk', IOS = 'https://apps.apple.com/us/app/happ-proxy-utility/id6504287215'
const PLATFORMS = [
  { id: 'android', name: 'Android', apps: [
    { name: 'Cors.Connect', scheme: 'corsconnect', get: [['Скачать APK', 'https://github.com/CorsacTheFox/cors.connect-app/releases/latest/download/Cors.connect.apk']] },
    { name: 'INCY', scheme: 'incy', get: [['Google Play', 'https://play.google.com/store/apps/details?id=llc.itdev.incy'], ['Скачать APK', INCY + 'Incy.apk']] },
    { name: 'Happ', scheme: 'happ', get: [['Скачать APK', APK]] }] },
  { id: 'ios', name: 'iPhone', apps: [{ name: 'INCY', scheme: 'incy', get: [['App Store', 'https://apps.apple.com/app/id6756943388']] }, { name: 'Happ', scheme: 'happ', get: [['App Store', IOS]] }] },
  { id: 'windows', name: 'Windows', apps: [{ name: 'INCY', scheme: 'incy', get: [['Скачать для Windows', INCY + 'incy-windows-setup.exe']] }, { name: 'Happ', scheme: 'happ', get: [['Скачать для Windows', HAPP + 'setup-Happ.x64.exe']] }] },
  { id: 'macos', name: 'Mac', apps: [{ name: 'INCY', scheme: 'incy', get: [['Apple Silicon (M1 и новее)', INCY + 'incy-macos-arm64.dmg'], ['Intel', INCY + 'incy-macos-intel.dmg']] }, { name: 'Happ', scheme: 'happ', get: [['App Store', IOS], ['Скачать DMG', HAPP + 'Happ.macOS.universal.dmg']] }] },
  { id: 'linux', name: 'Linux', apps: [{ name: 'INCY', scheme: 'incy', get: [['DEB', INCY + 'incy-linux-x64.deb'], ['RPM', INCY + 'incy-linux-x64.rpm']] }, { name: 'Happ', scheme: 'happ', get: [['DEB x64', HAPP + 'Happ.linux.x64.deb'], ['DEB ARM', HAPP + 'Happ.linux.arm64.deb']] }] },
  { id: 'tv', name: 'ТВ', tv: true, apps: [{ name: 'Android TV', get: [['Скачать Happ', APK], ['Как добавить подписку', 'https://www.happ.su/main/ru/faq/android-tv']] }, { name: 'Apple TV', get: [['App Store', 'https://apps.apple.com/us/app/happ-proxy-utility-for-tv/id6748297274'], ['Как добавить подписку', 'https://www.happ.su/main/ru/faq/apple-tv-tvos']] }] },
]
const guess = () => { const u = navigator.userAgent; return /android/i.test(u) ? 'android' : /iphone|ipad|ipod/i.test(u) || (/mac/i.test(u) && navigator.maxTouchPoints > 1) ? 'ios' : /mac/i.test(u) ? 'macos' : /linux|x11/i.test(u) ? 'linux' : 'windows' }

export function Qr({ url, onClose }) {
  const [src, setSrc] = useState(''); const copy = useCopy()
  useEffect(() => { QRCode.toDataURL(url, { margin: 2, width: 520 }).then(setSrc) }, [url])
  return <Sheet title="Подключить другое устройство" onClose={onClose}><p className="muted">Отсканируйте код в приложении на том устройстве. Не показывайте его посторонним: по нему работает ваша подписка.</p>
    {src && <img className="qr" src={src} alt="QR-код подписки" />}<div className="code">{url}</div><button className="btn" onClick={() => copy(url)}><Icon n="copy" size={20} />Скопировать ссылку</button></Sheet>
}

export default function Connect() {
  const { me } = useMe(); const copy = useCopy(); const [pid, setPid] = useState(guess); const [ai, setAi] = useState(0); const [qr, setQr] = useState(false)
  const p = PLATFORMS.find(x => x.id === pid), app = p.apps[ai], s = me.subscription, url = s?.status === 'active' ? s.subscription_url : null
  return <Page title="Подключение" action={url && <button className="icon-btn" aria-label="Показать QR-код" onClick={() => setQr(true)}><Icon n="qr" /></button>}>
    <Tabs label="Устройство" items={PLATFORMS.map(x => [x.id, x.name])} value={pid} onChange={v => { setPid(v); setAi(0) }} />
    <ol className="steps">
      <li className="card"><div><div><h2>{p.tv ? 'Установите приложение' : 'Установите ' + app.name}</h2>{ai === 0 && !p.tv && <p className="muted">Рекомендуем для этого устройства.</p>}</div>
        <div className="actions">{app.get.map(([n, l], i) => <a key={l} className={'btn' + (i ? ' quiet' : '')} href={l} target="_blank" rel="noreferrer">{n}</a>)}</div>
        {p.apps.length > 1 && <div><small>{p.tv ? 'Другой телевизор' : 'Другое приложение'}</small><div className="split" style={{ justifyContent: 'start', gap: '0 18px' }}>{p.apps.map((a, i) => i !== ai && <button key={a.name} className="text-btn" onClick={() => setAi(i)}>{a.name}</button>)}</div></div>}</div></li>
      <li className="card"><div><div><h2>Добавьте подписку</h2><p className="muted">{!url ? (s?.status === 'active' ? 'Ссылка ещё готовится. Загляните сюда чуть позже или напишите в поддержку.' : 'Ссылка появится, когда подписка станет активной.') : p.tv ? 'Передайте ссылку на телевизор по инструкции выше.' : 'Нажмите кнопку, и приложение откроется с вашей подпиской.'}</p></div>
        {url ? <div className="actions">{!p.tv && <button className="btn" onClick={() => openApp(app.scheme + '://add/' + url)}>Добавить в {app.name}</button>}<button className={'btn' + (p.tv ? '' : ' quiet')} onClick={() => copy(url)}><Icon n="copy" size={20} />Скопировать ссылку</button></div>
          : s?.status !== 'active' && <div className="actions"><Link className="btn" to="/tariffs">Выбрать тариф</Link></div>}</div></li>
      <li className="card"><div><div><h2>Включите VPN</h2><p className="muted">{p.tv ? 'Выберите сервер в приложении и подключитесь.' : 'Нажмите кнопку подключения в ' + app.name + '. Если система спросит разрешение на VPN, согласитесь.'}</p></div></div></li>
    </ol>
    <div className="rows"><Link className="row" to="/support/new"><i className="glyph"><Icon n="chat" /></i><span><b>Не получается?</b><small>Напишите нам, поможем подключиться</small></span><Icon n="right" size={18} /></Link></div>
    {qr && <Qr url={url} onClose={() => setQr(false)} />}
  </Page>
}
