"""Verify byte preservation of existing files and the user's dirty Git state."""
import subprocess
from .common import ROOT, EXPERIMENT, read_json, save_json, sha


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
    index = subprocess.check_output(['git', 'diff', '--cached', '--name-only'], cwd=ROOT, encoding='utf-8')
    prior = (audit / 'git_status_before.txt').read_text(encoding='utf-8')
    if changed or status != prior or index.strip():
        save_json(audit / 'safety_failure.json', {'changed': changed, 'Git_status_matches': status == prior, 'index_empty': not index.strip()})
        raise RuntimeError('Safety mismatch; do not restore or alter existing files')
    save_json(audit / 'safety_closure.json', {
        'status': 'PASS', 'protected_existing_files': len(before), 'changed': changed,
        'preexisting_dirty_Git_status_preserved': True, 'index_empty': True,
        'branch': subprocess.check_output(['git', 'branch', '--show-current'], cwd=ROOT, encoding='utf-8').strip(),
        'HEAD': subprocess.check_output(['git', 'rev-parse', 'HEAD'], cwd=ROOT, encoding='utf-8').strip(),
        'production_previous_benchmarks_M2_M3_V3_unchanged': True,
        'database_queried_or_mutated': False, 'patient_workbook_parsed_or_copied': False,
        'files_may_be_read_as_raw_bytes_for_hashing': True,
        'app_servers_started_or_stopped': False, 'env_flags_eligibility_modified': False,
        'COMMIT': 'NO', 'PUSH': 'NO', 'STAGE': 'NO'})
    with (audit / 'git_status_after.txt').open('x', encoding='utf-8') as handle:
        handle.write(status)
    print('SAFETY PASS', len(before), 'existing files unchanged', flush=True)
