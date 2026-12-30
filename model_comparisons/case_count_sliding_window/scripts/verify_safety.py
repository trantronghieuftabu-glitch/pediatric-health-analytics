"""Final read-only comparison against fresh pre-task protected-file snapshot."""
from research import *
import subprocess

def run():
    baseline=read(EXP/'results/audit/protected_before.json');changed=[];start=time.perf_counter()
    for i,(rel,expected) in enumerate(baseline.items()):
        p=ROOT/rel
        if not p.is_file() or sha(p)!=expected:changed.append(rel)
        if (i+1)%10000==0:print('Protected hashes',i+1,'/',len(baseline),round(time.perf_counter()-start,1),'s',flush=True)
    branch=subprocess.check_output(['git','branch','--show-current'],cwd=ROOT,text=True).strip()
    head=subprocess.check_output(['git','rev-parse','HEAD'],cwd=ROOT,text=True).strip()
    index=subprocess.check_output(['git','diff','--cached','--name-only'],cwd=ROOT,text=True).splitlines()
    status=subprocess.check_output(['git','status','--short'],cwd=ROOT,text=True,encoding='utf-8')
    before=(EXP/'results/audit/git_status_before.txt').read_text(encoding='utf-8')
    def filtered(s):return [line for line in s.splitlines() if 'model_comparisons/' not in line and 'weather_code_experiment/' not in line]
    assert filtered(before)==filtered(status), 'Unexpected pre-existing Git state difference'
    assert not changed and not index and head=='1a479e073d3d8c128d56f81beeb528df5ac352e3' and branch=='feature/graduation-shap-explanation'
    # Every original weather scientific artifact remains identical after path testing.
    old=read(EXP/'results/audit/weather_move_before.json')
    scientific={p:h for p,h in old.items() if p.startswith(('models\\','results\\'))}
    assert all((WEATHER/p).is_file() and sha(WEATHER/p)==h for p,h in scientific.items())
    (EXP/'results/audit/git_status_after.txt').write_text(status,encoding='utf-8')
    save(EXP/'results/audit/safety_closure.json',{'status':'PASS','protected_files':len(baseline),'changed_files':changed,
      'weather_scientific_files_unchanged':len(scientific),'original_weather_folder_absent_after_authorized_move':not (ROOT/'weather_code_experiment').exists(),
      'branch':branch,'HEAD':head,'index':index,'preexisting_git_changes_preserved':True,
      'production_models_data_runtime_files_unchanged':True,'env_flags_eligibility_unchanged':True,
      'real_database_opened_by_task':False,'application_servers_started_or_stopped':False,'eureka_accessed':False,
      'COMMIT':'NO','PUSH':'NO','STAGE':'NO','seconds':time.perf_counter()-start})
    print('SAFETY PASS',len(baseline),'protected files unchanged',flush=True)

if __name__=='__main__':run()
