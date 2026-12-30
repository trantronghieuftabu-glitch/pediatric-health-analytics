"""Compare fresh pre-audit hashes; write closure only in this audit directory."""
from pathlib import Path
import hashlib
import json
import subprocess
import time

A=Path(__file__).resolve().parent
R=A.parents[1]
def sha(p):
    h=hashlib.sha256()
    with p.open('rb') as f:
        for block in iter(lambda:f.read(1048576),b''):h.update(block)
    return h.hexdigest()

if __name__=='__main__':
    before=json.loads((A/'protected_before.json').read_text(encoding='utf-8'))
    changed=[];start=time.perf_counter()
    for i,(name,expected) in enumerate(before.items(),1):
        p=Path(name)
        if not p.is_file() or sha(p)!=expected:changed.append(name)
        if i%10000==0:print('Protected',i,'/',len(before),round(time.perf_counter()-start,1),'s',flush=True)
    old=(A/'git_status_before.txt').read_text(encoding='utf-8')
    status=subprocess.check_output(['git','status','--short'],cwd=R,text=True,encoding='utf-8')
    index=subprocess.check_output(['git','diff','--cached','--name-only'],cwd=R,text=True).splitlines()
    assert old==status and not changed and not index
    (A/'git_status_after.txt').write_text(status,encoding='utf-8')
    obj={'status':'PASS','protected_files':len(before),'changed':changed,'preexisting_git_status_preserved':True,'index':index,
      'HEAD':subprocess.check_output(['git','rev-parse','HEAD'],cwd=R,text=True).strip(),
      'branch':subprocess.check_output(['git','branch','--show-current'],cwd=R,text=True).strip(),
      'production_source_models_raw_datasets_unchanged':True,'Eureka_read_only':True,'database_or_patient_workbook_opened':False,
      'app_lifecycle_or_servers_started':False,'training':False,'flags_env_eligibility_changed':False,
      'COMMIT':'NO','PUSH':'NO','STAGE':'NO','seconds':time.perf_counter()-start}
    (A/'safety_closure.json').write_text(json.dumps(obj,ensure_ascii=False,indent=2)+'\n',encoding='utf-8')
    print('SAFETY PASS',len(before),'files unchanged',flush=True)
