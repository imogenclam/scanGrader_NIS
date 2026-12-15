# Scan Grader

Scan Grader помогает преподавателю проверять письменные работы по математике. Студент вступает в предмет по коду и сдаёт решение в PDF. Преподаватель прикрепляет к заданию закрытый эталон в формате `.tex`. ИИ сопоставляет с ним работу и предлагает балл с пояснением по каждой задаче. Итог утверждает преподаватель.

## Контрольные точки

| Этап | Материалы | Версия и проверка |
| --- | --- | --- |
| [КТ-1. Постановка задачи](https://github.com/imogenclam/scanGrader_NIS/tree/cp1-r3) | [Паспорт проекта](https://github.com/imogenclam/scanGrader_NIS/blob/cp1-r3/docs/product/brief.md) · [Пользовательские истории](https://github.com/imogenclam/scanGrader_NIS/blob/cp1-r3/docs/requirements/stories.md) · [Бэклог](https://github.com/imogenclam/scanGrader_NIS/blob/cp1-r3/backlog.md) | `cp1-r3` · [6409f7a](https://github.com/imogenclam/scanGrader_NIS/commit/6409f7a6dfde55a056cbcce9bfade47b7742e70f) |
| [КТ-2. Архитектура и прототип](https://github.com/imogenclam/scanGrader_NIS/tree/cp2-r2) | [Схемы](https://github.com/imogenclam/scanGrader_NIS/tree/cp2-r2/docs/architecture) · [Описание API](https://github.com/imogenclam/scanGrader_NIS/blob/cp2-r2/docs/api/README.md) · [Результаты тестов](https://github.com/imogenclam/scanGrader_NIS/blob/cp2-r2/docs/quality/baseline.md) | `cp2-r2` · [b23b18b](https://github.com/imogenclam/scanGrader_NIS/commit/b23b18b83ea02b7ce0e6707df4c4ea84a0c5ba0c) · [GitHub Actions](https://github.com/imogenclam/scanGrader_NIS/actions/runs/45469503310) |
| [КТ-3. Проверка работ в PDF](https://github.com/imogenclam/scanGrader_NIS/tree/439488e45752fc951764adfce54fd30869b34bbd) | [Обработка работы](https://github.com/imogenclam/scanGrader_NIS/blob/439488e45752fc951764adfce54fd30869b34bbd/docs/implementation.md) · [Отчёт о качестве](https://github.com/imogenclam/scanGrader_NIS/blob/439488e45752fc951764adfce54fd30869b34bbd/docs/quality/report.md) · [Пример ИИ-проверки](https://github.com/imogenclam/scanGrader_NIS/blob/439488e45752fc951764adfce54fd30869b34bbd/docs/quality/evidence/apimira-smoke.json) | [439488e](https://github.com/imogenclam/scanGrader_NIS/commit/439488e45752fc951764adfce54fd30869b34bbd) · [PR № 4](https://github.com/imogenclam/scanGrader_NIS/pull/4) |
| [КТ-4. Приёмочные испытания](https://github.com/imogenclam/scanGrader_NIS/tree/6be777b3e3c83d6a3049eede6d536fdaa128e519) | [Протокол](https://github.com/imogenclam/scanGrader_NIS/blob/6be777b3e3c83d6a3049eede6d536fdaa128e519/docs/acceptance/protocol.md) · [Отчёт о качестве](https://github.com/imogenclam/scanGrader_NIS/blob/6be777b3e3c83d6a3049eede6d536fdaa128e519/docs/quality/report.md) · [Сравнение 40 работ (PDF)](https://github.com/imogenclam/scanGrader_NIS/blob/6be777b3e3c83d6a3049eede6d536fdaa128e519/docs/quality/msu-study.pdf) | [6be777b](https://github.com/imogenclam/scanGrader_NIS/commit/6be777b3e3c83d6a3049eede6d536fdaa128e519) · [GitHub Actions](https://github.com/imogenclam/scanGrader_NIS/actions/runs/49621836436) |

## Проверка на рукописных работах

Коллега из МГУ предоставил 40 работ по математическому анализу с оценками и комментариями. Мы сравнили их с черновиками Gemini 3.1 Pro. Выводы совпали по 264 из 388 подпунктов, для которых было возможно сравнение. Средняя абсолютная разница итоговых оценок составила 15,44 балла из 100. [Методика и выводы](docs/quality/report.md#проверка-рукописных-работ-по-математическому-анализу) · [Результаты в PDF](docs/quality/msu-study.pdf)

## Локальный запуск

Для локального запуска нужен Docker Compose 2.24 или новее. Скопируйте `.env.example` в `.env` и укажите `APIMIRA_KEY`, чтобы включить ИИ-проверку. По умолчанию и для чтения, и для оценки используется `anthropic/claude-sonnet-4.6`. При пустом ключе преподаватель проверяет работы вручную. Выполните команды из корня проекта. [Настройки](.env.example) · [Docker Compose](compose.yaml)

```sh
docker compose up --build -d
docker compose exec app scangrader -init-teacher
```

Сервис открывается на `http://127.0.0.1:8080`. Запрос `GET /healthz` проверяет доступность базы. Команда инициализации выдаёт пароль преподавателя при первом создании аккаунта. Студент регистрируется через сайт. При локальном запуске без SMTP письмо с кодом подтверждения сохраняется в каталоге `/data/mail` контейнера. Команда `docker compose stop` останавливает сервис и сохраняет данные. [Регистрация и доступ](docs/api/README.md)

Для сборки из исходников нужны Go 1.26.11 и Node.js 24. Для чтения PDF установите Ghostscript или Poppler. Следующие команды проверяют регистрацию, сдачу работы и публикацию результата в отдельной временной базе. В Windows укажите имя `scangrader.exe` в командах сборки и запуска сценария.

```sh
npm --prefix web ci
npm --prefix web run build
go test -count=1 ./...
go build -o scangrader ./cmd/server
node tests/contract/classroom.mjs ./scangrader
```

Чтобы повторить пример с реальным ИИ, выполните `node --env-file=.env tests/contract/classroom.mjs ./scangrader --apimira`. Сценарий отправляет в APIMira одну учебную страницу и делает два оплачиваемых запроса. [Устройство проверки](docs/implementation.md)

## Команда и вклад

| Участник | Зона ответственности | Результат |
| --- | --- | --- |
| Галимов Артур Тагирович (P1) | Требования и серверная часть Classroom | Предметы с кодом вступления и задания с закрытым эталоном. [Classroom](internal/server/) · [Контракт](api/openapi.yaml) |
| Лисянская Алина Рифовна (P2) | Дизайн, фронтенд и личный кабинет | Регистрация с подтверждением почты, профиль и сдача работы с компьютера. [Интерфейс](web/src/) · [Сценарий в браузере](web/tests/classroom.mjs) |
| Артур Галимов (P3) | Обработка PDF, ИИ-проверка и экран преподавателя | Исходный скан, предварительные баллы и утверждение результата. [Обработка](internal/ai/) · [Экран проверки](web/src/review/) · [Проверка сжатия](docs/quality/pdf-01/report.md) |
| Алина Лисянская (P4) | Интерфейс результата, тестирование и поставка | Отображение утверждённой оценки, сквозные испытания и проверка доставки. [Сквозной сценарий](tests/contract/classroom.mjs) · [CI/CD](.github/workflows/check.yml) |

За схему базы данных участники отвечают совместно. [Миграции SQLite](internal/storage/migrations/) · [Модель данных](docs/architecture/d04-data.svg)

## Материалы проекта

| Раздел | Документы |
| --- | --- |
| Продукт и требования | [Паспорт](docs/product/brief.md) · [Карта историй](docs/requirements/usm.md) · [Критерии приёмки](docs/requirements/stories.md) · [НФТ](docs/requirements/nfr.md) · [Бэклог](backlog.md) |
| Архитектура | [Схемы и принятые решения](docs/architecture/README.md) · [OpenAPI](api/openapi.yaml) · [Примеры запросов](docs/api/README.md) |
| Приёмочные испытания | [Программа и методика](docs/acceptance/psi.md) · [Протокол по 25 критериям](docs/acceptance/protocol.md) · [Матрица требований](docs/requirements/traceability.md) |
| Качество | [Отчёт качества](docs/quality/report.md) · [Измерения по 12 НФТ](docs/quality/nfr-results.md) · [Учебные работы и эталоны](tests/s2/README.md) |
| Эксплуатация | [Запуск, диагностика и восстановление](docs/operations/runbook.md) · [Доставка](docs/operations/deployment.md) · [Откат](docs/operations/drill.json) · [Восстановление](docs/operations/restore-s1.json) · [Изменения и ограничения](CHANGELOG.md) |
| Демонстрация | [Презентация, сценарий и резервная запись](docs/defense/) |
