# Rhyme Finder v1 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Une app web locale qui, à partir d'un mot ou d'une fin de phrase, sort des rimes classées (son, usage rap, sens) pour écrire du rap français actuel.

**Architecture:** Un pipeline Python hors ligne fusionne Lexique 3.83, une liste curée (argot, verlan, emprunts, expressions) et des statistiques Genius optionnelles dans un fichier SQLite, plus une matrice d'embeddings. Un serveur FastAPI charge la base en mémoire, indexée par classe de dernière voyelle, note chaque candidat syllabe par syllabe depuis la fin, puis classe et groupe les rimes. Une page HTML/CSS/JS sans framework consomme l'API.

**Tech Stack:** Python 3.12, FastAPI, uvicorn, SQLite (stdlib), numpy, sentence-transformers (optionnel), pytest, httpx.

**Spec:** PRD « PRD — Rhyme Finder » : https://claude.ai/code/artifact/c3ac6ae9-c246-4456-aa05-5ea413358e97

## Global Constraints

- Python ≥ 3.12, tout tourne en local, aucune API payante.
- Phonétique au code Lexique, un caractère par phonème : voyelles `a i e E o O u y 2 9 ° @ § 5 1`, semi-voyelles `j w 8`, consonnes `p b t d k g f v s z S Z m n N G l R x`. « e muet » final retiré.
- Registres autorisés : `courant`, `argot`, `verlan`, `emprunt`.
- Classes de voyelles : `e E` / `o O` / `2 9 °` / `5 1` ; les autres seules. Voyelles proches : `E`~`9` (0,6).
- Note de son : dernière syllabe 50 % voyelle, 30 % finale, 20 % attaque ; syllabes précédentes poids 0,6 ; 0,45 ; 0,35 (70 % voyelle, 30 % consonnes) ; 4 syllabes max ; voyelle identique 1, même classe 0,85 ; consonne identique 1, même famille 0,6, l'une absente 0,3.
- Score final : `(1 - ws) * (0.7 * son + 0.3 * usage) + ws * sens`, `ws = 0.5 * thème / 100`, thème par défaut 40.
- Usage : `0.6 * log1p(freq_rap)/max + 0.4 * log1p(freq_general)/max`, plancher 0,5 pour les entrées curées.
- Filtre « mots simples » (entrées `lexique` seulement) : `freq_rap == 0 and freq_general < 1`, ou `syllables >= 5 and freq_general < 5`.
- 30 résultats max par groupe ; groupes dans l'ordre `multi4, multi3, multi2, riche, parfaite, assonance`.
- Aucune parole de chanson stockée, seulement des compteurs.
- Critères : recherche < 300 ms, base ≥ 40 000 entrées dont ≥ 600 curées, G2P ≥ 85 % juste à l'oreille (classes de voyelles) sur Lexique.
- Textes de l'interface et messages en français. Pas de commit git sauf demande de l'utilisateur.

## File Structure

```
rhyme-finder/
  pyproject.toml, .gitignore, README.md
  rhymefinder/
    __init__.py
    __main__.py          # python -m rhymefinder : lance le serveur
    phonetics.py         # alphabet, classes, syllabation, clés, lisible
    g2p.py               # orthographe → phonétique par règles
    rhyme.py             # compare() : note de son + type de rime
    lexicon.py           # Entry, Lexicon (mémoire, index par classe)
    query.py             # phrase_to_phon(), parse_query()
    semantic.py          # SemanticIndex, encode(), entry_text()
    ranking.py           # SearchOptions, Result, search()
    server.py            # create_app()
    build/
      __init__.py
      __main__.py        # python -m rhymefinder.build : pipeline complet
      sources.py         # RawEntry, load_lexique, load_curated, load_genius, merge_sources
      database.py        # write_database()
      embeddings.py      # build_embeddings()
      genius.py          # collecteur Genius (CLI séparée)
    web/
      index.html, style.css, app.js
  data/
    curated/argot.csv, verlan.csv, emprunts.csv, expressions.csv
    genius/artists.txt
  tests/
    conftest.py, test_phonetics.py, test_g2p.py, test_rhyme.py, test_lexicon_query.py,
    test_sources.py, test_database.py, test_curated_data.py, test_genius.py,
    test_semantic.py, test_ranking.py, test_server.py, test_real_data.py
```

---

### Task 1: Scaffolding + phonetics

**Files:**
- Create: `pyproject.toml`, `.gitignore`, `rhymefinder/__init__.py`, `rhymefinder/phonetics.py`
- Test: `tests/test_phonetics.py`

**Interfaces:**
- Produces: `VOWELS`, `GLIDES`, `CONSONANTS` (frozenset[str]), `VOWEL_CLASS: dict[str,str]`, `CONSONANT_FAMILY: dict[str,str]`, `Syllable(onset: str, nucleus: str, coda: str)` (frozen dataclass), `normalize(phon: str) -> str`, `syllabify(phon: str) -> tuple[Syllable, ...]`, `vowel_key(syllables, count: int) -> str`, `readable(phon: str) -> str`.

- [ ] **Step 1: Create project files and venv**

`pyproject.toml`:
```toml
[build-system]
requires = ["setuptools>=68"]
build-backend = "setuptools.build_meta"

[project]
name = "rhymefinder"
version = "0.1.0"
description = "Chercheur de rimes pour le rap français"
requires-python = ">=3.12"
dependencies = ["fastapi>=0.110", "uvicorn>=0.29", "numpy>=1.26"]

[project.optional-dependencies]
semantic = ["sentence-transformers>=3.0"]
dev = ["pytest>=8", "httpx>=0.27"]

[tool.setuptools.packages.find]
include = ["rhymefinder*"]

[tool.setuptools.package-data]
rhymefinder = ["web/*"]

[tool.pytest.ini_options]
testpaths = ["tests"]
markers = ["real_data: nécessite data/raw/Lexique383.tsv ou data/rhymes.db"]
```

`.gitignore`:
```
.venv/
__pycache__/
*.egg-info/
data/raw/
data/rhymes.db
data/embeddings.npy
data/genius/stats.json
```

`rhymefinder/__init__.py`:
```python
"""Rhyme Finder : chercheur de rimes pour le rap français."""
```

Run: `python -m venv .venv` then `.venv/Scripts/python -m pip install -e ".[dev]"`

- [ ] **Step 2: Write the failing tests** — `tests/test_phonetics.py`

```python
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
```

- [ ] **Step 3: Run tests, verify they fail**

Run: `.venv/Scripts/python -m pytest tests/test_phonetics.py -v`
Expected: FAIL (`ModuleNotFoundError: rhymefinder.phonetics`)

- [ ] **Step 4: Implement** — `rhymefinder/phonetics.py`

```python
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
```

- [ ] **Step 5: Run tests, verify they pass**

Run: `.venv/Scripts/python -m pytest tests/test_phonetics.py -v`
Expected: 10 passed

---

### Task 2: G2P par règles

**Files:**
- Create: `rhymefinder/g2p.py`
- Test: `tests/test_g2p.py`

**Interfaces:**
- Produces: `g2p(text: str) -> str` (phonétique code Lexique ; tirets, espaces et apostrophes = frontières de mots).

- [ ] **Step 1: Write the failing tests** — `tests/test_g2p.py`

```python
import pytest

from rhymefinder.g2p import g2p


@pytest.mark.parametrize(
    ("word", "expected"),
    [
        ("bloc", "blOk"),
        ("maison", "mEz§"),
        ("chanson", "S@s§"),
        ("pression", "pREsj§"),
        ("petite", "p°tit"),
        ("fille", "fij"),
        ("quartier", "kaRtje"),
        ("wesh", "wES"),
        ("zinzin", "z5z5"),
        ("dinguerie", "d5g°Ri"),
        ("igo", "igo"),
        ("tieks", "tjEk"),
        ("rose", "Roz"),
        ("gros", "gRo"),
        ("chevaux", "S°vo"),
        ("oui", "wi"),
        ("nuit", "n8i"),
        ("parking", "paRkiG"),
        ("cœur", "k9R"),
        ("danse", "d@s"),
        ("travail", "tRavaj"),
        ("parlaient", "paRlE"),
        ("chez", "Se"),
        ("bonne", "bOn"),
        ("rouge", "RuZ"),
    ],
)
def test_g2p_words(word, expected):
    assert g2p(word) == expected


def test_g2p_splits_on_apostrophes_and_hyphens():
    assert g2p("p'tit") == "pti"
    assert g2p("peut-être") == g2p("peut") + g2p("être")


def test_g2p_empty():
    assert g2p("") == ""
    assert g2p("123") == ""
```

- [ ] **Step 2: Run tests, verify they fail**

Run: `.venv/Scripts/python -m pytest tests/test_g2p.py -v`
Expected: FAIL (`ModuleNotFoundError: rhymefinder.g2p`)

- [ ] **Step 3: Implement** — `rhymefinder/g2p.py`

```python
"""Conversion orthographe → phonétique (code Lexique) par règles, pour les mots absents de la base."""

import re

SILENT_E = "#"
_VOWEL_LETTERS = "aeiouyàâäéèêëîïôöùûü"
_V = _VOWEL_LETTERS + SILENT_E
_NASAL_END = rf"(?![{_V}nmh])"
_OBSTRUENT_LIQUID_LETTERS = ("pl", "bl", "cl", "gl", "fl", "pr", "br", "tr", "dr", "cr", "gr", "fr", "vr")
_CONSONANT_DIGRAPHS = ("ch", "ph", "th", "gn")

EXCEPTIONS = {
    "le": "l°", "de": "d°", "je": "Z°", "me": "m°", "te": "t°", "se": "s°", "ce": "s°", "ne": "n°", "que": "k°",
    "les": "le", "des": "de", "mes": "me", "tes": "te", "ses": "se", "ces": "se",
    "et": "e", "est": "E", "es": "E", "un": "1", "eux": "2",
    "femme": "fam", "ville": "vil", "mille": "mil", "monsieur": "m°sj2", "fils": "fis",
}

_ENDINGS = (  # (terminaison, réécriture, longueur minimale du mot)
    ("aient", "ai", 6),
    ("ied", "ié", 4),
    ("ent", "an", 5),
    ("er", "é", 5),
    ("ez", "é", 3),
    ("et", "è", 3),
)

_GROUPS = [
    (re.compile(pattern), sound)
    for pattern, sound in (
        (r"eaux?", "o"),
        (r"oeu", "9"),
        (r"oin" + _NASAL_END, "w5"),
        (r"oe", "wa"),
        (r"oy(?=[aeiouéèê])", "waj"),
        (r"oi", "wa"),
        (r"ouill", "uj"),
        (r"ou(?=[aeiéèêo])", "w"),
        (r"ou|oo|où|oû", "u"),
        (r"ee", "i"),
        (r"(?:e|oe)uill", "9j"),
        (r"euil$", "9j"),
        (r"eill", "Ej"),
        (r"eil$", "Ej"),
        (r"aill", "aj"),
        (r"ail$", "aj"),
        (r"[ae]i[nm]" + _NASAL_END, "5"),
        (r"ai|ei|aî", "E"),
        (r"ay(?=[aeiouéèê])", "Ej"),
        (r"au", "o"),
        (r"eu|eû", "2"),
        (r"[iy]en" + _NASAL_END, "j5"),
        (r"ing$", "iG"),
        (r"[ae][nm]" + _NASAL_END, "@"),
        (r"[oô][nm]" + _NASAL_END, "§"),
        (r"[iy][nm]" + _NASAL_END, "5"),
        (r"u[nm]" + _NASAL_END, "1"),
        (r"(?<=\w)ill", "ij"),
        (r"(?<=[^sx])tion", "sj§"),
        (r"sch", "S"),
        (r"tch", "tS"),
        (r"dj", "dZ"),
        (r"ch(?=[rl])", "k"),
        (r"ch|sh", "S"),
        (r"ph", "f"),
        (r"th", "t"),
        (r"gn", "N"),
        (r"qu|q", "k"),
        (r"gu(?=[eiéèêy#])", "g"),
        (r"ge(?=[aoâôu])", "Z"),
        (r"g(?=[eiéèêëîïy#])", "Z"),
        (r"cc(?=[eiéèêy])", "ks"),
        (r"c(?=[eiéèêëîïy#])|ç", "s"),
        (r"ck|cc|c", "k"),
        (r"rr|r", "R"),
    )
]

_SIMPLE = {
    "a": "a", "b": "b", "d": "d", "f": "f", "g": "g", "h": "", "j": "Z", "k": "k", "l": "l", "m": "m",
    "n": "n", "p": "p", "t": "t", "v": "v", "w": "w", "z": "z", SILENT_E: "",
    "é": "e", "è": "E", "ê": "E", "ë": "E", "à": "a", "â": "a", "ä": "a", "î": "i", "ï": "i",
    "ô": "o", "ö": "o", "û": "y", "ü": "y", "ù": "u",
}


def g2p(text: str) -> str:
    """Phonétique d'un mot ou d'une suite de mots."""
    return "".join(_word(word) for word in re.split(r"[\s'’\-]+", text.lower()) if word)


def _word(word: str) -> str:
    word = re.sub(rf"[^a-zçœæ{_VOWEL_LETTERS}]", "", word).replace("œ", "oe").replace("æ", "e")
    if word in EXCEPTIONS:
        return EXCEPTIONS[word]
    if not word:
        return ""
    return _convert(_prepare(word))


def _prepare(word: str) -> str:
    """Retire les lettres finales muettes et marque le « e » final muet par `#`."""
    if len(word) > 2 and word[-1] == "s" and word[-2] != "s":
        word = word[:-1]
    elif len(word) > 2 and word[-1] == "x" and word[-2] in "uio":
        word = word[:-1]
    for ending, replacement, min_length in _ENDINGS:
        if word.endswith(ending) and len(word) >= min_length:
            word = word[: -len(ending)] + replacement
            break
    if len(word) > 2 and word[-1] in "td" and word[-2] not in "cps":
        word = word[:-1]
    elif word.endswith("ng") and not word.endswith("ing"):
        word = word[:-1]
    elif word.endswith("oup") or word in ("trop", "sirop", "galop"):
        word = word[:-1]
    if len(word) > 2 and word[-1] == "e" and any(ch in _VOWEL_LETTERS for ch in word[:-1]):
        word = word[:-1] + SILENT_E
    return word


def _convert(word: str) -> str:
    phonemes = []
    position = 0
    while position < len(word):
        sound, length = _match_group(word, position)
        if not length:
            sound, length = _single_letter(word, position)
        phonemes.append(sound)
        position += length
    return re.sub(r"([^aieEoOuy29°@§51])\1", r"\1", "".join(phonemes))


def _match_group(word: str, position: int) -> tuple[str, int]:
    for pattern, sound in _GROUPS:
        match = pattern.match(word, position)
        if match:
            return sound, match.end() - position
    return "", 0


def _single_letter(word: str, position: int) -> tuple[str, int]:
    letter = word[position]
    before = word[:position]
    after = word[position + 1 :]
    if letter == "e":
        return _e_sound(after), 1
    if letter == "o":
        return _o_sound(after), 1
    if letter == "s":
        if after.startswith("s"):
            return "s", 2
        voiced = before and after and before[-1] in _VOWEL_LETTERS and after[0] in _V
        return ("z" if voiced else "s"), 1
    if letter in "iy":
        if after and after[0] in _VOWEL_LETTERS:
            return ("ij" if before[-2:] in _OBSTRUENT_LIQUID_LETTERS else "j"), 1
        return "i", 1
    if letter == "u":
        return ("8" if after and after[0] in _VOWEL_LETTERS else "y"), 1
    if letter == "x":
        return "ks", 1
    return _SIMPLE.get(letter, ""), 1


def _split_consonants(after: str) -> tuple[str, str]:
    consonants = re.match(rf"[^{_V}]*", after).group()
    return consonants, after[len(consonants) :]


def _e_sound(after: str) -> str:
    consonants, rest = _split_consonants(after)
    if not consonants:
        return "°"
    if len(consonants) == 1:
        return "E" if rest in ("", SILENT_E) or consonants == "x" else "°"
    if len(consonants) == 2 and consonants in _OBSTRUENT_LIQUID_LETTERS + _CONSONANT_DIGRAPHS:
        return "°"
    return "E"


def _o_sound(after: str) -> str:
    consonants, rest = _split_consonants(after)
    if consonants and rest in ("", SILENT_E) and consonants not in ("s", "z"):
        return "O"
    if len(consonants) >= 2 and consonants[:2] not in _OBSTRUENT_LIQUID_LETTERS + _CONSONANT_DIGRAPHS:
        return "O"
    return "o"
```

- [ ] **Step 4: Run tests, verify they pass; fix rules until green**

Run: `.venv/Scripts/python -m pytest tests/test_g2p.py -v`
Expected: all passed. If a case fails, adjust the rule responsible (never the expected value unless it is phonetically wrong).

---

### Task 3: Note de son et type de rime

**Files:**
- Create: `rhymefinder/rhyme.py`
- Test: `tests/test_rhyme.py`

**Interfaces:**
- Consumes: `Syllable`, `VOWEL_CLASS`, `CONSONANT_FAMILY` (Task 1).
- Produces: `MAX_DEPTH = 4`, `RhymeMatch(score: float, rhyme_type: str, depth: int)`, `compare(query: tuple[Syllable,...], candidate: tuple[Syllable,...]) -> RhymeMatch | None`, `NEAR_VOWEL_CLASSES: dict[str, tuple[str, ...]]` (voyelle → classes voisines à inclure dans la présélection).

- [ ] **Step 1: Write the failing tests** — `tests/test_rhyme.py`

```python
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
```

- [ ] **Step 2: Run tests, verify they fail**

Run: `.venv/Scripts/python -m pytest tests/test_rhyme.py -v`
Expected: FAIL (`ModuleNotFoundError: rhymefinder.rhyme`)

- [ ] **Step 3: Implement** — `rhymefinder/rhyme.py`

```python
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
```

- [ ] **Step 4: Run tests, verify they pass**

Run: `.venv/Scripts/python -m pytest tests/test_rhyme.py -v`
Expected: 9 passed

---

### Task 4: Lexicon en mémoire + analyse de la requête

**Files:**
- Create: `rhymefinder/lexicon.py`, `rhymefinder/query.py`, `tests/conftest.py`
- Test: `tests/test_lexicon_query.py`

**Interfaces:**
- Consumes: `syllabify`, `normalize`, `VOWEL_CLASS` (Task 1), `g2p` (Task 2), `MAX_DEPTH` (Task 3).
- Produces:
  - `Entry(id, text, kind, phon, syllables, register, origin, definition, usage, is_complex, source)` frozen dataclass ; `id` commence à 1, contigu (ligne d'embedding = `id - 1`).
  - `Lexicon(entries)`, `Lexicon.from_db(path) -> Lexicon`, `.candidates(vowel_classes: set[str]) -> list[Entry]`, `.phon_of(text) -> str | None`, `len()`.
  - `PhraseSound(phon, last_word, last_word_phon, unknown_words)`, `phrase_to_phon(text, lookup: Callable[[str], str | None]) -> PhraseSound`.
  - `ParsedQuery(text, phon, syllables, last_word, last_word_phon, unknown_words)`, `parse_query(text, lexicon) -> ParsedQuery`.
  - `tests/conftest.py` : `make_entry(...)` et fixture `lexicon`.

- [ ] **Step 1: Write the shared fixtures** — `tests/conftest.py`

```python
import pytest

from rhymefinder.lexicon import Entry, Lexicon
from rhymefinder.phonetics import syllabify

SAMPLE = [
    # (texte, phonétique, registre, usage, complexe, définition)
    ("je", "Z°", "courant", 0.9, False, None),
    ("suis", "s8i", "courant", 0.9, False, None),
    ("dans", "d@", "courant", 0.9, False, None),
    ("le", "l°", "courant", 0.9, False, None),
    ("bloc", "blOk", "argot", 0.8, False, "quartier, cité"),
    ("cloque", "klOk", "courant", 0.3, False, None),
    ("bloque", "blOk", "courant", 0.4, False, None),
    ("froc", "fROk", "argot", 0.6, False, "pantalon"),
    ("sans l'froc", "s@lfROk", "argot", 0.5, False, None),
    ("rock", "ROk", "emprunt", 0.5, False, None),
    ("choc", "SOk", "courant", 0.5, False, None),
    ("bateau", "bato", "courant", 0.5, False, None),
    ("pression", "pREsj§", "courant", 0.6, False, None),
    ("tension", "t@sj§", "courant", 0.5, False, None),
    ("procrastination", "pROkRastinasj§", "courant", 0.1, True, None),
    ("flemme", "flEm", "argot", 0.7, False, "paresse"),
    ("seum", "s9m", "argot", 0.8, False, "rage, dégoût"),
]


def make_entry(entry_id, text, phon, register="courant", usage=0.5, is_complex=False, definition=None, origin=None, source="lexique"):
    return Entry(
        id=entry_id,
        text=text,
        kind="expression" if " " in text else "word",
        phon=phon,
        syllables=syllabify(phon),
        register=register,
        origin=origin,
        definition=definition,
        usage=usage,
        is_complex=is_complex,
        source=source,
    )


@pytest.fixture
def lexicon():
    return Lexicon(
        make_entry(index, text, phon, register, usage, is_complex, definition)
        for index, (text, phon, register, usage, is_complex, definition) in enumerate(SAMPLE, start=1)
    )
```

- [ ] **Step 2: Write the failing tests** — `tests/test_lexicon_query.py`

```python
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
```

- [ ] **Step 3: Run tests, verify they fail**

Run: `.venv/Scripts/python -m pytest tests/test_lexicon_query.py -v`
Expected: FAIL (`ModuleNotFoundError: rhymefinder.lexicon`)

- [ ] **Step 4: Implement** — `rhymefinder/lexicon.py`

```python
"""Base de rimes chargée en mémoire, indexée par classe de dernière voyelle."""

import sqlite3
from collections import defaultdict
from collections.abc import Iterable
from contextlib import closing
from dataclasses import dataclass
from pathlib import Path

from rhymefinder.phonetics import VOWEL_CLASS, Syllable, syllabify


@dataclass(frozen=True)
class Entry:
    id: int
    text: str
    kind: str
    phon: str
    syllables: tuple[Syllable, ...]
    register: str
    origin: str | None
    definition: str | None
    usage: float
    is_complex: bool
    source: str


class Lexicon:
    def __init__(self, entries: Iterable[Entry]):
        self.entries = list(entries)
        self._by_vowel_class = defaultdict(list)
        self._phon_by_text = {}
        for entry in self.entries:
            if entry.syllables:
                self._by_vowel_class[VOWEL_CLASS[entry.syllables[-1].nucleus]].append(entry)
            self._phon_by_text.setdefault(entry.text.lower(), entry.phon)

    @classmethod
    def from_db(cls, path: Path) -> "Lexicon":
        with closing(sqlite3.connect(path)) as connection:
            rows = connection.execute(
                "SELECT id, text, kind, phon, register, origin, definition, usage, is_complex, source "
                "FROM entries ORDER BY id"
            ).fetchall()
        return cls(
            Entry(
                id=row[0], text=row[1], kind=row[2], phon=row[3], syllables=syllabify(row[3]),
                register=row[4], origin=row[5], definition=row[6], usage=row[7],
                is_complex=bool(row[8]), source=row[9],
            )
            for row in rows
        )

    def candidates(self, vowel_classes: set[str]) -> list[Entry]:
        return [entry for vowel_class in vowel_classes for entry in self._by_vowel_class.get(vowel_class, ())]

    def phon_of(self, text: str) -> str | None:
        return self._phon_by_text.get(text.lower())

    def __len__(self) -> int:
        return len(self.entries)
```

- [ ] **Step 5: Implement** — `rhymefinder/query.py`

```python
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
```

- [ ] **Step 6: Run tests, verify they pass**

Run: `.venv/Scripts/python -m pytest tests/test_lexicon_query.py -v`
Expected: 8 passed

---

### Task 5: Sources de données et écriture de la base

**Files:**
- Create: `rhymefinder/build/__init__.py`, `rhymefinder/build/sources.py`, `rhymefinder/build/database.py`
- Test: `tests/test_sources.py`, `tests/test_database.py`

**Interfaces:**
- Consumes: `g2p`, `syllabify`, `normalize`, `vowel_key`, `VOWELS/GLIDES/CONSONANTS`, `phrase_to_phon`, `Lexicon.from_db`.
- Produces:
  - `REGISTERS = ("courant", "argot", "verlan", "emprunt")`
  - `RawEntry(text, phon=None, register="courant", origin=None, definition=None, freq_general=0.0, freq_rap=0.0, source="lexique")` (dataclass mutable)
  - `GeniusStats(total_words: int, words: dict[str, tuple[int,int]], ngrams: dict[str, tuple[int,int]])` — tuple = (occurrences, nb de chansons)
  - `load_lexique(path, min_films=0.5, min_books=1.0) -> list[RawEntry]`
  - `load_curated(directory) -> list[RawEntry]` (lève `ValueError` avec fichier:ligne si registre ou phonétique invalide)
  - `load_genius(directory) -> GeniusStats | None` (lit `stats.json`)
  - `merge_sources(lexique, curated, genius=None) -> list[RawEntry]`
  - `write_database(entries, path) -> int`

- [ ] **Step 1: Write the failing tests** — `tests/test_sources.py`

```python
import json

import pytest

from rhymefinder.build.sources import GeniusStats, RawEntry, load_curated, load_genius, load_lexique, merge_sources

LEXIQUE_HEADER = "ortho\tphon\tlemme\tcgram\tfreqfilms2\tfreqlivres\n"


def write_lexique(path, rows):
    path.write_text(LEXIQUE_HEADER + "".join("\t".join(row) + "\n" for row in rows), encoding="utf-8")


def test_load_lexique_merges_homographs_and_filters_rare_words(tmp_path):
    path = tmp_path / "Lexique383.tsv"
    write_lexique(path, [
        ("bloc", "blOk", "bloc", "NOM", "10.5", "3.0"),
        ("est", "E", "être", "VER", "900.0", "500.0"),
        ("est", "Est", "est", "NOM", "5.0", "4.0"),
        ("acrimonieux", "akRimOnj2", "acrimonieux", "ADJ", "0.01", "0.2"),
        ("obsolète", "ObsolEt", "obsolète", "ADJ", "0.2", "1.5"),
    ])
    entries = {entry.text: entry for entry in load_lexique(path)}
    assert set(entries) == {"bloc", "est", "obsolète"}
    assert entries["est"].phon == "E"
    assert entries["est"].freq_general == 905.0


def write_curated(directory, name, lines):
    directory.mkdir(exist_ok=True)
    (directory / name).write_text("text,phon,register,origin,definition,usage\n" + "\n".join(lines) + "\n", encoding="utf-8")


def test_load_curated(tmp_path):
    write_curated(tmp_path / "curated", "argot.csv", [
        'bendo,bEndo,argot,,"planque, lieu de deal",3',
        "wesh,,argot,arabe,salut,2",
    ])
    entries = {entry.text: entry for entry in load_curated(tmp_path / "curated")}
    assert entries["bendo"].phon == "bEndo"
    assert entries["bendo"].definition == "planque, lieu de deal"
    assert entries["bendo"].freq_rap == 150.0
    assert entries["wesh"].phon is None
    assert entries["wesh"].source == "curated"


def test_load_curated_rejects_unknown_register(tmp_path):
    write_curated(tmp_path / "curated", "argot.csv", ["bendo,bEndo,slang,,planque,3"])
    with pytest.raises(ValueError, match="argot.csv:2"):
        load_curated(tmp_path / "curated")


def test_load_curated_rejects_invalid_phonetics(tmp_path):
    write_curated(tmp_path / "curated", "argot.csv", ["bendo,bɛndo,argot,,planque,3"])
    with pytest.raises(ValueError, match="phonétique"):
        load_curated(tmp_path / "curated")


def test_load_genius(tmp_path):
    (tmp_path / "stats.json").write_text(json.dumps({"total_words": 1000, "words": {"bloc": [5, 3]}, "ngrams": {}}), encoding="utf-8")
    stats = load_genius(tmp_path)
    assert stats.words["bloc"] == (5, 3)
    assert load_genius(tmp_path / "absent") is None


def test_merge_curated_overrides_lexique():
    lexique = [RawEntry("bloc", "blOk", freq_general=10.0)]
    curated = [RawEntry("bloc", None, register="argot", definition="quartier", freq_rap=150.0, source="curated")]
    merged = {entry.text: entry for entry in merge_sources(lexique, curated)}
    assert merged["bloc"].phon == "blOk"
    assert merged["bloc"].register == "argot"
    assert merged["bloc"].freq_general == 10.0
    assert merged["bloc"].source == "curated"


def test_merge_genius_sets_rap_frequency_and_adds_words_and_expressions():
    lexique = [RawEntry("bloc", "blOk", freq_general=10.0)]
    genius = GeniusStats(
        total_words=1_000_000,
        words={"bloc": (40, 10), "tchoin": (12, 5), "rare": (3, 1), "qu": (50, 20)},
        ngrams={"sans pression": (9, 6), "dans le": (500, 90), "une fois": (2, 1)},
    )
    merged = {entry.text: entry for entry in merge_sources(lexique, [], genius)}
    assert merged["bloc"].freq_rap == 40.0
    assert merged["tchoin"].source == "genius"
    assert "rare" not in merged
    assert "qu" not in merged
    assert "sans pression" in merged
    assert "une fois" not in merged
```

Note : `"dans le"` passe le seuil de chansons ; le filtrage des n-grammes inutiles est fait par le collecteur (Task 7), pas ici.

- [ ] **Step 2: Write the failing tests** — `tests/test_database.py`

```python
import sqlite3
from contextlib import closing

from rhymefinder.build.database import write_database
from rhymefinder.build.sources import RawEntry
from rhymefinder.lexicon import Lexicon


def sample_entries():
    return [
        RawEntry("sans", "s@", freq_general=900.0),
        RawEntry("pression", "pREsj§", freq_general=20.0),
        RawEntry("acrimonieux", "akRimOnj2", freq_general=0.3),
        RawEntry("procrastination", "pROkRastinasj§", freq_general=2.0, freq_rap=1.0),
        RawEntry("sans pression", None, register="argot", definition="tranquille", freq_rap=30.0, source="curated"),
        RawEntry("wesh", None, register="argot", freq_rap=150.0, source="curated"),
    ]


def test_write_database_roundtrip(tmp_path):
    path = tmp_path / "rhymes.db"
    assert write_database(sample_entries(), path) == 6
    lexicon = Lexicon.from_db(path)
    entries = {entry.text: entry for entry in lexicon.entries}
    assert [entry.id for entry in lexicon.entries] == [1, 2, 3, 4, 5, 6]
    assert entries["sans pression"].phon == "s@pREsj§"
    assert entries["sans pression"].kind == "expression"
    assert entries["wesh"].phon == "wES"
    assert entries["sans pression"].usage >= 0.5
    assert entries["acrimonieux"].is_complex
    assert entries["procrastination"].is_complex
    assert not entries["pression"].is_complex


def test_write_database_stores_vowel_keys(tmp_path):
    path = tmp_path / "rhymes.db"
    write_database(sample_entries(), path)
    with closing(sqlite3.connect(path)) as connection:
        row = connection.execute("SELECT syllables, v1, v2, v3 FROM entries WHERE text = 'sans pression'").fetchone()
    assert row == (3, "§", "e§", "@e§")


def test_write_database_replaces_existing_file(tmp_path):
    path = tmp_path / "rhymes.db"
    write_database(sample_entries(), path)
    assert write_database(sample_entries()[:2], path) == 2
```

- [ ] **Step 3: Run tests, verify they fail**

Run: `.venv/Scripts/python -m pytest tests/test_sources.py tests/test_database.py -v`
Expected: FAIL (`ModuleNotFoundError: rhymefinder.build`)

- [ ] **Step 4: Implement** — `rhymefinder/build/__init__.py`

```python
"""Pipeline de construction de la base de rimes."""
```

- [ ] **Step 5: Implement** — `rhymefinder/build/sources.py`

```python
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
```

- [ ] **Step 6: Implement** — `rhymefinder/build/database.py`

```python
"""Écriture de la base SQLite : phonétique, syllabes, clés de rime, usage, complexité."""

import sqlite3
from contextlib import closing
from math import log1p
from pathlib import Path

from rhymefinder.build.sources import RawEntry
from rhymefinder.phonetics import normalize, syllabify, vowel_key
from rhymefinder.query import phrase_to_phon

SCHEMA = """
CREATE TABLE entries (
    id INTEGER PRIMARY KEY,
    text TEXT NOT NULL UNIQUE,
    kind TEXT NOT NULL,
    phon TEXT NOT NULL,
    syllables INTEGER NOT NULL,
    register TEXT NOT NULL,
    origin TEXT,
    definition TEXT,
    freq_general REAL NOT NULL,
    freq_rap REAL NOT NULL,
    usage REAL NOT NULL,
    is_complex INTEGER NOT NULL,
    source TEXT NOT NULL,
    v1 TEXT NOT NULL,
    v2 TEXT NOT NULL,
    v3 TEXT NOT NULL
);
CREATE INDEX idx_entries_v1 ON entries(v1);
CREATE INDEX idx_entries_v2 ON entries(v2);
CREATE INDEX idx_entries_v3 ON entries(v3);
"""
CURATED_USAGE_FLOOR = 0.5


def write_database(entries: list[RawEntry], path: Path) -> int:
    known_phon = {entry.text: entry.phon for entry in entries if entry.phon}
    prepared = []
    for entry in entries:
        phon = normalize(entry.phon or phrase_to_phon(entry.text, known_phon.get).phon)
        syllables = syllabify(phon)
        if syllables:
            prepared.append((entry, phon, syllables))
    max_rap = max((log1p(entry.freq_rap) for entry, _, _ in prepared), default=0.0) or 1.0
    max_general = max((log1p(entry.freq_general) for entry, _, _ in prepared), default=0.0) or 1.0
    rows = [
        (
            entry_id, entry.text, "expression" if " " in entry.text else "word", phon, len(syllables),
            entry.register, entry.origin, entry.definition, entry.freq_general, entry.freq_rap,
            _usage(entry, max_rap, max_general), int(_is_complex(entry, len(syllables))), entry.source,
            vowel_key(syllables, 1), vowel_key(syllables, 2), vowel_key(syllables, 3),
        )
        for entry_id, (entry, phon, syllables) in enumerate(prepared, start=1)
    ]
    path.parent.mkdir(parents=True, exist_ok=True)
    path.unlink(missing_ok=True)
    with closing(sqlite3.connect(path)) as connection:
        connection.executescript(SCHEMA)
        connection.executemany(f"INSERT INTO entries VALUES ({', '.join('?' * 16)})", rows)
        connection.commit()
    return len(rows)


def _usage(entry: RawEntry, max_rap: float, max_general: float) -> float:
    value = 0.6 * log1p(entry.freq_rap) / max_rap + 0.4 * log1p(entry.freq_general) / max_general
    if entry.source == "curated":
        value = max(value, CURATED_USAGE_FLOOR)
    return round(min(value, 1.0), 4)


def _is_complex(entry: RawEntry, syllable_count: int) -> bool:
    if entry.source != "lexique":
        return False
    rare = entry.freq_rap == 0 and entry.freq_general < 1
    long_and_uncommon = syllable_count >= 5 and entry.freq_general < 5
    return rare or long_and_uncommon
```

- [ ] **Step 7: Run tests, verify they pass**

Run: `.venv/Scripts/python -m pytest tests/test_sources.py tests/test_database.py -v`
Expected: 10 passed

---

### Task 6: Liste curée (argot, verlan, emprunts, expressions)

**Files:**
- Create: `data/curated/argot.csv`, `data/curated/verlan.csv`, `data/curated/emprunts.csv`, `data/curated/expressions.csv`
- Test: `tests/test_curated_data.py`

**Interfaces:**
- Consumes: `load_curated` (Task 5), `g2p`, `syllabify`.
- Format CSV (UTF-8, en-tête obligatoire) : `text,phon,register,origin,definition,usage`
  - `phon` : code Lexique ; **obligatoire** pour tout emprunt et pour tout mot dont l'orthographe trompe le G2P (ex. `bendo` = `bEndo`, pas `b@do`) ; sinon vide.
  - `register` ∈ `courant | argot | verlan | emprunt` ; `origin` obligatoire pour `emprunt` (`arabe`, `anglais`, `wolof`, `espagnol`, `romani`, `bambara`, `lingala`, `italien`, `créole`…).
  - `definition` : courte, entre guillemets si elle contient une virgule.
  - `usage` : 1 (connu), 2 (courant dans le rap), 3 (omniprésent).

Contenu attendu (≥ 600 lignes au total, vocabulaire rap FR actuel, 2015-2026) :
- `argot.csv` (≥ 220) : ex. `bendo,bEndo,argot,,"planque, point de deal",3` ; `tieks,tjEk,argot,,"cité, quartier",3` ; `seum,s9m,argot,arabe,"rage, dégoût",3` ; `dinguerie,,argot,,"truc incroyable",3` ; `igo,,argot,,"pote, frère",3` ; `poucave,,argot,,"balance, indic",3` ; `charbonner,,argot,,"travailler dur, dealer",3` ; `oseille,,argot,,argent,3` ; `bicrave,bikRav,argot,romani,"vendre (de la drogue)",3`.
- `verlan.csv` (≥ 90) : ex. `ouf,uf,verlan,,fou,3` ; `rebeu,R°b2,verlan,,arabe,3` ; `renoi,R°nwa,verlan,,noir,3` ; `chelou,S°lu,verlan,,louche,3` ; `vénère,venER,verlan,,énervé,3` ; `zarbi,zaRbi,verlan,,bizarre,2`.
- `emprunts.csv` (≥ 150) : ex. `wesh,wES,emprunt,arabe,"salut, hé",3` ; `wallah,wala,emprunt,arabe,"je te jure",3` ; `sheitan,SEjtan,emprunt,arabe,diable,2` ; `gang,gaG,emprunt,anglais,"bande, équipe",3` ; `drip,dRip,emprunt,anglais,"style vestimentaire",3` ; `dinero,dineRo,emprunt,espagnol,argent,2` ; `toubab,tubab,emprunt,wolof,"Blanc, Européen",2` ; `mula,mula,emprunt,espagnol,argent,2`.
- `expressions.csv` (≥ 140) : ex. `sans pression,,argot,,"tranquille, sans stress",3` ; `c'est carré,,argot,,"c'est réglé, parfait",3` ; `en balle,,argot,,"au top, génial",2` ; `j'suis refait,,argot,,"je suis ravi",3` ; `dans l'bendo,d@lbEndo,argot,,"dans la planque",2` ; `faire le bail,,argot,,"faire le travail",2` ; `c'est la hess,sElaEs,argot,,"c'est la galère",3`.

- [ ] **Step 1: Write the failing test** — `tests/test_curated_data.py`

```python
from pathlib import Path

import pytest

from rhymefinder.build.sources import load_curated
from rhymefinder.g2p import g2p
from rhymefinder.phonetics import syllabify

CURATED_DIR = Path(__file__).parent.parent / "data" / "curated"


@pytest.fixture(scope="module")
def entries():
    return load_curated(CURATED_DIR)


def test_curated_list_is_big_enough(entries):
    assert len(entries) >= 600


def test_no_duplicates(entries):
    texts = [entry.text for entry in entries]
    duplicates = sorted({text for text in texts if texts.count(text) > 1})
    assert duplicates == []


def test_every_slang_register_is_covered(entries):
    counts = {register: sum(entry.register == register for entry in entries) for register in ("argot", "verlan", "emprunt")}
    assert counts["argot"] >= 220 and counts["verlan"] >= 90 and counts["emprunt"] >= 150


def test_expressions_are_covered(entries):
    assert sum(" " in entry.text for entry in entries) >= 140


def test_borrowings_have_origin_and_phonetics(entries):
    missing = [entry.text for entry in entries if entry.register == "emprunt" and not (entry.origin and entry.phon)]
    assert missing == []


def test_every_entry_is_pronounceable(entries):
    silent = [entry.text for entry in entries if not syllabify(entry.phon or g2p(entry.text))]
    assert silent == []
```

- [ ] **Step 2: Run test, verify it fails**

Run: `.venv/Scripts/python -m pytest tests/test_curated_data.py -v`
Expected: FAIL (fewer than 600 entries / directory missing)

- [ ] **Step 3: Write the four CSV files** following the format and examples above. For each word without `phon`, check `g2p(word)` gives the right sound (`.venv/Scripts/python -c "from rhymefinder.g2p import g2p; print(g2p('dinguerie'))"`) ; if not, write the phonetics by hand.

- [ ] **Step 4: Run test, verify it passes**

Run: `.venv/Scripts/python -m pytest tests/test_curated_data.py -v`
Expected: 6 passed

---

### Task 7: Collecteur Genius (statistiques uniquement)

**Files:**
- Create: `rhymefinder/build/genius.py`, `data/genius/artists.txt`
- Test: `tests/test_genius.py`

**Interfaces:**
- Consumes: `FUNCTION_WORDS` (Task 5).
- Produces: `extract_lyrics(html: str) -> str`, `lyric_lines(text: str) -> list[str]`, `tokenize(line: str) -> list[str]`, `is_useful_ngram(tokens: tuple[str, ...]) -> bool`, `CorpusCounter` (`add_song(lines)`, `to_json() -> dict` au format `stats.json` de `load_genius`), CLI `python -m rhymefinder.build.genius` (variable d'env `GENIUS_TOKEN`).

- [ ] **Step 1: Write the failing tests** — `tests/test_genius.py`

```python
from rhymefinder.build.genius import CorpusCounter, extract_lyrics, is_useful_ngram, lyric_lines, tokenize

HTML = """
<html><body>
<div class="header">Pas des paroles</div>
<div data-lyrics-container="true" class="Lyrics">[Couplet 1]<br/>J'suis dans l'<a href="#">bloc</a>, sans pression<br/><span>C'est la hess</span></div>
<div data-lyrics-container="true">Wesh igo<br/></div>
</body></html>
"""


def test_extract_lyrics_only_reads_lyrics_containers():
    assert extract_lyrics(HTML) == "[Couplet 1]\nJ'suis dans l'bloc, sans pression\nC'est la hess\nWesh igo\n"


def test_lyric_lines_drop_section_headers_and_lowercase():
    assert lyric_lines("[Couplet 1]\nJ'suis dans l'bloc\n\nWesh") == ["j'suis dans l'bloc", "wesh"]


def test_tokenize_splits_elisions():
    assert tokenize("j'suis dans l'bloc, sans pression") == ["j", "suis", "dans", "l", "bloc", "sans", "pression"]


def test_useful_ngrams():
    assert is_useful_ngram(("sans", "pression"))
    assert not is_useful_ngram(("dans", "le"))
    assert not is_useful_ngram(("le", "bloc"))


def test_corpus_counter_counts_words_and_songs():
    counter = CorpusCounter()
    counter.add_song(["sans pression", "sans pression"])
    counter.add_song(["sans pression"])
    data = counter.to_json()
    assert data["songs"] == 2
    assert data["total_words"] == 6
    assert data["words"]["pression"] == [3, 2]
    assert data["ngrams"]["sans pression"] == [3, 2]
    assert "lyrics" not in data
```

- [ ] **Step 2: Run tests, verify they fail**

Run: `.venv/Scripts/python -m pytest tests/test_genius.py -v`
Expected: FAIL (`ModuleNotFoundError`)

- [ ] **Step 3: Implement** — `rhymefinder/build/genius.py`

```python
"""Collecte de statistiques de mots dans les paroles Genius. Aucune parole n'est stockée.

Usage : GENIUS_TOKEN=... python -m rhymefinder.build.genius --artists data/genius/artists.txt
"""

import argparse
import json
import os
import re
import time
from collections import Counter
from datetime import date
from html.parser import HTMLParser
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.parse import quote
from urllib.request import Request, urlopen

from rhymefinder.build.sources import FUNCTION_WORDS

API_URL = "https://api.genius.com"
USER_AGENT = "Mozilla/5.0 (rhymefinder; usage personnel)"
REQUEST_PAUSE_SECONDS = 0.5
NGRAM_SIZES = (2, 3)
MIN_NGRAM_SONGS_SAVED = 2
_TOKEN = re.compile(r"[a-zàâäéèêëîïôöùûüçœ]+")
_SECTION_HEADER = re.compile(r"^\[.*\]$")


class _LyricsParser(HTMLParser):
    def __init__(self):
        super().__init__()
        self.parts = []
        self._depth = 0

    def handle_starttag(self, tag, attrs):
        if self._depth:
            if tag == "br":
                self.parts.append("\n")
            elif tag == "div":
                self._depth += 1
        elif tag == "div" and ("data-lyrics-container", "true") in attrs:
            self._depth = 1

    def handle_endtag(self, tag):
        if self._depth and tag == "div":
            self._depth -= 1
            if not self._depth:
                self.parts.append("\n")

    def handle_data(self, data):
        if self._depth:
            self.parts.append(data)


def extract_lyrics(html: str) -> str:
    parser = _LyricsParser()
    parser.feed(html)
    return re.sub(r"\n+", "\n", "".join(parser.parts))


def lyric_lines(text: str) -> list[str]:
    lines = (line.strip().lower().replace("’", "'") for line in text.splitlines())
    return [line for line in lines if line and not _SECTION_HEADER.match(line)]


def tokenize(line: str) -> list[str]:
    return _TOKEN.findall(line.lower())


def is_useful_ngram(tokens: tuple[str, ...]) -> bool:
    return tokens[0] not in FUNCTION_WORDS - {"sans", "en", "dans", "sur", "pour", "par"} and tokens[-1] not in FUNCTION_WORDS


class CorpusCounter:
    def __init__(self):
        self.songs = 0
        self.total_words = 0
        self.word_counts, self.word_songs = Counter(), Counter()
        self.ngram_counts, self.ngram_songs = Counter(), Counter()

    def add_song(self, lines: list[str]) -> None:
        self.songs += 1
        song_words, song_ngrams = set(), set()
        for line in lines:
            tokens = tokenize(line)
            self.total_words += len(tokens)
            self.word_counts.update(tokens)
            song_words.update(tokens)
            for size in NGRAM_SIZES:
                for start in range(len(tokens) - size + 1):
                    ngram = tuple(tokens[start : start + size])
                    if is_useful_ngram(ngram):
                        text = " ".join(ngram)
                        self.ngram_counts[text] += 1
                        song_ngrams.add(text)
        self.word_songs.update(song_words)
        self.ngram_songs.update(song_ngrams)

    def to_json(self) -> dict:
        return {
            "collected_at": date.today().isoformat(),
            "songs": self.songs,
            "total_words": self.total_words,
            "words": {word: [count, self.word_songs[word]] for word, count in self.word_counts.items()},
            "ngrams": {
                ngram: [count, self.ngram_songs[ngram]]
                for ngram, count in self.ngram_counts.items()
                if self.ngram_songs[ngram] >= MIN_NGRAM_SONGS_SAVED
            },
        }


def _get(url: str, token: str | None = None) -> bytes:
    headers = {"User-Agent": USER_AGENT}
    if token:
        headers["Authorization"] = f"Bearer {token}"
    with urlopen(Request(url, headers=headers), timeout=20) as response:
        return response.read()


def find_artist_id(name: str, token: str) -> int | None:
    hits = json.loads(_get(f"{API_URL}/search?q={quote(name)}", token))["response"]["hits"]
    artists = [hit["result"]["primary_artist"] for hit in hits]
    for artist in artists:
        if artist["name"].lower() == name.lower():
            return artist["id"]
    return artists[0]["id"] if artists else None


def artist_song_urls(artist_id: int, token: str, limit: int, min_year: int) -> list[str]:
    urls, page = [], 1
    while page and len(urls) < limit:
        data = json.loads(_get(f"{API_URL}/artists/{artist_id}/songs?sort=popularity&per_page=50&page={page}", token))["response"]
        for song in data["songs"]:
            year = (song.get("release_date_components") or {}).get("year")
            if song["primary_artist"]["id"] == artist_id and (year is None or year >= min_year):
                urls.append(song["url"])
        page = data.get("next_page")
        time.sleep(REQUEST_PAUSE_SECONDS)
    return urls[:limit]


def collect(artists: list[str], token: str, songs_per_artist: int, min_year: int) -> CorpusCounter:
    counter = CorpusCounter()
    for artist in artists:
        artist_id = find_artist_id(artist, token)
        if artist_id is None:
            print(f"  artiste introuvable : {artist}")
            continue
        urls = artist_song_urls(artist_id, token, songs_per_artist, min_year)
        print(f"{artist} : {len(urls)} sons")
        for url in urls:
            try:
                counter.add_song(lyric_lines(extract_lyrics(_get(url).decode("utf-8", errors="replace"))))
            except (HTTPError, URLError) as error:
                print(f"  ignoré ({error}) : {url}")
            time.sleep(REQUEST_PAUSE_SECONDS)
    return counter


def main() -> None:
    parser = argparse.ArgumentParser(description="Statistiques de mots du rap FR via Genius")
    parser.add_argument("--artists", type=Path, default=Path("data/genius/artists.txt"))
    parser.add_argument("--out", type=Path, default=Path("data/genius/stats.json"))
    parser.add_argument("--songs", type=int, default=40, help="sons par artiste")
    parser.add_argument("--min-year", type=int, default=2018)
    args = parser.parse_args()
    token = os.environ.get("GENIUS_TOKEN")
    if not token:
        raise SystemExit("Définis GENIUS_TOKEN (clé gratuite sur https://genius.com/api-clients).")
    artists = [line.strip() for line in args.artists.read_text(encoding="utf-8").splitlines() if line.strip()]
    counter = collect(artists, token, args.songs, args.min_year)
    args.out.parent.mkdir(parents=True, exist_ok=True)
    args.out.write_text(json.dumps(counter.to_json(), ensure_ascii=False), encoding="utf-8")
    print(f"{counter.songs} sons, {counter.total_words} mots → {args.out}")


if __name__ == "__main__":
    main()
```

- [ ] **Step 4: Write** `data/genius/artists.txt` — un artiste par ligne, ~60 rappeurs FR actifs : Jul, Ninho, SDM, Werenoi, Gazo, Tiakola, PLK, Damso, Booba, Niska, Hamza, Leto, Zola, Kaaris, Koba LaD, Naps, Soolking, Guy2Bezbar, La Mano 1.9, Nekfeu, Orelsan, Freeze Corleone, Laylow, Josman, Luv Resval, Kerchak, Maes, SCH, Heuss L'enfoiré, Rim'K, Lacrim, Alonzo, Jok'Air, Kalash Criminel, Vald, Lomepal, Dinos, Bouss, Timal, 4Keus, RSKO, Zikxo, L2B, Genezio, Merveille, La Fève, Ziak, Houdi, Favé, Niaks, Gradur, Ashe 22, Zkr, Djadja & Dinaz, PNL, Lefa, Rohff, Alpha Wann, Hornet La Frappe, Landy, 13 Block, Da Uzi, Jolagreen23, Doums.

- [ ] **Step 5: Run tests, verify they pass**

Run: `.venv/Scripts/python -m pytest tests/test_genius.py -v`
Expected: 5 passed

---

### Task 8: Sens (embeddings) + classement

**Files:**
- Create: `rhymefinder/semantic.py`, `rhymefinder/ranking.py`
- Test: `tests/test_semantic.py`, `tests/test_ranking.py`

**Interfaces:**
- Consumes: `Entry`, `Lexicon` (Task 4), `ParsedQuery`, `parse_query` (Task 4), `compare`, `RhymeMatch`, `NEAR_VOWEL_CLASSES` (Task 3), `VOWEL_CLASS`.
- Produces:
  - `MODEL_NAME`, `entry_text(text, definition) -> str`, `load_model(name=MODEL_NAME)`, `encode(model, texts, batch_size=256) -> np.ndarray` (float32, normalisés), `SemanticIndex(model, matrix)`, `SemanticIndex.load(path) -> SemanticIndex | None`, `.similarities(text, rows: np.ndarray) -> np.ndarray` (0..1).
  - `ALL_REGISTERS`, `GROUP_ORDER`, `GROUP_LABELS`, `SearchOptions(registers, min_syllables, max_syllables, theme, simple, per_group)`, `Result(entry, match, sense, score, variants)` avec propriété `group`, `theme_weight(theme) -> float`, `search(query, lexicon, semantic, options) -> dict[str, list[Result]]` (clés dans l'ordre de `GROUP_ORDER`, groupes vides omis).

- [ ] **Step 1: Write the failing tests** — `tests/test_semantic.py`

```python
import numpy as np

from rhymefinder.semantic import SemanticIndex, encode, entry_text


class FakeModel:
    def encode(self, texts, **kwargs):
        return np.array([[1.0, 0.0]] * len(texts))


def test_entry_text_adds_definition():
    assert entry_text("bendo", "planque") == "bendo : planque"
    assert entry_text("bloc", None) == "bloc"


def test_encode_returns_float32():
    assert encode(FakeModel(), ["a", "b"]).dtype == np.float32


def test_similarities_are_scaled_and_clipped():
    matrix = np.array([[1.0, 0.0], [0.0, 1.0], [-1.0, 0.0], [0.35, 0.0]], dtype=np.float32)
    index = SemanticIndex(FakeModel(), matrix)
    assert index.similarities("bloc", np.array([0, 1, 2, 3])).round(2).tolist() == [1.0, 0.0, 0.0, 0.5]


def test_load_returns_none_without_file(tmp_path):
    assert SemanticIndex.load(tmp_path / "absent.npy") is None
```

- [ ] **Step 2: Write the failing tests** — `tests/test_ranking.py`

```python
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


def test_homophones_are_merged_with_variants():
    lexicon = Lexicon([
        make_entry(1, "bloc", "blOk"),
        make_entry(2, "cloque", "klOk", usage=0.6),
        make_entry(3, "cloques", "klOk", usage=0.2),
    ])
    results = search(parse_query("bloc", lexicon), lexicon, None, SearchOptions())["parfaite"]
    assert [(result.entry.text, result.variants) for result in results] == [("cloque", ["cloques"])]


class FakeSemantic:
    def __init__(self, favourite_row):
        self.favourite_row = favourite_row

    def similarities(self, text, rows):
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


def test_query_without_vowel_returns_nothing(lexicon):
    assert search(parse_query("j'", lexicon), lexicon, None, SearchOptions()) == {}
```

- [ ] **Step 3: Run tests, verify they fail**

Run: `.venv/Scripts/python -m pytest tests/test_semantic.py tests/test_ranking.py -v`
Expected: FAIL (`ModuleNotFoundError`)

- [ ] **Step 4: Implement** — `rhymefinder/semantic.py`

```python
"""Similarité de sens entre la phrase tapée et les entrées (embeddings optionnels)."""

from pathlib import Path

import numpy as np

MODEL_NAME = "sentence-transformers/paraphrase-multilingual-MiniLM-L12-v2"
SIMILARITY_CEILING = 0.7


def entry_text(text: str, definition: str | None) -> str:
    """Texte encodé pour une entrée : la définition donne du sens à l'argot."""
    return f"{text} : {definition}" if definition else text


def load_model(name: str = MODEL_NAME):
    from sentence_transformers import SentenceTransformer

    return SentenceTransformer(name)


def encode(model, texts: list[str], batch_size: int = 256) -> np.ndarray:
    vectors = model.encode(
        texts, batch_size=batch_size, normalize_embeddings=True, show_progress_bar=len(texts) > 1000
    )
    return np.asarray(vectors, dtype=np.float32)


class SemanticIndex:
    def __init__(self, model, matrix: np.ndarray):
        self.model = model
        self.matrix = matrix

    @classmethod
    def load(cls, path: Path) -> "SemanticIndex | None":
        if not path.exists():
            return None
        try:
            model = load_model()
        except ImportError:
            return None
        return cls(model, np.load(path).astype(np.float32))

    def similarities(self, text: str, rows: np.ndarray) -> np.ndarray:
        query_vector = encode(self.model, [text])[0]
        return np.clip(self.matrix[rows] @ query_vector / SIMILARITY_CEILING, 0.0, 1.0)
```

- [ ] **Step 5: Implement** — `rhymefinder/ranking.py`

```python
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
GROUP_ORDER = ("multi4", "multi3", "multi2", "riche", "parfaite", "assonance")
GROUP_LABELS = {
    "multi4": "Multi ×4", "multi3": "Multi ×3", "multi2": "Multi ×2",
    "riche": "Riche", "parfaite": "Parfaite", "assonance": "Assonance",
}
SOUND_WEIGHT = 0.7
USAGE_WEIGHT = 0.3
MAX_VARIANTS = 5


@dataclass(frozen=True)
class SearchOptions:
    registers: frozenset[str] = ALL_REGISTERS
    min_syllables: int = 1
    max_syllables: int = 8
    theme: int = 40
    simple: bool = True
    per_group: int = 30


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
    weight = theme_weight(options.theme) if semantic else 0.0
    if weight and results:
        rows = np.array([result.entry.id - 1 for result in results])
        for result, sense in zip(results, semantic.similarities(query.text, rows)):
            result.sense = round(float(sense), 4)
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
    if entry.register not in options.registers:
        return False
    if not options.min_syllables <= len(entry.syllables) <= options.max_syllables:
        return False
    if options.simple and entry.is_complex:
        return False
    if entry.text.lower() == query.last_word:
        return False
    return not (query.last_word_phon and entry.phon.endswith(query.last_word_phon))


def _merge_homophones(homophones: list[Result]) -> Result:
    homophones.sort(key=lambda result: result.entry.usage, reverse=True)
    best = homophones[0]
    best.variants = [result.entry.text for result in homophones[1 : MAX_VARIANTS + 1]]
    return best
```

- [ ] **Step 6: Run tests, verify they pass**

Run: `.venv/Scripts/python -m pytest tests/test_semantic.py tests/test_ranking.py -v`
Expected: 12 passed

---

### Task 9: Serveur FastAPI + lanceur + pipeline CLI

**Files:**
- Create: `rhymefinder/server.py`, `rhymefinder/__main__.py`, `rhymefinder/build/__main__.py`, `rhymefinder/build/embeddings.py`
- Test: `tests/test_server.py`

**Interfaces:**
- Consumes: tout ce qui précède.
- Produces:
  - `create_app(lexicon, semantic) -> FastAPI` ; `GET /api/status` → `{"entries": int, "semantic": bool}` ; `GET /api/rhymes?q&registers&min_syll&max_syll&theme&simple` → `{"query": {"text","phon","readable","syllables": [str], "unknown_words": [str]}, "semantic": bool, "groups": [{"key","label","results": [{"text","phon","readable","syllables","group","score","sound","usage","sense","register","origin","definition","variants"}]}]}` ; fichiers statiques de `rhymefinder/web/` servis sur `/`.
  - `build_embeddings(db_path, out_path) -> int`.
  - CLI `python -m rhymefinder.build [--lexique --curated --genius --db --embeddings --no-embeddings]` et `python -m rhymefinder [--db --embeddings --port]`.

- [ ] **Step 1: Write the failing tests** — `tests/test_server.py`

```python
from fastapi.testclient import TestClient

from rhymefinder.server import create_app


def client(lexicon):
    return TestClient(create_app(lexicon, None))


def test_status(lexicon):
    assert client(lexicon).get("/api/status").json() == {"entries": 17, "semantic": False}


def test_rhymes(lexicon):
    response = client(lexicon).get("/api/rhymes", params={"q": "j'suis dans l'bloc"})
    assert response.status_code == 200
    data = response.json()
    assert data["query"]["phon"] == "Zs8id@lblOk"
    assert data["query"]["syllables"] == ["Zs8i", "d@l", "blOk"]
    assert data["groups"][0]["key"] == "multi2"
    assert data["groups"][0]["label"] == "Multi ×2"
    first = data["groups"][0]["results"][0]
    assert first["text"] == "sans l'froc"
    assert first["readable"] == "sanlfrok"
    assert set(first) >= {"score", "sound", "usage", "sense", "register", "origin", "definition", "variants", "syllables"}


def test_rhymes_filters(lexicon):
    data = client(lexicon).get("/api/rhymes", params={"q": "bloc", "registers": "courant", "max_syll": 1}).json()
    found = {result["text"] for group in data["groups"] for result in group["results"]}
    assert found == {"cloque", "choc"}


def test_rhymes_requires_a_query(lexicon):
    assert client(lexicon).get("/api/rhymes", params={"q": ""}).status_code == 422
```

- [ ] **Step 2: Run tests, verify they fail**

Run: `.venv/Scripts/python -m pytest tests/test_server.py -v`
Expected: FAIL (`ModuleNotFoundError: rhymefinder.server`)

- [ ] **Step 3: Implement** — `rhymefinder/server.py`

```python
"""API HTTP de recherche de rimes et page web."""

from pathlib import Path

from fastapi import FastAPI, Query
from fastapi.staticfiles import StaticFiles

from rhymefinder.lexicon import Lexicon
from rhymefinder.phonetics import readable
from rhymefinder.query import parse_query
from rhymefinder.ranking import ALL_REGISTERS, GROUP_LABELS, Result, SearchOptions, search
from rhymefinder.semantic import SemanticIndex

WEB_DIR = Path(__file__).parent / "web"


def create_app(lexicon: Lexicon, semantic: SemanticIndex | None) -> FastAPI:
    app = FastAPI(title="Rhyme Finder")

    @app.get("/api/status")
    def status() -> dict:
        return {"entries": len(lexicon), "semantic": semantic is not None}

    @app.get("/api/rhymes")
    def rhymes(
        q: str = Query(min_length=1, max_length=200),
        registers: str = ",".join(sorted(ALL_REGISTERS)),
        min_syll: int = Query(1, ge=1, le=12),
        max_syll: int = Query(8, ge=1, le=12),
        theme: int = Query(40, ge=0, le=100),
        simple: bool = True,
    ) -> dict:
        query = parse_query(q, lexicon)
        options = SearchOptions(
            registers=frozenset(registers.split(",")) & ALL_REGISTERS,
            min_syllables=min_syll,
            max_syllables=max_syll,
            theme=theme,
            simple=simple,
        )
        groups = search(query, lexicon, semantic, options)
        return {
            "query": {
                "text": query.text,
                "phon": query.phon,
                "readable": readable(query.phon),
                "syllables": [syllable.onset + syllable.nucleus + syllable.coda for syllable in query.syllables],
                "unknown_words": list(query.unknown_words),
            },
            "semantic": semantic is not None,
            "groups": [
                {"key": key, "label": GROUP_LABELS[key], "results": [_serialize(result) for result in results]}
                for key, results in groups.items()
            ],
        }

    app.mount("/", StaticFiles(directory=WEB_DIR, html=True, check_dir=False), name="web")
    return app


def _serialize(result: Result) -> dict:
    entry = result.entry
    return {
        "text": entry.text,
        "phon": entry.phon,
        "readable": readable(entry.phon),
        "syllables": len(entry.syllables),
        "group": result.group,
        "score": result.score,
        "sound": result.match.score,
        "usage": entry.usage,
        "sense": result.sense,
        "register": entry.register,
        "origin": entry.origin,
        "definition": entry.definition,
        "variants": result.variants,
    }
```

- [ ] **Step 4: Implement** — `rhymefinder/__main__.py`

```python
"""Lance l'app : python -m rhymefinder"""

import argparse
from pathlib import Path

import uvicorn

from rhymefinder.lexicon import Lexicon
from rhymefinder.semantic import SemanticIndex
from rhymefinder.server import create_app


def main() -> None:
    parser = argparse.ArgumentParser(description="Rhyme Finder : serveur local")
    parser.add_argument("--db", type=Path, default=Path("data/rhymes.db"))
    parser.add_argument("--embeddings", type=Path, default=Path("data/embeddings.npy"))
    parser.add_argument("--port", type=int, default=8000)
    args = parser.parse_args()
    if not args.db.exists():
        raise SystemExit(f"Base introuvable : {args.db}. Lance d'abord : python -m rhymefinder.build")
    lexicon = Lexicon.from_db(args.db)
    semantic = SemanticIndex.load(args.embeddings)
    print(f"{len(lexicon)} entrées chargées, sens {'actif' if semantic else 'désactivé'}.")
    print(f"Ouvre http://localhost:{args.port}")
    uvicorn.run(create_app(lexicon, semantic), host="127.0.0.1", port=args.port, log_level="warning")


if __name__ == "__main__":
    main()
```

- [ ] **Step 5: Implement** — `rhymefinder/build/embeddings.py`

```python
"""Calcul des embeddings de toutes les entrées, alignés sur les `id` de la base."""

import sqlite3
from contextlib import closing
from pathlib import Path

import numpy as np

from rhymefinder.semantic import encode, entry_text, load_model


def build_embeddings(db_path: Path, out_path: Path) -> int:
    with closing(sqlite3.connect(db_path)) as connection:
        rows = connection.execute("SELECT text, definition FROM entries ORDER BY id").fetchall()
    matrix = encode(load_model(), [entry_text(text, definition) for text, definition in rows])
    np.save(out_path, matrix.astype(np.float16))
    return len(rows)
```

- [ ] **Step 6: Implement** — `rhymefinder/build/__main__.py`

```python
"""Construit la base de rimes : python -m rhymefinder.build"""

import argparse
from pathlib import Path
from urllib.request import urlretrieve

from rhymefinder.build.database import write_database
from rhymefinder.build.sources import load_curated, load_genius, load_lexique, merge_sources

LEXIQUE_URL = "http://www.lexique.org/databases/Lexique383/Lexique383.tsv"


def main() -> None:
    parser = argparse.ArgumentParser(description="Construit data/rhymes.db (et les embeddings)")
    parser.add_argument("--lexique", type=Path, default=Path("data/raw/Lexique383.tsv"))
    parser.add_argument("--curated", type=Path, default=Path("data/curated"))
    parser.add_argument("--genius", type=Path, default=Path("data/genius"))
    parser.add_argument("--db", type=Path, default=Path("data/rhymes.db"))
    parser.add_argument("--embeddings", type=Path, default=Path("data/embeddings.npy"))
    parser.add_argument("--no-embeddings", action="store_true")
    args = parser.parse_args()

    if not args.lexique.exists():
        print(f"Téléchargement de Lexique 3.83 (~26 Mo) → {args.lexique}")
        args.lexique.parent.mkdir(parents=True, exist_ok=True)
        urlretrieve(LEXIQUE_URL, args.lexique)
    lexique = load_lexique(args.lexique)
    curated = load_curated(args.curated)
    genius = load_genius(args.genius)
    print(f"Lexique : {len(lexique)} · curées : {len(curated)} · Genius : {'oui' if genius else 'non'}")
    count = write_database(merge_sources(lexique, curated, genius), args.db)
    print(f"{count} entrées écrites dans {args.db}")
    if args.no_embeddings:
        return
    from rhymefinder.build.embeddings import build_embeddings

    print("Calcul des embeddings (quelques minutes)…")
    print(f"{build_embeddings(args.db, args.embeddings)} vecteurs → {args.embeddings}")


if __name__ == "__main__":
    main()
```

- [ ] **Step 7: Run tests, verify they pass**

Run: `.venv/Scripts/python -m pytest tests/test_server.py -v`
Expected: 4 passed

---

### Task 10: Interface web

**Files:**
- Create: `rhymefinder/web/index.html`, `rhymefinder/web/style.css`, `rhymefinder/web/app.js`
- Test: `tests/test_server.py` (ajout), vérification manuelle dans le navigateur

**Interfaces:**
- Consumes: `GET /api/status`, `GET /api/rhymes` (Task 9).

Before writing, load the user's `anthropic-skills:web-structure` skill and follow its rules (flexbox, explicit names, justified CSS).

- [ ] **Step 1: Add the failing test** — ajouter à `tests/test_server.py`

```python
def test_home_page_is_served(lexicon):
    response = client(lexicon).get("/")
    assert response.status_code == 200
    assert "Rhyme Finder" in response.text
```

- [ ] **Step 2: Run it, verify it fails** (404)

Run: `.venv/Scripts/python -m pytest tests/test_server.py::test_home_page_is_served -v`

- [ ] **Step 3: Write** `rhymefinder/web/index.html`

```html
<!doctype html>
<html lang="fr">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Rhyme Finder</title>
  <link rel="stylesheet" href="style.css">
</head>
<body>
  <header class="page-header">
    <h1 class="page-title">Rhyme Finder</h1>
    <p class="page-status" id="status">Chargement…</p>
  </header>

  <main class="page-main">
    <form class="search-form" id="search-form" role="search">
      <div class="search-bar">
        <label class="visually-hidden" for="query">Mot ou fin de phrase</label>
        <input class="search-input" id="query" name="q" type="search" placeholder="j'suis dans l'bloc…" autocomplete="off" autofocus>
        <button class="search-button" type="submit">Rimer</button>
      </div>

      <fieldset class="filters">
        <legend class="visually-hidden">Filtres</legend>
        <div class="filter-registers" role="group" aria-label="Registres">
          <label class="register-toggle register-toggle--courant"><input type="checkbox" name="register" value="courant" checked> Courant</label>
          <label class="register-toggle register-toggle--argot"><input type="checkbox" name="register" value="argot" checked> Argot</label>
          <label class="register-toggle register-toggle--verlan"><input type="checkbox" name="register" value="verlan" checked> Verlan</label>
          <label class="register-toggle register-toggle--emprunt"><input type="checkbox" name="register" value="emprunt" checked> Emprunts</label>
        </div>
        <div class="filter-field">
          <span>Syllabes</span>
          <input class="syllable-input" type="number" name="min_syll" min="1" max="12" value="1" aria-label="Syllabes minimum">
          <span>à</span>
          <input class="syllable-input" type="number" name="max_syll" min="1" max="12" value="8" aria-label="Syllabes maximum">
        </div>
        <label class="filter-field" id="theme-field">
          <span>Coller au thème</span>
          <input type="range" name="theme" min="0" max="100" value="40">
          <output id="theme-value">40</output>
        </label>
        <label class="filter-field"><input type="checkbox" name="simple" checked> Mots simples</label>
      </fieldset>
    </form>

    <section class="heard" id="heard" hidden>
      <span class="heard-label">Entendu :</span>
      <span class="heard-syllables" id="heard-syllables"></span>
      <span class="heard-unknown" id="heard-unknown"></span>
    </section>

    <section class="results" id="results" aria-live="polite"></section>
  </main>

  <div class="toast" id="toast" role="status" hidden></div>
  <script src="app.js"></script>
</body>
</html>
```

- [ ] **Step 4: Write** `rhymefinder/web/style.css`

```css
:root {
  color-scheme: dark;
  --color-background: #0f0f12;
  --color-surface: #18181d;
  --color-surface-hover: #23232a;
  --color-border: #2c2c35;
  --color-text: #f1f1f4;
  --color-text-muted: #9797a5;
  --color-accent: #f7c948;
  --color-accent-text: #141414;
  --color-courant: #9797a5;
  --color-argot: #ff7a6b;
  --color-verlan: #4fd1a5;
  --color-emprunt: #6ea8ff;
  --radius: 10px;
  --font-body: system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
  --font-phonetic: ui-monospace, "Cascadia Mono", Consolas, monospace;
}

* {
  box-sizing: border-box;
}

body {
  margin: 0;
  background: var(--color-background);
  color: var(--color-text);
  font-family: var(--font-body);
  line-height: 1.5;
}

.visually-hidden {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: nowrap;
}

.page-header,
.page-main {
  max-width: 960px;
  margin: 0 auto;
  padding: 0 16px;
}

.page-header {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 16px;
  padding-top: 24px;
}

.page-title {
  margin: 0;
  font-size: 1.5rem;
  letter-spacing: -0.02em;
}

.page-status {
  margin: 0;
  color: var(--color-text-muted);
  font-size: 0.875rem;
}

.search-form {
  position: sticky;
  top: 0;
  z-index: 1;
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 16px 0;
  background: var(--color-background);
}

.search-bar {
  display: flex;
  gap: 8px;
}

.search-input {
  flex: 1;
  min-width: 0;
  padding: 14px 16px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius);
  background: var(--color-surface);
  color: var(--color-text);
  font-size: 1.25rem;
}

.search-input:focus-visible,
.search-button:focus-visible,
.rhyme-chip:focus-visible {
  outline: 2px solid var(--color-accent);
  outline-offset: 2px;
}

.search-button {
  padding: 0 20px;
  border: none;
  border-radius: var(--radius);
  background: var(--color-accent);
  color: var(--color-accent-text);
  font-size: 1rem;
  font-weight: 700;
  cursor: pointer;
}

.filters {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 12px 24px;
  margin: 0;
  padding: 0;
  border: none;
  color: var(--color-text-muted);
  font-size: 0.875rem;
}

.filter-registers,
.filter-field {
  display: flex;
  align-items: center;
  gap: 8px;
}

.register-toggle {
  display: flex;
  align-items: center;
  gap: 4px;
  padding: 4px 10px;
  border: 1px solid var(--color-border);
  border-radius: 999px;
  cursor: pointer;
}

.register-toggle--courant { border-color: var(--color-courant); }
.register-toggle--argot { border-color: var(--color-argot); }
.register-toggle--verlan { border-color: var(--color-verlan); }
.register-toggle--emprunt { border-color: var(--color-emprunt); }

.syllable-input {
  width: 3.5em;
  padding: 4px;
  border: 1px solid var(--color-border);
  border-radius: 6px;
  background: var(--color-surface);
  color: var(--color-text);
}

.heard {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 8px;
  margin-bottom: 8px;
  color: var(--color-text-muted);
  font-size: 0.875rem;
}

.heard-syllables {
  color: var(--color-text);
  font-family: var(--font-phonetic);
}

.results {
  display: flex;
  flex-direction: column;
  gap: 24px;
  padding-bottom: 48px;
}

.rhyme-group-title {
  display: flex;
  align-items: baseline;
  gap: 8px;
  margin: 0 0 8px;
  font-size: 1rem;
  text-transform: uppercase;
  letter-spacing: 0.06em;
}

.rhyme-group-count {
  color: var(--color-text-muted);
  font-size: 0.8rem;
}

.rhyme-list {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin: 0;
  padding: 0;
  list-style: none;
}

.rhyme-chip {
  display: flex;
  align-items: baseline;
  gap: 6px;
  padding: 6px 12px;
  border: 1px solid var(--color-border);
  border-left: 3px solid var(--color-courant);
  border-radius: 8px;
  background: var(--color-surface);
  color: var(--color-text);
  font-size: 1rem;
  cursor: pointer;
}

.rhyme-chip:hover {
  background: var(--color-surface-hover);
}

.rhyme-chip--argot { border-left-color: var(--color-argot); }
.rhyme-chip--verlan { border-left-color: var(--color-verlan); }
.rhyme-chip--emprunt { border-left-color: var(--color-emprunt); }

.rhyme-chip-syllables,
.rhyme-chip-badge {
  color: var(--color-text-muted);
  font-size: 0.75rem;
}

.results-message {
  color: var(--color-text-muted);
}

.toast {
  position: fixed;
  bottom: 24px;
  left: 50%;
  transform: translateX(-50%);
  padding: 8px 16px;
  border-radius: var(--radius);
  background: var(--color-accent);
  color: var(--color-accent-text);
  font-weight: 600;
}
```

- [ ] **Step 5: Write** `rhymefinder/web/app.js`

```js
"use strict";

const SEARCH_DELAY_MS = 250;
const TOAST_DURATION_MS = 1500;
const STORAGE_KEY = "rhymefinder.filters";

const form = document.getElementById("search-form");
const queryInput = document.getElementById("query");
const themeOutput = document.getElementById("theme-value");
const themeField = document.getElementById("theme-field");
const heard = document.getElementById("heard");
const heardSyllables = document.getElementById("heard-syllables");
const heardUnknown = document.getElementById("heard-unknown");
const results = document.getElementById("results");
const statusLine = document.getElementById("status");
const toast = document.getElementById("toast");

let searchTimer = null;
let latestRequestId = 0;
let toastTimer = null;

function readFilters() {
  const registers = [...form.querySelectorAll('input[name="register"]:checked')].map((input) => input.value);
  return {
    registers: registers.join(","),
    min_syll: form.elements.min_syll.value,
    max_syll: form.elements.max_syll.value,
    theme: form.elements.theme.value,
    simple: form.elements.simple.checked,
  };
}

function saveFilters() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(readFilters()));
  } catch {
    // Stockage indisponible : les filtres ne sont simplement pas mémorisés.
  }
}

function restoreFilters() {
  let saved = null;
  try {
    saved = JSON.parse(localStorage.getItem(STORAGE_KEY));
  } catch {
    return;
  }
  if (!saved) return;
  const registers = saved.registers.split(",");
  form.querySelectorAll('input[name="register"]').forEach((input) => {
    input.checked = registers.includes(input.value);
  });
  form.elements.min_syll.value = saved.min_syll;
  form.elements.max_syll.value = saved.max_syll;
  form.elements.theme.value = saved.theme;
  form.elements.simple.checked = saved.simple;
  themeOutput.value = saved.theme;
}

async function runSearch() {
  const text = queryInput.value.trim();
  const requestId = ++latestRequestId;
  if (!text) {
    results.replaceChildren();
    heard.hidden = true;
    return;
  }
  const params = new URLSearchParams({ q: text, ...readFilters() });
  let response;
  try {
    response = await fetch(`/api/rhymes?${params}`);
  } catch {
    showMessage("Le serveur ne répond pas.");
    return;
  }
  if (requestId !== latestRequestId) return;
  if (!response.ok) {
    showMessage("La recherche a échoué.");
    return;
  }
  render(await response.json());
}

function scheduleSearch() {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(runSearch, SEARCH_DELAY_MS);
}

function render(data) {
  heard.hidden = false;
  heardSyllables.textContent = data.query.syllables.join(" · ") || "(aucune voyelle)";
  heardUnknown.textContent = data.query.unknown_words.length
    ? `— devinés : ${data.query.unknown_words.join(", ")}`
    : "";
  if (!data.groups.length) {
    showMessage("Aucune rime trouvée avec ces filtres.");
    return;
  }
  results.replaceChildren(...data.groups.map(createGroup));
}

function createGroup(group) {
  const section = document.createElement("section");
  section.className = "rhyme-group";
  const title = document.createElement("h2");
  title.className = "rhyme-group-title";
  const count = document.createElement("span");
  count.className = "rhyme-group-count";
  count.textContent = group.results.length;
  title.append(group.label, count);
  const list = document.createElement("ul");
  list.className = "rhyme-list";
  list.append(...group.results.map(createChip));
  section.append(title, list);
  return section;
}

function createChip(result) {
  const item = document.createElement("li");
  const button = document.createElement("button");
  button.type = "button";
  button.className = `rhyme-chip rhyme-chip--${result.register}`;
  button.title = describe(result);
  const word = document.createElement("span");
  word.textContent = result.text;
  const syllables = document.createElement("span");
  syllables.className = "rhyme-chip-syllables";
  syllables.textContent = result.syllables;
  button.append(word, syllables);
  if (result.register !== "courant") {
    const badge = document.createElement("span");
    badge.className = "rhyme-chip-badge";
    badge.textContent = result.origin ?? result.register;
    button.append(badge);
  }
  button.addEventListener("click", () => copyToClipboard(result.text));
  item.append(button);
  return item;
}

function describe(result) {
  const percent = (value) => `${Math.round(value * 100)} %`;
  const lines = [`[${result.readable}] · ${result.syllables} syllabe(s)`];
  if (result.definition) lines.push(result.definition);
  if (result.variants.length) lines.push(`Aussi : ${result.variants.join(", ")}`);
  lines.push(`son ${percent(result.sound)} · usage ${percent(result.usage)} · sens ${percent(result.sense)}`);
  return lines.join("\n");
}

async function copyToClipboard(text) {
  try {
    await navigator.clipboard.writeText(text);
    showToast(`« ${text} » copié`);
  } catch {
    showToast("Copie impossible");
  }
}

function showToast(message) {
  toast.textContent = message;
  toast.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    toast.hidden = true;
  }, TOAST_DURATION_MS);
}

function showMessage(message) {
  const paragraph = document.createElement("p");
  paragraph.className = "results-message";
  paragraph.textContent = message;
  results.replaceChildren(paragraph);
}

async function loadStatus() {
  try {
    const status = await (await fetch("/api/status")).json();
    const semantic = status.semantic ? "sens actif" : "sens désactivé";
    statusLine.textContent = `${status.entries.toLocaleString("fr-FR")} entrées · ${semantic}`;
    themeField.hidden = !status.semantic;
  } catch {
    statusLine.textContent = "Serveur injoignable";
  }
}

form.addEventListener("submit", (event) => {
  event.preventDefault();
  clearTimeout(searchTimer);
  runSearch();
});
form.addEventListener("input", (event) => {
  if (event.target.name === "theme") themeOutput.value = event.target.value;
  saveFilters();
  scheduleSearch();
});

restoreFilters();
loadStatus();
```

- [ ] **Step 6: Run the server test, verify it passes**

Run: `.venv/Scripts/python -m pytest tests/test_server.py -v`
Expected: 5 passed

---

### Task 11: Données réelles, vérification de bout en bout, README

**Files:**
- Create: `tests/test_real_data.py`, `README.md`
- Generated: `data/raw/Lexique383.tsv`, `data/rhymes.db`, `data/embeddings.npy`

- [ ] **Step 1: Write the real-data tests** — `tests/test_real_data.py` (skippées si les fichiers manquent)

```python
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
    sample = {ortho: phon for _, ortho, phon in rows[:G2P_SAMPLE_SIZE]}
    correct = sum(by_ear(g2p(ortho)) == by_ear(phon) for ortho, phon in sample.items())
    accuracy = correct / len(sample)
    print(f"G2P : {accuracy:.1%} sur {len(sample)} mots")
    assert accuracy >= G2P_TARGET


@pytest.fixture(scope="module")
def real_lexicon():
    if not DATABASE.exists():
        pytest.skip("base absente")
    return Lexicon.from_db(DATABASE)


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
    top = sorted((result for results in groups.values() for result in results), key=lambda r: r.score, reverse=True)[:20]
    assert sum(result.entry.register != "courant" for result in top) >= 5


def test_rare_words_hidden_by_simple_filter(real_lexicon):
    groups = search(parse_query("sérieux", real_lexicon), real_lexicon, None, SearchOptions(simple=True))
    top = sorted((result for results in groups.values() for result in results), key=lambda r: r.score, reverse=True)[:50]
    assert "acrimonieux" not in {result.entry.text for result in top}
```

- [ ] **Step 2: Build the base without embeddings**

Run: `.venv/Scripts/python -m rhymefinder.build --no-embeddings`
Expected: download of Lexique, then `≥ 40000 entrées écrites dans data\rhymes.db`

- [ ] **Step 3: Run the real-data tests; iterate on G2P rules (Task 2) and weights until green**

Run: `.venv/Scripts/python -m pytest tests/test_real_data.py -v -s`
Expected: 5 passed, G2P accuracy printed. If G2P < 85 %, look at the failing words (print the first 50 mismatches), fix the most frequent rule errors, rebuild, rerun. Report the final accuracy honestly.

- [ ] **Step 4: Install semantic extras and build embeddings**

Run: `.venv/Scripts/python -m pip install -e ".[semantic]"` then `.venv/Scripts/python -m rhymefinder.build`
Expected: `N vecteurs → data\embeddings.npy`

- [ ] **Step 5: Run the app and check in the browser**

Run: `.venv/Scripts/python -m rhymefinder` then open `http://localhost:8000`.
Check : « j'suis dans l'bloc », « sans pression », « j'ai la flemme », « c'est la hess », « wesh igo » ; filtres ; copie au clic ; statut « sens actif » ; largeur mobile (375 px) sans défilement horizontal.

- [ ] **Step 6: Write** `README.md` (en français) : installation (venv, `pip install -e ".[dev,semantic]"`), construction (`python -m rhymefinder.build`), lancement (`python -m rhymefinder`), enrichir la liste curée (format CSV), collecte Genius (`GENIUS_TOKEN`, `python -m rhymefinder.build.genius`, puis rebuild), tests (`pytest`).

- [ ] **Step 7: Full test suite**

Run: `.venv/Scripts/python -m pytest -v`
Expected: all passed
