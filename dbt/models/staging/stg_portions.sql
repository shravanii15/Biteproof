-- Each dataset describes a portion differently:
--   foundation: amount + measure_unit name     ("1", "cup")
--   sr_legacy:  amount + free text in modifier ("1", "cup, chopped")
--   survey:     free text with the amount in it ("1 cup, cooked")
with portions as (
    select
        cast(p.id as bigint) as portion_id,
        cast(p.fdc_id as bigint) as food_id,
        try_cast(p.gram_weight as double) as gram_weight,
        case p.dataset
            when 'foundation' then concat_ws(', ', m.name, p.modifier)
            when 'sr_legacy' then p.modifier
            else regexp_replace(p.portion_description, '^[0-9.]+\s+', '')
        end as description,
        case p.dataset
            when 'survey'
                then coalesce(try_cast(regexp_extract(p.portion_description, '^[0-9.]+') as double), 1)
            else try_cast(p.amount as double)
        end as amount
    from {{ source('raw', 'food_portion') }} as p
    left join {{ source('raw', 'measure_unit') }} as m
        on m.dataset = p.dataset and m.id = p.measure_unit_id
)

select portions.*
from portions
inner join {{ ref('stg_foods') }} as f using (food_id)
where gram_weight > 0 and amount > 0 and description is not null and description != ''
