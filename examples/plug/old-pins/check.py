"""Checks one order."""
from pydantic import BaseModel


class Order(BaseModel):
    item: str
    amount: int


print(Order(item="tea", amount="2"))
