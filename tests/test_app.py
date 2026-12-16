import tempfile
import unittest
from pathlib import Path

from app import app
from physics_graph import storage


class LayoutApiTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        root = Path(self.temp.name)
        self.old_values = {
            name: getattr(storage, name)
            for name in ("PROJECT_ROOT", "KNOWLEDGE_DIR", "NODES_DIR", "RELATIONS_DIR", "GRAPHS_DIR")
        }
        storage.PROJECT_ROOT = root
        storage.KNOWLEDGE_DIR = root / "knowledge"
        storage.NODES_DIR = storage.KNOWLEDGE_DIR / "nodes"
        storage.RELATIONS_DIR = storage.KNOWLEDGE_DIR / "relations"
        storage.GRAPHS_DIR = storage.KNOWLEDGE_DIR / "graphs"
        self.client = app.test_client()

    def tearDown(self):
        for name, value in self.old_values.items():
            setattr(storage, name, value)
        self.temp.cleanup()

    def test_layout_api_round_trip(self):
        response = self.client.get("/api/layout")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json["nodes"], {})

        response = self.client.post(
            "/api/layout",
            json={"nodes": {"n:a": {"x": 4, "y": -3, "locked": True}}},
        )
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json["nodes"]["n:a"]["locked"], True)
        self.assertEqual(self.client.get("/api/layout").json["nodes"]["n:a"]["x"], 4)

        response = self.client.delete("/api/layout")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json["nodes"], {})

    def test_named_layout_api(self):
        url = "/api/layout?name=study"
        payload = {"nodes": {"n:a": {"x": 5, "y": 7, "locked": True}}}
        self.assertEqual(self.client.post(url, json=payload).status_code, 200)
        self.assertEqual(self.client.get("/api/layouts").json, ["default", "study"])
        self.assertEqual(self.client.get(url).json["nodes"], payload["nodes"])
        self.assertEqual(self.client.get("/api/layout").json["nodes"], {})
        self.assertEqual(self.client.delete(url).status_code, 200)

    def test_step_html_and_full_metadata(self):
        payload = {"id": "r", "title": "R", "sources": ["a"], "targets": ["b"],
                   "steps": [{"id": "custom", "title": "Title", "body": "**First**\n\n$$x^2$$"}],
                   "references": [{"id": "ll1", "title": "Book", "locator": "§2", "url": "https://example.org", "note": "Note"}],
                   "assumptions": [{"text": "$$x>0$$", "kind": "mathematical", "status": "conditional"}]}
        self.assertEqual(self.client.post("/api/item/relation", json=payload).status_code, 200)
        obj = self.client.get("/api/item/relation/r").json
        self.assertEqual(obj["steps"], payload["steps"])
        self.assertEqual(obj["references"], payload["references"])
        self.assertEqual(obj["assumptions"], payload["assumptions"])
        self.assertIn('class="math"', obj["step_html"][0])
        self.assertIn('<strong>First</strong>', obj["step_html"][0])

    def test_unknown_graph_layout_is_404(self):
        response = self.client.get("/api/layout?graph_id=missing")
        self.assertEqual(response.status_code, 404)

    def test_structured_fields_are_available_through_api(self):
        self.client.post("/api/item/node", json={"id": "a", "title": "A"})
        self.client.post("/api/item/node", json={"id": "b", "title": "B"})
        response = self.client.post(
            "/api/item/relation",
            json={
                "id": "structured",
                "title": "A to B",
                "sources": ["a"],
                "targets": ["b"],
                "steps": ["Подстановка"],
                "assumptions": ["Изолированная система"],
                "references": [{"title": "Источник", "locator": "§1"}],
            },
        )
        self.assertEqual(response.status_code, 200)
        item = self.client.get("/api/item/relation/structured").json
        self.assertEqual(item["steps"][0]["body"], "Подстановка")
        self.assertEqual(item["assumptions"][0]["kind"], "physical")
        self.assertEqual(item["references"][0]["locator"], "§1")

    def test_logic_and_shared_api(self):
        for id in ('a','b','c'):
            self.client.post('/api/item/node',json={'id':id,'title':id,'formula':'$x$'})
        self.client.post('/api/item/relation',json={'id':'r','title':'R','sources':['a','b'],'targets':['c']})
        self.assertEqual(self.client.post('/api/logic/infer',json={'seeds':['a']}).json['derived'],[])
        self.assertEqual(self.client.post('/api/logic/infer',json={'seeds':['a','b']}).json['derived'],['c'])
        self.assertEqual(self.client.get('/api/logic/options').status_code,200)
        self.client.post('/api/graphs',json={'id':'fields','name':'Fields'})
        self.assertEqual(self.client.post('/api/shared?graph_id=fields',json={'id':'a','owner':'main'}).status_code,201)
        self.assertEqual(self.client.get('/api/item/node/a?graph_id=fields').json['shared_from'],'main')
        self.assertIn('class="math"',self.client.get('/api/item/node/a?graph_id=fields').json['field_html']['formula'])
        self.assertEqual(self.client.post('/api/item/node?graph_id=fields',json={'id':'a','title':'Overwrite'}).status_code,400)


if __name__ == "__main__":
    unittest.main()
