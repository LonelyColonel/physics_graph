from __future__ import annotations

import webbrowser
from threading import Timer

from flask import Flask, jsonify, render_template, request

from physics_graph.physics_graph.compiler import compile_graph
from physics_graph.physics_graph.render import render_markdown
from physics_graph.physics_graph.storage import (
    delete_item,
    get_item,
    load_items,
    save_item,
    validate_payload,
)

app = Flask(__name__)


@app.get("/")
def index():
    return render_template("index.html")


@app.get("/api/graph")
def api_graph():
    nodes, relations, storage_errors = load_items()
    compiled = compile_graph(nodes, relations, storage_errors)
    return jsonify(compiled)


@app.get("/api/item/<kind>/<path:item_id>")
def api_get_item(kind: str, item_id: str):
    try:
        item = get_item(kind, item_id)
    except ValueError as exc:
        return jsonify({"error": str(exc)}), 400
    if item is None:
        return jsonify({"error": "Объект не найден"}), 404
    item["html"] = render_markdown(item["body"])
    return jsonify(item)


@app.post("/api/item/<kind>")
def api_save_item(kind: str):
    payload = request.get_json(silent=True) or {}
    try:
        cleaned = validate_payload(kind, payload)
        existing = get_item(kind, cleaned["id"])
        if payload.get("create_only") and existing is not None:
            raise ValueError("Такой ID уже существует. Откройте объект для редактирования.")
        saved = save_item(kind, cleaned)
        return jsonify(saved)
    except ValueError as exc:
        return jsonify({"error": str(exc)}), 400


@app.delete("/api/item/<kind>/<path:item_id>")
def api_delete_item(kind: str, item_id: str):
    try:
        deleted = delete_item(kind, item_id)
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
