-- First stop scheduler and revert the application. Retain all journal and settings.
begin;
drop trigger if exists sx21_manual on public.material_prices;
update public.sx21_state set doc=(doc - 'follow') || '{"config":{"auto":false}}',rev=rev+1 where bucket='market';
revoke execute on function public.sx21(text,jsonb) from public;
commit;