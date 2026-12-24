// Only the plugin holds the write end of stdin. An EOF after a parent crash also
// requests cleanup, but is NOT evidence for a future activation to release a claim.
export const OWNER_SHUTDOWN_PY = String.raw`
def serve_owned(server, validator, control):
    import os as _lh_os, sys as _lh_sys, time as _lh_time
    requested = threading.Event()
    def read_command():
        if _lh_os.name == 'nt':
            # A pending synchronous stdin read can stall native DLL initialization
            # on Windows. This pipe has one reader; read only when a byte is ready.
            import _winapi, msvcrt
            handle = msvcrt.get_osfhandle(control.fileno())
            try:
                while not _winapi.PeekNamedPipe(handle, 0)[0]:
                    _lh_time.sleep(0.1)
            except OSError:
                # Broken pipe or unreadable owner channel: stop without a receipt.
                return b''
        return control.read(1)

    def listen():
        if read_command() == b'Q':
            requested.set()
        server.should_exit = True
        # Bound waiting on open WebSockets so graceful shutdown completes cleanly.
        def force():
            _lh_time.sleep(1.5)
            server.force_exit = True
        threading.Thread(target=force, daemon=True).start()
    threading.Thread(target=listen, daemon=True).start()
    server.run()
    validator.shutdown()
    try:
        _lh_sys.stdout.flush()
        _lh_sys.stderr.flush()
    except Exception:
        pass
    if not requested.is_set():
        _lh_os._exit(1)
    # A dedicated process exit status, not just a PID disappearing. Keep 0 for
    # ordinary/unexpected exits, including a local import that calls sys.exit(0).
    # Exit immediately after verified validator cleanup so background marimo/AnyIO
    # worker threads cannot stall interpreter teardown past the shutdown window.
    _lh_os._exit(73)
`;

// Shared with the lifecycle contract test; host supplies subprocess, signal, threading and os.
export const VALIDATOR_CLEANUP_PY = String.raw`
_UNCERTAIN_VALIDATOR_CLEANUP = threading.Event()

def kill_validator(proc):
    # A completed POSIX group leader can leave ordinary descendants holding
    # resource pipes. Clean up this owned process group on successful exit too.
    if os.name == 'nt' and proc.poll() is not None:
        return
    try:
        if os.name == 'nt':
            taskkill = os.path.join(os.environ.get('SystemRoot') or 'C:\\Windows', 'System32', 'taskkill.exe')
            with _offline_allow_process():
                subprocess.run([taskkill, '/PID', str(proc.pid), '/T', '/F'], check=True,
                    timeout=2, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        else:
            os.killpg(proc.pid, signal.SIGKILL)
    except ProcessLookupError:
        if os.name == 'nt':
            _UNCERTAIN_VALIDATOR_CLEANUP.set()
    except (OSError, subprocess.SubprocessError):
        # Killing just the leader is a last resort, NOT a confirmed tree cleanup.
        _UNCERTAIN_VALIDATOR_CLEANUP.set()
        if proc.poll() is None:
            proc.kill()
    try:
        proc.wait(timeout=2)
    except subprocess.TimeoutExpired:
        _UNCERTAIN_VALIDATOR_CLEANUP.set()
        raise
`;
