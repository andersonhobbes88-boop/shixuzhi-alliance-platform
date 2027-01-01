import { getSupabase } from "@/storage/database/supabase-client";

export type AdminTemplate = {
  id: number;
  name: string;
  iconUrl?: string | null;
  description?: string;
  permissions: string[];
  createdAt?: string;
};

function shapeTemplate(r: Record<string, unknown> & {
  id?: number; name?: string; icon_url?: string | null; description?: string; permissions?: unknown; created_at?: string;
}): AdminTemplate {
  return {
    id: r.id ?? 0,
    name: r.name ?? "",
    iconUrl: r.icon_url ?? null,
    description: r.description ?? "",
    permissions: Array.isArray(r.permissions) ? r.permissions.filter((x) => typeof x === "string") as string[] : [],
    createdAt: r.created_at ?? undefined,
  };
}

export async function listAdminTemplates(): Promise<AdminTemplate[]> {
  const supabase = getSupabase();
  const { data, error } = await supabase.from("admin_templates").select("*").order("id", { ascending: true });
  if (error) return [];
  return (data ?? []).map((r) => shapeTemplate(r as never));
}

export async function getAdminTemplate(id: number): Promise<AdminTemplate | null> {
  const supabase = getSupabase();
  const { data, error } = await supabase.from("admin_templates").select("*").eq("id", id).maybeSingle();
  if (error || !data) return null;
  return shapeTemplate(data as never);
}

export async function createAdminTemplate(input: { name: string; iconUrl?: string | null; description?: string; permissions: string[] }): Promise<AdminTemplate | null> {
  const supabase = getSupabase();
  const { data, error } = await supabase
    .from("admin_templates")
    .insert({ name: input.name, icon_url: input.iconUrl ?? null, description: input.description ?? "", permissions: input.permissions })
    .select("*")
    .single();
  if (error || !data) return null;
  return shapeTemplate(data as never);
}

export async function updateAdminTemplate(id: number, input: { name?: string; iconUrl?: string | null; description?: string; permissions?: string[] }): Promise<AdminTemplate | null> {
  const supabase = getSupabase();
  const patch: Record<string, unknown> = {};
  if (input.name !== undefined) patch.name = input.name;
  if (input.iconUrl !== undefined) patch.icon_url = input.iconUrl;
  if (input.description !== undefined) patch.description = input.description;
  if (input.permissions !== undefined) patch.permissions = input.permissions;
  patch.updated_at = new Date().toISOString();
  const { data, error } = await supabase.from("admin_templates").update(patch).eq("id", id).select("*").single();
  if (error || !data) return null;
  return shapeTemplate(data as never);
}

export async function deleteAdminTemplate(id: number): Promise<boolean> {
  const supabase = getSupabase();
  const { error } = await supabase.from("admin_templates").delete().eq("id", id);
  return !error;
}