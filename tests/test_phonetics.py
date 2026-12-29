from rhymefinder.phonetics import Syllable, normalize, readable, syllabify, vowel_key


def test_single_syllable_word():
    assert syllabify("blOk") == (Syllable("bl", "O", "k"),)


def test_obstruent_liquid_cluster_goes_to_next_syllable():
    assert syllabify("tablo") == (Syllable("t", "a", ""), Syllable("bl", "o", ""))


def test_two_consonants_are_split():
    assert syllabify("paRti") == (Syllable("p", "a", "R"), Syllable("t", "i", ""))


def test_consonant_plus_glide_stays_together():
    assert syllabify("s@pREsj§") == (
        Syllable("s", "@", ""),
        Syllable("pR", "E", ""),
        Syllable("sj", "§", ""),
    )


def test_phrase_with_leading_consonants():
    assert syllabify("Zs8id@lblOk") == (
        Syllable("Zs8", "i", ""),
        Syllable("d", "@", "l"),
        Syllable("bl", "O", "k"),
    )


def test_adjacent_vowels():
    assert syllabify("pwa") == (Syllable("pw", "a", ""),)
    assert syllabify("kaos") == (Syllable("k", "a", ""), Syllable("", "o", "s"))


def test_no_vowel_gives_no_syllable():
    assert syllabify("Z") == ()


def test_final_schwa_is_removed_but_not_the_only_vowel():
    assert normalize("tabl°") == "tabl"
    assert normalize("l°") == "l°"


def test_vowel_keys_use_classes():
    syllables = syllabify("s@pREsj§")
    assert vowel_key(syllables, 1) == "§"
    assert vowel_key(syllables, 2) == "e§"
    assert vowel_key(syllables, 3) == "@e§"
    assert vowel_key(syllabify("blOk"), 3) == "o"


def test_readable_spelling():
    assert readable("s@pREsj§") == "sanprèsyon"
    assert readable("blOk") == "blok"
