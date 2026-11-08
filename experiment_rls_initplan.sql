-- EXPERIMENT (local Docker Supabase only): same RLS rules as 0001_init.sql,
-- but is_admin() / current_customer_id() are wrapped in (select ...).
-- Postgres then evaluates them ONCE per query (InitPlan) instead of once
-- per row. Access rules are unchanged: who can see what stays the same.
-- Used for the "optimize and retest" run (load-50vu-rls-opt).
do $$
declare t text;
begin
  foreach t in array array['customers','boxes','batches','batch_photos','items',
                           'batch_bills','tax_bills','notifications'] loop
    execute format('alter policy %I on %I using ((select is_admin())) with check ((select is_admin()))',
                   'admin all ' || t, t);
  end loop;
end $$;
alter policy "admin updates estimator_config" on estimator_config
  using ((select is_admin())) with check ((select is_admin()));

alter policy "customer reads self" on customers using (auth_user_id = (select auth.uid()));
alter policy "customer reads own boxes" on boxes using (
  exists (select 1 from batches b join items i on i.batch_id = b.id
          where b.box_id = boxes.id and i.customer_id = (select current_customer_id())));
alter policy "customer reads own batches" on batches using (
  exists (select 1 from items i where i.batch_id = batches.id and i.customer_id = (select current_customer_id())));
alter policy "customer reads own batch_photos" on batch_photos using (
  exists (select 1 from items i where i.batch_id = batch_photos.batch_id and i.customer_id = (select current_customer_id())));
alter policy "customer reads own items" on items using (customer_id = (select current_customer_id()));
alter policy "customer reads own batch_bills" on batch_bills using (customer_id = (select current_customer_id()));
alter policy "customer reads own tax_bills" on tax_bills using (customer_id = (select current_customer_id()));
alter policy "customer reads own notifications" on notifications using (customer_id = (select current_customer_id()));
alter policy "customer marks own notifications read" on notifications
  using (customer_id = (select current_customer_id())) with check (customer_id = (select current_customer_id()));
select 'RLS experiment applied' as status;
