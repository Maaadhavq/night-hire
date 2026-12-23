"""One page with today's weather."""
from bottle import route, run


@route("/")
def today():
    return "Chennai: 29 degrees, a little rain in the evening"


if __name__ == "__main__":
    run(port=5000)
