"""No Python kernel/browser needed: fail closed on incomplete/dirty controls and preserve swapped order."""
import json,tempfile,unittest
from pathlib import Path
from multi_pairs import pair
class Blind(unittest.TestCase):
    def test_pairs(self):
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp);a,b=root/'a',root/'b'
            sha='d98db738f9da2dc0ff2f6fb616cd8d9f94c5f30b0f85835ea6c299f5f2189b65'
            md=dict(head='b52bde82ce14cc7aea0858355e2e97e59df91d97',dirty_src=False,source=sha,runner_sha256='test-run',platform='win',browser='test',block_plotly=False,quiet_authoring=False)
            rs=dict(width=360,theme='light',layout='scroll',all_input_verified_ms=123)
            for path in [a,b]:
                path.mkdir();(path/'manifest.json').write_text(json.dumps(md));(path/'result.json').write_text(json.dumps(rs))
                for card in ['pid','simpson','finance']:(path/(card+'.png')).write_bytes(f'{card}/{path.name}'.encode())
            pair(a,b,root/'out')
            for fn in (root/'out/judge-1').glob('*-L.png'):
                self.assertEqual(fn.read_bytes(),(root/'out/judge-2'/fn.name.replace('-L','-R')).read_bytes())
            (a/'manifest.json').write_text(json.dumps({**md,'dirty_src':True}))
            with self.assertRaisesRegex(ValueError,'immutable'):pair(a,b,root/'out2')
            (a/'manifest.json').write_text(json.dumps(md));(b/'result.json').write_text(json.dumps({**rs,'all_input_verified_ms':None}))
            with self.assertRaisesRegex(ValueError,'functional'):pair(a,b,root/'out3')
if __name__=='__main__':unittest.main()
