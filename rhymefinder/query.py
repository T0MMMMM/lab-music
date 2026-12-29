"""Transformation d'une phrase tapée en phonétique."""

import re
from collections.abc import Callable
from dataclasses import dataclass

from rhymefinder.g2p import g2p
from rhymefinder.lexicon import Lexicon
from rhymefinder.phonetics import Syllable, normalize, syllabify
from rhymefinder.rhyme import MAX_DEPTH

ELISIONS = {"j": "Z", "l": "l", "d": "d", "t": "t", "m": "m", "s": "s", "n": "n", "qu": "k", "c": "s"}
_ELISION = re.compile(r"^(j|l|d|t|m|s|n|qu|c)'(.+)$")
_NOT_A_WORD_CHARACTER = re.compile(r"[^\w'\-\s]")


@dataclass(frozen=True)
class PhraseSound:
    phon: str
    last_word: str
    last_word_phon: str
    unknown_words: tuple[str, ...]


@dataclass(frozen=True)
class ParsedQuery:
    text: str
    phon: str
    syllables: tuple[Syllable, ...]
    last_word: str
    last_word_phon: str
    unknown_words: tuple[str, ...]


def phrase_to_phon(text: str, lookup: Callable[[str], str | None]) -> PhraseSound:
    cleaned = _NOT_A_WORD_CHARACTER.sub(" ", text.lower().replace("’", "'"))
    phons, unknown = [], []
    last_word, last_word_phon = "", ""
    for token in cleaned.split():
        token = token.strip("'-")
        if not token:
            continue
        prefix = ""
        elision = _ELISION.match(token)
        if elision:
            prefix, token = ELISIONS[elision.group(1)], elision.group(2)
        phon = lookup(token)
        if phon is None:
            parts = [part for part in token.split("-") if part]
            known = [lookup(part) for part in parts]
            if any(part_phon is None for part_phon in known):
                unknown.append(token)
            phon = "".join(part_phon if part_phon is not None else g2p(part) for part, part_phon in zip(parts, known))
        phons.append(prefix + phon)
        last_word, last_word_phon = token, phon
    return PhraseSound(normalize("".join(phons)), last_word, normalize(last_word_phon), tuple(unknown))


def parse_query(text: str, lexicon: Lexicon) -> ParsedQuery:
    sound = phrase_to_phon(text, lexicon.phon_of)
    return ParsedQuery(
        text=text.strip(),
        phon=sound.phon,
        syllables=syllabify(sound.phon)[-MAX_DEPTH:],
        last_word=sound.last_word,
        last_word_phon=sound.last_word_phon,
        unknown_words=sound.unknown_words,
    )
