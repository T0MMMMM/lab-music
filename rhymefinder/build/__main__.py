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
        print(f"Téléchargement de Lexique 3.83 (~26 Mo) dans {args.lexique}")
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
    print(f"{build_embeddings(args.db, args.embeddings)} vecteurs écrits dans {args.embeddings}")


if __name__ == "__main__":
    main()
