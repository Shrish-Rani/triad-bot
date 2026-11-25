alter table paper_orders add column if not exists confidence double precision;
alter table paper_orders add column if not exists month_tsi double precision;
alter table paper_orders add column if not exists month_stoch double precision;
alter table paper_orders add column if not exists target_price double precision;

create table if not exists paper_account (
  id integer primary key,
  cash double precision not null,
  started_at timestamptz not null default now()
);

insert into paper_account (id, cash)
select 1, 10000
where not exists (select 1 from paper_account where id = 1);

create table if not exists portfolio_snapshots (
  id integer generated always as identity primary key,
  at timestamptz not null,
  equity double precision not null,
  cash double precision not null,
  open_count integer not null
);

create table if not exists alerts (
  id integer generated always as identity primary key,
  at timestamptz not null,
  kind text not null,
  symbol text,
  message text not null,
  price double precision
);

create index if not exists alerts_at on alerts (at desc);
create index if not exists snapshots_at on portfolio_snapshots (at desc);
