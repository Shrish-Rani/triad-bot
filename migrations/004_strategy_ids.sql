alter table paper_orders add column if not exists strategy_id text;

update paper_orders
set strategy_id = case
  when reason ilike '%weekly true strength%' then 'weekly-v1'
  else 'monthly-v1'
end
where strategy_id is null;
