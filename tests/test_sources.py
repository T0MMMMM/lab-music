import json

import pytest

from rhymefinder.build.sources import GeniusStats, RawEntry, load_curated, load_genius, load_lexique, merge_sources

LEXIQUE_HEADER = "ortho\tphon\tlemme\tcgram\tfreqfilms2\tfreqlivres\n"


def write_lexique(path, rows):
    path.write_text(LEXIQUE_HEADER + "".join("\t".join(row) + "\n" for row in rows), encoding="utf-8")


def test_load_lexique_merges_homographs_and_filters_rare_words(tmp_path):
    path = tmp_path / "Lexique383.tsv"
    write_lexique(path, [
        ("bloc", "blOk", "bloc", "NOM", "10.5", "3.0"),
        ("est", "E", "être", "VER", "900.0", "500.0"),
        ("est", "Est", "est", "NOM", "5.0", "4.0"),
        ("acrimonieux", "akRimOnj2", "acrimonieux", "ADJ", "0.01", "0.2"),
        ("obsolète", "ObsolEt", "obsolète", "ADJ", "0.2", "1.5"),
    ])
    entries = {entry.text: entry for entry in load_lexique(path)}
    assert set(entries) == {"bloc", "est", "obsolète"}
    assert entries["est"].phon == "E"
    assert entries["est"].freq_general == 905.0


def write_curated(directory, name, lines):
    directory.mkdir(exist_ok=True)
    (directory / name).write_text("text,phon,register,origin,definition,usage\n" + "\n".join(lines) + "\n", encoding="utf-8")


def test_load_curated(tmp_path):
    write_curated(tmp_path / "curated", "argot.csv", [
        'bendo,bEndo,argot,,"planque, lieu de deal",3',
        "wesh,,argot,arabe,salut,2",
    ])
    entries = {entry.text: entry for entry in load_curated(tmp_path / "curated")}
    assert entries["bendo"].phon == "bEndo"
    assert entries["bendo"].definition == "planque, lieu de deal"
    assert entries["bendo"].freq_rap == 150.0
    assert entries["wesh"].phon is None
    assert entries["wesh"].source == "curated"


def test_load_curated_rejects_unknown_register(tmp_path):
    write_curated(tmp_path / "curated", "argot.csv", ["bendo,bEndo,slang,,planque,3"])
    with pytest.raises(ValueError, match="argot.csv:2"):
        load_curated(tmp_path / "curated")


def test_load_curated_rejects_invalid_phonetics(tmp_path):
    write_curated(tmp_path / "curated", "argot.csv", ["bendo,bɛndo,argot,,planque,3"])
    with pytest.raises(ValueError, match="phonétique"):
        load_curated(tmp_path / "curated")


def test_load_genius(tmp_path):
    (tmp_path / "stats.json").write_text(json.dumps({"total_words": 1000, "words": {"bloc": [5, 3]}, "ngrams": {}}), encoding="utf-8")
    stats = load_genius(tmp_path)
    assert stats.words["bloc"] == (5, 3)
    assert load_genius(tmp_path / "absent") is None


def test_merge_curated_overrides_lexique():
    lexique = [RawEntry("bloc", "blOk", freq_general=10.0)]
    curated = [RawEntry("bloc", None, register="argot", definition="quartier", freq_rap=150.0, source="curated")]
    merged = {entry.text: entry for entry in merge_sources(lexique, curated)}
    assert merged["bloc"].phon == "blOk"
    assert merged["bloc"].register == "argot"
    assert merged["bloc"].freq_general == 10.0
    assert merged["bloc"].source == "curated"


def test_merge_genius_sets_rap_frequency_and_adds_words_and_expressions():
    lexique = [RawEntry("bloc", "blOk", freq_general=10.0)]
    genius = GeniusStats(
        total_words=1_000_000,
        words={"bloc": (40, 10), "tchoin": (12, 5), "rare": (3, 1), "qu": (50, 20)},
        ngrams={"sans pression": (9, 6), "dans le": (500, 90), "une fois": (2, 1)},
    )
    merged = {entry.text: entry for entry in merge_sources(lexique, [], genius)}
    assert merged["bloc"].freq_rap == 40.0
    assert merged["tchoin"].source == "genius"
    assert "rare" not in merged
    assert "qu" not in merged
    assert "sans pression" in merged
    assert "une fois" not in merged
