"""The agent's pieces that need no root: the job's argv (caps, rlimits, cores, umask) and the folder walks."""

import os

import agent


def test_a_job_runs_as_its_user_with_no_privileges_and_its_limits():
    argv = agent.limits(1) + agent.as_job(20001, ["/opt/tools/venv/bin/python", "x.py"])
    assert argv[0] == "/usr/bin/prlimit" and f"--nproc={agent.NPROC}" in argv and "--core=0" in argv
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


def test_remove_takes_back_closed_folders(tmp_path):
    d = tmp_path / "job"
    (d / "a" / "b").mkdir(parents=True)
    (d / "a" / "b" / "f").write_text("x")
    (d / "l").symlink_to("/etc")
    os.chmod(d / "a" / "b", 0)
    os.chmod(d / "a", 0)
    agent.remove(d)
    assert not d.exists() and os.path.exists("/etc")
