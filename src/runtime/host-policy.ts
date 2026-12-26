// RUN kernels have separate threads and asyncio loops, but share CPython's
// extension loader. Never lock arbitrary Python imports or the uvicorn thread.
export const KERNEL_STARTUP_PY = String.raw`
def _serialize_startup(kernel, timeout=15):
    import functools, inspect, sys
    from contextlib import aclosing, contextmanager
    instantiate = getattr(kernel, 'instantiate', None)
    # marimo's kernel_tracer wraps this coroutine in a synchronous function.
    target = inspect.unwrap(instantiate)
    gate = threading.RLock()

    @contextmanager
    def startup():
        if threading.current_thread() is threading.main_thread():
            yield
            return
        acquired = gate.acquire(timeout=timeout)
        if not acquired:
            try:
                sys.stderr.write('[lh-marimo] kernel startup lock timed out; continuing without serialization\n')
            except (OSError, ValueError):
                pass
        try:
            yield
        finally:
            if acquired:
                gate.release()

    if inspect.isasyncgenfunction(target):
        @functools.wraps(instantiate)
        async def guarded(*args, **kwargs):
            with startup():
                async with aclosing(instantiate(*args, **kwargs)) as stream:
                    async for item in stream:
                        yield item
    elif inspect.iscoroutinefunction(target):
        @functools.wraps(instantiate)
        async def guarded(*args, **kwargs):
            with startup():
                return await instantiate(*args, **kwargs)
    else:
        return
    kernel.instantiate = guarded
`;

// Trusted local Python: limits protect host resources; they do not isolate OS access.
export const HOST_POLICY_PY = String.raw`
from starlette.responses import Response
from starlette.exceptions import HTTPException

class LocalPerimeter:
    def __init__(self, app, origin):
        self.app, self.origin = app, origin.encode()
        ws = origin.replace('http://', 'ws://', 1)
        self.headers = [
            (b'referrer-policy', b'no-referrer'),
            (b'x-dns-prefetch-control', b'off'),
            (b'content-security-policy', (
                "default-src 'none'; base-uri 'self'; form-action 'none'; "
                "script-src 'self' 'unsafe-inline' 'unsafe-eval' blob: data:; "
                "style-src 'self' 'unsafe-inline' blob: data:; "
                "font-src 'self' data:; img-src 'self' data: blob:; media-src 'self' data: blob:; "
                "frame-src 'self' blob: data:; worker-src 'self' blob:; manifest-src 'self'; "
                f"connect-src 'self' {ws} data: blob:"
            ).encode()),
        ]
    async def __call__(self, scope, receive, send):
        kind = scope['type']
        if kind not in ('http','websocket'):
            return await self.app(scope,receive,send)
        # Decide against the original path, before a mounted app can rewrite its scope.
        asset = scope.get('path', '').startswith('/lh-assets/')
        async def safe_send(msg):
            if msg.get('type') == 'http.response.start':
                headers = [h for h in msg.get('headers', ()) if h[0].lower() not in
                    (b'referrer-policy', b'x-dns-prefetch-control')]
                if not (asset and msg['status'] in (200, 206, 304) and any(
                    {b'public', b'immutable'} <= {part.strip() for part in value.lower().split(b',')}
                    for key, value in headers if key.lower() == b'cache-control'
                )):
                    headers = [h for h in headers if h[0].lower() != b'cache-control']
                    headers.append((b'cache-control', b'no-store'))
                msg = dict(msg, headers=headers + self.headers)
            await send(msg)
        origins = [v for k,v in scope['headers'] if k == b'origin']
        if (origins and origins != [self.origin]) or (kind == 'websocket' and not origins):
            # Never echo request-controlled bytes (including path, query or Origin).
            origin = 'missing' if not origins else 'same-origin' if origins == [self.origin] else 'mismatched'
            route = '/r/<cap>' if scope.get('path', '').startswith('/r/') else '<other>'
            status = 1008 if kind == 'websocket' else 403
            try:
                sys.stderr.write(f'[lh-marimo] denied {kind} {status} route={route} origin={origin}\n')
            except (OSError, ValueError):
                pass
            if kind == 'websocket':
                return await send({'type':'websocket.close','code':1008})
            return await Response(status_code=403)(scope,receive,safe_send)
        return await self.app(scope,receive,safe_send)

class _LogTail:
    def __init__(self):
        r,w=os.pipe()
        self.writer=os.fdopen(w,'wb',buffering=0)
        self.tail=bytearray()
        self.done=threading.Event()
        def drain():
            try:
                with os.fdopen(r,'rb',buffering=0) as reader:
                    while chunk:=reader.read(8192):
                        self.tail.extend(chunk)
                        if len(self.tail)>6000: del self.tail[:-6000]
            finally: self.done.set()
        threading.Thread(target=drain,daemon=True).start()
    def fileno(self): return self.writer.fileno()
    def finish(self):
        self.done.wait(.15)
        return self.tail.decode('utf-8','replace')

ADMISSION=threading.BoundedSemaphore(2)
async def limited_json(request):
    limit=MAX_SOURCE_BYTES*6+4096
    async def read():
        body=bytearray()
        async for chunk in request.stream():
            if len(body)+len(chunk)>limit: raise HTTPException(413,'Validation body too large')
            body.extend(chunk)
        data=json.loads(body)
        code=data.get('code') if isinstance(data,dict) else None
        if not isinstance(code,str): raise ValueError('Expected notebook source')
        if len(code.encode())>MAX_SOURCE_BYTES: raise HTTPException(413,'Notebook too large')
        return data
    try: return await asyncio.wait_for(read(),timeout=10)
    except asyncio.TimeoutError: raise HTTPException(408,'Validation body timed out')

class _RunLease:
    def __init__(self):
        self.lock=threading.Lock()
        self.cancelled=False
        self.proc=None
        self.report={}
    def bind(self,proc):
        with self.lock:
            if self.cancelled: raise RuntimeError('Validation cancelled')
            self.proc=proc
    def cancel(self):
        with self.lock:
            self.cancelled=True
            if self.proc is not None: kill_validator(self.proc)

async def run_connected(request, code, timeout, report=None):
    lease=_RunLease()
    if report is not None: lease.report=report
    job=asyncio.create_task(asyncio.to_thread(dry_run,code,timeout,lease))
    try:
        while not job.done():
            await asyncio.wait({job},timeout=.08)
            if not job.done() and await request.is_disconnected():
                await asyncio.to_thread(lease.cancel)
                break
        return await asyncio.shield(job)
    finally:
        if not job.done():
            await asyncio.to_thread(lease.cancel)
            await asyncio.shield(job)
`;
