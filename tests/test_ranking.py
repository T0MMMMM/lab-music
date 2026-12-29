import numpy as np

from conftest import make_entry
from rhymefinder.lexicon import Lexicon
from rhymefinder.query import parse_query
from rhymefinder.ranking import SearchOptions, search, theme_weight


def texts(groups):
    return {result.entry.text for results in groups.values() for result in results}


def test_groups_come_in_rhyme_strength_order(lexicon):
    groups = search(parse_query("j'suis dans l'bloc", lexicon), lexicon, None, SearchOptions())
    assert list(groups) == ["multi2", "parfaite", "assonance"]
    assert groups["multi2"][0].entry.text == "sans l'froc"


def test_query_word_and_homophones_are_excluded(lexicon):
    found = texts(search(parse_query("j'suis dans l'bloc", lexicon), lexicon, None, SearchOptions()))
    assert "bloc" not in found and "bloque" not in found
    assert {"cloque", "froc", "choc", "rock", "bateau"} <= found
    assert "pression" not in found


def test_simple_filter_hides_complex_words(lexicon):
    query = parse_query("pression", lexicon)
    assert "procrastination" not in texts(search(query, lexicon, None, SearchOptions(simple=True)))
    assert "procrastination" in texts(search(query, lexicon, None, SearchOptions(simple=False)))


def test_register_and_syllable_filters(lexicon):
    query = parse_query("bloc", lexicon)
    only_courant = texts(search(query, lexicon, None, SearchOptions(registers=frozenset({"courant"}))))
    assert "froc" not in only_courant and "cloque" in only_courant
    one_syllable = texts(search(query, lexicon, None, SearchOptions(max_syllables=1)))
    assert "bateau" not in one_syllable


def test_kind_filter(lexicon):
    query = parse_query("bloc", lexicon)
    only_words = texts(search(query, lexicon, None, SearchOptions(kinds=frozenset({"word"}))))
    only_expressions = texts(search(query, lexicon, None, SearchOptions(kinds=frozenset({"expression"}))))
    assert "sans l'froc" not in only_words and "froc" in only_words
    assert only_expressions == {"sans l'froc"}


def test_homophones_are_merged_with_variants():
    lexicon = Lexicon([
        make_entry(1, "bloc", "blOk"),
        make_entry(2, "cloque", "klOk", usage=0.6),
        make_entry(3, "cloques", "klOk", usage=0.2),
    ])
    results = search(parse_query("bloc", lexicon), lexicon, None, SearchOptions())["parfaite"]
    assert [(result.entry.text, result.variants) for result in results] == [("cloque", ["cloques"])]


def test_words_ending_with_the_query_sound_are_kept():
    lexicon = Lexicon([
        make_entry(1, "hess", "Es"),
        make_entry(2, "caisse", "kEs"),
        make_entry(3, "c'est la hess", "selaEs"),
        make_entry(4, "presse", "pREs"),
    ])
    found = texts(search(parse_query("hess", lexicon), lexicon, None, SearchOptions()))
    assert found == {"caisse", "presse"}


class FakeSemantic:
    def __init__(self, favourite_row):
        self.favourite_row = favourite_row
        self.texts = []

    def similarities(self, text, rows):
        self.texts.append(text)
        return np.array([1.0 if row == self.favourite_row else 0.0 for row in rows])


def test_theme_weight():
    assert theme_weight(40) == 0.2
    assert theme_weight(0) == 0.0
    assert theme_weight(150) == 0.5


def test_sense_changes_the_order(lexicon):
    query = parse_query("bloc", lexicon)
    choc_row = next(entry.id - 1 for entry in lexicon.entries if entry.text == "choc")
    without = search(query, lexicon, None, SearchOptions(theme=100))["parfaite"]
    with_sense = search(query, lexicon, FakeSemantic(choc_row), SearchOptions(theme=100))["parfaite"]
    assert without[0].entry.text == "froc"
    assert with_sense[0].entry.text == "choc"
    assert with_sense[0].sense == 1.0


def test_topic_keeps_only_rhymes_on_that_theme(lexicon):
    choc_row = next(entry.id - 1 for entry in lexicon.entries if entry.text == "choc")
    semantic = FakeSemantic(choc_row)
    groups = search(parse_query("bloc", lexicon), lexicon, semantic, SearchOptions(theme=0, topic="violence"))
    assert texts(groups) == {"choc"}
    assert semantic.texts == ["violence"]


def test_topic_is_ignored_without_semantic_model(lexicon):
    query = parse_query("bloc", lexicon)
    assert texts(search(query, lexicon, None, SearchOptions(topic="violence"))) == texts(search(query, lexicon, None, SearchOptions()))


def test_query_without_vowel_returns_nothing(lexicon):
    assert search(parse_query("j'", lexicon), lexicon, None, SearchOptions()) == {}
