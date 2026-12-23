// Trusted local Python: limits protect host resources; they do not isolate OS access.
export const HOST_POLICY_PY = String.raw`
from starlette.responses import Response
from starlette.exceptions import HTTPException

class LocalPerimeter:
    def __init__(self, app, origin):
        self.app, self.origin = app, origin.encode()
    async def __call__(self, scope, receive, send):
        kind = scope['type']
        if kind not in ('http','websocket'):
            return await self.app(scope,receive,send)
        origins = [v for k,v in scope['headers'] if k == b'origin']
        if (origins and origins != [self.origin]) or (kind == 'websocket' and not origins):
            if kind == 'websocket':
                return await send({'type':'websocket.close','code':1008})
            return await Response(status_code=403)(scope,receive,send)
        async def safe_send(msg):
            if msg['type'] == 'http.response.start':
                msg = dict(msg,headers=[h for h in msg.get('headers',()) if h[0] != b'referrer-policy'] + [(b'referrer-policy',b'no-referrer')])
            await send(msg)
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
        return self.tail.decode('utf-8','replace')[-1500:]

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
    def bind(self,proc):
        with self.lock:
            if self.cancelled: raise RuntimeError('Validation cancelled')
            self.proc=proc
    def cancel(self):
        with self.lock:
            self.cancelled=True
            if self.proc is not None: kill_validator(self.proc)

async def run_connected(request, code, timeout, profile):
    lease=_RunLease()
    job=asyncio.create_task(asyncio.to_thread(dry_run,code,timeout,profile,lease))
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
