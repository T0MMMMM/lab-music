from rhymefinder.query import parse_query, phrase_to_phon


def test_candidates_are_grouped_by_last_vowel_class(lexicon):
    texts = {entry.text for entry in lexicon.candidates({"o"})}
    assert {"bloc", "cloque", "froc", "bateau"} <= texts
    assert "pression" not in texts


def test_phon_lookup_is_case_insensitive(lexicon):
    assert lexicon.phon_of("BLOC") == "blOk"
    assert lexicon.phon_of("inconnu") is None
    assert len(lexicon) == 17


def test_parse_query_handles_elisions(lexicon):
    query = parse_query("j'suis dans l'bloc", lexicon)
    assert query.phon == "Zs8id@lblOk"
    assert query.last_word == "bloc"
    assert query.last_word_phon == "blOk"
    assert len(query.syllables) == 3
    assert query.unknown_words == ()


def test_parse_query_accepts_typographic_apostrophe(lexicon):
    assert parse_query("j’suis dans l’bloc !", lexicon).phon == "Zs8id@lblOk"


def test_unknown_words_fall_back_to_g2p(lexicon):
    query = parse_query("wesh", lexicon)
    assert query.phon == "wES"
    assert query.unknown_words == ("wesh",)


def test_only_last_four_syllables_are_kept(lexicon):
    query = parse_query("pression pression procrastination", lexicon)
    assert len(query.syllables) == 4


def test_empty_query(lexicon):
    query = parse_query("  ", lexicon)
    assert query.phon == ""
    assert query.syllables == ()


def test_phrase_to_phon_with_dict_lookup():
    sound = phrase_to_phon("sans pression", {"sans": "s@", "pression": "pREsj§"}.get)
    assert sound.phon == "s@pREsj§"
    assert sound.last_word_phon == "pREsj§"
