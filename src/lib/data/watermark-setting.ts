import "server-only";
import { getSupabaseClient } from "@/storage/database/supabase-client";

/** app_settings 中水印开关的键 */
export const WATERMARK_SETTINGS_KEY = "admin_watermark_enabled";

/** 读取后台水印开关；无记录或查询失败时默认开启（水印是安全功能，宁开勿关） */
export async function getWatermarkEnabled(): Promise<boolean> {
  try {
    const { data, error } = await getSupabaseClient()
      .from("app_settings")
      .select("value")
      .eq("key", WATERMARK_SETTINGS_KEY)
      .maybeSingle();
    if (error || !data) return true;
    return data.value === "1";
  } catch {
    return true;
  }
}

/** 写入后台水印开关（upsert app_settings） */
export async function setWatermarkEnabled(enabled: boolean): Promise<void> {
  const { error } = await getSupabaseClient()
    .from("app_settings")
    .upsert(
      {
        key: WATERMARK_SETTINGS_KEY,
        value: enabled ? "1" : "0",
        description: "管理员后台溯源水印开关（1 开 0 关）",
      },
      { onConflict: "key" },
    );
  if (error) throw error;
}
