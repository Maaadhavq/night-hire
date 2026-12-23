"""Prints the lines of notes.txt in order."""
from pathlib import Path

from rich import print as show

notes = Path(__file__).with_name("notes.txt").read_text(encoding="utf-8")
for line in sorted(notes.splitlines()):
    show(line)
