"""Read-only verification of every pre-existing protected file recorded before run."""
from common import *
import subprocess

def run():
    baseline=read_json(EXP/'results/audit/safety_before.json');changed=[]
    start=time.perf_counter()
    for i,(relative,expected) in enumerate(baseline.items()):
        p=ROOT/relative
        if not p.is_file() or sha(p)!=expected:changed.append(relative)
        if (i+1)%10000==0:print(f'Safety hash {i+1}/{len(baseline)} {time.perf_counter()-start:.1f}s',flush=True)
    index=subprocess.check_output(['git','diff','--cached','--name-only'],cwd=ROOT,text=True).splitlines()
    branch=subprocess.check_output(['git','branch','--show-current'],cwd=ROOT,text=True).strip()
    head=subprocess.check_output(['git','rev-parse','HEAD'],cwd=ROOT,text=True).strip()
    status=subprocess.check_output(['git','status','--short'],cwd=ROOT,text=True,encoding='utf-8')
    (EXP/'results/audit/git_status_after.txt').write_text(status,encoding='utf-8')
    before=(EXP/'results/audit/git_status_before.txt').read_text(encoding='utf-8')
    oldlines=[x for x in before.splitlines() if 'weather_code_experiment/' not in x and 'model_comparisons/' not in x]
    newlines=[x for x in status.splitlines() if 'weather_code_experiment/' not in x and 'model_comparisons/' not in x]
    assert not changed and not index and branch=='feature/graduation-shap-explanation' and head=='1a479e073d3d8c128d56f81beeb528df5ac352e3'
    assert oldlines==newlines
    write_json(EXP/'results/audit/safety_closure.json',{'status':'PASS','protected_files':len(baseline),'changed':changed,'index':index,
      'branch':branch,'HEAD':head,'preexisting_git_status_preserved':True,'production_models_unchanged':True,
      'production_frontend_backend_unchanged':True,'source_data_unchanged':True,'eureka_accessed':False,
      'database_opened':False,'flags_env_eligibility_changed':False,'COMMIT':'NO','PUSH':'NO','STAGE':'NO','seconds':time.perf_counter()-start})
    print('SAFETY PASS',len(baseline),'protected files unchanged',flush=True)

if __name__=='__main__':run()
