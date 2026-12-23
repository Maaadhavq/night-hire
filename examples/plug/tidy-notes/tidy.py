"""Prints the lines of a file in order."""
import sys

from rich import print as show

with open(sys.argv[1], encoding="utf-8") as notes:
    for line in sorted(notes.read().split()):
        show(line)
