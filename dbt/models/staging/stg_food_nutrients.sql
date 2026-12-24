-- Survey (FNDDS) identifies nutrients by the legacy nutrient number (208),
-- the other datasets by nutrient id (1008). Where a food has several codes for
-- one nutrient, the lowest priority number wins.
with codes (dataset, code, nutrient, priority) as (
    values
    {% for dataset in ['foundation', 'sr_legacy'] %}
        ('{{ dataset }}', '1008', 'kcal', 1),
        ('{{ dataset }}', '2047', 'kcal', 2),
        ('{{ dataset }}', '2048', 'kcal', 3),
        ('{{ dataset }}', '1003', 'protein_g', 1),
        ('{{ dataset }}', '1004', 'fat_g', 1),
        ('{{ dataset }}', '1085', 'fat_g', 2),
        ('{{ dataset }}', '1005', 'carbs_g', 1),
        ('{{ dataset }}', '1050', 'carbs_g', 2),
        ('{{ dataset }}', '1079', 'fiber_g', 1),
    {% endfor %}
        ('survey', '208', 'kcal', 1),
        ('survey', '203', 'protein_g', 1),
        ('survey', '204', 'fat_g', 1),
        ('survey', '205', 'carbs_g', 1),
        ('survey', '291', 'fiber_g', 1)
)

select
    cast(n.fdc_id as bigint) as food_id,
    c.nutrient,
    -- "by difference" values can come out slightly below zero
    greatest(arg_min(cast(n.amount as double), c.priority), 0) as amount_per_100g
from {{ source('raw', 'food_nutrient') }} as n
inner join codes as c
    on c.dataset = n.dataset and c.code = n.nutrient_id
inner join {{ ref('stg_foods') }} as f
    on f.food_id = cast(n.fdc_id as bigint)
where try_cast(n.amount as double) is not null
group by all
