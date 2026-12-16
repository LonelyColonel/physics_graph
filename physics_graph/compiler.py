from __future__ import annotations

from itertools import islice
from typing import Any

import networkx as nx

from .logic import cycle_checks


def compile_graph(
    nodes: list[dict[str, Any]],
    relations: list[dict[str, Any]],
    storage_errors: list[str] | None = None,
) -> dict[str, Any]:
    graph = nx.DiGraph()
    elements: list[dict[str, Any]] = []
    errors = list(storage_errors or [])
    logical_checks: list[dict[str, Any]] = []
    node_ids = {str(node.get("id")) for node in nodes if node.get("id")}

    seen_node_ids: set[str] = set()
    for node in nodes:
        node_id = str(node.get("id") or "")
        if not node_id:
            errors.append("У одной из вершин отсутствует id")
            continue
        if node_id in seen_node_ids:
            errors.append(f"Повторяющийся ID вершины: {node_id}")
            continue
        seen_node_ids.add(node_id)

        graph_id = f"n:{node_id}"
        graph.add_node(graph_id, kind="node", object_id=node_id)
        elements.append({
            "data": {
                "id": graph_id,
                "label": str(node.get("title") or node_id),
                "kind": "node",
                "object_id": node_id,
                "type": str(node.get("type") or "concept"),
                "discipline": str(node.get("discipline") or ""),
                "reference_count": len(node.get("references") or []),
                "shared_from": node.get("shared_from"),
            }
        })

    seen_relation_ids: set[str] = set()
    for relation in relations:
        relation_id = str(relation.get("id") or "")
        if not relation_id:
            errors.append("У одной из связей отсутствует id")
            continue
        if relation_id in seen_relation_ids:
            errors.append(f"Повторяющийся ID связи: {relation_id}")
            continue
        seen_relation_ids.add(relation_id)

        relation_graph_id = f"r:{relation_id}"
        graph.add_node(relation_graph_id, kind="relation", object_id=relation_id)
        elements.append({
            "data": {
                "id": relation_graph_id,
                "label": str(relation.get("title") or relation_id),
                "kind": "relation",
                "object_id": relation_id,
                "relation_type": str(relation.get("relation_type") or "derivation"),
                "logical_status": str(relation.get("logical_status") or "proposed"),
                "step_count": len(relation.get("steps") or relation.get("derivation_steps") or []),
                "assumption_count": len(relation.get("assumptions") or []),
                "reference_count": len(relation.get("references") or []),
            }
        })

        sources = relation.get("sources") or []
        targets = relation.get("targets") or []

        if relation.get("relation_type") in {"derivation", "construction", "limit", "special_case"} and not (
            relation.get("steps") or relation.get("derivation_steps")
        ):
            logical_checks.append({
                "relation_id": relation_id,
                "code": "unstructured_derivation",
                "level": "info",
                "message": "Вывод записан свободным текстом без структурированных шагов.",
            })
        if relation.get("relation_type") == "assumption" and not relation.get("assumptions"):
            logical_checks.append({
                "relation_id": relation_id,
                "code": "missing_assumptions",
                "level": "warning",
                "message": "Связь типа assumption не содержит явных предположений.",
            })
        if set(map(str, sources)) & set(map(str, targets)):
            logical_checks.append({
                "relation_id": relation_id,
                "code": "source_target_overlap",
                "level": "info",
                "message": "Одна вершина указана и как предпосылка, и как результат. Проверьте, что это намеренный цикл.",
            })

        if not sources:
            errors.append(f"Связь {relation_id}: не указаны исходные вершины")
        if not targets:
            errors.append(f"Связь {relation_id}: не указаны результирующие вершины")

        for source_id in sources:
            source_id = str(source_id)
            if source_id not in node_ids:
                errors.append(f"Связь {relation_id}: исходная вершина не найдена: {source_id}")
                continue
            source_graph_id = f"n:{source_id}"
            graph.add_edge(source_graph_id, relation_graph_id)
            elements.append({
                "data": {
                    "id": f"e:{relation_id}:in:{source_id}",
                    "source": source_graph_id,
                    "target": relation_graph_id,
                }
            })

        for target_id in targets:
            target_id = str(target_id)
            if target_id not in node_ids:
                errors.append(f"Связь {relation_id}: результирующая вершина не найдена: {target_id}")
                continue
            target_graph_id = f"n:{target_id}"
            graph.add_edge(relation_graph_id, target_graph_id)
            elements.append({
                "data": {
                    "id": f"e:{relation_id}:out:{target_id}",
                    "source": relation_graph_id,
                    "target": target_graph_id,
                }
            })

    logical_checks.extend(cycle_checks(nodes, relations))
    for node in nodes:
        if not node.get("references"):
            logical_checks.append({"node_id": node.get("id"), "code": "missing_source", "level": "info", "message": "Не указан источник."})
    for relation in relations:
        if not relation.get("references"):
            logical_checks.append({"relation_id": relation.get("id"), "code": "missing_source", "level": "info", "message": "Не указан источник."})

    strict_checks = []
    for node in nodes:
        if node.get("id") and node.get("type") == "equation" and not node.get("formula"):
            strict_checks.append({"node_id": node["id"], "code": "formula_field", "level": "info", "message": "Формула не вынесена в отдельное поле (может быть в Markdown)."})
    for relation in relations:
        if not (relation.get("body") or relation.get("steps") or relation.get("derivation_steps")):
            strict_checks.append({"relation_id": relation.get("id"), "code": "empty_explanation", "level": "warning", "message": "Не заполнено описание перехода."})
        if relation.get("logical_status", "proposed") == "proposed":
            strict_checks.append({"relation_id": relation.get("id"), "code": "not_reviewed", "level": "info", "message": "Связь ещё не отмечена как проверенная."})
    isolated = [
        node.get("id")
        for node in nodes
        if node.get("id") and graph.has_node(f"n:{node['id']}")
        and graph.degree(f"n:{node['id']}") == 0
    ]

    # Циклы допустимы: они могут кодировать эквивалентные формулировки.
    cycles = list(islice(nx.simple_cycles(graph), 50))

    return {
        "elements": elements,
        "report": {
            "node_count": len(nodes),
            "relation_count": len(relations),
            "errors": errors,
            "logical_checks": logical_checks,
            "strict_checks": strict_checks,
            "isolated_nodes": isolated,
            "cycle_count_sample": len(cycles),
            "cycles_truncated": len(cycles) == 50,
            "note": "Циклы не считаются ошибкой: проверьте, что они отражают заявленные эквивалентности или обратные выводы.",
        },
    }
