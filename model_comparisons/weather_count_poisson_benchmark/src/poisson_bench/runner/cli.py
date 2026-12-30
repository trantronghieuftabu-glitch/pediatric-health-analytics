import argparse
from ..common import config,offline

def main():
    p=argparse.ArgumentParser(description='Isolated M2 Poisson benchmark; never production')
    p.add_argument('step',choices=['prepare','smoke','stability','full','resume-final','evaluate','report','safety'])
    p.add_argument('--run',help='NEW run ID for training; existing ID for evaluation/analysis')
    o=p.parse_args();offline()
    if o.step=='prepare':
        from ..dataset.shared import prepare
        prepare()
    elif o.step in ['smoke','full']:
        from .pipeline import train
        train(o.run or config()['default_'+('smoke' if o.step=='smoke' else 'full')+'_run'],o.step=='smoke')
    elif o.step=='resume-final':
        from .recovery import resume_final
        resume_final(o.run or config()['default_full_run'])
    elif o.step=='stability':
        from .pipeline import stability
        stability(o.run or config()['default_smoke_run'])
    elif o.step=='evaluate':
        from .pipeline import evaluate_test
        evaluate_test(o.run or config()['default_full_run'])
    elif o.step=='report':
        from .report import build_report
        build_report(o.run or config()['default_full_run'])
    elif o.step=='safety':
        from .safety import verify
        verify()
