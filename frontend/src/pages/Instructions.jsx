import React, { useEffect, useState } from 'react'
import { useMe } from '../App.jsx'
import { api } from '../api.js'

const DEFAULT = [
  { id: 'android', title: 'Android', app: 'Happ', store: 'https://play.google.com/store/apps/details?id=com.happproxy',
    steps: ['Установите приложение Happ из Google Play.', 'Нажмите «Добавить в Happ» ниже — подписка подхватится автоматически.', 'Нажмите большую кнопку подключения в Happ.'] },
  { id: 'ios', title: 'iPhone / iPad', app: 'Happ', store: 'https://apps.apple.com/app/happ-proxy-utility/id6504287215',
    steps: ['Установите Happ из App Store.', 'Нажмите «Добавить в Happ» ниже.', 'Разрешите добавление VPN-конфигурации и подключитесь.'] },
  { id: 'windows', title: 'Windows', app: 'Happ', store: 'https://www.happ.su/main/ru',
    steps: ['Скачайте Happ для Windows с официального сайта.', 'Скопируйте ссылку подписки на главной странице кабинета.', 'В Happ: «+» → «Вставить из буфера», затем подключитесь.'] },
  { id: 'macos', title: 'macOS', app: 'Happ', store: 'https://apps.apple.com/app/happ-proxy-utility/id6504287215',
    steps: ['Установите Happ из Mac App Store.', 'Нажмите «Добавить в Happ» ниже или вставьте ссылку подписки вручную.', 'Подключитесь.'] },
]

function guess() {
  const u = navigator.userAgent
  if (/android/i.test(u)) return 'android'
  if (/iphone|ipad|ipod/i.test(u)) return 'ios'
  if (/mac/i.test(u)) return 'macos'
  return 'windows'
}

export default function Instructions() {
  const { me } = useMe()
  const [list, setList] = useState(DEFAULT); const [cur, setCur] = useState(guess())
  useEffect(() => { api('GET', '/instructions').then(l => { if (Array.isArray(l) && l.length) setList(l) }).catch(() => {}) }, [])
  const it = list.find(x => x.id === cur) || list[0]
  const url = me.subscription?.status === 'active' ? me.subscription.subscription_url : null
  return <div className="wrap">
    <h1>Подключение</h1>
    <div className="tabs">{list.map(x => <button key={x.id} className={'btn small' + (x.id === cur ? '' : ' ghost')} onClick={() => setCur(x.id)}>{x.title}</button>)}</div>
    <div className="card">
      <h2>{it.title} · {it.app}</h2>
      <ol className="steps">{it.steps.map((s, i) => <li key={i}>{s}</li>)}</ol>
      <div className="row">
        {it.store && <a className="btn ghost" href={it.store} target="_blank" rel="noreferrer">Скачать {it.app}</a>}
        {url ? <a className="btn" href={'happ://add/' + url}>Добавить в Happ</a> : <span className="hint">Ссылка появится после оформления подписки.</span>}
      </div>
    </div>
    <div className="card hint">Не получается подключиться? Напишите в поддержку — поможем.</div>
  </div>
}
