// Install in both fresh interpreters, before importing marimo or notebook code.
// Guards normal CPython APIs, not hostile code, native extensions or OS access.
export const OFFLINE_PY = String.raw`
def _install_offline():
    import _socket, os, socket, sys, threading
    from contextlib import contextmanager

    os.environ.update(PIP_DISABLE_PIP_VERSION_CHECK='1', PIP_NO_INDEX='1', UV_OFFLINE='1',
                      HF_HUB_OFFLINE='1', HF_DATASETS_OFFLINE='1', DO_NOT_TRACK='1',
                      # joblib/scikit-learn otherwise launch a process to count CPU cores.
                      LOKY_MAX_CPU_COUNT='1')
    local = threading.local()

    @contextmanager
    def allow_process():
        # Only for the controller's validator launch and Windows tree cleanup.
        previous = getattr(local, 'process', False)
        local.process = True
        try:
            yield
        finally:
            local.process = previous

    def denied(*args, **kwargs):
        raise PermissionError('Offline visualizer: network access is disabled')

    def loopback(address):
        return isinstance(address, tuple) and address and address[0] in ('127.0.0.1', '::1')

    process_events = {'subprocess.Popen', 'os.system', 'os.exec', 'os.spawn', 'os.posix_spawn',
                      'os.fork', 'os.forkpty', 'os.startfile', 'os.startfile/2',
                      '_winapi.CreateProcess', '_posixsubprocess.fork_exec'}
    network_events = {'socket.getaddrinfo', 'socket.getnameinfo', 'socket.gethostbyname',
                      'socket.gethostbyaddr', 'socket.sendto', 'socket.sendmsg',
                      'http.client.connect', 'urllib.Request', 'ftplib.connect',
                      'smtplib.connect', 'imaplib.open', 'poplib.connect', 'telnetlib.Telnet'}

    def audit(event, args):
        if event in process_events:
            if not getattr(local, 'process', False):
                raise PermissionError('Offline visualizer: starting other processes is disabled')
        elif event in network_events:
            if event == 'urllib.Request' and args[0].lower().startswith(('file:', 'data:')):
                return
            denied()
        elif event == 'socket.connect':
            if not getattr(local, 'pair', False) or not loopback(args[1]):
                denied()
        elif event == 'socket.bind':
            if not loopback(args[1]) or args[0].type != socket.SOCK_STREAM:
                denied()

    sys.addaudithook(audit)

    # CPython can resolve a hostname while parsing a socket address, BEFORE
    # emitting connect/bind/sendto. Reject at the Python boundary as well.
    original = socket.socket
    connect, bind, listen = original.connect, original.bind, original.listen

    def guarded_connect(sock, address):
        if not getattr(local, 'pair', False) or not loopback(address):
            denied()
        return connect(sock, address)

    def guarded_bind(sock, address):
        if not loopback(address) or sock.type != socket.SOCK_STREAM:
            denied()
        return bind(sock, address)

    def guarded_listen(sock, *args, **kwargs):
        # listen() on an unbound socket can implicitly bind to all interfaces.
        if not loopback(sock.getsockname()):
            denied()
        return listen(sock, *args, **kwargs)

    original.connect = guarded_connect
    original.connect_ex = denied
    original.bind = guarded_bind
    original.listen = guarded_listen
    original.sendto = denied
    if hasattr(original, 'sendmsg'):
        original.sendmsg = denied
    socket.SocketType = original
    socket.gethostbyaddr = socket.getnameinfo = denied

    # On Windows asyncio's wakeup pair is implemented with a temporary TCP
    # listener and a single loopback connect, not a native Unix socketpair.
    if not hasattr(_socket, 'socketpair'):
        pair = socket.socketpair
        def socketpair(*args, **kwargs):
            local.pair = True
            try:
                return pair(*args, **kwargs)
            finally:
                local.pair = False
        socket.socketpair = socketpair

    if sys.platform == 'win32':
        # IOCP uses ConnectEx/WSASendTo directly, bypassing socket methods.
        from asyncio.windows_events import IocpProactor
        IocpProactor.connect = IocpProactor.sendto = denied

    return allow_process

_offline_allow_process = _install_offline()
`;

// marimo and wigglystuff hardcode these CDN URLs; serve the plugin's own copies instead.
export const OFFLINE_ASSETS_PY = String.raw`
# The host can set a versioned public mount before installing this snippet.
MATH_ROOT = globals().get('MATH_ROOT', '/lh-assets/math')
_MATHJAX_CDN = b'https://cdn.jsdelivr.net/npm/mathjax-full@3.2.2/es5/tex-mml-svg.min.js'
_KATEX_CDN = 'https://cdn.jsdelivr.net/npm/katex@${"${KATEX_VERSION}"}/dist/'

def _localize_widgets(math_root):
    import wigglystuff
    def patch(name, old, new):
        cls = getattr(wigglystuff, name, None)
        raw = getattr(cls, '_esm', '')
        source = raw.read_text(encoding='utf-8') if isinstance(raw, Path) else str(raw)
        if old in source:
            cls._esm = source.replace(old, new)
        else:
            sys.stderr.write(f'[lh-marimo] offline asset patch did not match {name}\n')
    for name in ('TangleLatex', 'FormulaAnimation', 'FormulaDAG'):
        patch(name, _KATEX_CDN, '${"${location.origin}"}' + math_root + '/katex/')
    # The widget's bundled CSS also imports a decorative web font.
    patch('ParallelCoordinates',
        '@import"https://fonts.googleapis.com/css?family=Lato:400,700,400italic&display=swap"', '')

def localize_assets(body, math_root=MATH_ROOT):
    # BRIDGE_HTML configures the SVG-only renderer before marimo loads this URL.
    return body.replace(_MATHJAX_CDN, (math_root + '/mathjax/tex-mml-svg.js').encode())

def _localized_scripts(static_dir, output, math_root=MATH_ROOT):
    try:
        _localize_widgets(math_root)
    except Exception as err:
        sys.stderr.write(f'[lh-marimo] offline widget assets unavailable: {err}\n')
    # Real files keep StaticFiles' ETag and range handling. Never edit the installed package.
    scripts = {}
    output.mkdir(exist_ok=True)
    for path in (static_dir / 'assets').glob('index-*.js'):
        body = path.read_bytes()
        localized = localize_assets(body, math_root)
        if localized != body:
            local = output / path.name
            local.write_bytes(localized)
            scripts['assets/' + path.name] = str(local)
    if not scripts:
        sys.stderr.write('[lh-marimo] offline MathJax patch did not match marimo\n')
    return scripts
`;
