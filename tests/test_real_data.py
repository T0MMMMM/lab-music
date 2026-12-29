import csv
import time
from pathlib import Path

import pytest

from rhymefinder.g2p import g2p
from rhymefinder.lexicon import Lexicon
from rhymefinder.phonetics import VOWEL_CLASS, normalize
from rhymefinder.query import parse_query
from rhymefinder.ranking import SearchOptions, search

LEXIQUE = Path("data/raw/Lexique383.tsv")
DATABASE = Path("data/rhymes.db")
G2P_SAMPLE_SIZE = 2000
G2P_TARGET = 0.85

pytestmark = pytest.mark.real_data


def by_ear(phon: str) -> str:
    """Forme « à l'oreille » : classes de voyelles, sans schwa."""
    return "".join(VOWEL_CLASS.get(ch, ch) for ch in normalize(phon) if ch != "°")


@pytest.mark.skipif(not LEXIQUE.exists(), reason="Lexique absent")
def test_g2p_accuracy_on_frequent_lexique_words():
    rows = []
    with open(LEXIQUE, encoding="utf-8", newline="") as handle:
        for row in csv.DictReader(handle, delimiter="\t"):
            if row["cgram"] in ("NOM", "ADJ", "ADV") and row["ortho"].isalpha():
                rows.append((float(row["freqfilms2"] or 0), row["ortho"], row["phon"]))
    rows.sort(reverse=True)
    sample = {}
    for _, ortho, phon in rows:
        sample.setdefault(ortho, phon)
        if len(sample) == G2P_SAMPLE_SIZE:
            break
    mismatches = [(ortho, g2p(ortho), phon) for ortho, phon in sample.items() if by_ear(g2p(ortho)) != by_ear(phon)]
    accuracy = 1 - len(mismatches) / len(sample)
    print(f"\nG2P : {accuracy:.1%} sur {len(sample)} mots ; exemples d'écarts : {mismatches[:40]}")
    assert accuracy >= G2P_TARGET


@pytest.fixture(scope="module")
def real_lexicon():
    if not DATABASE.exists():
        pytest.skip("base absente")
    return Lexicon.from_db(DATABASE)


def top_results(groups, count):
    results = [result for group in groups.values() for result in group]
    return sorted(results, key=lambda result: result.score, reverse=True)[:count]


def test_database_size(real_lexicon):
    assert len(real_lexicon) >= 40_000
    assert sum(entry.source == "curated" for entry in real_lexicon.entries) >= 600


def test_search_is_fast(real_lexicon):
    for text in ("j'suis dans l'bloc", "sans pression", "j'ai la flemme", "c'est la hess"):
        started = time.perf_counter()
        search(parse_query(text, real_lexicon), real_lexicon, None, SearchOptions())
        assert time.perf_counter() - started < 0.3, text


def test_bloc_top_20_has_rap_words(real_lexicon):
    groups = search(parse_query("j'suis dans l'bloc", real_lexicon), real_lexicon, None, SearchOptions())
    assert sum(result.entry.register != "courant" for result in top_results(groups, 20)) >= 5


def test_rare_words_hidden_by_simple_filter(real_lexicon):
    groups = search(parse_query("sérieux", real_lexicon), real_lexicon, None, SearchOptions(simple=True))
    assert "acrimonieux" not in {result.entry.text for result in top_results(groups, 50)}
