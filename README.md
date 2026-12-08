# Scan Grader

Scan Grader помогает преподавателю математики проверять письменные работы. Студент вступает в предмет по коду и сдаёт PDF. Преподаватель публикует задание с закрытым эталоном в LaTeX, открывает оригинал в браузере и утверждает балл с комментарием по каждой задаче.

Scan Grader использует APIMira, чтобы прочитать скан и сверить решение с эталоном. Для включения укажите `APIMIRA_KEY` в локальном файле `.env` рядом с `compose.yaml` и запустите Compose. Модель по умолчанию — `anthropic/claude-sonnet-4.6`. Если ключ отсутствует или страницу невозможно прочитать, работа поступает преподавателю на ручную проверку. [Настройки](docs/implementation.md) · [Учебные сканы](tests/s2/README.md)

## Запуск через Docker Compose

Из корня проекта выполните

```sh
docker compose up --build -d
docker compose exec app scangrader -init-teacher
```

Сайт открывается на `http://127.0.0.1:8080`. При первом создании аккаунта `teacher` команда выдаст случайный пароль. Студент регистрируется через сайт. На локальном стенде код подтверждения попадает в закрытый каталог `/data/mail` контейнера. Для общего стенда можно указать SMTP в локальном файле `.env`. Готовность проверяется запросом `GET /healthz`. [Настройки](.env.example) · [Поставка](docs/operations/deployment.md)

Если пользователь запросил роль преподавателя и подтвердил почту, владелец стенда может выдать ему права командой `docker compose exec app scangrader -approve-teacher ЛОГИН`. Затем пользователь входит заново. [Контракт регистрации](docs/api/README.md)

## Сборка из исходников

Нужны Go 1.26.11 и Node.js 24. Для чтения страниц PDF используется Ghostscript или Poppler. Из корня проекта выполните

```sh
npm --prefix web ci
npm --prefix web run build
go build -o scangrader ./cmd/server
node tests/contract/classroom.mjs ./scangrader
```

В Windows укажите имя `scangrader.exe` в обеих последних командах. Для экранных проверок нужен Chrome. Скрипты создают временную базу и запускают отдельный экземпляр сервера.

```sh
npm --prefix web test
go test -count=1 ./...
npm --prefix web run test:browser -- ../scangrader
```

## Команда

Проектом руководит Овчинников Сергей Андреевич.

| Участник | Ответственность | Артефакт и способ проверки |
| --- | --- | --- |
| Галимов Артур Тагирович | Предметы и задания Classroom, хранение оригиналов и эталонов, обработка PDF и ИИ-проверка. Экран просмотра и утверждения оценки | [Сценарий с тремя задачами](internal/server/flow_test.go) · [Контракт адаптеров](internal/ai/pipeline_test.go) · [Схема данных](docs/architecture/d04-data.svg) |
| Лисянская Алина Рифовна | Регистрация и личный кабинет, дизайн и фронтенд. Тестирование, CI/CD и запуск на учебном стенде | [Регистрация и права](internal/server/users_test.go) · [Проверки интерфейса](web/tests/classroom.mjs) · [Процесс CI](.github/workflows/check.yml) · [Ревью КТ-2](https://github.com/imogenclam/scanGrader_NIS/pull/2#pullrequestreview-6046189018) |

Схему SQLite участники согласуют совместно. Артефакты показывают распределение ответственности. История подтверждённых PR приведена по фактическим публикациям.

## Документы проекта

| Область | Материалы |
| --- | --- |
| Пользователи и требования | [Паспорт](docs/product/brief.md) · [Карта историй](docs/requirements/usm.md) · [Истории и критерии](docs/requirements/stories.md) · [НФТ](docs/requirements/nfr.md) · [Бэклог](backlog.md) |
| Устройство приложения | [Шесть схем и редактируемые исходники](docs/architecture/README.md) · [Архитектурные решения](docs/architecture/README.md#архитектурные-решения) · [Контракт OpenAPI](api/openapi.yaml) · [Примеры API](docs/api/README.md) |
| Испытания | [Матрица требований](docs/requirements/traceability.md) · [Программа и методика испытаний](docs/acceptance/psi.md) · [Отчёт качества](docs/quality/report.md) · [Стратегия](docs/quality/strategy.md) |
| Поставка | [Compose](compose.yaml) · [CI и сборка](.github/workflows/check.yml) · [Проверки качества](.github/workflows/quality.yml) · [Доставка](.github/workflows/delivery.yml) |

## Контрольные точки

| Этап | Версия и результат |
| --- | --- |
| КТ-1 | Опубликованы границы проекта и требования. [Тег cp1-r3](https://github.com/imogenclam/scanGrader_NIS/tree/cp1-r3) · [Коммит 6409f7a](https://github.com/imogenclam/scanGrader_NIS/commit/6409f7a6dfde55a056cbcce9bfade47b7742e70f) |
| КТ-2 | Проверено сохранение оценки и её публикация через API. [Тег cp2-r2](https://github.com/imogenclam/scanGrader_NIS/tree/cp2-r2) · [Коммит b23b18b](https://github.com/imogenclam/scanGrader_NIS/commit/b23b18b83ea02b7ce0e6707df4c4ea84a0c5ba0c) · [Успешная проверка](https://github.com/imogenclam/scanGrader_NIS/actions/runs/45469503310) |
| КТ-3 | Локальная сборка полного приложения. Добавлены Classroom и обработка PDF. Два сквозных сценария воспроизводятся на учебных данных. [ПСИ](docs/acceptance/psi.md) · [Изменения и ограничения](CHANGELOG.md) · [Результаты](docs/quality/report.md) |
