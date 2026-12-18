# Cors.Connect: личный кабинет VPN

Лёгкий кабинет для VPN на панели [Remnawave](https://github.com/remnawave): сайт, Telegram Mini App и бот.

## Возможности

- вход через Telegram, почту и Google
- тарифы, продление, пополнение баланса через Platega, автопродление
- подключение по инструкции, список устройств
- промогруппы со скидками и реферальная программа
- поддержка: обращения приходят админам в Telegram
- админка: пользователи, тарифы, аналитика, рассылка, документы
- перенос данных из Bedolaga (`backend/migrate_bedolaga.py`)

## Из чего состоит

- `backend`: FastAPI, SQLAlchemy, aiogram, PostgreSQL
- `frontend`: React, Vite, nginx

## Запуск

Нужны Docker, панель Remnawave 3.x, бот Telegram и обратный прокси с HTTPS.

```bash
cp .env.example .env                    # заполнить
docker network create remnawave-network # если сети ещё нет
docker compose up -d --build
```

Прокси должен быть в сети `remnawave-network`. Пример для Caddy:

```
cabinet.example.com {
    handle /api/* {
        reverse_proxy cors-cabinet-api-1:8000
    }
    handle {
        reverse_proxy cors-cabinet-web-1:80
    }
}
```

Адрес вебхука для Platega: `https://<домен>/api/webhooks/platega`.

Пока `TEST_MODE=true`, изменения в Remnawave делаются только для пользователей, которым это разрешено в админке. Для рабочего режима поставьте `false`.
