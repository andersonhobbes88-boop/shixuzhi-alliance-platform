/**
 * 联盟订单在早期隔离演示库使用 `member:<id>` 作为账户键，生产新订单使用
 * 纯数字字符串。读取和权限判断必须同时兼容两种格式，避免迁移期间误拒绝本人。
 */
export function matchesMemberAccountId(value: unknown, memberId: number | string): boolean {
  const actual = String(value ?? "");
  const id = String(memberId);
  return actual === id || actual === `member:${id}`;
}
