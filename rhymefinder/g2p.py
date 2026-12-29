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
    ("gent", "gean", 5),
    ("cent", "çan", 5),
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
        (r"oi|oî", "wa"),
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
