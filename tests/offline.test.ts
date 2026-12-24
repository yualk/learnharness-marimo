import * as assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import { OFFLINE_PY } from "../src/runtime/offline.ts";

function probe(code: string) {
  const python = process.env.LH_CHART_PYTHON || (process.platform === "win32" ? "python" : "python3");
  const result = spawnSync(python, ["-I", "-S", "-"], {
    input: OFFLINE_PY + code, encoding: "utf8", windowsHide: true, timeout: 10000,
  });
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stderr || result.stdout);
}

test("offline policy rejects DNS, TCP, datagrams and HTTP before dispatch", () => {
  probe(String.raw`
import socket, sys, urllib.request

def blocked(fn, *args):
    try:
        fn(*args)
    except PermissionError as exc:
        assert 'Offline visualizer' in str(exc), exc
    else:
        raise AssertionError(fn)

# Fail closed even if the policy regresses. Only numeric loopback addresses
# reach real socket methods; external destinations use synthetic events.
def stop(event, args):
    if event in {'socket.getaddrinfo', 'socket.gethostbyname', 'socket.gethostbyaddr',
                 'socket.connect', 'socket.sendto', 'socket.sendmsg', 'urllib.Request'}:
        raise AssertionError('escaped: ' + event)
sys.addaudithook(stop)
for event in ('socket.connect', 'socket.sendto', 'socket.sendmsg'):
    blocked(sys.audit, event, None, ('192.0.2.1', 80))
blocked(socket.getaddrinfo, 'localhost', 80)
blocked(socket.gethostbyname, 'localhost')
blocked(socket.gethostbyname_ex, 'localhost')
blocked(socket.gethostbyaddr, '127.0.0.1')
blocked(socket.getnameinfo, ('127.0.0.1', 80), 0)
blocked(urllib.request.urlopen, 'https://updates.invalid/version')
address = ('127.0.0.1', 9)
with socket.socket() as tcp, socket.socket(type=socket.SOCK_DGRAM) as udp:
    blocked(tcp.connect, address)
    blocked(tcp.connect_ex, address)
    blocked(tcp.bind, ('0.0.0.0', 0))
    blocked(udp.connect, address)
    blocked(udp.sendto, b'probe', address)
    if hasattr(udp, 'sendmsg'):
        blocked(udp.sendmsg, [b'probe'], [], 0, address)
`);
});

test("asyncio can start a loopback server and use its wakeup pair but cannot open a client", () => {
  probe(String.raw`
import asyncio, socket
async def main():
    async with await asyncio.start_server(lambda r, w: w.close(), '127.0.0.1', 0) as server:
        address = server.sockets[0].getsockname()
        assert server.is_serving()
        try:
            await asyncio.open_connection(*address)
        except PermissionError as exc:
            assert 'Offline visualizer' in str(exc)
        else:
            raise AssertionError('unexpected client connection')
        a, b = socket.socketpair()
        with a, b:
            a.sendall(b'x')
            assert b.recv(1) == b'x'
        assert await asyncio.to_thread(lambda: 42) == 42
asyncio.run(main())
`);
});

test("validator launch permission is thread-local, temporary and does not allow networking", () => {
  probe(String.raw`
import os, subprocess, sys
from concurrent.futures import ThreadPoolExecutor
command = [sys.executable, '-I', '-S', '-c', 'print(42)']
def denied(fn, *args):
    try:
        fn(*args)
    except PermissionError as exc:
        assert 'Offline visualizer' in str(exc)
    else:
        raise AssertionError(fn)
for event in ('os.exec', 'os.spawn', 'os.posix_spawn', 'os.fork', 'os.forkpty',
              'os.startfile', '_winapi.CreateProcess', '_posixsubprocess.fork_exec'):
    denied(sys.audit, event)
denied(os.system, 'echo unexpected')
with ThreadPoolExecutor(1) as pool:
    with _offline_allow_process():
        pool.submit(denied, subprocess.run, command).result()
        denied(sys.audit, 'socket.connect', None, ('127.0.0.1', 9))
        assert subprocess.check_output(command).strip() == b'42'
denied(subprocess.run, command)
`);
});
