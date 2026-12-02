from __future__ import annotations

from itertools import islice
from typing import Any

import networkx as nx


def compile_graph(
    nodes: list[dict[str, Any]],
    relations: list[dict[str, Any]],
    storage_errors: list[str] | None = None,
) -> dict[str, Any]:
    graph = nx.DiGraph()
    elements: list[dict[str, Any]] = []
    errors = list(storage_errors or [])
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
            }
        })

        sources = relation.get("sources") or []
        targets = relation.get("targets") or []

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
            "isolated_nodes": isolated,
            "cycle_count_sample": len(cycles),
            "cycles_truncated": len(cycles) == 50,
            "note": "Циклы не считаются ошибкой: проверьте, что они отражают заявленные эквивалентности или обратные выводы.",
        },
    }
