# Подготовка размещения на FirstVDS

Конфигурация подготовлена для `you-family.ru`, Docker и Traefik. Она использует существующий системный PostgreSQL 16 и не устанавливает новый экземпляр. DNS, подключение к БД и резервное копирование надо проверить перед запуском. Команды ниже выполняются пользователем на VPS.

## 1. Проверить инфраструктуру

```bash
docker ps --format 'table {{.Names}}\t{{.Image}}\t{{.Ports}}'
docker network ls
getent ahostsv4 you-family.ru
```

На FirstVDS проверено: PostgreSQL 16 работает как системная служба на порту 5432, в том числе слушает адрес Docker-шлюза; сеть `traefik-public` существует. Проверьте, что этот адрес — её шлюз, а правила PostgreSQL допускают подключение из сети:

```bash
docker network inspect traefik-public --format '{{range .IPAM.Config}}{{.Gateway}}{{end}}'
sudo -u postgres psql -c "SELECT type, address, auth_method, error FROM pg_hba_file_rules WHERE type = 'host';"
```

Проверьте, что DNS указывает на нужный сервер. Не публикуйте порт PostgreSQL в интернет. Создайте **отдельную базу и отдельную роль** для Family Tree, не используя базы и учётные записи других проектов. Уточните конкретный порядок по конфигурации работающего PostgreSQL и резервного копирования.

## 2. Подготовить приложение

После согласованного слияния изменений в репозитории:

```bash
sudo mkdir -p /var/www/family-tree
sudo chown "$USER": /var/www/family-tree
git clone https://github.com/tulubyev/Family-Tree.git /var/www/family-tree
cd /var/www/family-tree
cp .env.example .env
chmod 600 .env
nano .env
```

В `.env` укажите `DATABASE_URL` отдельной базы. В качестве хоста PostgreSQL используйте шлюз сети Traefik после проверки его адреса и правил доступа, как описано выше. Специальные символы в имени и пароле в URL должны быть URL-кодированы. Контейнер приложения использует существующую сеть `traefik-public`; доступ к другим базам не требуется.

## 3. Миграции и первый пользователь

Сначала соберите образ и примените миграции к **новой базе проекта**:

```bash
docker compose -f docker-compose.prod.yml build
docker compose -f docker-compose.prod.yml run --rm app npm run migrate
```

Создайте первую учётную запись в интерактивной оболочке Bash, не записывая пароль в файл или историю команд:

```bash
read -r -p 'Email администратора: ' FAMILY_ADMIN_EMAIL
read -r -s -p 'Пароль администратора (не менее 12 символов): ' FAMILY_ADMIN_PASSWORD
printf '\n'
export FAMILY_ADMIN_EMAIL FAMILY_ADMIN_PASSWORD
docker compose -f docker-compose.prod.yml run --rm -e FAMILY_ADMIN_EMAIL -e FAMILY_ADMIN_PASSWORD app npm run create-admin
unset FAMILY_ADMIN_EMAIL FAMILY_ADMIN_PASSWORD
```

Смена пароля и приглашения родственников ещё не реализованы через интерфейс. Не создавайте дополнительные аккаунты скриптом, рассчитывая на общий доступ к одному архиву: скрипт создаёт отдельный архив для каждого аккаунта.

## 4. Запуск и проверка

```bash
docker compose -f docker-compose.prod.yml up -d
docker compose -f docker-compose.prod.yml ps
docker compose -f docker-compose.prod.yml logs --tail=100 app
curl -fsS https://you-family.ru/api/health
```

Проверьте HTTPS и вход, создайте тестового человека, обновите страницу и убедитесь, что запись сохранилась; проверьте импорт и экспорт на тестовых файлах. Откройте две вкладки, измените архив в одной и убедитесь, что другая сообщает о конфликте. Затем удалите тестовые данные через интерфейс.

До загрузки настоящих семейных данных настройте резервное копирование именно новой базы и проверьте восстановление в отдельную тестовую базу. Репозиторий инфраструктуры описывает бэкапы для другого документированного PostgreSQL; покрытие текущего контейнера и восстановление не подтверждены.

Настоящие данные и секреты не помещайте в GitHub. Это ранняя версия: сквозные проверки на FirstVDS ещё не выполнены.


## Обновление с фотографиями и несколькими деревьями

До обновления сохраните JSON текущего дерева и проверьте резервную копию базы. Если в браузере есть несохранённый импорт, сначала скачайте его и сохраните исходный GEDCOM. JSON не содержит фотографии; для восстановления фотографий нужна копия базы PostgreSQL.

Соберите новую версию в отдельный образ и примените новые миграции до перезапуска веб-приложения:

```bash
docker build -t family-tree:preflight .
docker run --rm --network traefik-public --env-file .env family-tree:preflight npm run migrate
docker compose -f docker-compose.prod.yml up -d --build
```

Проверьте вход, существующее древо, создание отдельного дерева, добавление и удаление тестовой фотографии и доступ к ней только после входа. Миграция `003_person_photos.sql` добавочная; новые возможности и эта миграция пока не проверены на FirstVDS.
