"""Base de rimes chargée en mémoire, indexée par classe de dernière voyelle."""

import sqlite3
from collections import defaultdict
from collections.abc import Iterable
from contextlib import closing
from dataclasses import dataclass
from pathlib import Path

from rhymefinder.phonetics import VOWEL_CLASS, Syllable, syllabify


@dataclass(frozen=True)
class Entry:
    id: int
    text: str
    kind: str
    phon: str
    syllables: tuple[Syllable, ...]
    register: str
    origin: str | None
    definition: str | None
    usage: float
    is_complex: bool
    source: str


class Lexicon:
    def __init__(self, entries: Iterable[Entry]):
        self.entries = list(entries)
        self._by_vowel_class = defaultdict(list)
        self._phon_by_text = {}
        for entry in self.entries:
            if entry.syllables:
                self._by_vowel_class[VOWEL_CLASS[entry.syllables[-1].nucleus]].append(entry)
            self._phon_by_text.setdefault(entry.text.lower(), entry.phon)

    @classmethod
    def from_db(cls, path: Path) -> "Lexicon":
        with closing(sqlite3.connect(path)) as connection:
            rows = connection.execute(
                "SELECT id, text, kind, phon, register, origin, definition, usage, is_complex, source "
                "FROM entries ORDER BY id"
            ).fetchall()
        return cls(
            Entry(
                id=row[0], text=row[1], kind=row[2], phon=row[3], syllables=syllabify(row[3]),
                register=row[4], origin=row[5], definition=row[6], usage=row[7],
                is_complex=bool(row[8]), source=row[9],
            )
            for row in rows
        )

    def candidates(self, vowel_classes: set[str]) -> list[Entry]:
        return [entry for vowel_class in vowel_classes for entry in self._by_vowel_class.get(vowel_class, ())]

    def phon_of(self, text: str) -> str | None:
        return self._phon_by_text.get(text.lower())

    def __len__(self) -> int:
        return len(self.entries)
