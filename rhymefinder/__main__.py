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
