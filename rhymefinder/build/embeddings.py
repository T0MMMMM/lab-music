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
