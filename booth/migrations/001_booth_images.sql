create table if not exists booth_images (
  id text primary key,
  name text not null,
  content_type text not null,
  bytes integer not null,
  at bigint not null,
  data bytea not null
);
