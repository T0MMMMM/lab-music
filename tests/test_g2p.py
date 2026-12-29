import pytest

from rhymefinder.g2p import g2p


@pytest.mark.parametrize(
    ("word", "expected"),
    [
        ("bloc", "blOk"),
        ("maison", "mEz§"),
        ("chanson", "S@s§"),
        ("pression", "pREsj§"),
        ("petite", "p°tit"),
        ("fille", "fij"),
        ("quartier", "kaRtje"),
        ("wesh", "wES"),
        ("zinzin", "z5z5"),
        ("dinguerie", "d5g°Ri"),
        ("igo", "igo"),
        ("tieks", "tjEk"),
        ("rose", "Roz"),
        ("gros", "gRo"),
        ("chevaux", "S°vo"),
        ("oui", "wi"),
        ("nuit", "n8i"),
        ("parking", "paRkiG"),
        ("cœur", "k9R"),
        ("danse", "d@s"),
        ("travail", "tRavaj"),
        ("parlaient", "paRlE"),
        ("chez", "Se"),
        ("bonne", "bOn"),
        ("rouge", "RuZ"),
        ("argent", "aRZ@"),
        ("décent", "des@"),
        ("boîte", "bwat"),
    ],
)
def test_g2p_words(word, expected):
    assert g2p(word) == expected


def test_g2p_splits_on_apostrophes_and_hyphens():
    assert g2p("p'tit") == "pti"
    assert g2p("peut-être") == g2p("peut") + g2p("être")


def test_g2p_empty():
    assert g2p("") == ""
    assert g2p("123") == ""
