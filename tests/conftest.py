import pytest

from rhymefinder.lexicon import Entry, Lexicon
from rhymefinder.phonetics import syllabify

SAMPLE = [
    # (texte, phonétique, registre, usage, complexe, définition)
    ("je", "Z°", "courant", 0.9, False, None),
    ("suis", "s8i", "courant", 0.9, False, None),
    ("dans", "d@", "courant", 0.9, False, None),
    ("le", "l°", "courant", 0.9, False, None),
    ("bloc", "blOk", "argot", 0.8, False, "quartier, cité"),
    ("cloque", "klOk", "courant", 0.3, False, None),
    ("bloque", "blOk", "courant", 0.4, False, None),
    ("froc", "fROk", "argot", 0.6, False, "pantalon"),
    ("sans l'froc", "s@lfROk", "argot", 0.5, False, None),
    ("rock", "ROk", "emprunt", 0.5, False, None),
    ("choc", "SOk", "courant", 0.5, False, None),
    ("bateau", "bato", "courant", 0.5, False, None),
    ("pression", "pREsj§", "courant", 0.6, False, None),
    ("tension", "t@sj§", "courant", 0.5, False, None),
    ("procrastination", "pROkRastinasj§", "courant", 0.1, True, None),
    ("flemme", "flEm", "argot", 0.7, False, "paresse"),
    ("seum", "s9m", "argot", 0.8, False, "rage, dégoût"),
]


def make_entry(entry_id, text, phon, register="courant", usage=0.5, is_complex=False, definition=None, origin=None, source="lexique"):
    return Entry(
        id=entry_id,
        text=text,
        kind="expression" if " " in text else "word",
        phon=phon,
        syllables=syllabify(phon),
        register=register,
        origin=origin,
        definition=definition,
        usage=usage,
        is_complex=is_complex,
        source=source,
    )


@pytest.fixture
def lexicon():
    return Lexicon(
        make_entry(index, text, phon, register, usage, is_complex, definition)
        for index, (text, phon, register, usage, is_complex, definition) in enumerate(SAMPLE, start=1)
    )
