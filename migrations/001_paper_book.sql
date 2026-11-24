create table if not exists paper_orders (
  id integer generated always as identity primary key,
  symbol text not null,
  name text not null,
  status text not null,
  entry_price double precision not null,
  entry_time timestamptz not null,
  shares double precision not null,
  entry_rsi double precision,
  entry_tsi double precision,
  entry_stoch double precision,
  reason text not null,
  headline text,
  exit_price double precision,
  exit_time timestamptz,
  exit_reason text,
  last_price double precision,
  last_price_time timestamptz
);

create unique index if not exists paper_orders_one_open
  on paper_orders (symbol)
  where status = 'open';
