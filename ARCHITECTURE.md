# ARCHITECTURE.md

## Слои

app.py предоставляет Flask-маршруты и сохраняет локальный loopback-запуск. physics_graph/storage.py читает и атомарно записывает Markdown с YAML front matter, обслуживает основную карту и независимые графы в knowledge/graphs/<graph_id>/. physics_graph/compiler.py строит ориентированный NetworkX-граф и сериализует элементы Cytoscape. physics_graph/render.py преобразует Markdown и LaTeX в безопасный HTML. static/app.js управляет интерфейсом Cytoscape, фильтрами, редакторами и полноэкранным чтением.

## Хранение

Основная карта обратно совместимо использует:

- knowledge/nodes/*.md
- knowledge/relations/*.md

Дополнительный граф хранится в knowledge/graphs/<graph_id>/ с graph.yaml, каталогами nodes/ и relations/. Раскладка представления хранится отдельно в layout.yaml рядом с графом. Для основной карты используется knowledge/layout.yaml. Отсутствие файла раскладки означает, что приложение выполняет автоматическую раскладку.

Именованные раскладки хранятся в `layouts/<name>.yaml` рядом с `layout.yaml`. Запись координат выполняется последовательно в одной вкладке; снимок привязан к ID графа и раскладки. При переключении сначала завершается очередь записи. Снимок незавершённой записи хранится в localStorage с ключом, включающим идентификатор рабочей папки.

Раскладка имеет версию и карту Cytoscape ID к числовым координатам и признаку locked:

    version: 1
    nodes:
      n:mechanics.hamiltonian:
        x: 120
        y: -80
        locked: true

Сохраняются только конечные координаты в разумном числовом диапазоне. Некорректные записи пропускаются при чтении.

## Поля v0.5

Новые поля необязательны. Вершина может содержать references. Связь может содержать assumptions, steps, references и logical_status. Строковые записи в assumptions, steps и references нормализуются в структурированные словари при сохранении. Для шага используются id, title и body. Для источника используются title и необязательные id, url, locator и note. Допустимые статусы связи — proposed, checked, conditional и informal.

Компилятор добавляет в отчёт logical_checks. Эти проверки выявляют отсутствие структурированных шагов у вывода, отсутствие явных предположений у связи типа assumption и пересечение источников и результатов. Они не утверждают математическую истинность формулы.

## API

- GET /api/graphs и POST /api/graphs управляют картами.
- GET /api/graph?graph_id=... компилирует выбранную карту.
- GET/POST/DELETE /api/item/<kind>/<id> работают с объектами.
- GET /api/layouts?graph_id=... перечисляет раскладки.
- GET /api/layout?graph_id=...&name=... читает раскладку (name по умолчанию default).
- POST /api/layout?graph_id=...&name=... атомарно сохраняет раскладку.
- DELETE /api/layout?graph_id=...&name=... удаляет сохранённую раскладку.

app.py регистрирует text/javascript для .mjs, чтобы локальный Cytoscape-модуль не получал неверный MIME-тип.

## Совместимость и ограничения

Вложенный пакет physics_graph.physics_graph.* оставлен как совместимый namespace для старых импортов. Циклы допускаются и отображаются в отчёте. Компилятор не выполняет символьное доказательство формул. MathJax и Cytoscape поставляются в static/vendor.
