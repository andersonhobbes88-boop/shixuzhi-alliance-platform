import "server-only";

const MAX_AUTH_BODY_BYTES = 64 * 1024;

type JsonBodyResult =
  | { ok: true; body: unknown }
  | { ok: false; status: 400 | 413 };

/**
 * 读取登录/注册等公开认证端点的 JSON 请求体。
 * 同时检查声明长度和实际字节数，避免只依赖 zod 字段上限而先承担超大 body 的解析成本。
 */
export async function readAuthJsonBody(request: Request): Promise<JsonBodyResult> {
  const declaredLength = Number(request.headers.get("content-length") ?? "");
  if (Number.isFinite(declaredLength) && declaredLength > MAX_AUTH_BODY_BYTES) {
    return { ok: false, status: 413 };
  }
  try {
    const bytes = new Uint8Array(await request.arrayBuffer());
    if (bytes.byteLength > MAX_AUTH_BODY_BYTES) return { ok: false, status: 413 };
    return { ok: true, body: JSON.parse(new TextDecoder().decode(bytes)) as unknown };
  } catch {
    return { ok: false, status: 400 };
  }
}

