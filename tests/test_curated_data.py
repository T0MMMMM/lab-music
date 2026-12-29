from pathlib import Path

import pytest

from rhymefinder.build.sources import load_curated
from rhymefinder.g2p import g2p
from rhymefinder.phonetics import syllabify

CURATED_DIR = Path(__file__).parent.parent / "data" / "curated"


@pytest.fixture(scope="module")
def entries():
    return load_curated(CURATED_DIR)


def test_curated_list_is_big_enough(entries):
    assert len(entries) >= 600


def test_no_duplicates(entries):
    texts = [entry.text for entry in entries]
    duplicates = sorted({text for text in texts if texts.count(text) > 1})
    assert duplicates == []


def test_every_slang_register_is_covered(entries):
    counts = {register: sum(entry.register == register for entry in entries) for register in ("argot", "verlan", "emprunt")}
    assert counts["argot"] >= 220 and counts["verlan"] >= 90 and counts["emprunt"] >= 150


def test_expressions_are_covered(entries):
    assert sum(" " in entry.text for entry in entries) >= 140


def test_borrowings_have_origin_and_phonetics(entries):
    missing = [entry.text for entry in entries if entry.register == "emprunt" and not (entry.origin and entry.phon)]
    assert missing == []


def test_every_entry_is_pronounceable(entries):
    silent = [entry.text for entry in entries if not syllabify(entry.phon or g2p(entry.text))]
    assert silent == []
