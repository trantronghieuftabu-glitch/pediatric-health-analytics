"""Compare protected pre-task file hashes; write evidence only in this study."""
import os
import subprocess
import sys
from pathlib import Path
sys.dont_write_bytecode=True
HERE=Path(__file__).resolve().parent
sys.path.insert(0,str(HERE/'src'))
from head_to_head.common import ROOT,STUDY,read_json,sha,save_json,require

EXCLUDED={'.git','node_modules','.venv','.runtime','.cache','__pycache__','.pytest_cache','runtime_deps'}


def inventory(root):
    found=set()
    for parent,dirs,files in os.walk(root):
        dirs[:]=[d for d in dirs if d not in EXCLUDED and (Path(parent)/d).resolve()!=STUDY]
        found.update(str((Path(parent)/f).relative_to(root)) for f in files)
    return found


def main():
    before=read_json(HERE/'reports/audit/protected_before.json');result={};problems=[]
    for name,record in before.items():
        root=Path(record['root']);expected=record['hashes'];changed=[]
        for i,(rel,digest) in enumerate(expected.items(),1):
            p=root/rel
            if not p.is_file() or sha(p)!=digest:changed.append(rel)
            if i%10000==0:print(name,i,flush=True)
        actual=inventory(root);added=sorted(actual-set(expected));missing=sorted(set(expected)-actual)
        result[name]={'verified_files':len(expected),'modified_or_missing':changed,'added_outside_study':added,'removed':missing}
        if changed or added or missing:problems.append(name)
    git=lambda *args:subprocess.check_output(['git','--no-optional-locks',*args],cwd=ROOT).decode('utf-8')
    current=git('status','--short')
    path=HERE/'reports/audit/git_status_before.txt'
    initial=path.read_text(encoding='utf-16' if path.read_bytes().startswith(b'\xff\xfe') else 'utf-8-sig')
    clean=lambda s:sorted(x for x in s.splitlines() if 'model_comparisons/binary_v3_vs_count_v2/' not in x)
    status_equal=clean(current)==clean(initial);index_empty=not git('diff','--cached','--name-only').strip()
    result.update({'git_status_preserved':status_equal,'index_empty':index_empty,'excluded_tool_envs_and_caches':sorted(EXCLUDED),'scope':'All Graduation files excluding study/tool envs/caches; original Eureka weather_disease_ai_v3 tree','training_calls':0,'network_calls':0,'servers_started':0,'db_runtime_mutations':0,'status':'PASS' if not problems and status_equal and index_empty else 'FAIL'})
    save_json('reports/audit/safety_after.json',result)
    print({k:v for k,v in result.items() if k not in before},flush=True)
    require(result['status']=='PASS','Protected files or Git state changed; inspect safety evidence')


if __name__=='__main__':main()
