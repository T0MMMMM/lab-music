# Rhyme Finder

Chercheur de rimes pour le rap français : tu tapes un mot ou une fin de phrase, l'app sort des rimes classées par son, usage dans le rap et proximité de sens.

- Rimes à l'oreille (phonétique), sur 1 à 4 syllabes : multi, riche, parfaite, assonance.
- Environ 41 000 entrées : français courant (Lexique 3.83), plus de 900 entrées curées (argot, verlan, emprunts, expressions, marques).
- Tout tourne en local.

## Installation

```bash
python -m venv .venv
.venv/Scripts/python -m pip install -e ".[dev,semantic]"
```

Sans `semantic`, l'app marche aussi, mais le curseur « coller au thème » est désactivé.

## Construire la base

```bash
.venv/Scripts/python -m rhymefinder.build
```

Télécharge Lexique 3.83 (~26 Mo) au premier lancement, écrit `data/rhymes.db` puis calcule les embeddings (`data/embeddings.npy`, quelques minutes, modèle ~470 Mo téléchargé une fois). Ajoute `--no-embeddings` pour sauter cette étape.

## Lancer l'app

```bash
.venv/Scripts/python -m rhymefinder
```

Puis ouvre http://localhost:8000. Clique sur une rime pour la copier ; survole-la pour voir sa phonétique, sa définition et ses variantes.

## Le Lab

http://localhost:8000/lab/ aide à trouver un flow et une mélodie sur une prod :

1. **Prod** : charge un MP3 ou un WAV (ou dépose-le dans la page). Le Lab cale la boucle et devine la tonalité.
2. **Flow** et **Mélodie** : génère des idées, verrouille les mesures réussies, modifie les cases à la main.
3. **Yaourt** : chante en boucle, chaque tour devient une prise. Une prise peut devenir la mélodie.
4. **Paroles** : une ligne par mesure, avec le compte de syllabes et les rimes de Rhyme Finder à côté.

Le menu « Projet » exporte tout dans un fichier `.lab` (prod, prises, paroles, idées) et le réimporte sur un autre PC. La mélodie s'exporte aussi en MIDI et chaque prise en WAV. Rien n'est envoyé en ligne : le travail reste dans le navigateur.

## Enrichir le vocabulaire

Les listes curées sont des CSV dans `data/curated/` :

```
text,phon,register,origin,definition,usage
bendo,bEndo,argot,,"planque, point de deal",3
```

- `phon` : phonétique au code Lexique (un caractère par son : `@` = an, `§` = on, `5` = in, `2`/`9` = eu, `°` = e muet, `E` = è, `O` = o ouvert, `S` = ch, `Z` = j, `N` = gn, `G` = ng, `8` = u de « nuit »). Laisse vide si l'orthographe suffit ; obligatoire pour les emprunts.
- `register` : `courant`, `argot`, `verlan` ou `emprunt` (avec `origin`).
- `usage` : 1 (connu), 2 (courant dans le rap), 3 (omniprésent).

Relance ensuite `python -m rhymefinder.build`.

## Fréquences réelles via Genius (optionnel)

1. Crée une clé gratuite sur https://genius.com/api-clients.
2. Lance la collecte (aucune parole n'est stockée, seulement des compteurs de mots) :

```bash
GENIUS_TOKEN=ta_cle .venv/Scripts/python -m rhymefinder.build.genius
```

3. Relance `python -m rhymefinder.build`. La fréquence rap réelle, les nouveaux mots et les expressions récurrentes sont alors intégrés.

La liste d'artistes est dans `data/genius/artists.txt`.

## Tests

```bash
.venv/Scripts/python -m pytest
```
