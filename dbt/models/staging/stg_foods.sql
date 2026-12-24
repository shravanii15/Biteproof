-- Real food entries only: Foundation also ships lab samples and acquisitions.
with categories as (
    select dataset, id as category_id, description as category
    from {{ source('raw', 'food_category') }}
    union all
    select dataset, wweia_food_category as category_id, wweia_food_category_description
    from {{ source('raw', 'wweia_food_category') }}
)

select
    cast(f.fdc_id as bigint) as food_id,
    f.dataset,
    trim(f.description) as name,
    f.data_type,
    c.category,
    try_cast(f.publication_date as date) as published_on
from {{ source('raw', 'food') }} as f
left join categories as c
    on c.dataset = f.dataset and c.category_id = f.food_category_id
where f.data_type in ('foundation_food', 'sr_legacy_food', 'survey_fndds_food')
