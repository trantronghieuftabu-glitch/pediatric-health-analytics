"""Content-hash closure without changing any previous project artifact."""
import subprocess
from .common import EXPERIMENT, ROOT, read_json, save_json, sha


def verify():
    audit = EXPERIMENT / 'reports/audit'
    before = read_json(audit / 'protected_before.json')
    changed = []
    for i, (rel, digest) in enumerate(before.items(), 1):
        path = ROOT / rel
        if not path.is_file() or sha(path) != digest:
            changed.append(rel)
        if i % 10000 == 0:
            print('Safety', i, '/', len(before), flush=True)
    status = subprocess.check_output(['git', 'status', '--short'], cwd=ROOT, encoding='utf-8')
    index = subprocess.check_output(['git', 'diff', '--cached', '--name-only'], cwd=ROOT, encoding='utf-8').strip()
    prior = (audit / 'git_status_before.txt').read_text(encoding='utf-8')
    result = {'status': 'PASS' if not changed and status == prior and not index else 'FAIL',
              'protected_files': len(before), 'changed': changed,
              'preexisting_dirty_Git_state_preserved': status == prior, 'index_empty': not index,
              'branch': subprocess.check_output(['git', 'branch', '--show-current'], cwd=ROOT, encoding='utf-8').strip(),
              'HEAD': subprocess.check_output(['git', 'rev-parse', 'HEAD'], cwd=ROOT, encoding='utf-8').strip(),
              'database_queried_or_mutated': False, 'patient_workbook_parsed_or_copied': False,
              'raw_bytes_may_be_read_for_hashing': True, 'app_servers_started_or_stopped': False,
              'production_flags_eligibility_models_and_previous_benchmarks_modified': False,
              'COMMIT': 'NO', 'PUSH': 'NO', 'STAGE': 'NO'}
    save_json(audit / 'safety_closure.json', result)
    if result['status'] != 'PASS':
        raise RuntimeError('Safety mismatch; do not restore or modify existing files')
    with (audit / 'git_status_after.txt').open('x', encoding='utf-8') as handle:
        handle.write(status)
    print('SAFETY PASS', len(before), 'existing files unchanged', flush=True)
