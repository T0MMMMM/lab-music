"""Note de son et type de rime entre deux suites de syllabes, comparées depuis la fin."""

from dataclasses import dataclass

from rhymefinder.phonetics import CONSONANT_FAMILY, VOWEL_CLASS, Syllable

MAX_DEPTH = 4
EXTRA_WEIGHTS = (0.6, 0.45, 0.35)
SAME_CLASS = 0.85
NEAR_VOWEL = 0.6
SAME_FAMILY = 0.6
ONE_EMPTY = 0.3

_NEAR_VOWELS = {frozenset("E9")}
NEAR_VOWEL_CLASSES = {"E": ("2",), "9": ("e",)}


@dataclass(frozen=True)
class RhymeMatch:
    score: float
    rhyme_type: str  # "multi" | "riche" | "parfaite" | "assonance"
    depth: int  # nombre de voyelles finales qui riment à la suite


def vowel_similarity(a: str, b: str) -> float:
    if a == b:
        return 1.0
    if VOWEL_CLASS[a] == VOWEL_CLASS[b]:
        return SAME_CLASS
    if frozenset((a, b)) in _NEAR_VOWELS:
        return NEAR_VOWEL
    return 0.0


def consonant_similarity(a: str, b: str) -> float:
    if a == b:
        return 1.0
    if CONSONANT_FAMILY.get(a, a) == CONSONANT_FAMILY.get(b, b):
        return SAME_FAMILY
    return 0.0


def cluster_similarity(a: str, b: str, key_at_end: bool) -> float:
    """Compare deux groupes de consonnes par la consonne collée à la voyelle."""
    if a == b:
        return 1.0
    if not a or not b:
        return ONE_EMPTY
    key_a, key_b = (a[-1], b[-1]) if key_at_end else (a[0], b[0])
    return 0.9 * consonant_similarity(key_a, key_b)


def compare(query: tuple[Syllable, ...], candidate: tuple[Syllable, ...]) -> RhymeMatch | None:
    if not query or not candidate:
        return None
    query = query[-MAX_DEPTH:]
    last_query, last_candidate = query[-1], candidate[-1]
    vowel = vowel_similarity(last_query.nucleus, last_candidate.nucleus)
    if vowel == 0:
        return None
    coda = cluster_similarity(last_query.coda, last_candidate.coda, key_at_end=False)
    onset = cluster_similarity(last_query.onset, last_candidate.onset, key_at_end=True)
    total = 0.5 * vowel + 0.3 * coda + 0.2 * onset
    maximum = 1.0
    depth = 1
    chaining = True
    for rank, weight in enumerate(EXTRA_WEIGHTS[: len(query) - 1], start=2):
        maximum += weight
        if not chaining or rank > len(candidate):
            chaining = False
            continue
        query_syllable, candidate_syllable = query[-rank], candidate[-rank]
        rank_vowel = vowel_similarity(query_syllable.nucleus, candidate_syllable.nucleus)
        if rank_vowel == 0:
            chaining = False
            continue
        consonants = (
            cluster_similarity(query_syllable.onset, candidate_syllable.onset, key_at_end=True)
            + cluster_similarity(query_syllable.coda, candidate_syllable.coda, key_at_end=False)
        ) / 2
        total += weight * (0.7 * rank_vowel + 0.3 * consonants)
        depth = rank
    rhyme_type = _rhyme_type(depth, vowel, onset, coda, last_query.onset)
    return RhymeMatch(round(total / maximum, 4), rhyme_type, depth)


def _rhyme_type(depth: int, vowel: float, onset: float, coda: float, query_onset: str) -> str:
    if depth >= 2:
        return "multi"
    if vowel < SAME_CLASS or coda < 1.0:
        return "assonance"
    if onset == 1.0 and query_onset:
        return "riche"
    return "parfaite"
