from rhymefinder.phonetics import syllabify
from rhymefinder.rhyme import compare


def test_perfect_rhyme():
    match = compare(syllabify("blOk"), syllabify("klOk"))
    assert match.rhyme_type == "parfaite"
    assert match.depth == 1
    assert match.score > 0.9


def test_rich_rhyme_shares_the_onset():
    assert compare(syllabify("pREsj§"), syllabify("t@sj§")).rhyme_type == "riche"


def test_different_vowel_is_not_a_rhyme():
    assert compare(syllabify("blOk"), syllabify("bak")) is None


def test_assonance_when_final_consonants_differ():
    assert compare(syllabify("blOk"), syllabify("bo")).rhyme_type == "assonance"


def test_near_vowels_seum_flemme_make_an_assonance():
    match = compare(syllabify("s9m"), syllabify("flEm"))
    assert match.rhyme_type == "assonance"
    assert match.score < compare(syllabify("flEm"), syllabify("gEm")).score


def test_multisyllabic_rhyme():
    match = compare(syllabify("d@lblOk"), syllabify("s@lfROk"))
    assert match.rhyme_type == "multi"
    assert match.depth == 2


def test_longer_rhymes_score_higher():
    query = syllabify("Zs8id@lblOk")
    assert compare(query, syllabify("s@lfROk")).score > compare(query, syllabify("klOk")).score


def test_only_four_syllables_are_compared():
    long_query = syllabify("tatatatatata")
    match = compare(long_query, syllabify("tatatatatata"))
    assert match.depth == 4
    assert match.score == 1.0


def test_empty_inputs():
    assert compare((), syllabify("blOk")) is None
    assert compare(syllabify("blOk"), ()) is None
