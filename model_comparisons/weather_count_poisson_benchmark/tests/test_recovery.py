"""Recovery must not turn an interruption into a new selection opportunity."""
import pytest
from poisson_bench.runner import recovery


def test_recovery_rejects_any_opened_Test(monkeypatch, artifact_dir):
    prior = artifact_dir / 'artifacts/runs/prior'
    prior.mkdir(parents=True)
    (prior / 'test_evaluation_lock.json').write_text('{}', encoding='utf-8')
    monkeypatch.setattr(recovery, 'EXPERIMENT', artifact_dir)
    with pytest.raises(RuntimeError, match='after Test'):
        recovery.resume_final('unopened_run')


def test_recovery_never_replaces_completed_lock(monkeypatch, artifact_dir):
    monkeypatch.setattr(recovery, 'EXPERIMENT', artifact_dir)
    base = artifact_dir / 'complete'
    base.mkdir()
    lock = base / 'final_lock.json'
    lock.write_text('KEEP', encoding='utf-8')
    monkeypatch.setattr(recovery, 'root_for', lambda _: base)
    with pytest.raises(FileExistsError, match='already complete'):
        recovery.resume_final('complete')
    assert lock.read_text(encoding='utf-8') == 'KEEP'


def test_recovery_rejects_changed_configuration(monkeypatch, artifact_dir):
    monkeypatch.setattr(recovery, 'EXPERIMENT', artifact_dir)
    selection = {'stage': 'SELECTION_LOCKED', 'Test_used_for_selection': False,
                 'recipe_sha256': 'RECIPE', 'config_hashes': {'configs/model.json': 'LOCKED'}}
    monkeypatch.setattr(recovery, 'root_for', lambda _: artifact_dir)
    monkeypatch.setattr(recovery, 'read_json', lambda p: selection if p.name == 'selection_lock.json' else {})
    monkeypatch.setattr(recovery, 'sha', lambda p: 'RECIPE' if p.name == 'recipe_before_training.json' else 'CHANGED')
    with pytest.raises(ValueError, match='Config changed'):
        recovery.resume_final('incomplete')
    assert not (artifact_dir / 'recovery_records').exists()
