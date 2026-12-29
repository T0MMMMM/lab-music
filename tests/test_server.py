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
    assert data["query"]["readable_syllables"] == ["jsui", "danl", "blok"]
    assert data["groups"][0]["key"] == "multi2"
    assert data["groups"][0]["label"] == "Multi ×2"
    first = data["groups"][0]["results"][0]
    assert first["text"] == "sans l'froc"
    assert first["readable"] == "sanlfrok"
    assert set(first) >= {"score", "sound", "usage", "sense", "register", "origin", "definition", "variants", "syllables"}
    assert first["depth"] == 2
    assert first["kind"] == "expression"
    assert first["readable_syllables"] == ["sanl", "frok"]


def test_rhymes_kind_and_group_size(lexicon):
    data = client(lexicon).get("/api/rhymes", params={"q": "bloc", "kinds": "expression", "per_group": 1}).json()
    found = [result["text"] for group in data["groups"] for result in group["results"]]
    assert found == ["sans l'froc"]


def test_rhymes_filters(lexicon):
    data = client(lexicon).get("/api/rhymes", params={"q": "bloc", "registers": "courant", "max_syll": 1}).json()
    found = {result["text"] for group in data["groups"] for result in group["results"]}
    assert found == {"cloque", "choc"}


def test_home_page_is_served(lexicon):
    response = client(lexicon).get("/")
    assert response.status_code == 200
    assert "Rhyme Finder" in response.text


def test_lab_page_is_served(lexicon):
    response = client(lexicon).get("/lab/")
    assert response.status_code == 200
    assert "Le Lab" in response.text


def test_rhymes_accepts_a_topic(lexicon):
    data = client(lexicon).get("/api/rhymes", params={"q": "bloc", "topic": "mort"}).json()
    assert data["topic"] == ""
    assert data["groups"]


def test_rhymes_requires_a_query(lexicon):
    assert client(lexicon).get("/api/rhymes", params={"q": ""}).status_code == 422
