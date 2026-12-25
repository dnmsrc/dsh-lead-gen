/**
 * cdp.mjs — 极简 Chrome DevTools Protocol 客户端
 * 零第三方依赖：Node 22+ 用内置 WebSocket，更低版本自动降级到内置实现。
 */
import http from 'node:http';
import crypto from 'node:crypto';

class MiniWebSocket {
  constructor(url) { this.url = url; this.sock = null; this.buf = Buffer.alloc(0); this.parts = []; this.onmessage = null; this.onclose = null; }
  connect(timeoutMs) {
    return new Promise((resolve, reject) => {
      const u = new URL(this.url);
      const key = crypto.randomBytes(16).toString('base64');
      const req = http.request({
        host: u.hostname,
        port: u.port || 80,
        path: u.pathname + u.search,
        headers: {
          Connection: 'Upgrade',
          Upgrade: 'websocket',
          'Sec-WebSocket-Version': '13',
          'Sec-WebSocket-Key': key,
        },
      });
      const timer = setTimeout(() => reject(new Error('WebSocket 连接超时')), timeoutMs || 15000);
      req.on('upgrade', (res, socket) => {
        clearTimeout(timer);
        this.sock = socket;
        socket.on('data', (d) => this.feed(d));
        socket.on('close', () => this.onclose && this.onclose());
        socket.on('error', () => {});
        resolve();
      });
      req.on('response', () => { clearTimeout(timer); reject(new Error('WebSocket 握手被拒绝')); });
      req.on('error', (e) => { clearTimeout(timer); reject(e); });
      req.end();
    });
  }
  feed(chunk) { this.buf = Buffer.concat([this.buf, chunk]); this.parse(); }
  parse() {
    for (;;) {
      if (this.buf.length < 2) return;
      const b0 = this.buf[0];
      const b1 = this.buf[1];
      const fin = (b0 & 0x80) !== 0;
      const op = b0 & 0x0f;
      const masked = (b1 & 0x80) !== 0;
      let len = b1 & 0x7f;
      let off = 2;
      if (len === 126) {
        if (this.buf.length < 4) return;
        len = this.buf.readUInt16BE(2); off = 4;
      } else if (len === 127) {
        if (this.buf.length < 10) return;
        len = Number(this.buf.readBigUInt64BE(2)); off = 10;
      }
      let mask = null;
      if (masked) {
        if (this.buf.length < off + 4) return;
        mask = this.buf.subarray(off, off + 4); off += 4;
      }
      if (this.buf.length < off + len) return;
      let payload = this.buf.subarray(off, off + len);
      this.buf = this.buf.subarray(off + len);
      if (mask) {
        const p = Buffer.alloc(len);
        for (let i = 0; i < len; i++) p[i] = payload[i] ^ mask[i & 3];
        payload = p;
      }
      if (op === 0x1 || op === 0x0) {
        this.parts.push(Buffer.from(payload));
        if (fin) {
          const all = Buffer.concat(this.parts);
          this.parts = [];
          if (this.onmessage) this.onmessage(all.toString('utf8'));
        }
      } else if (op === 0x8) {
        try { this.sock.end(); } catch (e) {}
        if (this.onclose) this.onclose();
        return;
      } else if (op === 0x9) {
        this.write(0xa, payload);
      }
    }
  }
  write(op, data) {
    if (!this.sock) return;
    const len = data.length;
    let head;
    if (len < 126) {
      head = Buffer.from([0x80 | op, 0x80 | len]);
    } else if (len < 65536) {
      head = Buffer.alloc(4);
      head[0] = 0x80 | op; head[1] = 0x80 | 126; head.writeUInt16BE(len, 2);
    } else {
      head = Buffer.alloc(10);
      head[0] = 0x80 | op; head[1] = 0x80 | 127; head.writeBigUInt64BE(BigInt(len), 2);
    }
    const mask = crypto.randomBytes(4);
    const body = Buffer.alloc(len);
    for (let i = 0; i < len; i++) body[i] = data[i] ^ mask[i & 3];
    try { this.sock.write(Buffer.concat([head, mask, body])); } catch (e) {}
  }
  send(text) { this.write(0x1, Buffer.from(text, 'utf8')); }
  close() { try { this.write(0x8, Buffer.alloc(0)); this.sock.end(); } catch (e) {} }
}

async function openSocket(url, timeoutMs) {
  const Native = globalThis.WebSocket;
  if (typeof Native === 'function') {
    const ws = new Native(url);
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('WebSocket 连接超时')), timeoutMs || 15000);
      ws.addEventListener('open', () => { clearTimeout(timer); resolve(); }, { once: true });
      ws.addEventListener('error', () => { clearTimeout(timer); reject(new Error('WebSocket 连接失败')); }, { once: true });
    });
    return {
      kind: 'native',
      send: (s) => ws.send(s),
      close: () => { try { ws.close(); } catch (e) {} },
      onMessage: (fn) => ws.addEventListener('message', (ev) => fn(typeof ev.data === 'string' ? ev.data : String(ev.data))),
      onClose: (fn) => ws.addEventListener('close', () => fn()),
    };
  }
  const m = new MiniWebSocket(url);
  await m.connect(timeoutMs);
  return {
    kind: 'fallback',
    send: (s) => m.send(s),
    close: () => m.close(),
    onMessage: (fn) => { m.onmessage = fn; },
    onClose: (fn) => { m.onclose = fn; },
  };
}

export class CDP {
  constructor(wsUrl) {
    this.wsUrl = wsUrl;
    this.ws = null;
    this.seq = 0;
    this.pending = new Map();
    this.closed = false;
    this.eventHandlers = [];
  }

  async connect(timeoutMs) {
    this.ws = await openSocket(this.wsUrl, timeoutMs);
    this.ws.onMessage((text) => this.handle(text));
    this.ws.onClose(() => {
      this.closed = true;
      for (const p of this.pending.values()) p.rej(new Error('WebSocket 已关闭'));
      this.pending.clear();
    });
    return this.ws.kind;
  }

  /** 订阅 CDP 事件（Network.responseReceived 等），返回取消函数 */
  onEvent(fn) {
    this.eventHandlers.push(fn);
    return () => { this.eventHandlers = this.eventHandlers.filter((f) => f !== fn); };
  }

  handle(text) {
    let msg;
    try { msg = JSON.parse(text); } catch (e) { return; }
    if (!msg.id) {
      for (const f of this.eventHandlers) { try { f(msg); } catch (e) { /* 单个订阅失败不影响其它 */ } }
      return;
    }
    const p = this.pending.get(msg.id);
    if (!p) return;
    this.pending.delete(msg.id);
    if (msg.error) p.rej(new Error('CDP 错误: ' + JSON.stringify(msg.error)));
    else p.res(msg.result || {});
  }

  send(method, params, timeoutMs) {
    if (this.closed) return Promise.reject(new Error('CDP 连接已关闭'));
    const id = ++this.seq;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error('CDP 超时: ' + method));
      }, timeoutMs || 90000);
      this.pending.set(id, {
        res: (v) => { clearTimeout(timer); resolve(v); },
        rej: (e) => { clearTimeout(timer); reject(e); },
      });
      try {
        this.ws.send(JSON.stringify({ id, method, params: params || {} }));
      } catch (e) {
        clearTimeout(timer);
        this.pending.delete(id);
        reject(e);
      }
    });
  }

  async eval(expr, timeoutMs) {
    const r = await this.send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true }, timeoutMs || 120000);
    if (r.exceptionDetails) throw new Error('页面执行失败: ' + JSON.stringify(r.exceptionDetails).slice(0, 400));
    return r.result ? r.result.value : undefined;
  }

  close() { this.closed = true; try { this.ws && this.ws.close(); } catch (e) {} }
}

export async function connectEndpoint(httpEndpoint, timeoutMs) {
  const base = String(httpEndpoint).replace(/\/+$/, '');
  const r = await fetch(base + '/json/version');
  if (!r.ok) throw new Error('无法连接调试端点: ' + base);
  const info = await r.json();
  const cdp = new CDP(info.webSocketDebuggerUrl);
  await cdp.connect(timeoutMs || 15000);
  return { cdp, info };
}

export async function openTarget(httpEndpoint, url) {
  const base = String(httpEndpoint).replace(/\/+$/, '');
  const r = await fetch(base + '/json/new?' + encodeURIComponent(url), { method: 'PUT' });
  if (!r.ok) throw new Error('新建标签页失败: HTTP ' + r.status);
  const target = await r.json();
  const cdp = new CDP(target.webSocketDebuggerUrl);
  await cdp.connect(15000);
  await cdp.send('Page.enable');
  await cdp.send('Runtime.enable');
  return { cdp, target };
}
