import uuid
from pathlib import Path

from app.runner import staging
from app.runner.env import build_env


def _staged(tmp_path: Path) -> staging.StagedRun:
    work_dir = tmp_path / ".runs" / "run1"
    run_dir = work_dir / "midscene_run"
    files_dir = work_dir / "files"
    downloads_dir = work_dir / "downloads"
    result_dir = work_dir / "result"
    cases_dir = work_dir / "cases"
    for path in (run_dir, files_dir, downloads_dir, result_dir, cases_dir):
        path.mkdir(parents=True, exist_ok=True)
    return staging.StagedRun(
        run_id=uuid.uuid4(),
        work_dir=work_dir,
        config_path=work_dir / "midscene.config.run.ts",
        cases_dir=cases_dir,
        result_dir=result_dir,
        run_dir=run_dir,
        stdout_path=work_dir / "stdout.log",
        case_count=1,
        runtime="web",
        files_dir=files_dir,
        downloads_dir=downloads_dir,
        files={},
    )


def test_remove_execution_cache_is_scoped_to_project_and_environment(tmp_path):
    project_id = uuid.uuid4()
    other_project = uuid.uuid4()
    env_a = uuid.uuid4()
    env_b = uuid.uuid4()

    dir_a = staging.shared_cache_dir(tmp_path, project_id, environment_id=env_a)
    dir_b = staging.shared_cache_dir(tmp_path, project_id, environment_id=env_b)
    dir_c = staging.shared_cache_dir(
        tmp_path, other_project, environment_id=env_a
    )
    for directory in (dir_a, dir_b, dir_c):
        (directory / "default.cache.yaml").write_text("caches: []", encoding="utf-8")

    staging.remove_execution_cache(tmp_path, project_id, env_a)

    assert not dir_a.exists()
    # 其他环境、其他项目的缓存不受影响
    assert (dir_b / "default.cache.yaml").is_file()
    assert (dir_c / "default.cache.yaml").is_file()
    # 项目目录和缓存根目录本身不能被误删
    assert (tmp_path / "midscene_run" / "cache" / str(project_id)).is_dir()
    assert staging._execution_cache_root(tmp_path).is_dir()

    # 重复清理是幂等的
    staging.remove_execution_cache(tmp_path, project_id, env_a)
    assert (dir_b / "default.cache.yaml").is_file()


def test_remove_execution_cache_supports_base_url_scope(tmp_path):
    project_id = uuid.uuid4()
    by_url = staging.shared_cache_dir(
        tmp_path, project_id, base_url="https://a.example.test"
    )
    (by_url / "default.cache.yaml").write_text("caches: []", encoding="utf-8")

    staging.remove_execution_cache(
        tmp_path, project_id, base_url="https://a.example.test"
    )

    assert not by_url.exists()
    assert staging._execution_cache_root(tmp_path).is_dir()


def test_remove_execution_cache_never_removes_cache_root(tmp_path):
    staging.remove_execution_cache(tmp_path, None, None)
    assert staging._execution_cache_root(tmp_path).exists() is False
    staging._execution_cache_root(tmp_path).mkdir(parents=True)
    staging.remove_execution_cache(tmp_path, None, None)
    assert staging._execution_cache_root(tmp_path).is_dir()


def test_build_env_caches_are_scoped_by_environment_and_base_url(tmp_path):
    project_id = uuid.uuid4()
    environment_id = uuid.uuid4()
    staged = _staged(tmp_path)

    env_a = build_env(
        {},
        staged,
        tmp_path,
        project_id=project_id,
        environment_id=environment_id,
        base_url="https://same.example.test",
    )
    expected = (
        tmp_path
        / "midscene_run"
        / "cache"
        / str(project_id)
        / str(environment_id)
    )
    assert env_a["QA_CACHE_DIR"] == str(expected)
    assert expected.is_dir()

    # 同 base_url 的两个环境仍互不共用缓存
    env_b = build_env(
        {},
        staged,
        tmp_path,
        project_id=project_id,
        environment_id=uuid.uuid4(),
        base_url="https://same.example.test",
    )
    assert env_b["QA_CACHE_DIR"] != env_a["QA_CACHE_DIR"]

    # 没有环境 id 时按 base_url 隔离；不同 URL 不共用
    url_a = build_env(
        {},
        staged,
        tmp_path,
        project_id=project_id,
        base_url="https://a.example.test",
    )
    url_b = build_env(
        {},
        staged,
        tmp_path,
        project_id=project_id,
        base_url="https://b.example.test",
    )
    assert url_a["QA_CACHE_DIR"] != url_b["QA_CACHE_DIR"]
    assert url_a["QA_CACHE_DIR"] != env_a["QA_CACHE_DIR"]
    assert url_b["QA_CACHE_DIR"] != env_b["QA_CACHE_DIR"]

    # 关闭缓存时不注入 QA_CACHE_DIR
    disabled = build_env(
        {},
        staged,
        tmp_path,
        project_id=project_id,
        environment_id=environment_id,
        cache=False,
    )
    assert "QA_CACHE_DIR" not in disabled
