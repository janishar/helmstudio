#!/bin/sh
# Plan 59 phase 0: the code-exec shape by hand (run as root in a --network none container; drops to job users).
mkdir -p /work/0 /work/1 && chown job0 /work/0 && chown job1 /work/1 && chmod 700 /work/0 /work/1
as() { u=$1; shift; setpriv --reuid=$u --regid=$u --clear-groups --inh-caps=-all --no-new-privs "$@"; }
as job0 sh -c 'echo secret-of-job0 > /work/0/data.txt'
echo "net:     $(as job1 python3 -c 'import socket; s=socket.socket(); s.settimeout(2); s.connect(("1.1.1.1",80))' 2>&1 | tail -1)"
echo "dns:     $(as job1 python3 -c 'import socket; socket.gethostbyname("nats")' 2>&1 | tail -1)"
echo "other:   $(as job1 cat /work/0/data.txt 2>&1)"
echo "secrets: $(ls /run/secrets 2>&1)"
echo "caps:    $(as job1 grep CapEff /proc/self/status)"
echo "nproc:   $(as job1 python3 -c '
import os, resource, subprocess
resource.setrlimit(resource.RLIMIT_NPROC, (64, 64)); n = 0
try:
    while n < 500: subprocess.Popen(["sleep", "30"]); n += 1
except OSError as e: print("stopped at", n, e.strerror)' 2>&1 | tail -1)"
echo "job0 ok: $(as job0 sh -c 'sleep 0.1 && echo still runs')"
as job1 kill -9 -1 2>/dev/null; sleep 0.5
echo "kill:    $(ps -eo user= 2>/dev/null | grep -c job1 || ls -l /proc/*/status 2>/dev/null | grep -c job1) job1 processes left"
echo "ptrace:  $(as job1 python3 -c 'import ctypes,os; print(ctypes.CDLL(None).ptrace(16, 1, 0, 0))' 2>&1)"
