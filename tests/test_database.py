import sqlite3
from contextlib import closing

from rhymefinder.build.database import write_database
from rhymefinder.build.sources import RawEntry
from rhymefinder.lexicon import Lexicon


def sample_entries():
    return [
        RawEntry("sans", "s@", freq_general=900.0),
        RawEntry("pression", "pREsj§", freq_general=20.0),
        RawEntry("acrimonieux", "akRimOnj2", freq_general=0.3),
        RawEntry("procrastination", "pROkRastinasj§", freq_general=2.0, freq_rap=1.0),
        RawEntry("sans pression", None, register="argot", definition="tranquille", freq_rap=30.0, source="curated"),
        RawEntry("wesh", None, register="argot", freq_rap=150.0, source="curated"),
    ]


def test_write_database_roundtrip(tmp_path):
    path = tmp_path / "rhymes.db"
    assert write_database(sample_entries(), path) == 6
    lexicon = Lexicon.from_db(path)
    entries = {entry.text: entry for entry in lexicon.entries}
    assert [entry.id for entry in lexicon.entries] == [1, 2, 3, 4, 5, 6]
    assert entries["sans pression"].phon == "s@pREsj§"
    assert entries["sans pression"].kind == "expression"
    assert entries["wesh"].phon == "wES"
    assert entries["sans pression"].usage >= 0.5
    assert entries["acrimonieux"].is_complex
    assert entries["procrastination"].is_complex
    assert not entries["pression"].is_complex


def test_write_database_stores_vowel_keys(tmp_path):
    path = tmp_path / "rhymes.db"
    write_database(sample_entries(), path)
    with closing(sqlite3.connect(path)) as connection:
        row = connection.execute("SELECT syllables, v1, v2, v3 FROM entries WHERE text = 'sans pression'").fetchone()
    assert row == (3, "§", "e§", "@e§")


def test_write_database_replaces_existing_file(tmp_path):
    path = tmp_path / "rhymes.db"
    write_database(sample_entries(), path)
    assert write_database(sample_entries()[:2], path) == 2
