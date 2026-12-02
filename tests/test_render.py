import unittest
from physics_graph.physics_graph.render import render_markdown
from physics_graph.physics_graph.storage import load_items
from physics_graph.physics_graph.compiler import compile_graph

class RenderingTests(unittest.TestCase):
    def test_tex_preserved(self):
        for source in [r'\[\frac{x_i}{y}\]', r'$$\frac{x_i}{y}$$', '$$\n'+r'\frac{x_i}{y}'+'\n$$',r'\(\frac{x_i}{y}\)',r'$\frac{x_i}{y}$']:
            with self.subTest(source=source):
                result = render_markdown(source)
                self.assertIn(r'\frac{x_i}{y}', result)
                self.assertIn('class="math"',result)
    def test_markdown_and_html(self):
        result=render_markdown('**bold**\n\n<script>alert(1)</script>')
        self.assertIn('<strong>bold</strong>',result)
        self.assertNotIn('<script>', result)
    def test_code_not_math(self):
        self.assertNotIn('class="math"',render_markdown(r'`\(x\)`'))
    def test_demo_graph(self):
        nodes,relations,errors=load_items()
        report=compile_graph(nodes,relations,errors)['report']
        self.assertEqual(report['errors'],[])
        for item in nodes+relations:
            self.assertTrue(render_markdown(item['body']))
