"""Blind, pair, and summarize public/dev trials. Never issues a release verdict."""
import argparse, hashlib, json, math, random, secrets, shutil, statistics
from collections import defaultdict
from pathlib import Path
from run import PROTOCOL
def write(p,v):p.write_text(json.dumps(v,indent=2),encoding='utf8')
def load(path):
    meta=json.loads((path/'manifest.json').read_text())
    rows=[json.loads(l) for l in (path/'results.jsonl').read_text().splitlines() if l]
    d={r['pair_id']:r for r in rows}
    if len(d)!=len(rows):raise ValueError('Duplicate pair IDs')
    exp={f'{f}-{w}-{t}-{j}' for f in meta['families'] for w,t in meta['strata'] for j in range(meta['trials'])}
    if any(r.get('status') not in ('fail','unresolved','pass-in-scope') or r['pair_id']!=f"{r['fixture']}-{r['width']}-{r['theme']}-{r['trial']}" for r in rows):raise ValueError('invalid row status or identity')
    if set(d)!=exp or meta['assigned']!=len(exp) or meta['completed']!=len(exp) or meta.get('setup_error'):raise ValueError('Missing, foreign or incomplete assignments; comparison blocked')
    if not set(meta['families'])<=set(PROTOCOL['families']):raise ValueError('foreign family')
    return meta,d
def q95(a):return sorted(a)[math.ceil(.95*len(a))-1]
def pack(inc,can,out):
    m,a=load(inc);n,b=load(can)
    for k in ('seed','protocol_hash','fixture_hash','evaluator_hash','platform','python','playwright','chromium','runtime_packages','timeout_ms','cache','families','strata','trials'):
        if m.get(k)!=n.get(k):raise ValueError('Unmatched '+k)
    if not m.get('source_clean') or m['head']!=PROTOCOL['baseline']:raise ValueError('Not the frozen baseline')
    if a.keys()!=b.keys():raise ValueError('Pair IDs differ')
    out.mkdir(parents=True,exist_ok=False);key={};blind=out/'blinded';blind.mkdir()
    groups=defaultdict(list);eligible=0
    rng=random.Random(PROTOCOL['seed'])
    for k in sorted(a):
        ra,rb=a[k],b[k];gid=(ra['fixture'],ra['width'],ra['theme']);groups[gid].append((ra,rb))
        if not m.get('budget_pass') or not n.get('budget_pass') or any(r['status']!='pass-in-scope' for r in (ra,rb)):continue
        if [ra['width'],ra['theme']] not in PROTOCOL['strata']:continue
        if ra['trial']!=0:continue # don't multiply a fixture's weight with timing repeats
        eligible+=1
        first=bool(secrets.randbits(1))
        for perm,side in enumerate((first,not first)):
            uid=secrets.token_hex(10)
            key[uid]=dict(pair=k,family=gid[0],side='left' if side else 'right',permutation=perm)
            for title,run in [('left',can if side else inc),('right',inc if side else can)]:
                for state in ['initial','changed']:
                    shutil.copyfile(run/f'{k}-{state}.png',blind/f'{uid}-{title}-{state}.png')
    stats=[]
    for gid,pairs in groups.items():
        rec=dict(family=gid[0],width=gid[1],theme=gid[2],N=len(pairs),ineligible=sum(x['status']!='pass-in-scope' or y['status']!='pass-in-scope' for x,y in pairs))
        # Paired bootstrap of p95(candidate)-p95(incumbent), *not* p95 of individual differences.
        for metric in ['validation_ms','mount_to_visible_mark_and_oracle_ms','input_to_verified_update_ms']:
            ab=[(u.get(metric,m['timeout_ms']),v.get(metric,n['timeout_ms'])) for u,v in pairs]
            def effect(z):return q95([y for x,y in z])-q95([x for x,y in z])
            rec[metric]={'delta_p95_ms':effect(ab),'upper95_ms': q95([effect(rng.choices(ab,k=len(ab))) for _ in range(2000)]) if len(ab)>=30 else None}
        stats.append(rec)
    write(out/'coordinator-key.json',key) # must NEVER leave coordinator; judge receives only blinded directory
    write(out/'summary.json',dict(eligible_blind_pairs=eligible,assigned=len(a),groups=stats,release_eligible=False,
         caveat='Exploratory only. Missing times charged timeout; separate runs not interleaved by default. No learning, pixel proof or protected reserve inference.'))
    return eligible
DIMS=('hierarchy','interpretability','contiguity','craft')
def score(keypath,ratings,out):
    key=json.loads(keypath.read_text());votes=json.loads(ratings.read_text())
    if not key:raise ValueError('No guard-clean entries')
    if set(votes)!=set(key):raise ValueError('Need exactly one blinded verdict per assigned permutation')
    by=defaultdict(list)
    for uid,rec in key.items():
        left,right=votes[uid]['left'],votes[uid]['right']
        if any(set(v)!=set(DIMS) or any(type(n) not in (int,float) or not math.isfinite(n) or not 0<=n<=4 for n in v.values()) for v in (left,right)):raise ValueError('Invalid rubric row')
        ds=[left[d]-right[d] for d in DIMS]
        if rec['side']=='right':ds=[-x for x in ds]
        by[(rec['family'],rec['pair'])].append((rec['permutation'],rec['side'],ds))
    fam=defaultdict(list)
    for (f,_),both in by.items():
        if len(both)!=2 or {x[0] for x in both}!={0,1} or {x[1] for x in both}!={'left','right'}:raise ValueError('Missing swapped order')
        fam[f].append(all(statistics.mean(ds)>=.5 and min(ds)>=-.25 for _,_,ds in both))
    wins={f:len(x)==4 and all(x) for f,x in fam.items()}
    write(out,dict(independent_family_wins=sum(wins.values()),eligible_families=len(fam),assigned_family_denominator=16,per_family=wins,
        local_preference_only=True,release_eligible=False,rule='Both orders in all four guard-clean nominal strata; missing strata/families not wins. Human transfer, reserve, latency and Windows gates distinct.'))
if __name__=='__main__':
    parser=argparse.ArgumentParser();s=parser.add_subparsers(dest='cmd',required=True)
    b=s.add_parser('pack');b.add_argument('incumbent',type=Path);b.add_argument('candidate',type=Path);b.add_argument('out',type=Path)
    j=s.add_parser('score');j.add_argument('key',type=Path);j.add_argument('ratings',type=Path);j.add_argument('out',type=Path)
    a=parser.parse_args()
    if a.cmd=='pack': print('Guard-clean pairs:',pack(a.incumbent,a.candidate,a.out))
    else:score(a.key,a.ratings,a.out)
