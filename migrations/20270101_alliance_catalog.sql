-- 独立联盟平台目录快照。
-- 这组表不复用原万事屋的 goods_items/equipment/material_prices，
-- 导入由 scripts/import-alliance-catalog.ts 产生，写入前应使用独立数据库连接。

create table if not exists public.alliance_catalog_import_runs (
  id bigserial primary key,
  source_name text not null,
  source_fingerprint text not null,
  source_mode text not null check (source_mode in ('asset', 'supabase', 'mixed')),
  imported_at timestamptz not null default now(),
  material_count integer not null default 0,
  equipment_count integer not null default 0,
  image_count integer not null default 0,
  price_count integer not null default 0,
  status text not null check (status in ('success', 'partial', 'failed')),
  error_text text
);

create table if not exists public.alliance_catalog_materials (
  id bigserial primary key,
  source_key text not null unique,
  cat1 text not null,
  cat2 text not null,
  raw_name text not null,
  display_name text not null,
  tier text,
  level integer,
  quality text not null default '',
  icon_url text not null default '',
  source_name text not null,
  source_updated_at timestamptz,
  imported_at timestamptz not null default now(),
  import_run_id bigint references public.alliance_catalog_import_runs(id) on delete set null,
  metadata jsonb not null default '{}'::jsonb
);

create index if not exists alliance_catalog_materials_name_idx
  on public.alliance_catalog_materials (display_name, level);
create index if not exists alliance_catalog_materials_category_idx
  on public.alliance_catalog_materials (cat1, cat2);

create table if not exists public.alliance_catalog_equipment (
  id bigserial primary key,
  source_key text not null unique,
  source_id integer,
  category text not null,
  part text not null,
  name text not null,
  display_name text not null,
  alias text not null default '',
  material1 text,
  amount1 integer not null default 0,
  material2 text,
  amount2 integer not null default 0,
  artifact_key text not null default '',
  artifact_amount integer not null default 0,
  sort_order integer not null default 0,
  image_url text not null default '',
  source_name text not null,
  source_updated_at timestamptz,
  imported_at timestamptz not null default now(),
  import_run_id bigint references public.alliance_catalog_import_runs(id) on delete set null,
  metadata jsonb not null default '{}'::jsonb
);

create index if not exists alliance_catalog_equipment_name_idx
  on public.alliance_catalog_equipment (name, display_name);
create index if not exists alliance_catalog_equipment_category_idx
  on public.alliance_catalog_equipment (category, part, sort_order);

create table if not exists public.alliance_catalog_images (
  id bigserial primary key,
  source_key text not null unique,
  item_type text not null check (item_type in ('material', 'equipment')),
  item_source_key text not null,
  image_url text not null,
  image_kind text not null default 'icon',
  source_name text not null,
  source_updated_at timestamptz,
  imported_at timestamptz not null default now(),
  import_run_id bigint references public.alliance_catalog_import_runs(id) on delete set null
);

create index if not exists alliance_catalog_images_item_idx
  on public.alliance_catalog_images (item_type, item_source_key);

create table if not exists public.alliance_catalog_prices (
  id bigserial primary key,
  source_key text not null unique,
  item_type text not null check (item_type in ('material', 'artifact', 'market')),
  item_source_key text not null,
  item_name text not null,
  tier text,
  price numeric(18, 2),
  currency text not null default 'silver',
  source_table text not null,
  source_name text not null,
  observed_at timestamptz,
  source_updated_at timestamptz,
  imported_at timestamptz not null default now(),
  import_run_id bigint references public.alliance_catalog_import_runs(id) on delete set null,
  metadata jsonb not null default '{}'::jsonb
);

create index if not exists alliance_catalog_prices_item_idx
  on public.alliance_catalog_prices (item_type, item_source_key, tier);
create index if not exists alliance_catalog_prices_observed_idx
  on public.alliance_catalog_prices (observed_at desc nulls last);

comment on table public.alliance_catalog_import_runs is '联盟平台目录导入批次，保留来源指纹与数量，便于幂等回放';
comment on table public.alliance_catalog_materials is '从原万事屋 goods_items/materials 只读复制的联盟材料目录';
comment on table public.alliance_catalog_equipment is '从原万事屋 equipment 只读复制的联盟装备与配方目录';
comment on table public.alliance_catalog_images is '材料和装备图标的独立映射，避免新站引用原站表';
comment on table public.alliance_catalog_prices is '价格快照与来源元数据，空价格表示来源库尚未提供当前值';
