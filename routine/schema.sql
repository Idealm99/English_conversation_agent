create table if not exists cards (
  id bigint generated always as identity primary key,
  kind text not null check (kind in ('sentence', 'word')),
  day int,
  en text not null,
  ko text not null default '',
  created_at timestamptz not null default now()
);
-- tag: 'ngsl' = imported NGSL list, null = my own words
alter table cards add column if not exists tag text;
alter table cards add column if not exists known boolean not null default false;

-- ponytail: audio lives in Postgres as bytea (one store, no signing). Move to the Neon `uploads` bucket if it outgrows the DB quota.
create table if not exists recordings (
  id bigint generated always as identity primary key,
  day int,
  mime text not null,
  audio bytea not null,
  created_at timestamptz not null default now()
);

create table if not exists checks (
  date date not null,
  step text not null,
  primary key (date, step)
);

create table if not exists feeds (
  id bigint generated always as identity primary key,
  url text not null unique,
  title text not null default ''
);

create table if not exists podcasts (
  date date primary key,
  feed text not null default '',
  title text not null,
  url text not null,
  video_id text
);

create table if not exists messages (
  id bigint generated always as identity primary key,
  session uuid not null,
  character text not null,
  role text not null check (role in ('user', 'assistant')),
  content text not null,
  created_at timestamptz not null default now()
);
create index if not exists messages_session on messages (session, id);

insert into feeds (url, title) values
  ('https://podcasts.files.bbci.co.uk/p02pc9tn.rss', '6 Minute English'),
  ('https://feeds.megaphone.fm/allearsenglish', 'All Ears English Podcast'),
  ('https://www.youtube.com/feeds/videos.xml?channel_id=UCHaHD477h-FeBbVh9Sh7syA', 'BBC Learning English (YouTube)')
on conflict (url) do nothing;
