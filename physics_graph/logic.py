"""Structural inference on explicit AND/OR rules, not a theorem prover."""
from collections import defaultdict, deque
import networkx as nx

INFERENCE_TYPES = {"derivation", "construction", "equivalence", "special_case", "limit", "assumption"}


def rules_for(nodes, relations):
    ids = {n['id'] for n in nodes if n.get('id')}
    rules = []
    for r in relations:
        sources, targets = set(r.get('sources', [])), set(r.get('targets', []))
        kind = r.get('relation_type', 'derivation')
        if not r.get('id') or kind not in INFERENCE_TYPES or not sources or not targets or not (sources | targets) <= ids:
            continue
        # Explicit directions only, even for equivalences. Reverse requires its own rule.
        rules.append((r, sources, targets))
    return rules


def requires_acceptance(r):
    return bool(r.get('conditions') or r.get('assumptions') or
                r.get('relation_type') in {'limit', 'assumption'} or
                r.get('logical_status') in {'conditional', 'informal'})


def infer(nodes, relations, seeds, accepted=()):
    ids = {n['id'] for n in nodes if n.get('id')}
    if not isinstance(seeds, list) or not all(isinstance(s, str) for s in seeds) or not set(seeds) <= ids:
        raise ValueError('Исходные утверждения должны быть списком существующих ID вершин')
    relation_ids = {r['id'] for r in relations}
    if not isinstance(accepted, (list, tuple)) or not all(isinstance(s, str) for s in accepted) or not set(accepted) <= relation_ids:
        raise ValueError('Допущенные связи должны быть списком существующих ID связей')
    accepted = set(accepted)
    rules = rules_for(nodes, relations)
    known = set(seeds)
    waiting = {}
    consumers = defaultdict(list)
    lookup = {}
    queue = deque()
    for r, sources, targets in rules:
        rid = r['id']
        if requires_acceptance(r) and rid not in accepted:
            continue
        lookup[rid] = (sources, targets)
        waiting[rid] = sources - known
        if not waiting[rid]:
            queue.append(rid)
        for source in waiting[rid]:
            consumers[source].append(rid)
    trace = []
    fired = set()
    while queue:
        rid = queue.popleft()
        if rid in fired:
            continue
        fired.add(rid)
        sources, targets = lookup[rid]
        new = targets - known
        if new:
            trace.append({'relation_id': rid, 'sources': sorted(sources), 'new_targets': sorted(new)})
        for target in sorted(new):
            known.add(target)
            for dependent in consumers[target]:
                waiting[dependent].discard(target)
                if not waiting[dependent]:
                    queue.append(dependent)
    alternatives = defaultdict(list)
    blocked = []
    for r, sources, targets in rules:
        rid = r['id']
        missing = sorted(sources - known)
        unaccepted = requires_acceptance(r) and rid not in accepted
        if missing or unaccepted:
            blocked.append({'relation_id': rid, 'missing': missing, 'requires_acceptance': unaccepted})
        else:
            for t in sorted(targets):
                alternatives[t].append(rid)
    return {'seeds': sorted(set(seeds)), 'reachable': sorted(known), 'derived': sorted(known - set(seeds)),
            'trace': trace, 'alternatives': dict(alternatives), 'blocked': blocked,
            'note': 'Достижимость в записанной модели, не доказательство истинности. Условия приняты пользователем; предложенные связи не проверены математически.'}


def cycle_checks(nodes, relations):
    """Potential circular dependencies, not necessarily invalid proofs."""
    graph = nx.DiGraph()
    for r, sources, targets in rules_for(nodes, relations):
        # Equivalences alone are expected cycles. Include other rules to detect mixed cycles.
        key = ('r', r['id'])
        graph.add_edges_from((('n', s), key) for s in sources)
        graph.add_edges_from((key, ('n', t)) for t in targets)
    types = {r['id']: r.get('relation_type', 'derivation') for r in relations if r.get('id')}
    result = []
    for component in nx.strongly_connected_components(graph):
        if len(component) < 2:
            continue
        rids = sorted(id for kind, id in component if kind == 'r')
        if all(types[rid] == 'equivalence' for rid in rids):
            continue
        result.append({'code': 'potential_circular_derivation', 'level': 'warning',
                       'relation_id': rids[0], 'relation_ids': rids,
                       'message': 'Циклическая зависимость с выводами: проверьте наличие независимого обоснования.'})
    return result
