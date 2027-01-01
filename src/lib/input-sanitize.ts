/**
 * 清洗密码/敏感输入（同构，可在前后端使用）：
 * 1) 去除首尾普通空白（trim）；
 * 2) 剥离零宽字符、BOM、软连字符、方向标记、蒙古语元音分隔符等不可见格式字符
 *    （常由手机输入法、密码管理器自动补全或复制粘贴带入，trim 无法去除，
 *     会导致「密码看起来对、校验却失败」）。
 * 仅移除不可见字符，不影响中间正常的字母/数字/可见符号。
 */
// 00AD 软连字符；180E 蒙古语元音分隔符；200B-200F 零宽系列与方向标记；
// 202A-202E 方向嵌入/覆盖；2060-2064 不可见连接符；FEFF BOM/零宽不换行空格
const INVISIBLE_CODE_POINTS = [
  [0x00ad, 0x00ad],
  [0x180e, 0x180e],
  [0x200b, 0x200f],
  [0x202a, 0x202e],
  [0x2060, 0x2064],
  [0xfeff, 0xfeff],
] as const;

function buildInvisiblePattern(): RegExp {
  const alt = INVISIBLE_CODE_POINTS.map(([lo, hi]) =>
    lo === hi
      ? `\\u${lo.toString(16).padStart(4, "0")}`
      : `\\u${lo.toString(16).padStart(4, "0")}-\\u${hi
          .toString(16)
          .padStart(4, "0")}`,
  ).join("");
  return new RegExp(`[${alt}]`, "g");
}

const INVISIBLE_CHARS = buildInvisiblePattern();

export function sanitizePasswordInput(raw: unknown): string {
  if (typeof raw !== "string") return "";
  return raw.replace(INVISIBLE_CHARS, "").trim();
}
