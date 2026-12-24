-- A missing nutrient stays null. It is never filled in as zero.
select
    f.food_id,
    {% for nutrient in ['kcal', 'protein_g', 'carbs_g', 'fat_g', 'fiber_g'] %}
    max(n.amount_per_100g) filter (where n.nutrient = '{{ nutrient }}') as {{ nutrient }}{{ "," if not loop.last }}
    {% endfor %}
from {{ ref('foods') }} as f
left join {{ ref('stg_food_nutrients') }} as n using (food_id)
group by f.food_id
