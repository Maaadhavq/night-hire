"""One page with today's weather."""
from flask import Flask

app = Flask(__name__)


@app.get("/")
def today():
    return "Chennai: 29 degrees, a little rain in the evening"


if __name__ == "__main__":
    app.run(port=5000)
