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
_NGRAM_OPENERS = FUNCTION_WORDS - {"sans", "en", "dans", "sur", "pour", "par"}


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
    return tokens[0] not in _NGRAM_OPENERS and tokens[-1] not in FUNCTION_WORDS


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
    print(f"{counter.songs} sons, {counter.total_words} mots, écrit dans {args.out}")


if __name__ == "__main__":
    main()
