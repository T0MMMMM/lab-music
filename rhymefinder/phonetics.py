"""Alphabet phonétique (code Lexique), classes de voyelles et syllabation."""

from dataclasses import dataclass

VOWELS = frozenset("aieEoOuy29°@§51")
GLIDES = frozenset("jw8")
CONSONANTS = frozenset("pbtdkgfvszSZmnNGlRx")

VOWEL_CLASS = {
    "a": "a", "i": "i", "y": "y", "u": "u",
    "e": "e", "E": "e",
    "o": "o", "O": "o",
    "2": "2", "9": "2", "°": "2",
    "@": "@", "§": "§",
    "5": "5", "1": "5",
}

CONSONANT_FAMILY = {
    "p": "p", "b": "p", "t": "t", "d": "t", "k": "k", "g": "k", "x": "k",
    "f": "f", "v": "f", "s": "s", "z": "s", "S": "S", "Z": "S",
    "m": "m", "n": "m", "N": "m", "G": "m",
    "l": "l", "R": "l",
    "j": "j", "w": "j", "8": "j",
}

_OBSTRUENT_LIQUID = frozenset({"pl", "pR", "bl", "bR", "tR", "dR", "kl", "kR", "gl", "gR", "fl", "fR", "vR"})

_READABLE = {
    "y": "u", "u": "ou", "e": "é", "E": "è", "O": "o", "2": "eu", "9": "eu", "°": "e",
    "@": "an", "§": "on", "5": "in", "1": "un", "j": "y", "8": "u",
    "S": "ch", "Z": "j", "N": "gn", "G": "ng", "R": "r", "x": "kh",
}


@dataclass(frozen=True)
class Syllable:
    onset: str
    nucleus: str
    coda: str


def normalize(phon: str) -> str:
    """Retire le « e muet » final, sauf s'il est la seule voyelle."""
    if phon.endswith("°") and any(ch in VOWELS for ch in phon[:-1]):
        return phon[:-1]
    return phon


def _onset_length(cluster: str) -> int:
    """Nombre de consonnes d'un groupe intervocalique qui passent à la syllabe suivante."""
    if not cluster:
        return 0
    if cluster[-1] in GLIDES and len(cluster) >= 2 and cluster[-2] not in GLIDES:
        if len(cluster) >= 3 and cluster[-3:-1] in _OBSTRUENT_LIQUID:
            return 3
        return 2
    if len(cluster) >= 2 and cluster[-2:] in _OBSTRUENT_LIQUID:
        return 2
    return 1


def syllabify(phon: str) -> tuple[Syllable, ...]:
    phon = normalize(phon)
    nuclei = [index for index, ch in enumerate(phon) if ch in VOWELS]
    syllables = []
    onset_start = 0
    for rank, position in enumerate(nuclei):
        if rank + 1 < len(nuclei):
            cluster = phon[position + 1 : nuclei[rank + 1]]
            coda_end = position + 1 + len(cluster) - _onset_length(cluster)
        else:
            coda_end = len(phon)
        syllables.append(Syllable(phon[onset_start:position], phon[position], phon[position + 1 : coda_end]))
        onset_start = coda_end
    return tuple(syllables)


def vowel_key(syllables: tuple[Syllable, ...], count: int) -> str:
    """Classes des `count` dernières voyelles (clés `v1`, `v2`, `v3`)."""
    return "".join(VOWEL_CLASS[syllable.nucleus] for syllable in syllables[-count:])


def readable(phon: str) -> str:
    """Transcription lisible par un francophone (ex. `s@pREsj§` → `sanprèsyon`)."""
    return "".join(_READABLE.get(ch, ch) for ch in phon)
