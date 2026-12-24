-- One row per food name. Among duplicates keep the entry with the most complete
-- macros, then Foundation > SR Legacy > Survey, then the newest.
with completeness as (
    select
        food_id,
        count(*) filter (where nutrient in ('kcal', 'protein_g', 'carbs_g', 'fat_g')) as macros
    from {{ ref('stg_food_nutrients') }}
    group by food_id
)

select
    f.food_id,
    f.name,
    f.data_type,
    f.category,
    case
        when regexp_matches(lower(f.name), '\b(raw|uncooked)\b') then 'raw'
        when regexp_matches(
            lower(f.name),
            '\b(cooked|boiled|baked|fried|roasted|grilled|steamed|braised|broiled|stewed|sauteed|microwaved)\b'
        ) then 'cooked'
        else 'unspecified'
    end as prep_state,
    coalesce(c.macros, 0) = 4 as has_all_macros
from {{ ref('stg_foods') }} as f
left join completeness as c using (food_id)
qualify row_number() over (
    partition by lower(f.name)
    order by
        coalesce(c.macros, 0) desc,
        case f.dataset when 'foundation' then 1 when 'sr_legacy' then 2 else 3 end,
        f.published_on desc nulls last,
        f.food_id desc
) = 1
