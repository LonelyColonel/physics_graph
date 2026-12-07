import unittest

from physics_graph.physics_graph.compiler import compile_graph


class CompilerTests(unittest.TestCase):
    def test_multi_premise_relation_becomes_hyperedge(self):
        nodes = [
            {"id": "a", "title": "A", "type": "definition"},
            {"id": "b", "title": "B", "type": "definition"},
            {"id": "c", "title": "C", "type": "theorem"},
        ]
        relations = [{
            "id": "r1",
            "title": "A and B imply C",
            "relation_type": "derivation",
            "sources": ["a", "b"],
            "targets": ["c"],
        }]
        result = compile_graph(nodes, relations)
        ids = {element["data"]["id"] for element in result["elements"]}
        self.assertIn("r:r1", ids)
        self.assertIn("e:r1:in:a", ids)
        self.assertIn("e:r1:in:b", ids)
        self.assertIn("e:r1:out:c", ids)
        self.assertEqual(result["report"]["errors"], [])

    def test_missing_reference_is_reported(self):
        nodes = [{"id": "a", "title": "A", "type": "definition"}]
        relations = [{
            "id": "r1",
            "title": "Broken relation",
            "relation_type": "derivation",
            "sources": ["missing"],
            "targets": ["a"],
        }]
        result = compile_graph(nodes, relations)
        self.assertTrue(any("missing" in error for error in result["report"]["errors"]))

    def test_cycles_are_not_reported_as_errors(self):
        nodes = [
            {"id": "a", "title": "A", "type": "equation"},
            {"id": "b", "title": "B", "type": "equation"},
        ]
        relations = [
            {"id": "ab", "title": "A to B", "relation_type": "equivalence", "sources": ["a"], "targets": ["b"]},
            {"id": "ba", "title": "B to A", "relation_type": "equivalence", "sources": ["b"], "targets": ["a"]},
        ]
        result = compile_graph(nodes, relations)
        self.assertEqual(result["report"]["errors"], [])
        self.assertGreater(result["report"]["cycle_count_sample"], 0)

    def test_logical_checks_distinguish_unstructured_derivation(self):
        result = compile_graph(
            [{"id": "a", "title": "A"}, {"id": "b", "title": "B"}],
            [{"id": "r", "title": "A to B", "relation_type": "derivation", "sources": ["a"], "targets": ["b"]}],
        )
        self.assertEqual(result["report"]["errors"], [])
        self.assertEqual(result["report"]["logical_checks"][0]["code"], "unstructured_derivation")

    def test_assumption_relation_without_assumptions_is_reported_as_warning(self):
        result = compile_graph(
            [{"id": "a", "title": "A"}, {"id": "b", "title": "B"}],
            [{"id": "r", "title": "A to B", "relation_type": "assumption", "sources": ["a"], "targets": ["b"]}],
        )
        checks = result["report"]["logical_checks"]
        self.assertTrue(any(check["code"] == "missing_assumptions" for check in checks))


if __name__ == "__main__":
    unittest.main()
