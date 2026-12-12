# olcAVIF

**Your images hit the gym. Bandwidth stays home.**

A Bandwidth-Hero style traffic saver, modernized: a Chrome extension plus a tiny
self-hosted server. Pages request images, the extension intercepts them, your
server compresses everything heavier than 30 KB into AVIF and hands back a
picture that is often 5 to 25 times smaller. Small images are redirected to the
origin untouched, nobody compresses a favicon.

<p align="center">
  <img src="docs/screenshots/settings.png" width="440" alt="olcAVIF settings: status, server, exclusions, saved traffic">
</p>

**Russian | [English](#english)**

- [Что это такое](#что-это-такое)
- [Как это работает](#как-это-работает)
- [Структура репозитория](#структура-репозитория)
- [Быстрый старт: сервер](#быстрый-старт-сервер)
- [Быстрый старт: расширение](#быстрый-старт-расширение)
- [Настройка](#настройка)
- [Статистика](#статистика)
- [FAQ](#faq-1)
- [Приватность](#приватность)
- [Лицензия](#лицензия-1)

---

<a name="english"></a>

**[Русский](#русский) | English**

- [What it does](#what-it-does)
- [How it works](#how-it-works)
- [Repository layout](#repository-layout)
- [Quick start: server](#quick-start-server)
- [Quick start: extension](#quick-start-extension)
- [Configuration](#configuration)
- [Stats](#stats)
- [FAQ](#faq)
- [Privacy](#privacy)
- [License](#license)

## What it does

- Blocks outgoing image requests before they eat your traffic.
- Fetches each image through your own server, which converts it to AVIF
  (max 1280px, quality 40 by default). Animated GIFs stay animated: the server
  falls back to animated WebP when the AVIF encoder refuses a sequence.
- Puts the compressed image back into the page as a data URL.
- Skips images smaller than 30 KB, the server sends those as a redirect.
- If the server cannot fetch an image (login-bound, expired link), the
  extension loads the original itself, so pages never look broken.
- Counts saved bytes right inside the extension: today, 7 days, 30 days, all time.
- Toolbar popup: a big ON/OFF button and today's savings.
- Per-site exclusion list, for sites whose images must stay native.
- One click on the pinned toolbar icon opens the popup.

Chrome only for now. Firefox uses slightly different rule syntax, patches welcome.

## How it works

```
page wants image.jpg
        |
        v
extension blocks the request (declarativeNetRequest)
        |
        v
service worker asks your server:  /img?u=<original url>
        |
        v
server downloads image.jpg once, encodes AVIF, caches it
        |
        v
extension swaps the image into the DOM as a data: URL
```

A 14 MB photo comes home as 33 KB. Animated GIFs keep their animation: they
ride out as animated WebP when the AVIF encoder refuses a sequence, which on
a stock build it does. Your memes stay alive.

## Repository layout

```
extension/          Chrome MV3 extension (load unpacked, ES modules)
  manifest.json
  constants.js      shared constants: storage keys, messages, rule, limits
  background.js     service worker: blocking rule, fetching, caches
  stats.js          savings counters component (chrome.storage backed)
  content.js        DOM surgery: img, video poster, CSS backgrounds
  popup.html/js     toolbar popup: big ON/OFF, saved today
  options.html/js   settings: server, exclusions, savings table, diagnostics
  icons/            16/32/48/128 px, generated from icon.svg
  config.local.js.example
                    optional plain-text server address override (gitignored)
server/             Node + sharp, wired in index.js
  constants.js      env config in one place
  cache.js          L1 LRU cache component (RAM)
  diskcache.js      L2 cache component (disk, survives restarts)
  stats.js          savings counters component (/data/stats.json)
  index.js          proxy: fetch, AVIF (still + animated), /stats endpoint
  Dockerfile
  docker-compose.yml
  .env.example
SKILL.md            guided deploy walkthrough for AI agents
```

Components communicate through two small contracts: the message API
(`check`, `need`, `stats`, `resetStats`) and the HTTP API (`/img`, `/stats`,
`/health`). No shared state beyond that. Traits in the classic sense do not
exist in JS, so the components are plain factories: `createStats(storage)`,
`LruCache`, and friends.

## Quick start: server

Any box with Docker works, a 1 vCPU VPS is plenty.

```sh
git clone <this repo> && cd olcavif/server
docker compose up -d --build
curl http://localhost:8807/health        # ok
```

Test it with a real image:

```sh
curl -s -o out.avif "http://localhost:8807/img?u=https%3A%2F%2Fupload.wikimedia.org%2Fwikipedia%2Fcommons%2F3%2F3f%2FFronalpstock_big.jpg"
ls -l out.avif    # feel the difference, the original is 14 MB
```

The server listens on port 8807 by default. Put it behind TLS if you expose it
to the world, or keep it on a plain port like a caveman, your call.

## Quick start: extension

1. Clone this repo.
2. Open `chrome://extensions`, enable Developer mode.
3. Load unpacked, pick the `extension/` folder.
4. Pin olcAVIF to the toolbar. The badge says ON.
5. Open the extension options and set your server address, for example
   `http://your-server:8807`. Alternatively copy
   `config.local.js.example` to `config.local.js` and put the address there.
6. Browse. The badge stays ON, your traffic bill shrinks.

Clicking the pinned icon toggles OFF, images then load natively from origins.

## Configuration

Server, all optional, see `server/.env.example`:

| Variable | Default | Meaning |
|---|---|---|
| `PORT` | `8807` | listen port |
| `THRESHOLD_KB` | `30` | smaller images are redirected, not compressed |
| `MAX_DIM` | `1280` | max width/height in px |
| `QUALITY` | `40` | AVIF quality, lower is smaller and more abstract art |
| `CACHE_TTL_MIN` | `30` | compressed images live this long in all caches |
| `CACHE_MAX_MB` | `150` | L1 cache in RAM |
| `DISK_CACHE_MB` | `500` | L2 cache on disk, survives restarts |
| `ANIMATED` | `true` | keep GIF/webp animation in AVIF output |
| `ANIM_MAX_FRAMES` | `120` | cap on frames per animation |
| `MAX_DOWNLOAD_MB` | `15` | reject originals bigger than this |
| `MAX_FETCH_MS` | `12000` | origin fetch timeout |

Extension, in the options page:

- server address, stored in `chrome.storage.local`;
- excluded sites, one domain per line, their images stay native;
- nothing else, it is deliberately dumb.

Optional `config.local.js` next to `background.js`:

```js
// serverUrl = http://your-server:8807
```

It is plain text, fetched once as text and stored. No dynamic import tricks,
service workers do not like them.

## Stats

Two independent counters, because trust is good, double bookkeeping is better.

- **Extension** counts every image it serves: period rows in the options page,
  today, 7 days, 30 days, all time. Stored in `chrome.storage.local`, so it
  survives service worker restarts and log rotation.
- **Server** keeps a day-by-day log in `/data/stats.json`, mounted as a volume,
  so it survives container rebuilds too. JSON API at `/stats`:

```sh
curl http://localhost:8807/stats
```

Application logs go to stdout and are capped by Docker at 1 MB
(`max-size: 1m` in compose). Stats are not logs, they live in `/data` and keep
accumulating while logs rotate into the void.

## FAQ

**Why AVIF and not WebP?**
Because the numbers got boring. AVIF gives the same picture for fewer bytes,
and `sharp` speaks it out of the box.

**Why does the page flash while images load?**
The extension blocks, then substitutes. First paint of an image can arrive a
beat later than you are used to. Your data plan sends its regards.

**Can I use it on a phone?**
The extension is desktop Chrome. On a phone, point any Sing-box style client
with an image-processing ruleset at the same server, or just enjoy the savings
on your laptop.

**A site breaks, images vanish.**
Toggle the extension OFF and open an issue with the site name. Since v1.0.3 a
failed compression falls back to the original loaded from the browser, so
vanished images should be rare; if a page still breaks, the log wants to know.

**Is this legal?**
It is your traffic and your server. Compress what you fetch, be nice to origins.

## Privacy

No analytics, no accounts, no phone-home. The extension talks only to the server
address you configure, the server talks only to image origins. The server never
stores images on disk, only a bounded RAM cache and byte counters.

## License

MIT, see [LICENSE](LICENSE).

---

<a name="русский"></a>

**Русский | [English](#english)**

## Что это такое

- Блокирует исходящие запросы картинок до того, как они съедят трафик.
- Загружает каждую картинку через ваш собственный сервер, который конвертирует
  её в AVIF (максимум 1280px, качество 40 по умолчанию). Анимированные GIF
  остаются анимированными: сервер переключается на анимированный WebP, если
  AVIF-энкодер отказывается от последовательности.
- Вставляет сжатую картинку обратно в страницу как data URL.
- Картинки меньше 30 КБ пропускает: сервер отвечает редиректом на оригинал.
- Если сервер не смог скачать картинку (приватная, протухшая ссылка),
  расширение грузит оригинал само, и страница не ломается.
- Считает сэкономленные байты прямо в расширении: сегодня, 7 дней, 30 дней,
  всё время.
- Попап на иконке: большая кнопка ON/OFF и экономия за сегодня.
- Список исключений по доменам: их картинки грузятся нативно.
- Клик по закреплённой иконке открывает попап.

Пока только Chrome. У Firefox чуть другой синтаксис правил, welcomes patches.

## Как это работает

```
страница просит image.jpg
        |
        v
расширение блокирует запрос (declarativeNetRequest)
        |
        v
service worker спрашивает ваш сервер: /img?u=<оригинальный url>
        |
        v
сервер один раз скачивает image.jpg, кодирует AVIF, кладёт в кеш
        |
        v
расширение вставляет картинку в DOM как data: URL
```

Фото на 14 МБ возвращается домой весом 33 КБ. Анимированные GIF сохраняют
анимацию: если AVIF-энкодер отказывается от последовательности, кадры уезжают
анимированным WebP. Ваши мемы остаются живыми.

## Структура репозитория

Компоненты общаются через два маленьких контракта: message API
(`check`, `need`, `stats`, `resetStats`) и HTTP API (`/img`, `/stats`,
`/health`). Общего состояния больше нет. Классических трейтов в JS не бывает,
поэтому компоненты это простые фабрики: `createStats(storage)`, `LruCache`
и товарищи.

```
extension/          расширение Chrome MV3 (load unpacked, ES-модули)
  manifest.json
  constants.js      общие константы: ключи хранилища, сообщения, правило, лимиты
  background.js     service worker: блокирующее правило, загрузка, кеши
  stats.js          компонент счётчиков экономии (chrome.storage)
  content.js        DOM-хирургия: img, video poster, CSS-фоны
  popup.html/js     попап на иконке: большой ON/OFF, экономия за сегодня
  options.html/js   настройки: сервер, исключения, таблица экономии, диагностика
  icons/            16/32/48/128 px, генерируются из icon.svg
  config.local.js.example
                    опциональный текстовый адрес сервера (в gitignore)
server/             Node + sharp, сборка в index.js
  constants.js      конфиг из env в одном месте
  cache.js          компонент L1-кеша (RAM)
  diskcache.js      компонент L2-кеша (диск, переживает рестарты)
  stats.js          компонент счётчиков экономии (/data/stats.json)
  index.js          прокси: fetch, AVIF (статика и анимация), /stats
  Dockerfile
  docker-compose.yml
  .env.example
SKILL.md            пошаговый сценарий деплоя для ИИ-агента
```

## Быстрый старт: сервер

Подойдёт любой ящик с Docker, VPS на 1 vCPU более чем достаточен.

```sh
git clone <этот репозиторий> && cd olcavif/server
docker compose up -d --build
curl http://localhost:8807/health        # ok
```

Проверка на настоящей картинке:

```sh
curl -s -o out.avif "http://localhost:8807/img?u=https%3A%2F%2Fupload.wikimedia.org%2Fwikipedia%2Fcommons%2F3%2F3f%2FFronalpstock_big.jpg"
ls -l out.avif    # почувствуйте разницу, оригинал весит 14 МБ
```

Сервер слушает порт 8807 по умолчанию. Если выставляете его в мир, поставьте TLS
снаружи. Если оставляете голый порт, тоже ваш выбор.

## Быстрый старт: расширение

1. Склонируйте репозиторий.
2. Откройте `chrome://extensions`, включите Developer mode.
3. Load unpacked, выберите папку `extension/`.
4. Закрепите olcAVIF на панели. Бейдж говорит ON.
5. Откройте настройки расширения и впишите адрес сервера, например
   `http://your-server:8807`. Либо скопируйте `config.local.js.example`
   в `config.local.js` и напишите адрес там.
6. Ходите по интернету. Бейдж остаётся ON, счёт за трафик худеет.

Клик по закреплённой иконке переключает OFF, картинки тогда грузятся с
оригинальных сайтов как раньше.

## Настройка

Сервер, всё опционально, см. `server/.env.example`:

| Переменная | По умолчанию | Смысл |
|---|---|---|
| `PORT` | `8807` | порт |
| `THRESHOLD_KB` | `30` | картинки меньше редиректятся, не сжимаются |
| `MAX_DIM` | `1280` | максимум ширины и высоты в px |
| `QUALITY` | `40` | качество AVIF, ниже значит меньше и более абстрактное искусство |
| `CACHE_TTL_MIN` | `30` | сколько живёт сжатая картинка во всех кешах |
| `CACHE_MAX_MB` | `150` | L1-кеш в памяти |
| `DISK_CACHE_MB` | `500` | L2-кеш на диске, переживает рестарты |
| `ANIMATED` | `true` | сохранять анимацию GIF/webp в AVIF |
| `ANIM_MAX_FRAMES` | `120` | лимит кадров на анимацию |
| `MAX_DOWNLOAD_MB` | `15` | отклонять оригиналы больше этого |
| `MAX_FETCH_MS` | `12000` | таймаут запроса к источнику |

Расширение, в странице настроек:

- адрес сервера, хранится в `chrome.storage.local`;
- исключённые сайты: по домену в строке, их картинки грузятся как есть;
- больше ничего, оно нарочно тупое.

Опциональный `config.local.js` рядом с `background.js`:

```js
// serverUrl = http://your-server:8807
```

Это простой текст: воркер один раз забирает его как текст и сохраняет адрес.
Никаких динамических import, service worker их не любит.

## Статистика

Два независимых счётчика, потому что доверяй, но проверяй.

- **Расширение** считает каждую обслуженную картинку: строки периодов на
  странице настроек, сегодня, 7 дней, 30 дней, всё время. Хранится в
  `chrome.storage.local`, переживает перезапуски service worker и ротацию логов.
- **Сервер** ведёт подневной журнал в `/data/stats.json`, смонтирован как volume,
  тоже переживает пересборку контейнера. JSON API на `/stats`:

```sh
curl http://localhost:8807/stats
```

Логи приложения идут в stdout, Docker режет их до 1 МБ (`max-size: 1m` в
compose). Статистика не лог: она живёт в `/data` и копится, пока логи крутятся
в никуда.

## FAQ

**Почему AVIF, а не WebP?**
Потому что цифры стало скучно смотреть. AVIF даёт ту же картинку меньшим числом
байт, и `sharp` говорит на нём из коробки.

**Почему страница мигает, пока грузятся картинки?**
Расширение блокирует, потом подставляет. Первая отрисовка картинки может
прийти на один бит позже, чем вы привыкли. Ваш тарифный план шлёт благодарности.

**А на телефоне можно?**
Расширение это десктопный Chrome. На телефоне направьте на тот же сервер любой
клиент с правилами обработки картинок, либо просто наслаждайтесь экономией
на ноутбуке.

**Сайт сломался, картинки исчезли.**
Выключите расширение и откройте issue с именем сайта. Начиная с v1.0.3 неудачное
сжатие падает в фолбэк: оригинал грузится из браузера, так что пропавшие
картинки должны быть редкостью; если страница всё же ломается, лог хочет знать.

**Это законно?**
Трафик ваш, сервер ваш. Сжимайте то, что качаете, будьте нежны с источниками.

## Приватность

Никакой аналитики, никаких аккаунтов, никаких звонков домой. Расширение общается
только с адресом сервера, который вы настроили, сервер общается только с
источниками картинок. Сервер не хранит картинки на диске, только ограниченный
RAM-кеш и счётчики байтов.

## Лицензия

MIT, см. [LICENSE](LICENSE).
