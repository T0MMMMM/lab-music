"""Chargement et fusion des sources : Lexique, liste curée, statistiques Genius."""

import csv
import json
from dataclasses import dataclass, replace
from pathlib import Path

from rhymefinder.phonetics import CONSONANTS, GLIDES, VOWELS

REGISTERS = ("courant", "argot", "verlan", "emprunt")
USAGE_TO_RAP_FREQUENCY = {1: 5.0, 2: 30.0, 3: 150.0}
MIN_SONGS_NEW_WORD = 3
MIN_SONGS_EXPRESSION = 4
MAX_GENIUS_EXPRESSIONS = 3000
FUNCTION_WORDS = frozenset(
    "le la les de des du un une et à a au aux en dans sur pour par que qui je tu il elle on nous vous ils elles "
    "me te se ce ça ne pas y l d j m t s n c qu mon ton son ma ta sa mes tes ses est suis es sont".split()
)
_PHONEMES = VOWELS | GLIDES | CONSONANTS


@dataclass
class RawEntry:
    text: str
    phon: str | None = None
    register: str = "courant"
    origin: str | None = None
    definition: str | None = None
    freq_general: float = 0.0
    freq_rap: float = 0.0
    source: str = "lexique"


@dataclass(frozen=True)
class GeniusStats:
    total_words: int
    words: dict[str, tuple[int, int]]
    ngrams: dict[str, tuple[int, int]]


def load_lexique(path: Path, min_films: float = 0.5, min_books: float = 1.0) -> list[RawEntry]:
    """Une entrée par orthographe : phonétique de l'homographe le plus fréquent, fréquences cumulées."""
    films, books, best = {}, {}, {}
    with open(path, encoding="utf-8", newline="") as handle:
        for row in csv.DictReader(handle, delimiter="\t"):
            text = row["ortho"].strip().lower()
            if not text or not row["phon"]:
                continue
            row_films = float(row["freqfilms2"] or 0)
            films[text] = films.get(text, 0.0) + row_films
            books[text] = books.get(text, 0.0) + float(row["freqlivres"] or 0)
            if text not in best or row_films > best[text][1]:
                best[text] = (row["phon"], row_films)
    return [
        RawEntry(text=text, phon=phon, freq_general=round(films[text], 3))
        for text, (phon, _) in best.items()
        if films[text] >= min_films or books[text] >= min_books
    ]


def load_curated(directory: Path) -> list[RawEntry]:
    entries = []
    for path in sorted(directory.glob("*.csv")):
        with open(path, encoding="utf-8", newline="") as handle:
            for line_number, row in enumerate(csv.DictReader(handle), start=2):
                entries.append(_curated_entry(row, f"{path.name}:{line_number}"))
    return entries


def _curated_entry(row: dict[str, str], location: str) -> RawEntry:
    register = row["register"].strip()
    if register not in REGISTERS:
        raise ValueError(f"{location} : registre inconnu « {register} »")
    phon = row["phon"].strip() or None
    if phon and not set(phon) <= _PHONEMES:
        raise ValueError(f"{location} : phonétique invalide « {phon} »")
    usage = int(row["usage"])
    if usage not in USAGE_TO_RAP_FREQUENCY:
        raise ValueError(f"{location} : usage doit valoir 1, 2 ou 3")
    return RawEntry(
        text=row["text"].strip().lower(),
        phon=phon,
        register=register,
        origin=row["origin"].strip() or None,
        definition=row["definition"].strip() or None,
        freq_rap=USAGE_TO_RAP_FREQUENCY[usage],
        source="curated",
    )


def load_genius(directory: Path) -> GeniusStats | None:
    path = directory / "stats.json"
    if not path.exists():
        return None
    data = json.loads(path.read_text(encoding="utf-8"))
    return GeniusStats(
        total_words=data["total_words"],
        words={word: tuple(counts) for word, counts in data["words"].items()},
        ngrams={ngram: tuple(counts) for ngram, counts in data["ngrams"].items()},
    )


def merge_sources(lexique: list[RawEntry], curated: list[RawEntry], genius: GeniusStats | None = None) -> list[RawEntry]:
    merged = {entry.text: entry for entry in lexique}
    for entry in curated:
        base = merged.get(entry.text)
        if base is None:
            merged[entry.text] = entry
            continue
        merged[entry.text] = replace(
            base,
            phon=entry.phon or base.phon,
            register=entry.register,
            origin=entry.origin,
            definition=entry.definition,
            freq_rap=max(base.freq_rap, entry.freq_rap),
            source="curated",
        )
    if genius:
        _merge_genius(merged, genius)
    return list(merged.values())


def _merge_genius(merged: dict[str, RawEntry], genius: GeniusStats) -> None:
    per_million = 1_000_000 / genius.total_words
    for word, (count, songs) in genius.words.items():
        frequency = round(count * per_million, 3)
        if word in merged:
            merged[word] = replace(merged[word], freq_rap=frequency)
        elif songs >= MIN_SONGS_NEW_WORD and word.isalpha() and len(word) >= 2 and word not in FUNCTION_WORDS:
            merged[word] = RawEntry(word, register="argot", freq_rap=frequency, source="genius")
    expressions = sorted(genius.ngrams.items(), key=lambda item: item[1][0], reverse=True)
    added = 0
    for ngram, (count, songs) in expressions:
        if added >= MAX_GENIUS_EXPRESSIONS:
            break
        if songs >= MIN_SONGS_EXPRESSION and ngram not in merged:
            merged[ngram] = RawEntry(ngram, freq_rap=round(count * per_million, 3), source="genius")
            added += 1
