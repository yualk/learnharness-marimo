"""Blind, paired screenshot evidence. Diagnostic, not an automatic vote or a release gate."""
import argparse,json,secrets,shutil
from pathlib import Path

def pair(a,b,out):
    if out.exists():raise ValueError("refuse to overwrite a previous blind pack")
    ma,mb=(json.loads((p/'manifest.json').read_text()) for p in (a,b))
    ra,rb=(json.loads((p/'result.json').read_text()) for p in (a,b))
    if ma['head']!='b52bde82ce14cc7aea0858355e2e97e59df91d97' or ma['dirty_src'] or ma['source']!='d98db738f9da2dc0ff2f6fb616cd8d9f94c5f30b0f85835ea6c299f5f2189b65':raise ValueError('not immutable b52bde8')
    if any(ma[k]!=mb[k] for k in ['runner_sha256','platform','browser','block_plotly']):raise ValueError('nonmatching experiment')
    if any(ra[k]!=rb[k] for k in ['width','theme','layout']):raise ValueError('nonmatching stratum')
    if ma['block_plotly'] or not ra.get('all_input_verified_ms') or not rb.get('all_input_verified_ms'):raise ValueError('functional gate not satisfied')
    out.mkdir(parents=True);key={};(out/'judge-1').mkdir();(out/'judge-2').mkdir()
    for card in ('pid','simpson','finance'):
        uid=secrets.token_hex(5);flip=secrets.randbits(1);key[uid]={'card':card,'judge_1_left':'candidate' if flip else 'incumbent'}
        for n,swap in [(1,flip),(2,1-flip)]:
            for side,src in zip(('L','R'),(b,a) if swap else (a,b)):
                shutil.copyfile(src/(card+'.png'),out/f'judge-{n}'/f'{uid}-{side}.png')
    (out/'coordinator-only.json').write_text(json.dumps({'key':key,'scope':'Diagnostic only. Known unresolved visual guards; an image pair is NOT a vote. Do not distribute this key to judges.','revised_lesson_source':mb['quiet_authoring']!=ma['quiet_authoring'],'source_hashes':[ma['source'],mb['source']]},indent=2))
if __name__=='__main__':
    p=argparse.ArgumentParser(description=__doc__);p.add_argument('incumbent',type=Path);p.add_argument('candidate',type=Path);p.add_argument('output',type=Path);a=p.parse_args();pair(a.incumbent,a.candidate,a.output)
