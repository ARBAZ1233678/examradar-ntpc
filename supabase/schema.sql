-- Run in Supabase SQL Editor in the intended project. All application tables are server-only.
create table if not exists public.er_ntpc_sessions (
 token_hash text primary key, user_id uuid not null references auth.users(id) on delete cascade,
 email text not null, expires_at timestamptz not null, created_at timestamptz not null default now()
);
create table if not exists public.er_ntpc_orders (
 id text primary key, user_id uuid not null references auth.users(id) on delete restrict,
 mode text not null check (mode in ('test','live')), amount integer not null check(amount>0),
 currency text not null default 'INR' check(currency='INR'), access_days integer not null check(access_days>0),
 status text not null default 'created' check(status in ('created','paid','refunded')),
 payment_id text unique, created_at timestamptz not null default now(),
 paid_at timestamptz, expires_at timestamptz, refunded_at timestamptz
);
alter table public.er_ntpc_orders add column if not exists terms_version text;
create index if not exists er_ntpc_orders_user_idx on public.er_ntpc_orders(user_id,mode,status,expires_at);
create index if not exists er_ntpc_sessions_expiry_idx on public.er_ntpc_sessions(expires_at);
alter table public.er_ntpc_sessions enable row level security;
alter table public.er_ntpc_orders enable row level security;
revoke all on public.er_ntpc_sessions, public.er_ntpc_orders from anon, authenticated, public;
grant select,insert,update,delete on public.er_ntpc_sessions,public.er_ntpc_orders to service_role;
-- Paid fulfilment is atomic/idempotent. A refunded order can never be reactivated.
create or replace function public.er_ntpc_apply_payment(p_order text,p_mode text,p_payment text,p_amount integer,p_refunded boolean)
returns boolean language plpgsql security invoker set search_path=public as $$
declare changed integer;
begin
 if p_refunded then
   update public.er_ntpc_orders set status='refunded',payment_id=p_payment,refunded_at=coalesce(refunded_at,now())
     where id=p_order and mode=p_mode and amount=p_amount and (payment_id is null or payment_id=p_payment);
 else
   update public.er_ntpc_orders set status='paid',payment_id=p_payment,
     paid_at=coalesce(paid_at,now()),expires_at=coalesce(expires_at,now()+make_interval(days=>access_days))
     where id=p_order and mode=p_mode and amount=p_amount and status in ('created','paid') and (payment_id is null or payment_id=p_payment);
 end if;
 get diagnostics changed=row_count;
 return changed=1;
end;$$;
revoke all on function public.er_ntpc_apply_payment(text,text,text,integer,boolean) from public,anon,authenticated;
grant execute on function public.er_ntpc_apply_payment(text,text,text,integer,boolean) to service_role;
