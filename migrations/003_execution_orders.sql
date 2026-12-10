create table if not exists execution_orders (
  signal_id text primary key,
  paper_order_id integer not null,
  symbol text not null,
  side text not null,
  quantity text not null,
  order_type text not null,
  limit_price text,
  time_in_force text not null,
  depends_on text,
  role text not null,
  cancel_signal_id text,
  status text not null default 'pending',
  created_at timestamptz not null
);

create index if not exists execution_orders_pending
  on execution_orders (created_at)
  where status = 'pending';
