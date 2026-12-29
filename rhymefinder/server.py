"""API HTTP de recherche de rimes et page web."""

from pathlib import Path

from fastapi import FastAPI, Query
from fastapi.staticfiles import StaticFiles

from rhymefinder.lexicon import Lexicon
from rhymefinder.query import parse_query
from rhymefinder.phonetics import Syllable, readable
from rhymefinder.ranking import ALL_KINDS, ALL_REGISTERS, GROUP_LABELS, Result, SearchOptions, search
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
        kinds: str = ",".join(sorted(ALL_KINDS)),
        min_syll: int = Query(1, ge=1, le=12),
        max_syll: int = Query(8, ge=1, le=12),
        theme: int = Query(40, ge=0, le=100),
        simple: bool = True,
        per_group: int = Query(40, ge=1, le=100),
        topic: str = Query("", max_length=60),
    ) -> dict:
        query = parse_query(q, lexicon)
        options = SearchOptions(
            registers=frozenset(registers.split(",")) & ALL_REGISTERS,
            kinds=frozenset(kinds.split(",")) & ALL_KINDS,
            min_syllables=min_syll,
            max_syllables=max_syll,
            theme=theme,
            simple=simple,
            per_group=per_group,
            topic=topic,
        )
        groups = search(query, lexicon, semantic, options)
        syllables = _syllable_texts(query.syllables)
        return {
            "query": {
                "text": query.text,
                "phon": query.phon,
                "readable": readable(query.phon),
                "syllables": syllables,
                "readable_syllables": [readable(syllable) for syllable in syllables],
                "unknown_words": list(query.unknown_words),
            },
            "semantic": semantic is not None,
            "topic": topic.strip() if semantic else "",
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
        "readable_syllables": [readable(syllable) for syllable in _syllable_texts(entry.syllables)],
        "syllables": len(entry.syllables),
        "kind": entry.kind,
        "depth": result.match.depth,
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


def _syllable_texts(syllables: tuple[Syllable, ...]) -> list[str]:
    return [syllable.onset + syllable.nucleus + syllable.coda for syllable in syllables]
