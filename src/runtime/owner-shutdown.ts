// Only the plugin holds the write end of stdin. An EOF after a parent crash also
// requests cleanup, but is NOT evidence for a future activation to release a claim.
export const OWNER_SHUTDOWN_PY = String.raw`
def serve_owned(server, validator, control):
    requested = threading.Event()
    def listen():
        if control.read(1) == b'Q':
            requested.set()
        server.should_exit = True
    threading.Thread(target=listen, daemon=True).start()
    server.run()
    validator.shutdown()
    if not requested.is_set():
        raise SystemExit(1)
    # A dedicated process exit status, not just a PID disappearing. Keep 0 for
    # ordinary/unexpected exits, including a local import that calls sys.exit(0).
    raise SystemExit(73)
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
            subprocess.run(['taskkill', '/PID', str(proc.pid), '/T', '/F'], check=True,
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
