import unittest
from physics_graph.logic import infer, cycle_checks
from physics_graph.storage import validate_payload, step_graph
from physics_graph.compiler import compile_graph


def nodes(*ids):
    return [{'id': i, 'title': i} for i in ids]


def relation(id, sources, targets, **kwargs):
    return dict(id=id, sources=sources, targets=targets, relation_type='derivation') | kwargs


class LogicTests(unittest.TestCase):
    def test_and_or_and_trace(self):
        n = nodes('a','b','c','d','e','f')
        r = [relation('ab',['a','b'],['d']), relation('ce',['c','e'],['d']), relation('df',['d'],['f'])]
        self.assertEqual(infer(n,r,['a'])['derived'], [])
        self.assertEqual(infer(n,r,['a','b'])['derived'], ['d','f'])
        self.assertEqual(infer(n,r,['c','e'])['trace'][0]['relation_id'], 'ce')
        self.assertEqual(infer(n,r,['a','b','c','e'])['alternatives']['d'], ['ab','ce'])

    def test_cycles_cannot_bootstrap(self):
        n=nodes('a','b')
        r=[relation('ab',['a'],['b']), relation('ba',['b'],['a'])]
        self.assertEqual(infer(n,r,[])['derived'], [])
        self.assertEqual(infer(n,r,['a'])['derived'], ['b'])
        self.assertEqual(cycle_checks(n,r)[0]['code'], 'potential_circular_derivation')
        self.assertEqual(cycle_checks(n,[dict(x,relation_type='equivalence') for x in r]), [])

    def test_conditions_not_inferred_without_acceptance(self):
        n=nodes('a','b','c')
        r=[relation('ab',['a'],['b'],conditions=['x>0']), relation('bc',['b'],['c'],relation_type='assumption')]
        self.assertEqual(infer(n,r,['a'])['derived'], [])
        self.assertEqual(infer(n,r,['a'],['ab'])['derived'], ['b'])
        self.assertEqual(infer(n,r,['a'],['ab','bc'])['derived'], ['b','c'])
        self.assertTrue(infer(n,r,['a'])['blocked'][0]['requires_acceptance'])

    def test_interpretation_and_application_are_not_inference(self):
        for kind in ['interpretation','application']:
            self.assertEqual(infer(nodes('a','b'),[relation('ab',['a'],['b'],relation_type=kind)],['a'])['derived'], [])

    def test_direction_is_explicit_and_multiple_targets(self):
        n=nodes('a','b','c')
        r=[relation('abc',['a'],['b','c'],relation_type='equivalence')]
        self.assertEqual(infer(n,r,['a'])['derived'], ['b','c'])
        self.assertEqual(infer(n,r,['b','c'])['derived'], [])

    def test_invalid_inputs(self):
        with self.assertRaises(ValueError): infer(nodes('a'),[],['missing'])
        with self.assertRaises(ValueError): infer(nodes('a'),[],['a'],['missing'])
        with self.assertRaises(ValueError): infer(nodes('a'),[],'a')
        self.assertEqual(infer(nodes('a'),[relation('bad',['a'],['missing'])],['a'])['derived'], [])

    def test_strict_checks_separate_from_errors(self):
        report=compile_graph([{'id':'a','type':'equation'}, {'id':'b'}], [relation('r',['a'],['b'])])['report']
        self.assertEqual(report['errors'],[])
        self.assertIn('formula_field',[c['code'] for c in report['strict_checks']])
        self.assertIn('empty_explanation',[c['code'] for c in report['strict_checks']])

    def test_nested_steps_branch_and_join(self):
        r=relation('r',['a'],['b'], title='R', steps=[{'id':'s1','body':'A','depends_on':[]},{'id':'s2','body':'B','depends_on':[]},{'id':'s3','body':'C','depends_on':['s1','s2'],'justification':r'$x=1$'}])
        cleaned=validate_payload('relation',r)
        self.assertEqual(cleaned['steps'][2]['justification'],r'$x=1$')
        self.assertEqual(step_graph(cleaned['steps'])['edges'],[{'source':'s1','target':'s3'},{'source':'s2','target':'s3'}])

    def test_nested_steps_legacy_and_invalid_dependencies(self):
        base=relation('r',['a'],['b'],title='R')
        cleaned=validate_payload('relation',dict(base,steps=['one','two']))
        self.assertEqual(step_graph(cleaned['steps'])['edges'],[{'source':'step-1','target':'step-2'}])
        for steps in [[{'id':'x','body':'x','depends_on':['missing']}],[{'id':'x','body':'x','depends_on':['y']},{'id':'y','body':'y','depends_on':['x']}]]:
            with self.assertRaises(ValueError): validate_payload('relation',dict(base,steps=steps))
