import os
import threading
import time
from contextlib import asynccontextmanager
from datetime import datetime
from functools import lru_cache
from pathlib import Path
from typing import Literal
from uuid import UUID

import duckdb
from fastapi import Cookie, Depends, FastAPI, HTTPException, Query, Response
from fastapi.staticfiles import StaticFiles
from psycopg.types.json import Jsonb
from pydantic import AwareDatetime, BaseModel, Field

from calorie_tracker import auth, db, gemini, menu, reminders, taste
from calorie_tracker.portions import convert_portion
from calorie_tracker.search import FoodIndex
from calorie_tracker.targets import PROTEIN_PER_KG, Profile, Targets, daily_targets

MACROS = ("kcal", "protein_g", "carbs_g", "fat_g", "fiber_g")
STATIC = Path(__file__).with_name("static")
PREFERRED = ("default", "medium", "each", "slice", "tbsp", "cup", "serving", "piece", "large", "small")

@asynccontextmanager
async def lifespan(_app: FastAPI):
    stop_clock = reminders.start_clock()
    yield
    if stop_clock:
        stop_clock.set()


app = FastAPI(title="Biteproof", lifespan=lifespan)


class Warehouse:
    def __init__(self, path: str):
        self.con = duckdb.connect(path, read_only=True)
        self.index = FoodIndex(self.con)
        self.lock = threading.Lock()  # one DuckDB connection, many request threads


@lru_cache
def warehouse() -> Warehouse:
    return Warehouse(os.environ.get("WAREHOUSE_PATH", "data/warehouse.duckdb"))


class Health(BaseModel):
    status: Literal["ok"] = "ok"


class Config(BaseModel):
    google_client_id: str | None


class SignIn(BaseModel):
    credential: str


class Me(BaseModel):
    name: str


class Nutrients(BaseModel):
    kcal: float
    protein_g: float
    carbs_g: float
    fat_g: float
    fiber_g: float | None  # null when USDA has no value


class FoodResult(Nutrients):
    """Values are per 100 g."""

    food_id: int
    name: str
    data_type: str
    score: float


class Portion(BaseModel):
    unit: str
    label: str
    grams: float


class ItemIn(BaseModel):
    food_id: int
    amount: float = Field(gt=0, le=10000)
    unit: str = Field(min_length=1, max_length=200)
    match_score: float | None = Field(default=None, ge=0, le=1)
    # for estimated weights (menu dishes) logged in grams
    grams_low: float | None = Field(default=None, ge=0, le=10000)
    grams_high: float | None = Field(default=None, ge=0, le=10000)


class MealIn(BaseModel):
    items: list[ItemIn] = Field(min_length=1, max_length=50)
    eaten_at: AwareDatetime | None = None
    source: Literal["search", "menu", "photo"] = "search"
    name: str | None = Field(default=None, max_length=80)


class MenuPhoto(BaseModel):
    mime_type: Literal["image/jpeg", "image/png", "image/webp"]
    data: str = Field(min_length=100, max_length=6_000_000)  # base64
    more: list[str] = Field(default=[], max_length=3)  # further pages, same type


class Item(Nutrients):
    food_id: int
    name: str
    amount: float
    unit: str
    grams: float
    grams_low: float
    grams_high: float
    confidence: str


class Meal(BaseModel):
    meal_id: UUID
    eaten_at: datetime
    name: str | None
    items: list[Item]


@app.get("/health")
def health() -> Health:
    return Health()


@app.get("/health/db")
def database_health(response: Response) -> dict[str, str]:
    problem = db.diagnose()
    if problem != "ok":
        response.status_code = 503
    return {"database": problem}


@app.get("/api/config")
def config() -> Config:
    return Config(google_client_id=os.environ.get("GOOGLE_CLIENT_ID"))


@app.post("/api/auth/google")
def sign_in(body: SignIn, response: Response) -> Me:
    claims = auth.verify_google_token(body.credential)
    token = auth.start_session(claims)
    response.set_cookie(
        auth.COOKIE, token, max_age=int(auth.SESSION_LIFE.total_seconds()),
        httponly=True, secure=True, samesite="lax",
    )
    return Me(name=claims.get("given_name") or claims.get("name") or "friend")


@app.post("/api/auth/logout", status_code=204)
def sign_out(response: Response, session: str | None = Cookie(default=None)) -> None:
    if session:
        auth.end_session(session)
    response.delete_cookie(auth.COOKIE)


@app.get("/api/me")
def me(user: dict = Depends(auth.current_user)) -> Me:
    return Me(name=user["name"])


@app.delete("/api/me", status_code=204)
def delete_account(response: Response, user: dict = Depends(auth.current_user)) -> None:
    with db.connect(user["user_id"]) as con:
        con.execute("delete from users where user_id = %s", [user["user_id"]])
    response.delete_cookie(auth.COOKIE)


class ProfileOut(BaseModel):
    profile: Profile | None
    targets: Targets | None


def _with_targets(profile: Profile | None) -> ProfileOut:
    return ProfileOut(profile=profile, targets=profile and daily_targets(profile))


@app.get("/api/profile")
def get_profile(user: dict = Depends(auth.current_user)) -> ProfileOut:
    with db.connect(user["user_id"]) as con:
        row = con.execute(
            """select sex, age, height_cm, weight_kg, activity, goal
               from profiles where user_id = %s""",
            [user["user_id"]],
        ).fetchone()
    return _with_targets(Profile(**row) if row else None)


@app.put("/api/profile")
def save_profile(profile: Profile, user: dict = Depends(auth.current_user)) -> ProfileOut:
    with db.connect(user["user_id"]) as con:
        con.execute(
            """insert into profiles (user_id, sex, age, height_cm, weight_kg, activity, goal)
               values (%(user_id)s, %(sex)s, %(age)s, %(height_cm)s, %(weight_kg)s, %(activity)s, %(goal)s)
               on conflict (user_id) do update set sex = excluded.sex, age = excluded.age,
                   height_cm = excluded.height_cm, weight_kg = excluded.weight_kg,
                   activity = excluded.activity, goal = excluded.goal""",
            {"user_id": user["user_id"], **profile.model_dump()},
        )
    return _with_targets(profile)


@app.post("/api/profile/preview")
def preview_targets(profile: Profile, user: dict = Depends(auth.current_user)) -> dict[str, Targets]:
    """What each goal would mean for this body. Nothing is stored."""
    return {
        goal: daily_targets(profile.model_copy(update={"goal": goal})) for goal in PROTEIN_PER_KG
    }


@app.delete("/api/profile", status_code=204)
def delete_profile(user: dict = Depends(auth.current_user)) -> None:
    with db.connect(user["user_id"]) as con:
        con.execute("delete from profiles where user_id = %s", [user["user_id"]])


class RecipeIn(BaseModel):
    name: str = Field(min_length=1, max_length=80)
    servings: float = Field(gt=0, le=100)
    items: list[ItemIn] = Field(min_length=1, max_length=50)


class Recipe(BaseModel):
    recipe_id: UUID
    name: str
    servings: float
    per_serving: Nutrients


def _totals(items: list[dict], servings: float) -> Nutrients:
    """Per-serving totals from stored grams; numbers are looked up, never stored."""
    foods = warehouse().index.foods
    totals = {}
    for key in MACROS:
        values = [(getattr(foods[i["food_id"]], key), i["grams"]) for i in items if i["food_id"] in foods]
        missing = any(v is None for v, _ in values)
        totals[key] = None if missing else sum(v * g for v, g in values) / 100 / servings
    return Nutrients(**totals)


@app.get("/api/recipes")
def list_recipes(user: dict = Depends(auth.current_user)) -> list[Recipe]:
    with db.connect(user["user_id"]) as con:
        rows = con.execute(
            "select * from recipes where user_id = %s order by name", [user["user_id"]]
        ).fetchall()
    return [
        Recipe(recipe_id=r["recipe_id"], name=r["name"], servings=r["servings"],
               per_serving=_totals(r["items"], r["servings"]))
        for r in rows
    ]


@app.post("/api/recipes", status_code=201)
def save_recipe(body: RecipeIn, user: dict = Depends(auth.current_user)) -> dict[str, UUID]:
    items = []
    for item in body.items:
        grams, low, high = _grams(item)
        items.append({"food_id": item.food_id, "grams": grams, "grams_low": low, "grams_high": high})
    with db.connect(user["user_id"]) as con:
        row = con.execute(
            """insert into recipes (user_id, name, servings, items)
               values (%s, %s, %s, %s) returning recipe_id""",
            [user["user_id"], body.name.strip(), body.servings, Jsonb(items)],
        ).fetchone()
    return {"recipe_id": row["recipe_id"]}


@app.post("/api/recipes/{recipe_id}/log", status_code=201)
def log_recipe(
    recipe_id: UUID, servings: float = Query(default=1, gt=0, le=20),
    user: dict = Depends(auth.current_user),
) -> dict[str, UUID]:
    with db.connect(user["user_id"]) as con:
        recipe = con.execute(
            "select * from recipes where recipe_id = %s and user_id = %s",
            [recipe_id, user["user_id"]],
        ).fetchone()
    if not recipe:
        raise HTTPException(404, "Recipe not found")
    share = servings / recipe["servings"]
    meal = MealIn(source="search", name=recipe["name"], items=[
        ItemIn(food_id=i["food_id"], unit="g", amount=i["grams"] * share,
               grams_low=i["grams_low"] * share, grams_high=i["grams_high"] * share)
        for i in recipe["items"]
    ])
    return log_meal(meal, user)


@app.delete("/api/recipes/{recipe_id}", status_code=204)
def delete_recipe(recipe_id: UUID, user: dict = Depends(auth.current_user)) -> None:
    with db.connect(user["user_id"]) as con:
        deleted = con.execute(
            "delete from recipes where recipe_id = %s and user_id = %s", [recipe_id, user["user_id"]]
        ).rowcount
    if not deleted:
        raise HTTPException(404, "Recipe not found")


@app.get("/api/foods")
def search_foods(
    q: str = Query(min_length=1, max_length=100), user: dict = Depends(auth.current_user)
) -> list[FoodResult]:
    return [
        FoodResult(
            food_id=m.food.food_id, name=m.food.name, data_type=m.food.data_type, score=m.score,
            **{k: getattr(m.food, k) for k in MACROS},
        )
        for m in warehouse().index.search(q, limit=20)
    ]


@app.get("/api/foods/{food_id}")
def food_detail(food_id: int, user: dict = Depends(auth.current_user)) -> FoodResult:
    food = warehouse().index.foods.get(food_id)
    if food is None:
        raise HTTPException(404, "Unknown food")
    return FoodResult(
        food_id=food.food_id, name=food.name, data_type=food.data_type, score=1,
        **{k: getattr(food, k) for k in MACROS},
    )


@app.get("/api/foods/{food_id}/portions")
def food_portions(food_id: int, user: dict = Depends(auth.current_user)) -> list[Portion]:
    store = warehouse()
    if food_id not in store.index.foods:
        raise HTTPException(404, "Unknown food")
    with store.lock:
        rows = store.con.execute(
            "select unit, description, grams from portions where food_id = ? order by portion_id",
            [food_id],
        ).fetchall()
    # the most everyday portion comes first, because the app pre-selects it
    rows.sort(key=lambda r: PREFERRED.index(r[0]) if r[0] in PREFERRED else len(PREFERRED))
    # `unit` is what to send back when logging: the exact portion the user picked
    portions: dict[str, Portion] = {}
    for _, description, grams in rows:
        portions.setdefault(description, Portion(unit=description, label=description, grams=grams))
    return [*portions.values(), Portion(unit="g", label="grams", grams=1)]


def _convert(item: ItemIn):
    store = warehouse()
    if item.food_id not in store.index.foods:
        raise HTTPException(422, f"Unknown food {item.food_id}")
    with store.lock:
        # an exact USDA portion beats a generic unit such as "slice"
        row = store.con.execute(
            """select grams from portions where food_id = ? and description = ?
               order by portion_id limit 1""",
            [item.food_id, item.unit],
        ).fetchone()
        if row:
            grams = item.amount * row[0]
            return grams, grams, grams
        result = convert_portion(store.con, item.food_id, item.amount, item.unit)
    if result is None:
        raise HTTPException(422, f"Cannot convert '{item.unit}' for food {item.food_id}")
    return result.grams, result.low, result.high


def _grams(item: ItemIn):
    grams, low, high = _convert(item)
    if item.unit == "g":
        low, high = min(item.grams_low or grams, grams), max(item.grams_high or grams, grams)
    return grams, low, high


# the free AI allowance is shared by everyone; this resets when the server restarts
SCANS_PER_DAY = 10
_scans: dict[tuple, int] = {}


def _scan(photo: MenuPhoto, user: dict, prompt: str) -> dict:
    key = (user["user_id"], time.strftime("%Y-%m-%d", time.gmtime()))
    if _scans.get(key, 0) >= SCANS_PER_DAY:
        raise HTTPException(429, f"You've used your {SCANS_PER_DAY} photo scans for today")
    _scans[key] = _scans.get(key, 0) + 1
    try:
        dishes = menu.analyze(
            warehouse().index, [(photo.mime_type, d) for d in [photo.data, *photo.more]], prompt
        )
    except gemini.AIUnavailable as error:
        _scans[key] -= 1
        raise HTTPException(503, str(error)) from None
    return {"dishes": dishes, "scans_left": SCANS_PER_DAY - _scans[key]}


@app.post("/api/menu")
def scan_menu(photo: MenuPhoto, user: dict = Depends(auth.current_user)) -> dict:
    return _scan(photo, user, menu.READ_PROMPT)


@app.post("/api/plate")
def scan_plate(photo: MenuPhoto, user: dict = Depends(auth.current_user)) -> dict:
    return _scan(photo, user, menu.PLATE_PROMPT)


def _confidence(grams: float, low: float, high: float) -> str:
    """How much the USDA portion sizes disagree."""
    spread = (high - low) / grams
    return "high" if spread <= 0.1 else "medium" if spread <= 0.5 else "low"


@app.post("/api/meals", status_code=201)
def log_meal(body: MealIn, user: dict = Depends(auth.current_user)) -> dict[str, UUID]:
    converted = [(item, _grams(item)) for item in body.items]
    with db.connect(user["user_id"]) as con:
        meal_id = con.execute(
            """insert into meals (user_id, eaten_at, source, name)
               values (%s, coalesce(%s, now()), %s, %s) returning meal_id""",
            [user["user_id"], body.eaten_at, "recipe" if body.source == "photo" else body.source,
             body.name],
        ).fetchone()["meal_id"]
        for item, (grams, low, high) in converted:
            con.execute(
                """insert into meal_items (meal_id, user_id, food_id, amount, unit, grams,
                       grams_low, grams_high, match_score, confidence)
                   values (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s)""",
                [meal_id, user["user_id"], item.food_id, item.amount, item.unit, grams,
                 low, high, item.match_score, _confidence(grams, low, high)],
            )
    return {"meal_id": meal_id}


@app.get("/api/meals")
def list_meals(
    start: AwareDatetime, end: AwareDatetime, user: dict = Depends(auth.current_user)
) -> list[Meal]:
    with db.connect(user["user_id"]) as con:
        rows = con.execute(
            """select m.meal_id, m.eaten_at, m.name, i.food_id, i.amount, i.unit, i.grams,
                      i.grams_low, i.grams_high, i.confidence
               from meals m join meal_items i using (meal_id)
               where m.user_id = %s and m.eaten_at >= %s and m.eaten_at < %s
               order by m.eaten_at desc, i.item_id""",
            [user["user_id"], start, end],
        ).fetchall()
    foods = warehouse().index.foods
    meals: dict[UUID, Meal] = {}
    for row in rows:
        meal = meals.setdefault(
            row["meal_id"],
            Meal(meal_id=row["meal_id"], eaten_at=row["eaten_at"], name=row["name"], items=[]),
        )
        food = foods.get(row["food_id"])
        if food is None:  # dropped by a later USDA release
            continue
        nutrients = {
            k: None if getattr(food, k) is None else getattr(food, k) * row["grams"] / 100
            for k in MACROS
        }
        fields = {k: row[k] for k in ("food_id", "amount", "unit", "grams", "grams_low", "grams_high", "confidence")}
        meal.items.append(Item(name=food.name, **fields, **nutrients))
    return list(meals.values())


@app.delete("/api/meals/{meal_id}", status_code=204)
def delete_meal(meal_id: UUID, user: dict = Depends(auth.current_user)) -> None:
    with db.connect(user["user_id"]) as con:
        deleted = con.execute(
            "delete from meals where meal_id = %s and user_id = %s", [meal_id, user["user_id"]]
        ).rowcount
    if not deleted:
        raise HTTPException(404, "Meal not found")


app.include_router(reminders.router)
app.include_router(taste.router)

if STATIC.is_dir():
    app.mount("/", StaticFiles(directory=STATIC, html=True), name="static")
