"""Classement des rimes : son, usage et sens, avec filtres et regroupement par type."""

from collections import defaultdict
from dataclasses import dataclass, field

import numpy as np

from rhymefinder.lexicon import Entry, Lexicon
from rhymefinder.phonetics import VOWEL_CLASS
from rhymefinder.query import ParsedQuery
from rhymefinder.rhyme import NEAR_VOWEL_CLASSES, RhymeMatch, compare
from rhymefinder.semantic import SemanticIndex

ALL_REGISTERS = frozenset({"courant", "argot", "verlan", "emprunt"})
ALL_KINDS = frozenset({"word", "expression"})
GROUP_ORDER = ("multi4", "multi3", "multi2", "riche", "parfaite", "assonance")
GROUP_LABELS = {
    "multi4": "Multi ×4", "multi3": "Multi ×3", "multi2": "Multi ×2",
    "riche": "Riche", "parfaite": "Parfaite", "assonance": "Assonance",
}
SOUND_WEIGHT = 0.7
USAGE_WEIGHT = 0.3
MAX_VARIANTS = 5
TOPIC_WEIGHT = 0.5
TOPIC_MIN_SENSE = 0.3


@dataclass(frozen=True)
class SearchOptions:
    registers: frozenset[str] = ALL_REGISTERS
    kinds: frozenset[str] = ALL_KINDS
    min_syllables: int = 1
    max_syllables: int = 8
    theme: int = 40
    simple: bool = True
    per_group: int = 30
    topic: str = ""


@dataclass
class Result:
    entry: Entry
    match: RhymeMatch
    sense: float = 0.0
    score: float = 0.0
    variants: list[str] = field(default_factory=list)

    @property
    def group(self) -> str:
        if self.match.rhyme_type == "multi":
            return f"multi{self.match.depth}"
        return self.match.rhyme_type


def theme_weight(theme: int) -> float:
    return 0.5 * max(0, min(theme, 100)) / 100


def search(query: ParsedQuery, lexicon: Lexicon, semantic: SemanticIndex | None, options: SearchOptions) -> dict[str, list[Result]]:
    if not query.syllables:
        return {}
    last_vowel = query.syllables[-1].nucleus
    vowel_classes = {VOWEL_CLASS[last_vowel], *NEAR_VOWEL_CLASSES.get(last_vowel, ())}
    by_phon = defaultdict(list)
    for entry in lexicon.candidates(vowel_classes):
        if not _allowed(entry, query, options):
            continue
        match = compare(query.syllables, entry.syllables)
        if match is not None:
            by_phon[entry.phon].append(Result(entry, match))
    results = [_merge_homophones(homophones) for homophones in by_phon.values()]
    topic = options.topic.strip() if semantic else ""
    if topic:
        weight = TOPIC_WEIGHT
    elif semantic:
        weight = theme_weight(options.theme)
    else:
        weight = 0.0
    if weight and results:
        rows = np.array([result.entry.id - 1 for result in results])
        for result, sense in zip(results, semantic.similarities(topic or query.text, rows)):
            result.sense = round(float(sense), 4)
    if topic:
        results = [result for result in results if result.sense >= TOPIC_MIN_SENSE]
    for result in results:
        base = SOUND_WEIGHT * result.match.score + USAGE_WEIGHT * result.entry.usage
        result.score = round((1 - weight) * base + weight * result.sense, 4)
    grouped = {key: [] for key in GROUP_ORDER}
    for result in results:
        grouped[result.group].append(result)
    return {
        key: sorted(items, key=lambda result: result.score, reverse=True)[: options.per_group]
        for key, items in grouped.items()
        if items
    }


def _allowed(entry: Entry, query: ParsedQuery, options: SearchOptions) -> bool:
    if entry.register not in options.registers or entry.kind not in options.kinds:
        return False
    if not options.min_syllables <= len(entry.syllables) <= options.max_syllables:
        return False
    if options.simple and entry.is_complex:
        return False
    if entry.phon == query.last_word_phon:
        return False
    text = entry.text.lower()
    return not (text == query.last_word or text.endswith((f" {query.last_word}", f"'{query.last_word}")))


def _merge_homophones(homophones: list[Result]) -> Result:
    homophones.sort(key=lambda result: result.entry.usage, reverse=True)
    best = homophones[0]
    best.variants = [result.entry.text for result in homophones[1 : MAX_VARIANTS + 1]]
    return best
