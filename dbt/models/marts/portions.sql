-- `grams` is the weight of ONE unit. The unit is the longest alias that starts
-- the description; anything else is 'other' and keeps its description.
with matched as (
    select p.*, a.unit
    from {{ ref('stg_portions') }} as p
    left join {{ ref('unit_aliases') }} as a
        on starts_with(lower(p.description), a.alias)
        and not regexp_matches(substr(lower(p.description), length(a.alias) + 1, 1), '[a-z]')
    qualify row_number() over (partition by p.portion_id order by length(a.alias) desc) = 1
)

select
    matched.portion_id,
    matched.food_id,
    coalesce(matched.unit, 'other') as unit,
    matched.gram_weight / matched.amount as grams,
    matched.description
from matched
inner join {{ ref('foods') }} as f using (food_id)
