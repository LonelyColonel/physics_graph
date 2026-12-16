from __future__ import annotations

import re
import math
import tempfile
from pathlib import Path
from typing import Any

import yaml
import networkx as nx

PROJECT_ROOT = Path(__file__).resolve().parent.parent
KNOWLEDGE_DIR = PROJECT_ROOT / "knowledge"
NODES_DIR = KNOWLEDGE_DIR / "nodes"
RELATIONS_DIR = KNOWLEDGE_DIR / "relations"
GRAPHS_DIR = KNOWLEDGE_DIR / "graphs"

FRONTMATTER_RE = re.compile(r"\A---\s*\r?\n(.*?)\r?\n---\s*(?:\r?\n|$)", re.S)
ID_RE = re.compile(r"^[a-z0-9][a-z0-9_.-]*$")
GRAPH_ID_RE = re.compile(r"^[a-z0-9][a-z0-9_-]*$")
DEFAULT_GRAPH_ID = "main"
DEFAULT_GRAPH_NAME = "Основная карта"
LAYOUT_VERSION = 1

NODE_TYPES = {
    "definition", "postulate", "equation", "theorem",
    "model", "approximation", "method", "concept",
}
RELATION_TYPES = {
    "derivation", "equivalence", "limit", "special_case",
    "construction", "assumption", "interpretation", "application",
}


def _safe_graph_id(value: Any) -> str:
    graph_id = str(value or DEFAULT_GRAPH_ID).strip()
    if not GRAPH_ID_RE.fullmatch(graph_id):
        raise ValueError(
            "ID графа должен содержать строчные латинские буквы, цифры, дефис или подчёркивание."
        )
    return graph_id


def _graph_directories(graph_id: str = DEFAULT_GRAPH_ID) -> tuple[Path, Path]:
    graph_id = _safe_graph_id(graph_id)
    if graph_id == DEFAULT_GRAPH_ID:
        return NODES_DIR, RELATIONS_DIR

    graph_root = GRAPHS_DIR / graph_id
    metadata_path = graph_root / "graph.yaml"
    if not graph_root.is_dir() or not metadata_path.is_file():
        raise ValueError(f"Граф '{graph_id}' не найден")
    return graph_root / "nodes", graph_root / "relations"


def _layout_path(graph_id: str = DEFAULT_GRAPH_ID, name: str = "default") -> Path:
    if not isinstance(name, str) or not re.fullmatch(r"[a-z0-9][a-z0-9_-]{0,63}", name):
        raise ValueError("ID раскладки: латиница, цифры, дефис или подчёркивание (до 64 знаков)")
    if name != "default":
        return _layout_path(graph_id).parent / "layouts" / f"{name}.yaml"

    graph_id = _safe_graph_id(graph_id)
    if graph_id == DEFAULT_GRAPH_ID:
        return KNOWLEDGE_DIR / "layout.yaml"
    graph_root = GRAPHS_DIR / graph_id
    if not graph_root.is_dir() or not (graph_root / "graph.yaml").is_file():
        raise ValueError(f"Граф '{graph_id}' не найден")
    return graph_root / "layout.yaml"


def load_layout(graph_id: str = DEFAULT_GRAPH_ID, name: str = "default") -> dict[str, Any]:
    """Load persisted Cytoscape positions without making layout part of knowledge objects."""
    path = _layout_path(graph_id, name)
    if not path.is_file():
        return {"version": LAYOUT_VERSION, "nodes": {}}
    try:
        payload = yaml.safe_load(path.read_text(encoding="utf-8")) or {}
    except (OSError, yaml.YAMLError) as exc:
        raise ValueError(f"Не удалось прочитать раскладку: {exc}") from exc
    if not isinstance(payload, dict):
        raise ValueError("Файл раскладки должен содержать словарь")
    raw_nodes = payload.get("nodes", {})
    if not isinstance(raw_nodes, dict):
        raise ValueError("Поле nodes раскладки должно быть словарём")
    nodes: dict[str, dict[str, Any]] = {}
    for item_id, value in raw_nodes.items():
        if not isinstance(value, dict):
            continue
        try:
            x, y = float(value["x"]), float(value["y"])
        except (KeyError, TypeError, ValueError):
            continue
        if not (math.isfinite(x) and math.isfinite(y) and abs(x) < 1e9 and abs(y) < 1e9):
            continue
        nodes[str(item_id)] = {"x": x, "y": y, "locked": bool(value.get("locked", False))}
    return {"version": LAYOUT_VERSION, "nodes": nodes}


def save_layout(graph_id: str, payload: dict[str, Any], name: str = "default") -> dict[str, Any]:
    if not isinstance(payload, dict) or not isinstance(payload.get("nodes", {}), dict):
        raise ValueError("Раскладка должна содержать словарь nodes")
    cleaned: dict[str, dict[str, Any]] = {}
    for item_id, value in payload.get("nodes", {}).items():
        if not isinstance(value, dict):
            continue
        try:
            x, y = float(value["x"]), float(value["y"])
        except (KeyError, TypeError, ValueError):
            continue
        if not (abs(x) < 1e9 and abs(y) < 1e9):
            continue
        cleaned[str(item_id)] = {"x": x, "y": y, "locked": bool(value.get("locked", False))}
    path = _layout_path(graph_id, name)
    path.parent.mkdir(parents=True, exist_ok=True)
    content = yaml.safe_dump({"version": LAYOUT_VERSION, "nodes": cleaned}, allow_unicode=True, sort_keys=False)
    # Unique temporary file: concurrent requests cannot share a staging file.
    with tempfile.NamedTemporaryFile(mode="w", encoding="utf-8", dir=path.parent, delete=False) as handle:
        temp = Path(handle.name)
        handle.write(content)
    try:
        temp.replace(path)
    finally:
        temp.unlink(missing_ok=True)
    return {"version": LAYOUT_VERSION, "nodes": cleaned}


def reset_layout(graph_id: str = DEFAULT_GRAPH_ID, name: str = "default") -> bool:
    path = _layout_path(graph_id, name)
    if not path.exists():
        return False
    path.unlink()
    return True


def list_layouts(graph_id: str = DEFAULT_GRAPH_ID) -> list[str]:
    directory = _layout_path(graph_id).parent / "layouts"
    return ["default", *sorted(p.stem for p in directory.glob("*.yaml")
        if p.stem != "default" and re.fullmatch(r"[a-z0-9][a-z0-9_-]{0,63}", p.stem))]


def _directory(kind: str, graph_id: str = DEFAULT_GRAPH_ID) -> Path:
    nodes_dir, relations_dir = _graph_directories(graph_id)
    if kind == "node":
        return nodes_dir
    if kind == "relation":
        return relations_dir
    raise ValueError("Тип объекта должен быть node или relation")


def _parse_file(path: Path, kind: str) -> dict[str, Any]:
    raw = path.read_text(encoding="utf-8")
    match = FRONTMATTER_RE.match(raw)
    if not match:
        raise ValueError("Не найден YAML-заголовок между --- и ---")

    metadata = yaml.safe_load(match.group(1)) or {}
    if not isinstance(metadata, dict):
        raise ValueError("YAML-заголовок должен быть словарём")

    body = raw[match.end():].strip()
    item = dict(metadata)
    item["body"] = body
    item = validate_payload(kind, item)
    item["kind"] = kind
    item["source_file"] = str(path.relative_to(PROJECT_ROOT))
    return item


def load_items(
    graph_id: str = DEFAULT_GRAPH_ID,
) -> tuple[list[dict[str, Any]], list[dict[str, Any]], list[str]]:
    nodes: list[dict[str, Any]] = []
    relations: list[dict[str, Any]] = []
    errors: list[str] = []

    nodes_dir, relations_dir = _graph_directories(graph_id)
    for kind, directory, destination in (
        ("node", nodes_dir, nodes),
        ("relation", relations_dir, relations),
    ):
        directory.mkdir(parents=True, exist_ok=True)
        for path in sorted(directory.rglob("*.md")):
            try:
                item = _parse_file(path, kind)
                destination.append(item)
            except Exception as exc:
                errors.append(f"{path.relative_to(PROJECT_ROOT)}: {exc}")

    try:
        shared = load_shared_nodes(graph_id)
        for item_id, owner in shared.items():
            try:
                if any(n["id"] == item_id for n in nodes):
                    raise ValueError(f"Локальная вершина с ID {item_id} уже существует")
                item = get_local_node(owner, item_id)
                if item is None:
                    raise ValueError(f"Общая вершина {owner}/{item_id} не найдена")
                nodes.append({**item, "shared_from": owner})
            except ValueError as exc:
                errors.append(str(exc))
    except ValueError as exc:
        errors.append(str(exc))
    return nodes, relations, errors


def list_graphs() -> list[dict[str, Any]]:
    """Return the legacy knowledge/ folder as the main graph plus named workspaces."""
    GRAPHS_DIR.mkdir(parents=True, exist_ok=True)
    result: list[dict[str, Any]] = []

    main_nodes, main_relations, _ = load_items(DEFAULT_GRAPH_ID)
    result.append({
        "id": DEFAULT_GRAPH_ID,
        "name": DEFAULT_GRAPH_NAME,
        "node_count": len(main_nodes),
        "relation_count": len(main_relations),
        "is_default": True,
    })

    for graph_root in sorted(p for p in GRAPHS_DIR.iterdir() if p.is_dir()):
        metadata_path = graph_root / "graph.yaml"
        if not metadata_path.is_file():
            continue
        try:
            metadata = yaml.safe_load(metadata_path.read_text(encoding="utf-8")) or {}
            graph_id = _safe_graph_id(metadata.get("id", graph_root.name))
            if graph_id != graph_root.name or graph_id == DEFAULT_GRAPH_ID:
                continue
            name = str(metadata.get("name") or graph_id)
            nodes, relations, _ = load_items(graph_id)
            result.append({
                "id": graph_id,
                "name": name,
                "node_count": len(nodes),
                "relation_count": len(relations),
                "is_default": False,
            })
        except Exception:
            # Keep malformed graph metadata out of the selector; it remains on disk for repair.
            continue
    return result


def create_graph(graph_id: Any, name: Any) -> dict[str, Any]:
    graph_id = _safe_graph_id(graph_id)
    name = str(name or "").strip()
    if not name:
        raise ValueError("Название графа не может быть пустым")
    if graph_id == DEFAULT_GRAPH_ID:
        raise ValueError("ID 'main' зарезервирован для основной карты")

    GRAPHS_DIR.mkdir(parents=True, exist_ok=True)
    graph_root = GRAPHS_DIR / graph_id
    if graph_root.exists():
        raise ValueError(f"Граф с ID '{graph_id}' уже существует")

    (graph_root / "nodes").mkdir(parents=True)
    (graph_root / "relations").mkdir()
    metadata = {"id": graph_id, "name": name}
    (graph_root / "graph.yaml").write_text(
        yaml.safe_dump(metadata, allow_unicode=True, sort_keys=False),
        encoding="utf-8",
    )
    return {
        "id": graph_id,
        "name": name,
        "node_count": 0,
        "relation_count": 0,
        "is_default": False,
    }


def _safe_id(value: Any) -> str:
    item_id = str(value or "").strip()
    if not ID_RE.fullmatch(item_id):
        raise ValueError(
            "ID должен начинаться с латинской буквы или цифры и содержать "
            "только строчные латинские буквы, цифры, точку, дефис или подчёркивание."
        )
    return item_id


def _clean_references(value: Any) -> list[dict[str, str]]:
    if value is None:
        return []
    values = [value] if isinstance(value, dict) else value.splitlines() if isinstance(value, str) else value
    if not isinstance(values, list):
        raise ValueError("references должен быть списком, строкой или словарём")
    references: list[dict[str, str]] = []
    for item in values:
        if isinstance(item, str):
            title = item.strip()
            if title:
                references.append({"title": title})
            continue
        if not isinstance(item, dict):
            raise ValueError("Каждый источник должен быть строкой или словарём")
        title = str(item.get("title") or item.get("label") or item.get("id") or "").strip()
        if not title:
            raise ValueError("У источника должно быть непустое поле title")
        reference = {"title": title}
        for key in ("id", "url", "locator", "note", "volume", "edition", "chapter", "section", "page", "equation"):
            if item.get(key) is not None and str(item[key]).strip():
                reference[key] = str(item[key]).strip()
        references.append(reference)
    return references


def _clean_assumptions(value: Any) -> list[dict[str, str]]:
    if value is None:
        return []
    values = value.splitlines() if isinstance(value, str) else value
    if not isinstance(values, list):
        raise ValueError("assumptions должен быть списком или строкой")
    assumptions: list[dict[str, str]] = []
    for item in values:
        if isinstance(item, str):
            text = item.strip()
            if text:
                assumptions.append({"text": text, "kind": "physical"})
            continue
        if not isinstance(item, dict):
            raise ValueError("Каждое предположение должно быть строкой или словарём")
        text = str(item.get("text") or item.get("title") or "").strip()
        if not text:
            raise ValueError("У предположения должно быть непустое поле text")
        assumptions.append({
            "text": text,
            "kind": str(item.get("kind") or "physical").strip(),
            "status": str(item.get("status") or "stated").strip(),
        })
    return assumptions


def _clean_steps(value: Any) -> list[dict[str, str]]:
    if value is None:
        return []
    values = [value] if isinstance(value, dict) else value.splitlines() if isinstance(value, str) else value
    if not isinstance(values, list):
        raise ValueError("steps должен быть списком, строкой или словарём")
    steps: list[dict[str, str]] = []
    seen_ids: set[str] = set()
    for index, item in enumerate(values, 1):
        if isinstance(item, str):
            body = item.strip()
            if body:
                step_id = f"step-{index}"
                if step_id in seen_ids:
                    raise ValueError(f"Повторяющийся ID шага: {step_id}")
                seen_ids.add(step_id)
                steps.append({"id": step_id, "title": f"Шаг {index}", "body": body})
            continue
        if not isinstance(item, dict):
            raise ValueError("Каждый шаг вывода должен быть строкой или словарём")
        step_id = _safe_id(item.get("id") or f"step-{index}")
        if step_id in seen_ids:
            raise ValueError(f"Повторяющийся ID шага: {step_id}")
        title = str(item.get("title") or f"Шаг {index}").strip()
        body = str(item.get("body") or item.get("text") or "").strip()
        if not body:
            raise ValueError(f"У шага {step_id} должно быть непустое поле body")
        seen_ids.add(step_id)
        step = {"id": step_id, "title": title, "body": body}
        if "depends_on" in item:
            deps = item["depends_on"]
            if not isinstance(deps, list):
                raise ValueError("depends_on должен быть списком ID шагов")
            step["depends_on"] = list(dict.fromkeys(_safe_id(d) for d in deps))
        if item.get("justification"):
            step["justification"] = str(item["justification"]).strip()
        steps.append(step)
    step_graph(steps)  # Validate explicit dependencies (legacy steps are sequential).
    return steps


def step_graph(steps):
    graph = nx.DiGraph()
    ids = [step["id"] for step in steps]
    graph.add_nodes_from(ids)
    edges = []
    for i, step in enumerate(steps):
        deps = step.get("depends_on", [ids[i-1]] if i else [])
        for dep in deps:
            if dep not in ids:
                raise ValueError(f"Шаг {step['id']}: неизвестная зависимость {dep}")
            graph.add_edge(dep, step["id"])
            edges.append({"source": dep, "target": step["id"]})
    if not nx.is_directed_acyclic_graph(graph):
        raise ValueError("Внутренний граф шагов содержит цикл")
    return {"nodes": [{"id": step["id"], "title": step["title"]} for step in steps], "edges": edges}


def validate_payload(kind: str, payload: dict[str, Any]) -> dict[str, Any]:
    if not isinstance(payload, dict):
        raise ValueError("Объект должен быть словарём")
    if kind not in {"node", "relation"}:
        raise ValueError("Неизвестный тип объекта")

    item_id = _safe_id(payload.get("id"))
    title = str(payload.get("title") or "").strip()
    if not title:
        raise ValueError("Название не может быть пустым")

    body = str(payload.get("body") or "").strip()
    if kind == "node":
        node_type = str(payload.get("type") or "concept").strip()
        if node_type not in NODE_TYPES:
            raise ValueError("Неизвестный тип вершины")
        discipline = str(payload.get("discipline") or "classical_mechanics").strip()
        tags_value = payload.get("tags", [])
        if isinstance(tags_value, str):
            tags = [x.strip() for x in tags_value.split(",") if x.strip()]
        elif isinstance(tags_value, list):
            tags = [str(x).strip() for x in (tags_value or []) if str(x).strip()]
        else:
            raise ValueError("tags должен быть списком или строкой")

        references = _clean_references(payload.get("references", []))

        return {
            "id": item_id,
            "title": title,
            "type": node_type,
            "discipline": discipline,
            "tags": tags,
            "references": references,
            **{key: str(payload.get(key) or "").strip() for key in ("formula", "notation", "physical_meaning", "applicability") if payload.get(key)},
            "body": body,
        }

    relation_type = str(payload.get("relation_type") or "derivation").strip()
    if relation_type not in RELATION_TYPES:
        raise ValueError("Неизвестный тип связи")

    def clean_ids(values: Any) -> list[str]:
        if isinstance(values, str):
            values = [x.strip() for x in values.split(",") if x.strip()]
        if not isinstance(values, list):
            raise ValueError("sources и targets должны быть списками ID")
        return list(dict.fromkeys(_safe_id(x) for x in values))

    sources = clean_ids(payload.get("sources", []))
    targets = clean_ids(payload.get("targets", []))
    if not sources:
        raise ValueError("У связи должна быть хотя бы одна исходная вершина")
    if not targets:
        raise ValueError("У связи должна быть хотя бы одна результирующая вершина")

    conditions_value = payload.get("conditions", [])
    if isinstance(conditions_value, str):
        conditions = [x.strip() for x in conditions_value.splitlines() if x.strip()]
    elif isinstance(conditions_value, list):
        conditions = [str(x).strip() for x in (conditions_value or []) if str(x).strip()]
    else:
        raise ValueError("conditions должен быть списком или строкой")

    assumptions = _clean_assumptions(payload.get("assumptions", []))
    steps = _clean_steps(payload.get("steps", payload.get("derivation_steps", [])))
    references = _clean_references(payload.get("references", []))
    logical_status = str(payload.get("logical_status") or "proposed").strip()
    if logical_status not in {"proposed", "checked", "conditional", "informal"}:
        raise ValueError("Неизвестный статус логической проверки")

    return {
        "id": item_id,
        "title": title,
        "relation_type": relation_type,
        "sources": sources,
        "targets": targets,
        "conditions": conditions,
        "assumptions": assumptions,
        "steps": steps,
        "references": references,
        "logical_status": logical_status,
        "body": body,
    }


def _write_markdown(kind: str, item: dict[str, Any], graph_id: str = DEFAULT_GRAPH_ID) -> Path:
    directory = _directory(kind, graph_id)
    directory.mkdir(parents=True, exist_ok=True)

    metadata = {k: v for k, v in item.items() if k not in {"body", "kind", "source_file"}}
    header = yaml.safe_dump(
        metadata,
        allow_unicode=True,
        sort_keys=False,
        default_flow_style=False,
    ).strip()

    content = f"---\n{header}\n---\n\n{item.get('body', '').strip()}\n"
    existing = _find_path(kind, item["id"], graph_id)
    path = existing or directory / f"{item['id']}.md"
    if existing is None and path.exists():
        raise ValueError(f"Файл {path.name} уже существует, но содержит неверный или другой ID")
    # Unique temporary file: concurrent requests cannot share a staging file.
    with tempfile.NamedTemporaryFile(mode="w", encoding="utf-8", dir=path.parent, delete=False) as handle:
        temp = Path(handle.name)
        handle.write(content)
    try:
        temp.replace(path)
    finally:
        temp.unlink(missing_ok=True)
    return path


def save_item(
    kind: str,
    item: dict[str, Any],
    graph_id: str = DEFAULT_GRAPH_ID,
) -> dict[str, Any]:
    _safe_graph_id(graph_id)
    if kind == "node" and item["id"] in load_shared_nodes(graph_id):
        raise ValueError("Общая вершина редактируется только в исходном графе")
    path = _write_markdown(kind, item, graph_id)
    saved = dict(item)
    saved["kind"] = kind
    saved["graph_id"] = graph_id
    saved["source_file"] = str(path.relative_to(PROJECT_ROOT))
    return saved


def _find_path(kind: str, item_id: str, graph_id: str = DEFAULT_GRAPH_ID) -> Path | None:
    directory = _directory(kind, graph_id)
    matches = []
    for path in directory.rglob("*.md"):
        try:
            if _parse_file(path, kind)["id"] == item_id:
                matches.append(path)
        except Exception:
            continue
    if len(matches) > 1:
        raise ValueError(f"Несколько файлов с ID {item_id}; исправьте дубликаты вручную")
    return matches[0] if matches else None


def get_item(
    kind: str,
    item_id: str,
    graph_id: str = DEFAULT_GRAPH_ID,
) -> dict[str, Any] | None:
    item_id = _safe_id(item_id)
    path = _find_path(kind, item_id, graph_id)
    if path is None:
        if kind == "node":
            owner = load_shared_nodes(graph_id).get(item_id)
            if owner:
                item = get_local_node(owner, item_id)
                if item:
                    return {**item, "graph_id": graph_id, "shared_from": owner}
        return None
    item = _parse_file(path, kind)
    item["graph_id"] = graph_id
    return item


def delete_item(
    kind: str,
    item_id: str,
    graph_id: str = DEFAULT_GRAPH_ID,
) -> bool:
    item_id = _safe_id(item_id)
    if kind == "node":
        shared = load_shared_nodes(graph_id)
        if item_id in shared:
            if _find_path("node", item_id, graph_id):
                raise ValueError("Конфликт локальной и общей вершины; исправьте shared_nodes.yaml вручную")
            del shared[item_id]
            _save_shared_nodes(graph_id, shared)
            return True
        for other in [DEFAULT_GRAPH_ID, *(p.name for p in GRAPHS_DIR.glob("*") if (p / "graph.yaml").is_file())]:
            if other != graph_id and load_shared_nodes(other).get(item_id) == graph_id:
                raise ValueError(f"Вершина используется в графе {other}; сначала уберите общую ссылку")
    path = _find_path(kind, item_id, graph_id)
    if path is None:
        return False
    path.unlink()
    return True


# A shared node has one authoritative Markdown file. Other maps store references only.
def _shared_path(graph_id):
    return _graph_directories(graph_id)[0].parent / "shared_nodes.yaml"


def load_shared_nodes(graph_id=DEFAULT_GRAPH_ID):
    path = _shared_path(graph_id)
    if not path.exists():
        return {}
    try:
        data = yaml.safe_load(path.read_text(encoding="utf-8"))
    except (OSError, yaml.YAMLError) as exc:
        raise ValueError(f"Не удалось прочитать общие вершины: {exc}") from exc
    if not isinstance(data, dict):
        raise ValueError("shared_nodes.yaml должен содержать словарь ID: исходный граф")
    return {_safe_id(k): _safe_graph_id(v) for k, v in data.items()}


def _save_shared_nodes(graph_id, data):
    path = _shared_path(graph_id)
    path.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(mode="w", encoding="utf-8", dir=path.parent, delete=False) as handle:
        temp = Path(handle.name)
        yaml.safe_dump(data, handle, allow_unicode=True, sort_keys=True)
    try:
        temp.replace(path)
    finally:
        temp.unlink(missing_ok=True)


def get_local_node(graph_id, item_id):
    path = _find_path("node", _safe_id(item_id), graph_id)
    return _parse_file(path, "node") if path else None


def share_node(graph_id, owner, item_id):
    if not isinstance(owner, str) or not owner.strip():
        raise ValueError("Укажите исходный граф")
    graph_id, owner = _safe_graph_id(graph_id), _safe_graph_id(owner)
    item_id = _safe_id(item_id)
    if graph_id == owner:
        raise ValueError("Выберите другой граф")
    if not get_local_node(owner, item_id):
        raise ValueError("Исходная локальная вершина не найдена")
    if get_item("node", item_id, graph_id) is not None or item_id in load_shared_nodes(graph_id):
        raise ValueError("В этом графе такой ID уже используется")
    shared = load_shared_nodes(graph_id)
    shared[item_id] = owner
    _save_shared_nodes(graph_id, shared)
    return {"id": item_id, "shared_from": owner}
