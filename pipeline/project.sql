-- Run after the migrations. Each view reads only the active workspace.
begin;

create or replace function atlas_tenant()
returns text language sql stable as $$
  select nullif(current_setting('app.tenant_id', true), '')
$$;

-- A first import can turn empty tables into thousands of rows before the
-- next automatic analysis. Allow just this fixed operation, without granting
-- the runtime role general table maintenance privileges.
create or replace function atlas_analyze_import()
returns void language sql security definer set search_path = pg_catalog, pg_temp as $$
  analyze public.dataset_rows, public.dataset_versions
$$;
revoke all on function atlas_analyze_import() from public;
grant execute on function atlas_analyze_import() to app_runtime;

create or replace view atlas_current_versions as
select distinct on (v.dataset_id)
       v.dataset_id, v.id as version_id, v.workspace_id
  from dataset_versions v
 where v.workspace_id = atlas_tenant()
   and exists (select 1 from dataset_rows r
                where r.workspace_id = v.workspace_id and r.version_id = v.id)
 order by v.dataset_id, v.created_at desc;

-- Keep even long names within the entity route's identifier limit.
create or replace function atlas_place_code(name text)
returns text language sql immutable as $$
  select 'up-' || md5(nullif(lower(btrim(name)), ''))
$$;

-- Resolve locations across all current events before filtering. Cluster each
-- distinct observation once, even when many events share its coordinates.
create or replace view atlas_event_points as
  with points as (
    select atlas_place_code(place_name) as place_key,
           atlas_place_code(district_name) as district_key,
           lat, lon, array_agg(r.id) as events
      from dataset_rows r
      join atlas_current_versions c on c.version_id = r.version_id
     where r.workspace_id = atlas_tenant() and r.kind = 'event'
     group by place_name, district_name, lat, lon
  ), sites as (
    select points.*,
           -- Signed millionths of a degree keep the full code under 64 characters.
           -- Separate sites are at least 0.01 degrees apart. A partial point
           -- has no suffix because concatenation with null returns null.
           '-' || round(lat * 1000000)::int || '_' || round(lon * 1000000)::int as suffix,
           -- A site allows small differences in recorded positions. A district
           -- spans many sites. Two degrees between neighbours allows gaps
           -- of more than a hundred kilometres across a rural district while
           -- separating namesakes in distant regions.
           st_clusterdbscan(case when place_key is not null then st_makepoint(lon, lat) end, 0.01, 1) over (
             partition by place_key order by lat, lon
           ) as site,
           st_clusterdbscan(case when district_key is not null then st_makepoint(lon, lat) end, 2, 1) over (
             partition by district_key order by lat, lon
           ) as region
      from points
  ), locations as (
    -- Cluster numbers change when a namesake appears. Use the southernmost
    -- observation in each group, breaking ties to the west. Missing points
    -- sort last and inherit the sole anchor, never one of several.
    select events, place_key, site, district_key,
           district_key || case
             when region is not null then first_value(suffix) over (partition by district_key, region order by lat, lon)
             when min(region) over districts <> max(region) over districts then null
             else coalesce(first_value(suffix) over (districts order by region, lat, lon), '') end as district_code,
           place_key || case
             when site is not null then first_value(suffix) over (partition by place_key, site order by lat, lon)
             when min(site) over places <> max(site) over places then null
             else coalesce(first_value(suffix) over (places order by site, lat, lon), '') end as place_code,
           max(site) over places is not null as has_coordinates
      from sites
    window places as (partition by place_key), districts as (partition by district_key)
  )
  select e.*, l.place_key, l.district_code, l.site,
         -- A known place name cannot disambiguate a missing district point.
         case when l.district_key is null or l.district_code is not null
              then l.place_code end as place_code,
         l.has_coordinates
    from locations l cross join lateral unnest(l.events) event(id)
    join dataset_rows e on e.id = event.id and e.workspace_id = atlas_tenant();

create or replace view atlas_places as
  select r.workspace_id,
         loc.code,
         min(btrim(loc.name))                as name,
         null::text                          as place_type,
         avg(r.lat) filter (where r.lon is not null) as lat,
         avg(r.lon) filter (where r.lat is not null) as lon,
         case when loc.kind = 'place' then 'uploaded' else 'derived' end as accuracy,
         min(r.year)::text                   as year_from,
         max(r.year)::text                   as year_to,
         loc.kind,
         loc.kind = 'place'                  as exact,
         case when loc.kind = 'place' then count(*)
              else count(distinct r.place_code) end::int as derived_from
    from atlas_event_points r
    cross join lateral (values ('place', r.place_code, r.place_name),
                               ('district', r.district_code, r.district_name)) loc(kind, code, name)
   where loc.code is not null
   group by r.workspace_id, loc.kind, loc.code;

create or replace view atlas_events as
  select r.workspace_id,
         r.id::text                                        as source_id,
         r.person_id                                       as convict_id,
         r.year,
         r.occurred_on,
         r.place_code,
         'place'                                           as place_kind,
         r.district_code,
         r.district_name,
         r.extra->>'bench'                                 as bench,
         case when r.extra->>'initials' <> ''
              then array[r.extra->>'initials'] end         as magistrate_initials,
         case when r.official_name is not null and r.official_name <> ''
              then array[r.official_name] end              as magistrate_ids,
         r.source_ref,
         r.place_code is not null and r.has_coordinates as placed
    from atlas_event_points r;

create or replace view atlas_event_magistrates as
  select r.workspace_id,
         r.id::text                                        as source_id,
         r.year,
         r.district_code,
         r.person_id                                       as convict_id,
         r.official_name                                   as magistrate_key,
         r.official_name                                   as magistrate_person
    from atlas_event_points r
   where r.official_name is not null and r.official_name <> '';

create or replace view atlas_people as
  select r.workspace_id, r.person_id,
         -- A `person` file is authoritative for a name; an `event` file only
         -- repeats it. Preferring the first means a typo in one offence row
         -- cannot rename somebody.
         (array_agg(r.person_name order by (r.kind = 'person') desc))[1] as name,
         (array_agg(r.description order by (r.kind = 'person') desc)
            filter (where r.kind = 'person'))[1] as detail
    from dataset_rows r
    join atlas_current_versions c on c.version_id = r.version_id
   where r.workspace_id = atlas_tenant()
     and r.kind in ('person', 'event')
     and r.person_id is not null and r.person_id <> ''
     and r.person_name is not null and r.person_name <> ''
   group by r.workspace_id, r.person_id;

create or replace view atlas_officials as
  select workspace_id, name as person_id, name,
         -- The last word, which is the surname in every name shaped like one.
         regexp_replace(name, '^.*\s', '') as family,
         position, jurisdiction,
         extra->>'nature' as nature, extra->>'appointed_date' as appointed,
         extra->>'initials' as initials, source,
         extra->>'remarks' as remarks
    from (
      -- An `official` file describes them; an `event` file only names them.
      -- On an event, person_name is the subject, never the official.
      select r.workspace_id,
             case when r.kind = 'official' then r.person_name else r.official_name end as name,
             (array_agg(r.extra) filter (where r.kind = 'official'))[1] as extra,
             (array_agg(r.description order by (r.kind = 'official') desc)
                filter (where r.kind = 'official'))[1] as position,
             (array_agg(r.place_name order by (r.kind = 'official') desc)
                filter (where r.kind = 'official'))[1] as jurisdiction,
             (array_agg(r.source_ref) filter (where r.kind = 'official'))[1] as source
        from dataset_rows r
        join atlas_current_versions c on c.version_id = r.version_id
       where r.workspace_id = atlas_tenant()
         and ((r.kind = 'official' and r.person_name <> '')
           or (r.kind = 'event' and r.official_name <> ''))
       group by 1, 2
    ) u;

create or replace view atlas_voyages as
  select r.workspace_id,
         r.person_id                          as voyage_id,
         r.person_name                        as ship,
         r.place_name                         as arrival_port,
         r.description                        as route,
         r.year,
         r.occurred_on                        as departed_on,
         r.source_ref,
         r.extra
    from dataset_rows r
    join atlas_current_versions c on c.version_id = r.version_id
   where r.workspace_id = atlas_tenant()
     and r.kind = 'voyage';

create or replace view atlas_person_voyages as
  select r.workspace_id,
         r.person_id,
         r.description as voyage_id,
         r.occurred_on as arrived_on,
         r.year
    from dataset_rows r
    join atlas_current_versions c on c.version_id = r.version_id
   where r.workspace_id = atlas_tenant()
     and r.kind = 'journey'
     and r.person_id is not null and r.description is not null;

commit;
