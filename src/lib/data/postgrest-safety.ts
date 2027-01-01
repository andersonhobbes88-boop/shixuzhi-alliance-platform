/**
 * PostgREST 过滤表达式安全工具。
 *
 * Supabase 的 .or() 接收一个按逗号/括号解析的表达式字符串，
 * 若把用户输入直接拼进去，输入中的 `,` `(` `)` 会改变过滤结构（过滤注入）。
 * 因此凡是进入 .or() 文本中的用户可控值，都必须先清洗 PostgREST 保留字符。
 * ilike 中 % / _ 作为通配符保留（模糊搜索需要），但逗号、括号必须移除。
 */
export function sanitizePostgrestValue(input: string): string {
  return input.replace(/[(),]/g, "").replace(/\\/g, "");
}

/** 生成安全的 ilike 模糊值（%xxx%），已清洗保留字符。 */
export function safeIlike(input: string): string {
  return `%${sanitizePostgrestValue(input)}%`;
}
