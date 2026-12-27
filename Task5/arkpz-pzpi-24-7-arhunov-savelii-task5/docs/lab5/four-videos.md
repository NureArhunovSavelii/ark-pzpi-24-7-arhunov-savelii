# Чотири відео на остаточній версії

У всіх вікнах працюйте з C:/3.1/RefactorPZ/HomeCare-LR5. Залежності встановлено один раз. Перед записами виконайте npm.cmd run build. Для кожної лабораторної використовуйте нове унікальне ім'я профілю. Приклади нижче — rec2a, rec3a, rec4a, rec5a. Якщо ім'я зайняте, змініть його. У кожному випадку Prepare створює нову БД, не видаляючи стару.

Якщо інструкції попередніх робіт вказують шлях HomeCare-LR2, HomeCare-LR3 або HomeCare-LR4, під час запису на остаточній версії замінюйте його на HomeCare-LR5. У старих сценаріях також замінюйте приклади імен профілів на імена свого запису.

## ЛР2

Вікно 1:

    node scripts/stand.mjs rec2a Prepare
    node scripts/stand.mjs rec2a Start

Вікно 2: node scripts/stand.mjs rec2a Show. Натискайте Enter за сценарієм docs/video-timeline.md. Для перегляду БД використовуйте node scripts/stand.mjs rec2a Status. Після завершення — node scripts/stand.mjs rec2a Stop. У старому сценарії шлях до ЛР2 замінюйте на поточну папку ЛР5.

## ЛР3

    node scripts/stand.mjs rec3a Prepare
    node scripts/stand.mjs rec3a Lab3ShowTLS

Натискайте Enter за docs/lab3/video.md. Команда сама запускає та зупиняє сервер. Для повторного дубля виберіть новий профіль. Дії Backup, EmptyPrepare та RestoreNew з документа ЛР3 використовуйте з іменами нового сеансу.

## ЛР4

    node scripts/stand.mjs rec4a Prepare
    node scripts/stand.mjs rec4a StartTLS

У другому вікні: npm.cmd run iot -- rec4a. Подальші команди — в docs/lab4/video.md. Після quit у симуляторі виконайте node scripts/stand.mjs rec4a Stop. Для окремого автоматичного випробування втрати відповіді використайте ще один новий профіль і IoTTestTLS.

## ЛР5

Виконайте docs/lab5/video.md, підставивши rec5a замість video05. Запустіть окремі сеанси симулятора, доглядальника, родича та адміністратора. Закрийте їх командою quit і зупиніть стенд через node scripts/stand.mjs rec5a Stop.

Дані попередніх відео залишаються у відповідних профілях. Для продовження перерваного запису запустіть Start або StartTLS з тим самим ім'ям, не повторюючи Prepare. Для нового дубля створіть інший профіль. Таймкоди складайте за готовим відео. Мова відео і субтитрів — українська.
