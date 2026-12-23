"""Deterministic meta-evaluator tests. No real preference measurements."""
import json, tempfile, unittest
from pathlib import Path
from compare import pack,score,DIMS
from run import PROTOCOL
class PairingTests(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory();self.addCleanup(self.tmp.cleanup);self.root=Path(self.tmp.name)
        self.a=self.make('a');self.b=self.make('b')
    def make(self,name):
        p=self.root/name;p.mkdir();meta=dict(head=PROTOCOL['baseline'],source_clean=True,budget_pass=True,families=['N01'],strata=PROTOCOL['strata']+[[320,'dark']],trials=1,assigned=5,completed=5,seed=PROTOCOL['seed'],timeout_ms=1000)
        for k in ('protocol_hash','fixture_hash','evaluator_hash','platform','python','playwright','chromium','runtime_packages','cache'):meta[k]='test'
        (p/'manifest.json').write_text(json.dumps(meta));rr=[]
        for w,t in meta['strata']:
            k=f'N01-{w}-{t}-0'
            for s in ('initial','changed'):(p/(k+'-'+s+'.png')).write_bytes(b'not an actual image')
            rr.append(json.dumps(dict(pair_id=k,fixture='N01',width=w,theme=t,trial=0,status='pass-in-scope')))
        (p/'results.jsonl').write_text('\n'.join(rr));return p
    def test_tie_and_missing_budget(self):
        out=self.root/'pack';self.assertEqual(pack(self.a,self.b,out),4) # 320 not counted in blinded N
        key=json.loads((out/'coordinator-key.json').read_text());ratings={u:{s:dict.fromkeys(DIMS,2) for s in ('left','right')} for u in key}
        (out/'r.json').write_text(json.dumps(ratings));score(out/'coordinator-key.json',out/'r.json',out/'v.json')
        self.assertEqual(json.loads((out/'v.json').read_text())['independent_family_wins'],0)
        m=json.loads((self.b/'manifest.json').read_text());m['budget_pass']=False;(self.b/'manifest.json').write_text(json.dumps(m))
        self.assertEqual(pack(self.a,self.b,self.root/'ineligible'),0)
    def test_missing_rows_rejected(self):
        (self.a/'results.jsonl').write_text('');self.assertRaises(ValueError,pack,self.a,self.b,self.root/'pack')
if __name__=='__main__':unittest.main()
