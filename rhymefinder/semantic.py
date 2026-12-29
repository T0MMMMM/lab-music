"""Similarité de sens entre la phrase tapée et les entrées (embeddings optionnels)."""

from pathlib import Path

import numpy as np

MODEL_NAME = "sentence-transformers/paraphrase-multilingual-MiniLM-L12-v2"
SIMILARITY_CEILING = 0.6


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


def _normalize_rows(vectors: np.ndarray) -> np.ndarray:
    norms = np.linalg.norm(vectors, axis=-1, keepdims=True)
    return vectors / np.where(norms == 0, 1, norms)


class SemanticIndex:
    """Vecteurs centrés : retirer la moyenne enlève la direction commune qui rapproche les mots génériques de tout."""

    def __init__(self, model, matrix: np.ndarray):
        self.model = model
        self.mean = matrix.mean(axis=0)
        self.matrix = _normalize_rows(matrix - self.mean)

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
        query_vector = _normalize_rows(encode(self.model, [text])[0] - self.mean)
        return np.clip(self.matrix[rows] @ query_vector / SIMILARITY_CEILING, 0.0, 1.0)
