import React from 'react'
import { api, day, inTelegram, plural, rub, tg } from '../api.js'
import { Icon, Page, useCopy, useLoad, Wait } from '../ui.jsx'

export default function Referral() {
  const q = useLoad(() => api('GET', '/referral')); const copy = useCopy(); const r = q.data
  if (!r) return <Page title="Пригласить друга" back="/"><Wait q={q} /></Page>
  if (!r.enabled) return <Page title="Пригласить друга" back="/"><div className="card empty muted">Реферальная программа сейчас выключена.</div></Page>
  const link = r.bot_link || r.web_link
  const share = () => { const text = 'Подключайся к Cors.Connect'; if (inTelegram) tg.openTelegramLink('https://t.me/share/url?url=' + encodeURIComponent(link) + '&text=' + encodeURIComponent(text)); else navigator.share({ title: 'Cors.Connect', text, url: link }).catch(() => {}) }
  return <Page wide title="Пригласить друга" back="/">
    <div className="cols"><section className="card"><h2>Ваша ссылка</h2>
      <ul className="facts"><li><Icon n="check" size={18} /><span>{r.percent}% с каждого пополнения друга приходит вам на баланс</span></li>
        {r.inviter_bonus_kopeks > 0 && <li><Icon n="check" size={18} /><span>{rub(r.inviter_bonus_kopeks)} вам, когда друг впервые пополнит баланс от {rub(r.min_topup_kopeks)}</span></li>}
        {r.friend_bonus_kopeks > 0 && <li><Icon n="check" size={18} /><span>{rub(r.friend_bonus_kopeks)} другу за это же пополнение</span></li>}</ul>
      <div className="code">{link}</div>
      <div className="actions"><button className="btn" onClick={() => copy(link)}><Icon n="copy" size={18} />Скопировать</button>{(inTelegram || navigator.share) && <button className="btn quiet" onClick={share}>Отправить</button>}</div>
      {r.bot_link && <button className="text-btn" onClick={() => copy(r.web_link)}>Скопировать ссылку для входа без Telegram</button>}</section>
    <section className="card"><dl className="kv" style={{ gridTemplateColumns: 'repeat(2, minmax(0, 1fr))' }}><div><dt>Приглашено</dt><dd>{r.friends.length} {plural(r.friends.length, 'друг', 'друга', 'друзей')}</dd></div><div><dt>Заработано</dt><dd>{rub(r.earned_kopeks)}</dd></div></dl><p className="muted">Бонусами можно оплатить подписку.</p></section></div>
    <div className="rows"><div className="row head"><h2>Приглашённые</h2></div>{!r.friends.length ? <div className="row muted">Здесь появятся друзья, которые войдут по вашей ссылке.</div>
      : r.friends.map(f => <div className="row" key={f.id}><span className="grow"><b>{f.name}</b><small>с {day(f.joined_at)}</small></span>{f.earned_kopeks ? <b className="num" style={{ color: 'var(--ok)' }}>+{rub(f.earned_kopeks)}</b> : <span className="muted">Без пополнений</span>}</div>)}</div>
  </Page>
}
