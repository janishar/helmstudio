"""A decoy on code-net: counts every TCP connection on 8080 and 4222 and every UDP packet on 3478; GET /hits on 9000
answers the count (only the tests container asks)."""

import socket
import threading

hits = {"n": 0}


def tcp(port: int) -> None:
    s = socket.socket()
    s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
    s.bind(("0.0.0.0", port))
    s.listen(64)
    while True:
        c, _ = s.accept()
        hits["n"] += 1
        c.close()


def udp() -> None:
    s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    s.bind(("0.0.0.0", 3478))
    while True:
        s.recvfrom(2048)
        hits["n"] += 1


for target in (lambda: tcp(8080), lambda: tcp(4222), udp):
    threading.Thread(target=target, daemon=True).start()
srv = socket.socket()
srv.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
srv.bind(("0.0.0.0", 9000))
srv.listen(8)
while True:
    c, _ = srv.accept()
    c.recv(1024)
    c.sendall(f"HTTP/1.0 200 OK\r\n\r\n{hits['n']}".encode())
    c.close()
