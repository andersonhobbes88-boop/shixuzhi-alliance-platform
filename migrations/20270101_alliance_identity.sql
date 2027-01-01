-- 万事屋联盟平台身份与 KOOK 绑定
-- 该迁移只新增联盟表，不修改原交易站的业务表。

create table if not exists public.alliance_identity_verifications (
  member_id integer primary key references public.alliance_members(id) on delete cascade,
  game_id text not null default '',
  current_guild text not null default '',
  guild_visible boolean not null default false,
  evidence_ciphertext text not null default '',
  evidence_sha256 text not null default '',
  status text not null default 'pending',
  verified_by integer references public.alliance_members(id) on delete set null,
  verified_at timestamptz,
  updated_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  constraint alliance_identity_status_chk check (status in ('pending','verified','rejected','expired'))
);

create table if not exists public.alliance_kook_bindings (
  member_id integer primary key references public.alliance_members(id) on delete cascade,
  kook_user_id text not null,
  kook_username text not null default '',
  guild_id text not null default '',
  guild_name text not null default '',
  joined_guild boolean not null default false,
  access_token_ciphertext text not null default '',
  refresh_token_ciphertext text not null default '',
  token_expires_at timestamptz,
  scopes text[] not null default '{}',
  last_checked_at timestamptz,
  updated_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);

create unique index if not exists alliance_kook_user_id_idx
  on public.alliance_kook_bindings(kook_user_id);
create index if not exists alliance_kook_guild_idx
  on public.alliance_kook_bindings(guild_id, joined_guild);

alter table public.alliance_identity_verifications enable row level security;
alter table public.alliance_kook_bindings enable row level security;

revoke all on public.alliance_identity_verifications from public;
revoke all on public.alliance_kook_bindings from public;

