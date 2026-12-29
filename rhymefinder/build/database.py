"""Écriture de la base SQLite : phonétique, syllabes, clés de rime, usage, complexité."""

import sqlite3
from contextlib import closing
from math import log1p
from pathlib import Path

from rhymefinder.build.sources import RawEntry
from rhymefinder.phonetics import normalize, syllabify, vowel_key
from rhymefinder.query import phrase_to_phon

SCHEMA = """
CREATE TABLE entries (
    id INTEGER PRIMARY KEY,
    text TEXT NOT NULL UNIQUE,
    kind TEXT NOT NULL,
    phon TEXT NOT NULL,
    syllables INTEGER NOT NULL,
    register TEXT NOT NULL,
    origin TEXT,
    definition TEXT,
    freq_general REAL NOT NULL,
    freq_rap REAL NOT NULL,
    usage REAL NOT NULL,
    is_complex INTEGER NOT NULL,
    source TEXT NOT NULL,
    v1 TEXT NOT NULL,
    v2 TEXT NOT NULL,
    v3 TEXT NOT NULL
);
CREATE INDEX idx_entries_v1 ON entries(v1);
CREATE INDEX idx_entries_v2 ON entries(v2);
CREATE INDEX idx_entries_v3 ON entries(v3);
"""
CURATED_USAGE_FLOOR = 0.5


def write_database(entries: list[RawEntry], path: Path) -> int:
    known_phon = {entry.text: entry.phon for entry in entries if entry.phon}
    prepared = []
    for entry in entries:
        phon = normalize(entry.phon or phrase_to_phon(entry.text, known_phon.get).phon)
        syllables = syllabify(phon)
        if syllables:
            prepared.append((entry, phon, syllables))
    max_rap = max((log1p(entry.freq_rap) for entry, _, _ in prepared), default=0.0) or 1.0
    max_general = max((log1p(entry.freq_general) for entry, _, _ in prepared), default=0.0) or 1.0
    rows = [
        (
            entry_id, entry.text, "expression" if " " in entry.text else "word", phon, len(syllables),
            entry.register, entry.origin, entry.definition, entry.freq_general, entry.freq_rap,
            _usage(entry, max_rap, max_general), int(_is_complex(entry, len(syllables))), entry.source,
            vowel_key(syllables, 1), vowel_key(syllables, 2), vowel_key(syllables, 3),
        )
        for entry_id, (entry, phon, syllables) in enumerate(prepared, start=1)
    ]
    path.parent.mkdir(parents=True, exist_ok=True)
    path.unlink(missing_ok=True)
    with closing(sqlite3.connect(path)) as connection:
        connection.executescript(SCHEMA)
        connection.executemany(f"INSERT INTO entries VALUES ({', '.join('?' * 16)})", rows)
        connection.commit()
    return len(rows)


def _usage(entry: RawEntry, max_rap: float, max_general: float) -> float:
    value = 0.6 * log1p(entry.freq_rap) / max_rap + 0.4 * log1p(entry.freq_general) / max_general
    if entry.source == "curated":
        value = max(value, CURATED_USAGE_FLOOR)
    return round(min(value, 1.0), 4)


def _is_complex(entry: RawEntry, syllable_count: int) -> bool:
    if entry.source != "lexique":
        return False
    rare = entry.freq_rap == 0 and entry.freq_general < 1
    long_and_uncommon = syllable_count >= 5 and entry.freq_general < 5
    return rare or long_and_uncommon
