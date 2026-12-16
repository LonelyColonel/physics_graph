from __future__ import annotations

import hashlib
import mimetypes
from pathlib import Path
import webbrowser
from threading import Timer

from flask import Flask, jsonify, render_template, request

mimetypes.add_type("text/javascript", ".mjs")

try:
    # Supports the nested package layout used by some existing checkouts.
    from physics_graph.physics_graph.compiler import compile_graph
    from physics_graph.logic import infer, requires_acceptance
    from physics_graph.physics_graph.render import render_markdown
    from physics_graph.physics_graph.storage import (
        create_graph, delete_item, get_item, list_graphs,
        load_items, list_layouts, load_layout, reset_layout, save_item, save_layout,
        validate_payload, share_node, step_graph,
    )
except ModuleNotFoundError:
    from physics_graph.compiler import compile_graph
    from physics_graph.logic import infer, requires_acceptance
    from physics_graph.render import render_markdown
    from physics_graph.storage import (
        create_graph, delete_item, get_item, list_graphs,
        load_items, list_layouts, load_layout, reset_layout, save_item, save_layout,
        validate_payload, share_node, step_graph,
    )

app = Flask(__name__)


def _requested_graph_id() -> str:
    return request.args.get("graph_id", "main")


@app.get("/")
def index():
    return render_template("index.html")


@app.get("/api/graphs")
def api_graphs():
    return jsonify(list_graphs())


@app.post("/api/graphs")
def api_create_graph():
    payload = request.get_json(silent=True) or {}
    try:
        graph = create_graph(payload.get("id"), payload.get("name"))
        return jsonify(graph), 201
    except ValueError as exc:
        return jsonify({"error": str(exc)}), 400


@app.get("/api/graph")
def api_graph():
    try:
        graph_id = _requested_graph_id()
        nodes, relations, storage_errors = load_items(graph_id)
        compiled = compile_graph(nodes, relations, storage_errors)
        compiled["graph_id"] = graph_id
        compiled["workspace_id"] = hashlib.sha256(str(Path(__file__).resolve().parent).encode("utf-8")).hexdigest()[:20]
        return jsonify(compiled)
    except ValueError as exc:
        return jsonify({"error": str(exc)}), 404


@app.get("/api/logic/options")
def api_logic_options():
    try:
        nodes, relations, errors = load_items(_requested_graph_id())
        if errors:
            raise ValueError("Сначала исправьте ошибки чтения графа")
        return jsonify({"nodes": [{"id": n["id"], "title": n["title"], "type": n["type"]} for n in nodes],
                        "conditions": [{"id": r["id"], "title": r["title"], "type": r["relation_type"], "status": r["logical_status"], "conditions": r["conditions"], "assumptions": r["assumptions"]} for r in relations if requires_acceptance(r)]})
    except ValueError as exc:
        return jsonify({"error": str(exc)}), 400


@app.post("/api/logic/infer")
def api_logic_infer():
    try:
        nodes, relations, errors = load_items(_requested_graph_id())
        if compile_graph(nodes, relations, errors)["report"]["errors"]:
            raise ValueError("Сначала исправьте структурные ошибки графа")
        payload = request.get_json(silent=True) or {}
        if not isinstance(payload, dict):
            raise ValueError("Ожидается объект JSON")
        return jsonify(infer(nodes, relations, payload.get("seeds", []), payload.get("accepted", [])))
    except ValueError as exc:
        return jsonify({"error": str(exc)}), 400


@app.post("/api/shared")
def api_share_node():
    try:
        payload = request.get_json(silent=True) or {}
        return jsonify(share_node(_requested_graph_id(), payload.get("owner"), payload.get("id"))), 201
    except (ValueError, AttributeError) as exc:
        return jsonify({"error": str(exc)}), 400


@app.get("/api/layouts")
def api_layouts():
    try:
        return jsonify(list_layouts(_requested_graph_id()))
    except ValueError as exc:
        return jsonify({"error": str(exc)}), 404


def _requested_layout():
    return request.args.get("name", "default")


@app.get("/api/layout")
def api_layout():
    try:
        return jsonify(load_layout(_requested_graph_id(), _requested_layout()))
    except ValueError as exc:
        return jsonify({"error": str(exc)}), 404


@app.post("/api/layout")
def api_save_layout():
    try:
        layout = save_layout(_requested_graph_id(), request.get_json(silent=True) or {}, _requested_layout())
        return jsonify(layout)
    except ValueError as exc:
        return jsonify({"error": str(exc)}), 400


@app.delete("/api/layout")
def api_reset_layout():
    try:
        reset_layout(_requested_graph_id(), _requested_layout())
        return jsonify({"version": 1, "nodes": {}})
    except ValueError as exc:
        return jsonify({"error": str(exc)}), 404


@app.get("/api/item/<kind>/<path:item_id>")
def api_get_item(kind: str, item_id: str):
    try:
        graph_id = _requested_graph_id()
        item = get_item(kind, item_id, graph_id)
    except ValueError as exc:
        return jsonify({"error": str(exc)}), 400
    if item is None:
        return jsonify({"error": "Объект не найден"}), 404
    item["html"] = render_markdown(item["body"])
    item["field_html"] = {key: render_markdown(item[key]) for key in ("formula", "notation", "physical_meaning", "applicability") if item.get(key)}
    item["justification_html"] = [render_markdown(step["justification"]) if step.get("justification") else "" for step in item.get("steps", [])]
    item["step_graph"] = step_graph(item.get("steps", []))
    item["step_html"] = [render_markdown(step["body"]) for step in item.get("steps", [])]
    item["assumption_html"] = [render_markdown(a["text"]) for a in item.get("assumptions", [])]
    return jsonify(item)


@app.post("/api/item/<kind>")
def api_save_item(kind: str):
    payload = request.get_json(silent=True) or {}
    try:
        graph_id = _requested_graph_id()
        cleaned = validate_payload(kind, payload)
        existing = get_item(kind, cleaned["id"], graph_id)
        if payload.get("create_only") and existing is not None:
            raise ValueError("Такой ID уже существует. Откройте объект для редактирования.")
        saved = save_item(kind, cleaned, graph_id)
        return jsonify(saved)
    except ValueError as exc:
        return jsonify({"error": str(exc)}), 400


@app.delete("/api/item/<kind>/<path:item_id>")
def api_delete_item(kind: str, item_id: str):
    try:
        graph_id = _requested_graph_id()
        deleted = delete_item(kind, item_id, graph_id)
    except ValueError as exc:
        return jsonify({"error": str(exc)}), 400
    if not deleted:
        return jsonify({"error": "Объект не найден"}), 404
    return jsonify({"ok": True})


if __name__ == "__main__":
    print("\nPhysics Graph запущен: http://127.0.0.1:5000")
    print("Чтобы остановить приложение, нажмите Ctrl+C.\n")
    Timer(1.0, lambda: webbrowser.open("http://127.0.0.1:5000")).start()
    app.run(host="127.0.0.1", port=5000, debug=False)
