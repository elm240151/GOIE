-- 干瞪眼（线上版）Supabase 云端战绩与角色 BP/胜率统计建表脚本
-- 在 Supabase Dashboard -> SQL Editor 中执行即可

create extension if not exists pgcrypto;

-- 1. 对局总表（mode：casual 普通 / match 比赛 / bp 纯 BP 线下辅助）
create table if not exists public.matches (
  id uuid primary key default gen_random_uuid(),
  room_code text not null,
  bp_room_id text,
  game_no integer,
  mode text not null check (mode in ('casual', 'match', 'bp')),
  duration_seconds integer not null default 0 check (duration_seconds >= 0),
  total_rounds integer not null default 1 check (total_rounds >= 0),
  winner_player_id text,
  winner_name text,
  winner_role_id text,
  winner_role_name text,
  winner_faction text,
  note text,
  created_at timestamptz not null default now()
);

create index if not exists idx_matches_created_at on public.matches (created_at desc);
create index if not exists idx_matches_mode on public.matches (mode);
create index if not exists idx_matches_bp_room_id on public.matches (bp_room_id);

-- 2. 单局玩家与角色表现表
create table if not exists public.match_players (
  id bigint generated always as identity primary key,
  match_id uuid not null references public.matches (id) on delete cascade,
  player_id text not null,
  player_name text not null,
  role_id text not null,
  role_name text not null,
  faction text not null default 'unknown',
  pick_order integer,
  is_winner boolean not null default false,
  score_delta numeric(8,1) not null default 0,
  base_score numeric(8,1) not null default 0,
  tribute_count integer not null default 0,
  tribute_score numeric(8,1) not null default 0,
  remaining_cards integer not null default 0,
  is_eliminated boolean not null default false,
  created_at timestamptz not null default now()
);

create index if not exists idx_match_players_match_id on public.match_players (match_id);
create index if not exists idx_match_players_player_id on public.match_players (player_id);
create index if not exists idx_match_players_role_id on public.match_players (role_id);
create index if not exists idx_match_players_player_name on public.match_players (player_name);

-- 2.5 玩家账号表（免密纯 ID 登录、自由改名、点数/抽奖/皮肤与管理员权限）
create table if not exists public.players (
  player_id text primary key,
  nickname text not null,
  points integer not null default 4000,
  gacha_tokens integer not null default 0,
  total_pulls integer not null default 0,
  claimed_chests integer not null default 0,
  unlocked_skins text[] not null default '{}',
  is_admin boolean not null default false,
  created_at timestamptz not null default now()
);

insert into public.players (player_id, nickname, is_admin)
values ('Elm', 'Elm', true)
on conflict (player_id) do update
set is_admin = true;

-- 3. 比赛模式 Ban 位记录表
create table if not exists public.match_bans (
  id bigint generated always as identity primary key,
  match_id uuid not null references public.matches (id) on delete cascade,
  role_id text not null,
  role_name text not null,
  banned_by_player_id text,
  banned_by_name text not null,
  banned_by_faction text not null default 'unknown',
  ban_order integer not null check (ban_order >= 1),
  created_at timestamptz not null default now()
);

create index if not exists idx_match_bans_match_id on public.match_bans (match_id);
create index if not exists idx_match_bans_role_id on public.match_bans (role_id);

-- 4. 统计视图：按角色聚合出场次数、胜场、胜率、被 Ban 次数 / 被 Ban 率 / BP 参与率
--    BP 口径 = 比赛模式 + 纯 BP（线下辅助）模式
create or replace view public.v_role_bp_stats as
with total_bp_mode as (
  select count(*)::numeric as cnt
  from public.matches
  where mode in ('match', 'bp')
),
pick_agg as (
  select
    mp.role_id,
    max(mp.role_name) as role_name,
    max(mp.faction) as faction,
    count(*)::bigint as total_picks,
    count(*) filter (where mp.is_winner)::bigint as total_wins,
    count(*) filter (where m.mode = 'match')::bigint as match_picks,
    count(*) filter (where m.mode = 'match' and mp.is_winner)::bigint as match_wins,
    count(*) filter (where m.mode in ('match', 'bp'))::bigint as bp_picks
  from public.match_players mp
  join public.matches m on m.id = mp.match_id
  group by mp.role_id
),
ban_agg as (
  select
    mb.role_id,
    max(mb.role_name) as role_name,
    count(*)::bigint as ban_count,
    count(distinct mb.match_id)::bigint as banned_matches
  from public.match_bans mb
  join public.matches m on m.id = mb.match_id
  where m.mode in ('match', 'bp')
  group by mb.role_id
)
select
  coalesce(p.role_id, b.role_id) as role_id,
  coalesce(p.role_name, b.role_name, coalesce(p.role_id, b.role_id)) as role_name,
  coalesce(p.faction, 'unknown') as faction,
  coalesce(p.total_picks, 0)::bigint as total_picks,
  coalesce(p.total_wins, 0)::bigint as total_wins,
  case
    when coalesce(p.total_picks, 0) > 0
      then round((p.total_wins::numeric / p.total_picks::numeric) * 100, 1)
    else 0.0
  end as win_rate_pct,
  coalesce(p.match_picks, 0)::bigint as match_picks,
  coalesce(p.match_wins, 0)::bigint as match_wins,
  coalesce(b.ban_count, 0)::bigint as ban_count,
  case
    when t.cnt > 0
      then round((coalesce(b.banned_matches, 0)::numeric / t.cnt) * 100, 1)
    else 0.0
  end as ban_rate_pct,
  case
    when t.cnt > 0
      then round(((coalesce(p.bp_picks, 0) + coalesce(b.banned_matches, 0))::numeric / t.cnt) * 100, 1)
    else 0.0
  end as bp_presence_pct
from pick_agg p
full outer join ban_agg b on p.role_id = b.role_id
cross join total_bp_mode t
order by total_picks desc, win_rate_pct desc, ban_count desc;

-- 5. 统计视图：按玩家昵称聚合总场次、胜场、胜率、累计净胜分与最常使用角色
create or replace view public.v_player_stats as
with player_agg as (
  select
    mp.player_name,
    count(*)::bigint as total_games,
    count(*) filter (where mp.is_winner)::bigint as wins,
    coalesce(sum(mp.score_delta), 0)::numeric(10,1) as total_score
  from public.match_players mp
  group by mp.player_name
),
fav_role as (
  select distinct on (player_name)
    player_name,
    role_id as favorite_role_id,
    role_name as favorite_role_name
  from (
    select
      player_name,
      role_id,
      max(role_name) as role_name,
      count(*) as cnt
    from public.match_players
    group by player_name, role_id
  ) sub
  order by player_name, cnt desc, role_name asc
)
select
  pa.player_name,
  pa.total_games,
  pa.wins,
  case
    when pa.total_games > 0
      then round((pa.wins::numeric / pa.total_games::numeric) * 100, 1)
    else 0.0
  end as win_rate_pct,
  pa.total_score,
  fr.favorite_role_id,
  fr.favorite_role_name
from player_agg pa
left join fav_role fr on fr.player_name = pa.player_name
order by wins desc, win_rate_pct desc, total_games desc;

-- ============================================================
-- 升级 SQL（已有数据库执行一次；新建数据库直接跑上面全部即可）
-- 2026-12-14 纯 BP 模拟器：mode 增加 'bp'、matches 增加 note 列、BP 统计口径并入纯 BP 局
-- ============================================================
alter table public.matches drop constraint if exists matches_mode_check;
alter table public.matches
  add constraint matches_mode_check check (mode in ('casual', 'match', 'bp'));
alter table public.matches add column if not exists note text;
-- 2026-12-16 纯 BP 联机大场房间整合 + 赛后致敬加分（+0.5/次）：
alter table public.matches add column if not exists bp_room_id text;
alter table public.matches add column if not exists game_no integer;
create index if not exists idx_matches_bp_room_id on public.matches (bp_room_id);

alter table public.match_players add column if not exists base_score numeric(8,1) not null default 0;
alter table public.match_players add column if not exists tribute_count integer not null default 0;
alter table public.match_players add column if not exists tribute_score numeric(8,1) not null default 0;
-- 视图 v_player_stats 依赖 score_delta 列，需先删后改类型再重建：
drop view if exists public.v_player_stats;
alter table public.match_players alter column score_delta type numeric(8,1) using score_delta::numeric(8,1);
-- 视图 v_role_bp_stats 与 v_player_stats 已在上方用 create or replace 定义；执行上方两段视图 SQL 即可生效。
