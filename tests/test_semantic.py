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
    matrix = np.array([[1.0, 0.0], [0.0, 1.0], [-1.0, 0.0], [0.0, -1.0]], dtype=np.float32)
    index = SemanticIndex(FakeModel(), matrix)
    assert index.similarities("bloc", np.array([0, 1, 2, 3])).round(2).tolist() == [1.0, 0.0, 0.0, 0.0]


class TiltedModel:
    def encode(self, texts, **kwargs):
        return np.array([[1.0, 1.0]] * len(texts))


def test_vectors_are_centered_to_remove_the_generic_direction():
    matrix = np.array([[1.0, 1.0], [1.0, 0.2]], dtype=np.float32)
    index = SemanticIndex(TiltedModel(), matrix)
    assert index.similarities("mort", np.array([0, 1])).round(2).tolist() == [1.0, 0.0]


def test_load_returns_none_without_file(tmp_path):
    assert SemanticIndex.load(tmp_path / "absent.npy") is None
