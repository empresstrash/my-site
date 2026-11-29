create table if not exists booth_images (
  id text primary key,
  name text not null,
  content_type text not null,
  bytes integer not null,
  at bigint not null,
  data bytea not null,
  owner text not null default ''
);

alter table booth_images add column if not exists owner text not null default '';
