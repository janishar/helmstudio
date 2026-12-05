#!/bin/sh
# Plan 59 phase 0: run inside the spike container as a non-root user. $1 = proc | noproc.
# Prints what a script sees inside bubblewrap: uid, caps, seccomp, network, secrets, other folders.
P=""; [ "$1" = proc ] && P="--proc /proc"
exec bwrap --unshare-all --die-with-parent --new-session --clearenv --setenv PATH /usr/local/bin:/usr/bin \
  --ro-bind /usr /usr --symlink usr/lib /lib --symlink usr/bin /bin --ro-bind /etc/ld.so.cache /etc/ld.so.cache \
  --dev /dev --tmpfs /tmp $P --cap-drop ALL /bin/sh -c '
id; grep -E "CapEff|NoNewPrivs|Seccomp:" /proc/self/status 2>&1 | tr "\n" " "; echo
echo "net: $(ls /sys/class/net 2>&1 | tr "\n" " ")"
python3 -c "import socket; s=socket.socket(); s.settimeout(2); s.connect((\"1.1.1.1\",80)); print(\"internet: REACHED\")" 2>&1 | tail -1
python3 -c "import socket; print(socket.gethostbyname(\"nats\"))" 2>&1 | tail -1
ls /run/secrets /home /spike 2>&1 | head -3; echo "pids: $(ls /proc 2>/dev/null | grep -c "^[0-9]")"; echo bwrap-ok'
