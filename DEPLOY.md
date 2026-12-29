# Подготовка размещения на FirstVDS

Конфигурация подготовлена для `you-family.ru`, Docker и Traefik. Она не устанавливает новый PostgreSQL и не изменяет существующий контейнер. Фактическое состояние сервера, DNS, сеть БД и резервное копирование надо проверить перед запуском. Команды ниже выполняются пользователем на VPS.

## 1. Проверить инфраструктуру

```bash
docker ps --format 'table {{.Names}}\t{{.Image}}\t{{.Ports}}'
docker network ls
getent ahostsv4 you-family.ru
```

Определите имя контейнера PostgreSQL и его Docker-сеть. Для проверки сетей замените `POSTGRES_CONTAINER` на имя из первого вывода:

```bash
docker inspect POSTGRES_CONTAINER --format '{{range $name, $network := .NetworkSettings.Networks}}{{$name}}{{"\n"}}{{end}}'
```

Проверьте, что DNS указывает на нужный сервер, а существующие Traefik и сеть `traefik-public` действительно используются на нём. Не публикуйте порт PostgreSQL в интернет. Создайте **отдельную базу и отдельную роль** для Family Tree, не используя базы и учётные записи других проектов. Уточните конкретный порядок по конфигурации работающего PostgreSQL и резервного копирования.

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

В `.env` укажите `DATABASE_URL` отдельной базы, реальное имя контейнера/сервиса PostgreSQL как хост и `FAMILY_DB_NETWORK` — существующую Docker-сеть, доступную PostgreSQL. Специальные символы в имени и пароле в URL должны быть URL-кодированы. Сеть не следует угадывать по старой документации. Если PostgreSQL подключён только к общей сети Traefik либо это системный сервис, способ подключения нужно отдельно проверить и адаптировать; не меняйте сеть работающей базы без оценки влияния.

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
