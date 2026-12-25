# Велопрокат. Три приклади рефакторингу на TypeScript

Окремі навчальні приклади до практичного заняття № 2. Кожен файл можна пояснювати незалежно. У каталозі `before` збережено початковий варіант, в `after` — перероблений.

| Метод | Файли | Що перевірити |
| --- | --- | --- |
| [Collapse Hierarchy](https://refactoring.com/catalog/collapseHierarchy.html) | [До](before/rental.ts) / [Після](after/rental.ts) | Вартість кожної розпочатої години становить 40 грн. |
| [Encapsulate Downcast](https://refactoring.com/catalog/encapsulateDowncast.html) | [До](before/history.ts) / [Після](after/history.ts) | Історія повертає назву останньої станції або undefined. |
| [Rename Method](https://refactoring.com/catalog/changeFunctionDeclaration.html) | [До](before/station.ts) / [Після](after/station.ts) | Кількість вільних місць визначає, чи можна повернути велосипед. |

## Запуск

Відкрийте термінал у корені репозиторію. Потрібен Node.js 24. Зовнішніх залежностей немає.

```sh
node --test test.mjs
```

[Тести](test.mjs) перевіряють по п’ять сценаріїв для кожного методу. Вони порівнюють кожну реалізацію з очікуваним результатом. Node.js виконує TypeScript зі стиранням анотацій типів. Окремо перевірити типи за наявності TypeScript 5.9 можна так:

```sh
tsc --noEmit --strict --target ES2022 --module nodenext before/*.ts after/*.ts
```

## Межі прикладів

- Припускаємо цілу невід’ємну кількість хвилин і коректну заповненість станції від нуля до її місткості.
- Єдиний клієнт ієрархії створює BikeRental. Видалення публічного RentalPeriod потребує оновлення зовнішніх імпортів, якщо вони є.
- Приватна колекція приймає лише Station через add. Оператор as не перевіряє тип під час виконання. Для нової колекції зручніше одразу обрати Station[].
- Усі виклики calc у переробленій версії замінено на availableDocks. Клієнт використовує метод canReturnBike в обох версіях.
