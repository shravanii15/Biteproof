create table if not exists users (
    user_id uuid primary key default gen_random_uuid(),
    google_sub text not null unique,
    name text not null,
    created_at timestamptz not null default now()
);

-- only a hash of each session token is stored
create table if not exists sessions (
    token_hash text primary key,
    user_id uuid not null references users on delete cascade,
    expires_at timestamptz not null
);

create table if not exists meals (
    meal_id uuid primary key default gen_random_uuid(),
    user_id uuid not null references users on delete cascade,
    eaten_at timestamptz not null default now(),
    source text not null check (source in ('text', 'recipe', 'menu', 'search'))
);
alter table meals add column if not exists name text;
create index if not exists meals_user_time on meals (user_id, eaten_at);

create table if not exists meal_items (
    item_id bigint generated always as identity primary key,
    meal_id uuid not null references meals on delete cascade,
    user_id uuid not null references users on delete cascade,
    food_id bigint not null,
    amount double precision not null,
    unit text not null,
    grams double precision not null check (grams > 0),
    grams_low double precision not null,
    grams_high double precision not null,
    match_score double precision,
    confidence text not null check (confidence in ('high', 'medium', 'low'))
);

grant usage on schema public to calorie_app;
grant select, insert, delete on users, sessions, meals, meal_items to calorie_app;
grant update (name) on users to calorie_app;

alter table meals enable row level security;
alter table meal_items enable row level security;

drop policy if exists own_meals on meals;
create policy own_meals on meals to calorie_app
    using (user_id = nullif(current_setting('app.user_id', true), '')::uuid);
drop policy if exists own_items on meal_items;
create policy own_items on meal_items to calorie_app
    using (user_id = nullif(current_setting('app.user_id', true), '')::uuid)
    with check (
        user_id = nullif(current_setting('app.user_id', true), '')::uuid
        and exists (select 1 from meals m where m.meal_id = meal_items.meal_id)
    );

create table if not exists profiles (
    user_id uuid primary key references users on delete cascade,
    sex text not null,
    age int not null,
    height_cm double precision not null,
    weight_kg double precision not null,
    activity text not null,
    goal text not null
);
grant select, insert, update, delete on profiles to calorie_app;
alter table profiles enable row level security;
drop policy if exists own_profile on profiles;
create policy own_profile on profiles to calorie_app
    using (user_id = nullif(current_setting('app.user_id', true), '')::uuid);

-- a saved dish: the whole batch, and how many servings it makes
create table if not exists recipes (
    recipe_id uuid primary key default gen_random_uuid(),
    user_id uuid not null references users on delete cascade,
    name text not null,
    servings double precision not null check (servings > 0),
    items jsonb not null
);
grant select, insert, delete on recipes to calorie_app;
alter table recipes enable row level security;
drop policy if exists own_recipes on recipes;
create policy own_recipes on recipes to calorie_app
    using (user_id = nullif(current_setting('app.user_id', true), '')::uuid);

-- where to send Bitey's reminders, and when
create table if not exists push_subscriptions (
    user_id uuid not null references users on delete cascade,
    endpoint text not null,
    p256dh text not null,
    auth text not null,
    timezone text not null,
    slots jsonb not null,
    sent jsonb not null default '{}',
    primary key (user_id, endpoint)
);
grant select, insert, update, delete on push_subscriptions to calorie_app;
alter table push_subscriptions enable row level security;
drop policy if exists own_pushes on push_subscriptions;
create policy own_pushes on push_subscriptions to calorie_app
    using (user_id = nullif(current_setting('app.user_id', true), '')::uuid);

-- the scheduled sender has no signed-in user; this is its only view across users
create or replace function reminder_targets()
returns table (user_id uuid, endpoint text, p256dh text, auth text, timezone text,
               slots jsonb, sent jsonb, last_meal timestamptz)
language sql security definer set search_path = public as $$
    select p.user_id, p.endpoint, p.p256dh, p.auth, p.timezone, p.slots, p.sent,
           (select max(m.eaten_at) from meals m where m.user_id = p.user_id)
    from push_subscriptions p
$$;
revoke all on function reminder_targets() from public;
grant execute on function reminder_targets() to calorie_app;

-- Taste Passport: dishes and meals the user liked or didn't
create table if not exists tastes (
    user_id uuid not null references users on delete cascade,
    name text not null,
    ingredients text not null,
    liked boolean not null,
    primary key (user_id, name)
);
grant select, insert, update, delete on tastes to calorie_app;
alter table tastes enable row level security;
drop policy if exists own_tastes on tastes;
create policy own_tastes on tastes to calorie_app
    using (user_id = nullif(current_setting('app.user_id', true), '')::uuid);
