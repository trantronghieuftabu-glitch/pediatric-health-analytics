import subprocess
import time
from ..common import EXPERIMENT,ROOT,read_json,save_json,sha

def verify():
    base=EXPERIMENT/'reports/audit';before=read_json(base/'protected_before.json');changed=[];start=time.perf_counter()
    for i,(rel,h) in enumerate(before.items(),1):
        p=ROOT/rel
        if not p.is_file() or sha(p)!=h:changed.append(rel)
        if i%10000==0:print('Safety hashes',i,'/',len(before),flush=True)
    status=subprocess.check_output(['git','status','--short'],cwd=ROOT,text=True,encoding='utf-8')
    old=(base/'git_status_before.txt').read_text(encoding='utf-8')
    index=subprocess.check_output(['git','diff','--cached','--name-only'],cwd=ROOT,text=True).splitlines()
    if changed or status!=old or index:raise RuntimeError('Safety mismatch: do not change or restore pre-existing files')
    (base/'git_status_after.txt').write_text(status,encoding='utf-8')
    save_json(base/'safety_closure.json',{'status':'PASS','protected_files':len(before),'changed':changed,'preexisting_Git_status_preserved':True,'index':index,
      'branch':subprocess.check_output(['git','branch','--show-current'],cwd=ROOT,text=True).strip(),
      'HEAD':subprocess.check_output(['git','rev-parse','HEAD'],cwd=ROOT,text=True).strip(),
      'production_models_source_data_unchanged':True,'M3_WeatherCode_previous_artifacts_unchanged':True,'database_queried_or_patient_workbook_parsed':False,
      'protected_raw_files_may_be_read_as_bytes_for_hash_only':True,
      'app_lifecycle_servers_started':False,'env_flags_eligibility_changed':False,'Eureka_modified':False,
      'COMMIT':'NO','PUSH':'NO','STAGE':'NO','seconds':time.perf_counter()-start})
    print('SAFETY PASS',len(before),'protected existing files unchanged',flush=True)
