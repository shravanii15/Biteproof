from typing import Literal

from fastapi import FastAPI
from pydantic import BaseModel


class Health(BaseModel):
    status: Literal["ok"] = "ok"


app = FastAPI(title="Grounded calorie tracker")


@app.get("/health")
def health() -> Health:
    return Health()
