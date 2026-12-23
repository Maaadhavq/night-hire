# Inventory Management API

An inventory management REST API demonstrating relational data modeling, SQL fundamentals, and database persistence with PostgreSQL and FastAPI.

## Project Structure
- `app/`: The FastAPI application, SQLAlchemy ORM models, Pydantic schemas, and database connection logic.
- `db/`: Raw SQL scripts (`schema.sql`, `seed.sql`, `queries.sql`).
- `docs/`: A Mermaid ER diagram showing the relationships between Categories, Products, and Transactions.

## Features
- **Normalized Database**: 3 tables (Categories, Products, Inventory_Transactions) properly linked with Foreign Keys.
- **Transactions**: Atomic operations for moving stock in/out.
- **Indexes & Optimization**: Indexes on SKUs and foreign keys for fast lookups.
- **ORM Integration**: Built entirely on SQLAlchemy 2.0.

## How to Run
1. Install dependencies: `pip install -r requirements.txt`
2. Configure `.env`: Copy `.env.example` to `.env` and add your PostgreSQL `DATABASE_URL`.
3. Start the server: `uvicorn app.main:app --reload`
4. Visit `http://127.0.0.1:8000/docs` to test the API!
