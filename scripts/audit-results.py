import json, statistics
from pathlib import Path
from datetime import datetime
TASKS = ['nesquena__hermes-webui-330_interface', 'pyinfra-dev__pyinfra-1679_interface', 'copier-org__copier-2646', 'olofk__fusesoc-776_interface', 'sigma67__ytmusicapi-909_interface']
for config in ('A','B','Best'):
    rows=[]
    assert {p.name for p in (Path('runs')/config).iterdir() if p.is_dir()} == set(TASKS)
    for task in TASKS:
        base=Path('runs')/config/task
        reward=float((base/'verifier/reward.txt').read_text())
        result=json.loads((base/'result.json').read_text())
        events=[json.loads(x) for x in (Path('traces')/config/(task+'.jsonl')).read_text().splitlines() if x.strip()]
        usage=[e for e in events if e.get('type')=='usage']
        receipts=[e for e in events if e.get('type')=='receipt']
        assert usage, (config,task,'missing usage')
        cost=sum(e['usage']['cost']['total'] for e in usage)
        read=sum(e['usage']['cacheRead'] for e in usage)
        total=sum(sum(e['usage'][k] for k in ('input','cacheRead','cacheWrite')) for e in usage)
        seconds=(datetime.fromisoformat(result['finished_at'].replace('Z','+00:00'))-datetime.fromisoformat(result['started_at'].replace('Z','+00:00'))).total_seconds()
        rows.append((reward,cost,read,total,[e['latencyMs'] for e in usage],receipts[-1]['switches'] if receipts else None,seconds))
    passed=sum(r[0]==1 for r in rows); cost=sum(r[1] for r in rows); den=sum(r[3] for r in rows)
    print(json.dumps(dict(config=config,recorded=len(rows),passed=passed,cost=cost,cost_per_pass=cost/passed if passed else None,cache_hit=sum(r[2] for r in rows)/den if den else None,median_ms=statistics.median([x for r in rows for x in r[4]]),switches=sum(r[5] for r in rows) if all(r[5] is not None for r in rows) else None,trial_seconds=sum(r[6] for r in rows))))
