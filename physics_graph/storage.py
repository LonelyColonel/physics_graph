from __future__ import annotations

import re
from pathlib import Path
from typing import Any

import yaml

PROJECT_ROOT = Path(__file__).resolve().parent.parent
KNOWLEDGE_DIR = PROJECT_ROOT / "knowledge"
NODES_DIR = KNOWLEDGE_DIR / "nodes"
RELATIONS_DIR = KNOWLEDGE_DIR / "relations"

FRONTMATTER_RE = re.compile(r"\A---\s*\r?\n(.*?)\r?\n---\s*(?:\r?\n|$)", re.S)
ID_RE = re.compile(r"^[a-z0-9][a-z0-9_.-]*$")

NODE_TYPES = {
    "definition", "postulate", "equation", "theorem",
    "model", "approximation", "method", "concept",
}
RELATION_TYPES = {
    "derivation", "equivalence", "limit", "special_case",
    "construction", "assumption", "interpretation", "application",
}


def _directory(kind: str) -> Path:
    if kind == "node":
        return NODES_DIR
    if kind == "relation":
        return RELATIONS_DIR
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


def load_items() -> tuple[list[dict[str, Any]], list[dict[str, Any]], list[str]]:
    nodes: list[dict[str, Any]] = []
    relations: list[dict[str, Any]] = []
    errors: list[str] = []

    for kind, directory, destination in (
        ("node", NODES_DIR, nodes),
        ("relation", RELATIONS_DIR, relations),
    ):
        directory.mkdir(parents=True, exist_ok=True)
        for path in sorted(directory.rglob("*.md")):
            try:
                item = _parse_file(path, kind)
                destination.append(item)
            except Exception as exc:
                errors.append(f"{path.relative_to(PROJECT_ROOT)}: {exc}")

    return nodes, relations, errors


def _safe_id(value: Any) -> str:
    item_id = str(value or "").strip()
    if not ID_RE.fullmatch(item_id):
        raise ValueError(
            "ID должен начинаться с латинской буквы или цифры и содержать "
            "только строчные латинские буквы, цифры, точку, дефис или подчёркивание."
        )
    return item_id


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

        return {
            "id": item_id,
            "title": title,
            "type": node_type,
            "discipline": discipline,
            "tags": tags,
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

    return {
        "id": item_id,
        "title": title,
        "relation_type": relation_type,
        "sources": sources,
        "targets": targets,
        "conditions": conditions,
        "body": body,
    }


def _write_markdown(kind: str, item: dict[str, Any]) -> Path:
    directory = _directory(kind)
    directory.mkdir(parents=True, exist_ok=True)

    metadata = {k: v for k, v in item.items() if k not in {"body", "kind", "source_file"}}
    header = yaml.safe_dump(
        metadata,
        allow_unicode=True,
        sort_keys=False,
        default_flow_style=False,
    ).strip()

    content = f"---\n{header}\n---\n\n{item.get('body', '').strip()}\n"
    existing = _find_path(kind, item["id"])
    path = existing or directory / f"{item['id']}.md"
    if existing is None and path.exists():
        raise ValueError(f"Файл {path.name} уже существует, но содержит неверный или другой ID")
    temp = path.with_suffix(".tmp")
    temp.write_text(content, encoding="utf-8")
    temp.replace(path)
    return path


def save_item(kind: str, item: dict[str, Any]) -> dict[str, Any]:
    path = _write_markdown(kind, item)
    saved = dict(item)
    saved["kind"] = kind
    saved["source_file"] = str(path.relative_to(PROJECT_ROOT))
    return saved


def _find_path(kind: str, item_id: str) -> Path | None:
    directory = _directory(kind)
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


def get_item(kind: str, item_id: str) -> dict[str, Any] | None:
    item_id = _safe_id(item_id)
    path = _find_path(kind, item_id)
    if path is None:
        return None
    return _parse_file(path, kind)


def delete_item(kind: str, item_id: str) -> bool:
    item_id = _safe_id(item_id)
    path = _find_path(kind, item_id)
    if path is None:
        return False
    path.unlink()
    return True
