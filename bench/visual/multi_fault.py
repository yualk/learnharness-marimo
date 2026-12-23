"""Align the deliberate blocked-Plot-module lane with the same production entry points as multicard.
This negative control is functional, not a latency comparison. A revealed or permanently inert
iframe can BOTH require Retry; inspect the host banner independently instead of assuming reveal.
"""
import sys
import multicard as multi

orig=multi.trial
def guarded(browser,repo,boot,details,req,sport,layout,width,theme,out,deadline_ms,block_plotly,quiet):
    if not block_plotly:raise ValueError("This control requires --block-plotly")
    rec=orig(browser,repo,boot,details,req,sport,layout,width,theme,out,deadline_ms,True,quiet)
    if rec['negative_diagnostic_pass']:return rec
    # Final capture in the common runner includes visible host text independently of iframe.inert.
    for key in ('pid','finance'):
        row=rec['cards'][key];lines=row.get('shell_status','').splitlines()
        if "Retry" in lines:
            row['retry_visible_from_final_shell']=True
    rec['negative_diagnostic_pass']=bool(rec['blocked_modules'] and all(
        rec['cards'][k].get('retry_visible') or rec['cards'][k].get('retry_visible_from_final_shell') for k in ('pid','finance'))
        and 'changed_oracle_ms' in rec['cards']['simpson'])
    rec['scope_note']='Late fallback from actual visible host shell; not evidence of time-to-banner.'
    return rec
if __name__=='__main__':
    multi.trial=guarded;sys.exit(multi.main())
