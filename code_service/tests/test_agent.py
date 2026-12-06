"""The agent's pieces that need no root: the job's argv (caps, rlimits, cores, umask, OOM order), a kill that leaves
processes, and the folder walks (Linux: they go by handle through /proc)."""

import os
import sys

import agent
import pytest

linux = pytest.mark.skipif(sys.platform != "linux", reason="O_PATH and /proc/self/fd: Linux only")


def test_a_job_runs_as_its_user_with_no_privileges_and_its_limits():
    argv = agent.limits(1) + agent.as_job(20001, ["/opt/tools/venv/bin/python", "x.py"])
    assert argv[:4] == ["/usr/bin/choom", "-n", "1000", "--"]  # the OOM killer takes a job before the agent
    assert "/usr/bin/prlimit" in argv and f"--nproc={agent.NPROC}" in argv and "--core=0" in argv
    assert f"--cpu={agent.CPU_S}:{agent.CPU_S + 5}" in argv and f"--fsize={agent.FILE_MB << 20}" in argv
    i = argv.index("/usr/bin/setpriv")
    assert argv[i + 1 : i + 6] == [
        "--reuid=20001",
        "--regid=20001",
        "--clear-groups",
        "--inh-caps=-all",
        "--no-new-privs",
    ]
    assert argv[-3:] == ['umask 007 && exec "$0" "$@"', "/opt/tools/venv/bin/python", "x.py"]
    assert argv[argv.index("-c") + 1].count(",") == agent.CORES - 1  # its cores


def test_a_kill_that_leaves_processes_raises_and_its_slot_is_skipped(monkeypatch, tmp_path):
    left = {agent.JOB_UID}  # job0's processes never die
    monkeypatch.setattr(agent, "procs", lambda uid: ["p"] if uid in left else [])
    monkeypatch.setattr(agent.os, "spawnv", lambda *a: 0)
    monkeypatch.setattr(agent.time, "sleep", lambda s: None)
    with pytest.raises(RuntimeError, match="processes left"):
        agent.kill_user(agent.JOB_UID)
    monkeypatch.setattr(agent, "WORK", tmp_path)
    monkeypatch.setattr(agent.os, "chown", lambda *a, **k: None)
    monkeypatch.setattr(agent, "jobs", {})
    got = agent._open({"run_id": "11111111-1111-1111-1111-111111111111"})
    assert got["slot"] == 1 and not (tmp_path / "slot0").exists()  # slot 0 never reused, nothing touched there
    left.add(agent.JOB_UID + 1)  # now job1's stay too: a drop raises and leaves the folder for the slot's next open
    with pytest.raises(RuntimeError, match="processes left"):
        agent._drop({"run_id": "11111111-1111-1111-1111-111111111111"})
    assert (tmp_path / "slot1" / "11111111-1111-1111-1111-111111111111").is_dir()


@linux
def test_remove_takes_back_closed_folders_at_any_depth(tmp_path):
    d = tmp_path / "job"
    (d / "a" / "b").mkdir(parents=True)
    (d / "a" / "b" / "f").write_text("x")
    (d / "l").symlink_to("/etc")
    deep = d
    for _ in range(300):  # past MAX_DEPTH and Python's recursion: two handles at a time
        deep = deep / "n"
    deep.mkdir(parents=True)
    os.chmod(d / "a" / "b", 0)
    os.chmod(d / "a", 0)
    agent.remove(d)
    assert not d.exists() and os.path.exists("/etc")
