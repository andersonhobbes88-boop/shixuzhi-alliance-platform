/* Server-runtime worker. This module is only started by src/server.ts or API handlers. */

/**
 * KOOK Gateway WebSocket worker.
 *
 * The worker is deliberately opt-in. It starts only when KOOK_BOT_ENABLED=true
 * and KOOK_BOT_TOKEN is present, so a web deployment cannot accidentally make
 * unauthenticated gateway calls. Tokens are never returned from status or logs.
 *
 * Protocol references: https://developer.kookapp.cn/doc/websocket
 */

type WorkerState = {
  enabled: boolean;
  running: boolean;
  connected: boolean;
  connecting: boolean;
  startedAt: string | null;
  lastConnectedAt: string | null;
  lastMessageAt: string | null;
  lastError: string | null;
  reconnectCount: number;
  heartbeatIntervalMs: number | null;
  sessionId: string | null;
  sequence: number | null;
};

type GatewayResponse = { code?: number; message?: string; data?: { url?: string } };
type GatewayFrame = { s?: number; sn?: number; d?: unknown; signal?: number; data?: unknown };

type WebSocketLike = {
  readyState: number;
  close: (code?: number, reason?: string) => void;
  send: (payload: string) => void;
  onopen: (() => void) | null;
  onmessage: ((event: { data: unknown }) => void) | null;
  onerror: ((event: unknown) => void) | null;
  onclose: ((event: { code?: number; reason?: string }) => void) | null;
};
type WebSocketCtor = new (url: string) => WebSocketLike;

const OPEN = 1;
const HELLO_TIMEOUT_MS = 6_000;
const PONG_TIMEOUT_MS = 6_000;
const RECONNECT_MAX_MS = 60_000;

function boolEnv(value: string | undefined) {
  return /^(1|true|yes|on)$/i.test(String(value || "").trim());
}

function now() {
  return new Date().toISOString();
}

function safeError(error: unknown) {
  if (error instanceof Error) return error.message.slice(0, 240);
  return String(error || "未知错误").slice(0, 240);
}

function getWebSocketCtor(): WebSocketCtor {
  const ctor = (globalThis as unknown as { WebSocket?: WebSocketCtor }).WebSocket;
  // Code Lite may run Node 20, where the global client is not guaranteed to be
  // enabled. Keep a bundled ws fallback so the worker does not silently stay
  // offline when the runtime lacks global WebSocket.
  if (ctor) return ctor;
  try {
    const requireFn = Function("return require")() as (name: string) => { WebSocket?: WebSocketCtor; default?: WebSocketCtor } | WebSocketCtor;
    const moduleValue = requireFn("ws");
    if (typeof moduleValue === "function") return moduleValue as WebSocketCtor;
    return (moduleValue.WebSocket || moduleValue.default) as WebSocketCtor;
  } catch {
    throw new Error("当前 Node 运行时没有可用的 WebSocket API 或 ws 依赖");
  }
}

function gatewayUrl(base: string) {
  try {
    const url = new URL(base);
    if (!url.searchParams.has("compress")) url.searchParams.set("compress", "0");
    return url.toString();
  } catch {
    return `${base}${base.includes("?") ? "&" : "?"}compress=0`;
  }
}

function eventSignal(frame: GatewayFrame) {
  return Number(frame.s ?? frame.signal ?? 0);
}

function eventData(frame: GatewayFrame) {
  return frame.d ?? frame.data;
}

function parseMessage(data: unknown): GatewayFrame | null {
  if (typeof data === "string") {
    try { return JSON.parse(data) as GatewayFrame; } catch { return null; }
  }
  if (data instanceof ArrayBuffer) {
    try { return JSON.parse(new TextDecoder().decode(data)) as GatewayFrame; } catch { return null; }
  }
  if (ArrayBuffer.isView(data)) {
    try { return JSON.parse(new TextDecoder().decode(data as Uint8Array)) as GatewayFrame; } catch { return null; }
  }
  return null;
}

class KookGatewayWorker {
  private socket: WebSocketLike | null = null;
  private stopped = true;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null;
  private helloTimer: ReturnType<typeof setTimeout> | null = null;
  private pongTimer: ReturnType<typeof setTimeout> | null = null;
  private heartbeatIntervalMs = 30_000;
  private backoffMs = 1_000;
  private lastSequence: number | null = null;
  private sessionId: string | null = null;
  private state: WorkerState = {
    enabled: false,
    running: false,
    connected: false,
    connecting: false,
    startedAt: null,
    lastConnectedAt: null,
    lastMessageAt: null,
    lastError: null,
    reconnectCount: 0,
    heartbeatIntervalMs: null,
    sessionId: null,
    sequence: null,
  };

  getStatus() {
    return { ...this.state };
  }

  start() {
    const enabled = boolEnv(process.env.KOOK_BOT_ENABLED);
    this.state.enabled = enabled;
    if (!enabled) return false;
    if (!String(process.env.KOOK_BOT_TOKEN || "").trim()) {
      this.state.lastError = "KOOK_BOT_ENABLED 已开启，但 KOOK_BOT_TOKEN 未配置";
      return false;
    }
    if (!this.stopped) return true;
    this.stopped = false;
    this.state.running = true;
    this.state.startedAt = now();
    this.state.lastError = null;
    void this.connect();
    return true;
  }

  async stop() {
    this.stopped = true;
    this.state.running = false;
    this.state.connecting = false;
    this.state.connected = false;
    this.clearTimers();
    if (this.socket) {
      try { this.socket.close(1000, "service stopping"); } catch { /* noop */ }
      this.socket = null;
    }
  }

  private clearTimers() {
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    if (this.heartbeatTimer) clearInterval(this.heartbeatTimer);
    if (this.helloTimer) clearTimeout(this.helloTimer);
    if (this.pongTimer) clearTimeout(this.pongTimer);
    this.reconnectTimer = null;
    this.heartbeatTimer = null;
    this.helloTimer = null;
    this.pongTimer = null;
  }

  private async fetchGateway() {
    const token = String(process.env.KOOK_BOT_TOKEN || "").trim();
    const base = (process.env.KOOK_API_BASE_URL || "https://www.kookapp.cn/api/v3").replace(/\/$/, "");
    const res = await fetch(`${base}/gateway/index?compress=0`, {
      headers: { Accept: "application/json", Authorization: `Bot ${token}` },
      cache: "no-store",
    });
    const body = await res.json().catch(() => null) as GatewayResponse | null;
    if (!res.ok || !body || body.code !== 0 || !body.data?.url) {
      throw new Error(`获取 KOOK Gateway 失败（HTTP ${res.status}）`);
    }
    return gatewayUrl(body.data.url);
  }

  private async connect() {
    if (this.stopped || this.state.connecting) return;
    this.state.connecting = true;
    try {
      const url = await this.fetchGateway();
      if (this.stopped) return;
      const Socket = getWebSocketCtor();
      const socket = new Socket(url);
      this.socket = socket;
      socket.onopen = () => {
        this.state.connecting = false;
        this.state.lastError = null;
        this.helloTimer = setTimeout(() => {
          this.failAndReconnect("KOOK Gateway 未在 6 秒内返回 hello");
        }, HELLO_TIMEOUT_MS);
      };
      socket.onmessage = (event) => this.handleMessage(event.data);
      socket.onerror = () => {
        this.failAndReconnect("KOOK Gateway WebSocket 发生网络错误");
      };
      socket.onclose = (event) => {
        this.state.connected = false;
        this.state.connecting = false;
        if (!this.stopped) this.scheduleReconnect(`KOOK Gateway 连接关闭（${event.code ?? "unknown"}）`);
      };
    } catch (error) {
      this.state.connecting = false;
      this.failAndReconnect(safeError(error));
    }
  }

  private handleMessage(raw: unknown) {
    const frame = parseMessage(raw);
    if (!frame) return;
    this.state.lastMessageAt = now();
    if (Number.isInteger(frame.sn)) {
      this.lastSequence = Number(frame.sn);
      this.state.sequence = this.lastSequence;
    }
    const signal = eventSignal(frame);
    if (signal === 1) {
      const data = eventData(frame) as {
        code?: number | string;
        heartbeat_interval?: number;
        session_id?: string;
      } | undefined;
      // KOOK uses a non-zero code in the HELLO payload for token and
      // handshake failures. Do not report a failed handshake as connected.
      // Keep the error code only, since gateway error text is not needed for
      // the public diagnostic and must never risk exposing credentials.
      if (data && data.code !== undefined) {
        const helloCode = Number(data.code);
        if (!Number.isFinite(helloCode) || helloCode !== 0) {
          this.failAndReconnect(
            `KOOK Gateway HELLO 失败（code ${Number.isFinite(helloCode) ? helloCode : "unknown"}）`,
          );
          return;
        }
      }
      if (typeof data?.session_id === "string" && data.session_id) {
        this.sessionId = data.session_id;
        this.state.sessionId = data.session_id;
      }
      const interval = Number(data?.heartbeat_interval);
      if (Number.isFinite(interval) && interval >= 5_000) this.heartbeatIntervalMs = interval;
      this.state.heartbeatIntervalMs = this.heartbeatIntervalMs;
      if (this.helloTimer) clearTimeout(this.helloTimer);
      this.state.connected = true;
      this.state.connecting = false;
      this.state.lastConnectedAt = now();
      this.backoffMs = 1_000;
      this.sendResumeOrIdentify();
      this.startHeartbeat();
      return;
    }
    if (signal === 3 || signal === 6) {
      if (this.pongTimer) clearTimeout(this.pongTimer);
      this.pongTimer = null;
      return;
    }
    if (signal === 5) {
      this.sessionId = null;
      this.lastSequence = null;
      this.state.sessionId = null;
      this.state.sequence = null;
      this.failAndReconnect("KOOK Gateway 要求重新连接");
    }
    // signal 0 is an event. The initial worker deliberately consumes events
    // without acting on messages. Command routing can be added independently.
  }

  private sendResumeOrIdentify() {
    // A fresh connection uses signal 4 only when a prior session is available.
    // KOOK will return the correct resume acknowledgement or request reconnect.
    if (this.sessionId) {
      this.send({ s: 4, d: { session_id: this.sessionId, sn: this.lastSequence ?? 0 } });
    }
  }

  private startHeartbeat() {
    if (this.heartbeatTimer) clearInterval(this.heartbeatTimer);
    this.heartbeatTimer = setInterval(() => this.sendHeartbeat(), this.heartbeatIntervalMs);
    this.sendHeartbeat();
  }

  private sendHeartbeat() {
    if (!this.socket || this.socket.readyState !== OPEN) return;
    this.send({ s: 2, sn: this.lastSequence ?? 0 });
    if (this.pongTimer) clearTimeout(this.pongTimer);
    this.pongTimer = setTimeout(() => this.failAndReconnect("KOOK Gateway 心跳未收到 pong"), PONG_TIMEOUT_MS);
  }

  private send(payload: unknown) {
    if (!this.socket || this.socket.readyState !== OPEN) return;
    try { this.socket.send(JSON.stringify(payload)); } catch { this.failAndReconnect("KOOK Gateway 发送失败"); }
  }

  private failAndReconnect(message: string) {
    if (this.stopped) return;
    this.state.lastError = message.slice(0, 240);
    this.state.connected = false;
    this.state.connecting = false;
    this.clearTimers();
    try { this.socket?.close(1011, "reconnect"); } catch { /* noop */ }
    this.socket = null;
    this.scheduleReconnect(message);
  }

  private scheduleReconnect(message?: string) {
    if (this.stopped || this.reconnectTimer) return;
    if (message) this.state.lastError = message.slice(0, 240);
    const delay = Math.min(RECONNECT_MAX_MS, this.backoffMs) + Math.floor(Math.random() * 500);
    this.backoffMs = Math.min(RECONNECT_MAX_MS, this.backoffMs * 2);
    this.state.reconnectCount += 1;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      void this.connect();
    }, delay);
  }
}

const workerKey = Symbol.for("shixuzhi.alliance.kook-worker");
const globalStore = globalThis as typeof globalThis & { [workerKey]?: KookGatewayWorker };

export function getKookGatewayWorker() {
  if (!globalStore[workerKey]) globalStore[workerKey] = new KookGatewayWorker();
  return globalStore[workerKey];
}

export function startKookGatewayWorker() {
  return getKookGatewayWorker().start();
}

export async function stopKookGatewayWorker() {
  await getKookGatewayWorker().stop();
}

export function getKookGatewayStatus() {
  const worker = getKookGatewayWorker();
  const status = worker.getStatus();
  return {
    ...status,
    tokenConfigured: Boolean(String(process.env.KOOK_BOT_TOKEN || "").trim()),
  };
}
