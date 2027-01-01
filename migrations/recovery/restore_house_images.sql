-- 只恢复迁移后未被修改的图片。缺失行恢复为空图，不删除任何历史行。
begin;
update public.material_images m set image_url=coalesce(x.original,''),updated_at=coalesce(x.original_time,m.updated_at) from public.sx21_images_backup x
 where x.k=m.kind||':'||m.material||':'||m.tier and m.image_url=x.dest;
update public.equipment e set image_url=x.original from public.sx21_images_backup x
 where x.k='eq:'||e.id and e.image_url=x.dest;
commit;