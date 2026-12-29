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
