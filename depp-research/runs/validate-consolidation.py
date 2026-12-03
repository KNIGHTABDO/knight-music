"""Validate research artifact structure; this does not test application behavior."""
from pathlib import Path
from collections import Counter
import json, re
root=Path(__file__).resolve().parents[2]; base=root/'depp-research'
d=json.loads((base/'traceability-ledger.json').read_text()); es=d['findings']; wp={x['id']:x for x in d['work_packages']}; errors=[]
assert len(es)==245 and len({e['key'] for e in es})==245
for e in es:
 if not e['work_packages'] or not set(e['work_packages'])<=set(wp):errors.append((e['key'],'WP'))
 for r in e['review_refs']:
  path=root/r['path'];lines=path.read_text().splitlines() if path.exists() else []
  if not 1<=r['line']<=len(lines) or e['id'] not in lines[r['line']-1]:errors.append((e['key'],'reference',r))
 if not e.get('gate'):errors.append((e['key'],'gate'))
 if e.get('priority') in (None,'unspecified') or not e.get('owner_role') or not e.get('implementation_targets'):errors.append((e['key'],'missing priority/owner/target'))
 for t in e.get('implementation_targets',[]):
  if 'path' in t and not (root/t['path']).exists():errors.append((e['key'],'missing source target',t['path']))
for slug in ['finding-disposition','gemini-server-review-corrections','gemini-product-review-corrections','haiku-bridge-and-deep-review','duet-web-review-disposition','haiku-delivery-review-corrections','final-depth-lead-review']:
 ids=set()
 for line in (base/f'{slug}.md').read_text().splitlines():
  m=re.match(r'^\|\s*((?:[A-Z][A-Z0-9]*-)+\d+)(?=\s|\|)',line)
  if m:ids.add(m[1])
 missing=ids-{e['id'] for e in es if e['namespace']==slug}
 if missing:errors.append((slug,'missing review rows',sorted(missing)))
plan_path=root/d['metadata'].get('plan','depp-research/implementation-plan.draft.md')
plan=plan_path.read_text()
ids=re.findall(r'^### (WP-\d+)',plan,re.M)
assert ids==[f'WP-{i:02}' for i in range(1,22)]
for ident,sec in zip(ids,re.split(r'^### WP-\d+[^\n]*\n',plan,flags=re.M)[1:]):
 m=re.search(r'^\*\*Acceptance:\*\* (.+)$',sec,re.M)
 if not m or wp[ident]['acceptance']!=m[1]:errors.append((ident,'stale acceptance'))
 for marker in ['**Scope:**','**Build:**','**Dependencies:**','**Implementation slices:**','**Migration / rollout / rollback:**']:
  if marker not in sec:errors.append((ident,'missing final specification',marker))
# Explicit canonical targets are namespaced; detect dangling targets and cycles.
keymap={e['key']:e for e in es}; graph={}
for e in es:
 graph[e['key']]=[]
 for target in e['canonical_ids']:
  if target in keymap:graph[e['key']].append(target)
  else:
   candidates=[x['key'] for x in es if x['id']==target]
   if len(candidates)==1:graph[e['key']].append(candidates[0])
   elif not candidates:errors.append((e['key'],'missing canonical',target))
visited=set();active=set()
def visit(key):
 if key in active:errors.append((key,'canonical cycle'));return
 if key in visited:return
 active.add(key)
 for nxt in graph[key]:visit(nxt)
 active.remove(key);visited.add(key)
for key in graph:visit(key)
missing=[];checked=0
for file in base.glob('*.md'):
 for _,target in re.findall(r'\[([^\]]+)\]\(([^)]+)\)',file.read_text()):
  if '://' in target or target.startswith(('#','/')):continue
  target=target.split('#')[0].split(':')[0]
  if target:
   checked+=1
   if not (file.parent/target).exists():missing.append((file.name,target))
if missing:errors.append(('missing artifact links',missing))
# Verify final review and its concrete incorporation, not an obsolete availability probe.
review=(base/'astra-review.md').read_text()
for n in range(1,10):
 ident=f'MC-{n:02}'
 if ident not in review or ident not in plan:errors.append((ident,'review/incorporation absent'))
provenance=json.loads((base/'runs/astra-review-provenance.json').read_text())
if provenance.get('status')!='completed' or provenance.get('review_rounds')!=1:errors.append(('senior review not completed once'))
receipt={'plan':str(plan_path.relative_to(root)),'senior_review_rounds':provenance.get('review_rounds'),'entry_count':len(es),'work_package_count':len(wp),'unique_keys':True,'review_lines_contain_ids':True,'authoritative_table_coverage':True,'current_acceptance_snapshots':True,'canonical_graph_checked':True,'relative_artifact_links_checked':checked,'missing_relative_artifact_links':missing,'errors':errors,'scope':'Documentation structure only, not implementation correctness or iOS/device validation'}
(base/'runs/consolidation-validation.json').write_text(json.dumps(receipt,indent=2)+'\n')
print(json.dumps(receipt,indent=2))
assert not errors
