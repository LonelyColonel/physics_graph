import tempfile
import unittest
from pathlib import Path

from physics_graph import storage


class GraphStorageTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.old_values = {
            "PROJECT_ROOT": storage.PROJECT_ROOT,
            "KNOWLEDGE_DIR": storage.KNOWLEDGE_DIR,
            "NODES_DIR": storage.NODES_DIR,
            "RELATIONS_DIR": storage.RELATIONS_DIR,
            "GRAPHS_DIR": storage.GRAPHS_DIR,
        }
        root = Path(self.temp.name)
        storage.PROJECT_ROOT = root
        storage.KNOWLEDGE_DIR = root / "knowledge"
        storage.NODES_DIR = storage.KNOWLEDGE_DIR / "nodes"
        storage.RELATIONS_DIR = storage.KNOWLEDGE_DIR / "relations"
        storage.GRAPHS_DIR = storage.KNOWLEDGE_DIR / "graphs"

    def tearDown(self):
        for name, value in self.old_values.items():
            setattr(storage, name, value)
        self.temp.cleanup()

    def test_create_empty_graph(self):
        graph = storage.create_graph("quantum_mechanics", "Квантовая механика")
        self.assertEqual(graph["node_count"], 0)
        self.assertEqual(graph["relation_count"], 0)
        nodes, relations, errors = storage.load_items("quantum_mechanics")
        self.assertEqual(nodes, [])
        self.assertEqual(relations, [])
        self.assertEqual(errors, [])

    def test_graphs_are_isolated(self):
        storage.create_graph("quantum", "Квантовая механика")
        main_node = {
            "id": "mechanics.newton", "title": "Ньютон", "type": "equation",
            "discipline": "classical_mechanics", "tags": [], "body": "F=ma",
        }
        quantum_node = {
            "id": "quantum.schrodinger", "title": "Шрёдингер", "type": "equation",
            "discipline": "quantum_mechanics", "tags": [], "body": "i\\hbar\\partial_t\\psi=H\\psi",
        }
        storage.save_item("node", main_node, "main")
        storage.save_item("node", quantum_node, "quantum")
        main_nodes, _, _ = storage.load_items("main")
        quantum_nodes, _, _ = storage.load_items("quantum")
        self.assertEqual([x["id"] for x in main_nodes], ["mechanics.newton"])
        self.assertEqual([x["id"] for x in quantum_nodes], ["quantum.schrodinger"])

    def test_duplicate_and_invalid_graph_ids_rejected(self):
        storage.create_graph("classical", "Классическая механика")
        with self.assertRaises(ValueError):
            storage.create_graph("classical", "Повтор")
        with self.assertRaises(ValueError):
            storage.create_graph("../escape", "Недопустимый")

    def test_graph_list_contains_legacy_main_and_new_graph(self):
        storage.create_graph("statphys", "Статистическая физика")
        ids = [graph["id"] for graph in storage.list_graphs()]
        self.assertEqual(ids[0], "main")
        self.assertIn("statphys", ids)

    def test_empty_graph_compiles_to_empty_structure(self):
        from physics_graph.compiler import compile_graph
        storage.create_graph("empty", "Пустая карта")
        nodes, relations, errors = storage.load_items("empty")
        compiled = compile_graph(nodes, relations, errors)
        self.assertEqual(compiled["elements"], [])
        self.assertEqual(compiled["report"]["node_count"], 0)
        self.assertEqual(compiled["report"]["relation_count"], 0)
        self.assertEqual(compiled["report"]["errors"], [])

    def test_legacy_nested_import_namespace(self):
        from physics_graph.physics_graph.storage import create_graph as nested_create_graph
        self.assertIs(nested_create_graph, storage.create_graph)

    def test_layout_round_trip_and_reset(self):
        storage.create_graph("layout_test", "Раскладка")
        payload = {"nodes": {"mechanics.newton": {"x": 12.5, "y": -4, "locked": True}}}
        saved = storage.save_layout("layout_test", payload)
        self.assertEqual(storage.load_layout("layout_test"), saved)
        self.assertTrue(storage.reset_layout("layout_test"))
        self.assertEqual(storage.load_layout("layout_test")["nodes"], {})

    def test_layout_ignores_malformed_entries(self):
        storage.save_layout("main", {"nodes": {"ok": {"x": 1, "y": 2}, "bad": {"x": "x", "y": 2}}})
        self.assertEqual(list(storage.load_layout("main")["nodes"]), ["ok"])

    def test_named_layouts_are_independent_and_legacy_default_survives(self):
        storage.create_graph("other", "Other")
        a = {"nodes": {"n:a": {"x": 1.25, "y": -2, "locked": True}}}
        b = {"nodes": {"n:a": {"x": 9, "y": 8, "locked": False}}}
        storage.save_layout("main", a)
        storage.save_layout("main", b, "study")
        storage.save_layout("other", a, "study")
        self.assertEqual(storage.list_layouts("main"), ["default", "study"])
        self.assertEqual(storage.load_layout("main")["nodes"], a["nodes"])
        self.assertEqual(storage.load_layout("main", "study")["nodes"], b["nodes"])
        self.assertEqual(storage.load_layout("other", "study")["nodes"], a["nodes"])
        storage.reset_layout("main", "study")
        self.assertEqual(storage.list_layouts("main"), ["default"])
        self.assertEqual(storage.load_layout("main")["nodes"], a["nodes"])

    def test_layout_names_and_nonfinite_positions(self):
        with self.assertRaises(ValueError):
            storage.load_layout("main", "../bad")
        storage.save_layout("main", {"nodes": {"bad": {"x": float("inf"), "y": 2}}})
        self.assertEqual(storage.load_layout("main")["nodes"], {})

    def test_structured_relation_fields_round_trip(self):
        relation = {
            "id": "structured",
            "title": "Структурированный вывод",
            "relation_type": "derivation",
            "sources": ["a"],
            "targets": ["b"],
            "assumptions": ["Система изолирована"],
            "steps": ["Подставляем определение", {"id": "step-2", "title": "Сокращение", "body": "Сокращаем общий множитель"}],
            "references": ["Ландау, §1", {"title": "Заметки", "locator": "стр. 4"}],
            "logical_status": "conditional",
            "body": "Вывод",
        }
        cleaned = storage.validate_payload("relation", relation)
        self.assertEqual(cleaned["assumptions"][0]["kind"], "physical")
        self.assertEqual(cleaned["steps"][0]["id"], "step-1")
        self.assertEqual(cleaned["references"][1]["locator"], "стр. 4")
        storage.save_item("relation", cleaned)
        loaded = storage.get_item("relation", "structured")
        self.assertEqual(loaded["logical_status"], "conditional")
        self.assertEqual(len(loaded["steps"]), 2)

    def test_duplicate_structured_step_ids_are_rejected(self):
        with self.assertRaises(ValueError):
            storage.validate_payload("relation", {
                "id": "duplicate_steps", "title": "Повтор",
                "sources": ["a"], "targets": ["b"],
                "steps": [{"id": "same", "body": "one"}, {"id": "same", "body": "two"}],
            })

    def test_shared_node_tracks_owner_and_preserves_original(self):
        storage.create_graph('fields','Fields')
        storage.save_item('node', storage.validate_payload('node', {'id':'action','title':'Action','formula':r'$S$'}))
        storage.share_node('fields','main','action')
        self.assertEqual(storage.get_item('node','action','fields')['shared_from'],'main')
        storage.save_item('node', storage.validate_payload('node', {'id':'action','title':'Revised','formula':r'$S=1$'}))
        self.assertEqual(storage.get_item('node','action','fields')['title'],'Revised')
        self.assertEqual(storage.load_items('fields')[0][0]['formula'],r'$S=1$')
        with self.assertRaises(ValueError): storage.delete_item('node','action','main')
        with self.assertRaises(ValueError): storage.save_item('node', {'id':'action','title':'Copy'},'fields')
        self.assertTrue(storage.delete_item('node','action','fields'))
        self.assertIsNotNone(storage.get_item('node','action','main'))

    def test_shared_references_reject_collision_and_chain(self):
        storage.create_graph('fields','Fields')
        storage.create_graph('quantum','Quantum')
        storage.save_item('node', {'id':'action','title':'Action'})
        storage.share_node('fields','main','action')
        with self.assertRaises(ValueError): storage.share_node('fields','main','action')
        with self.assertRaises(ValueError): storage.share_node('quantum','fields','action')
        with self.assertRaises(ValueError): storage.share_node('quantum','main','missing')

    def test_scientific_node_and_reference_fields_round_trip(self):
        payload={'id':'a','title':'A','formula':r'$$x=1$$','notation':'x — variable','physical_meaning':'Meaning','applicability':'Condition', 'references':[{'title':'Book','edition':'3','volume':'I','section':'2','page':'10','equation':'2.1'}]}
        storage.save_item('node',storage.validate_payload('node',payload))
        loaded=storage.get_item('node','a')
        for key in payload: self.assertEqual(loaded[key],payload[key])


if __name__ == "__main__":
    unittest.main()
