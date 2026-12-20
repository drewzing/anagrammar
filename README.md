# anagrammar

Find words in a pool of letters, or split the whole pool into multi-word combos that use every letter once.

**Use it in the browser:** https://drewzing.github.io/anagrammar/

Made for personal use while playing *Towers of Babble*. Functionally it is a more complex word engine than the Scrabble unscramblers I found. Those list the single words a rack can make. anagrammar also:

- splits the whole pool into combos of two or more words that use each letter once
- ranks combos by fewest words, then longest words
- shows near misses that leave 1 to 3 letters unused, each in its own section
- has no letter limit, so a 25-letter pool works the same as a 7-letter rack
- filters combos by a word that must appear, or by letters that some word must start with

## Web version

The page shows the top combos per section (up to 250) and has no download. To save every combo to a file, use the command line's `--out FILE`.

`index.html` and `web/` are a static page. The search runs in a Web Worker in your browser. The page fetches `words.txt` and sends nothing back. To run it locally, serve the folder (browsers block workers on `file://`):

```
python -m http.server 8000
```

then open http://localhost:8000.

## Command line

Needs Python 3.8 or later and no packages.

```
python anagrammar.py LETTERS [options]
```

Single words:

```
python anagrammar.py aelrstnodcipmughb             # every word, longest first
python anagrammar.py aelrstnodcipmughb --min 5     # words of 5+ letters
python anagrammar.py aelrstnodcipmughb --blanks 1  # one wildcard tile
python anagrammar.py aelrstnodcipmughb --req g     # every word contains g
```

Combos that use every letter:

```
python anagrammar.py aelrstnodcipmughb --multi
python anagrammar.py aelrstnodcipmughb --multi --max-words 4
python anagrammar.py aelrstnodcipmughb --multi --include trouble
python anagrammar.py aelrstnodcipmughb --multi --starts p      # some word starts with p
python anagrammar.py aelrstnodcipmughb --multi --near          # also 1-2 letters short
python anagrammar.py aelrstnodcipmughb --multi --near 3 --top 25
python anagrammar.py aelrstnodcipmughb --multi --out combos.txt  # save every combo
```

| Option | Mode | Meaning |
|---|---|---|
| `--min N` | both | Shortest word allowed (default 3) |
| `--blanks N` | single | Wildcard tiles (ignored in multi mode) |
| `--req LETTERS` | single | Letters every word must contain; added to the pool if missing |
| `--multi` | | Find combos that use every letter |
| `--max-words N` | multi | Most words per combo (default 3) |
| `--include WORD` | multi | A word every combo must contain |
| `--starts LETTERS` | multi | Each letter must start some word in the combo |
| `--near [N]` | multi | Also show combos that leave up to N letters unused (bare `--near` means 2) |
| `--top N` | multi | Combos to print per section (default 10) |
| `--out FILE` | multi | Write every combo to FILE instead of printing the top N |
| `--words FILE` | both | Use another word list, one word per line |

Sample output:

```
$ python anagrammar.py aelrstnodcipmughb --multi --top 5

--- 2 words ---
demographics blunt
demographic blunts
punchboards gimlet
phlebograms induct
campgrounds blithe

Showing top 5. Use --top N to show more, or --out FILE to save them all.
```

## How the search works

Each letter maps to a prime, and a word's signature is the product of its letters' primes. Anagrams share a signature, and a word fits in a pool when the pool's product divides by the word's with no remainder. The search groups the word list by signature, orders groups longest first, and builds combos depth-first, so each combo is found once and results come out already ranked. Near misses try every way of leaving out N letters before matching the last word.

`web/engine.js` is a port of the same search (BigInt signatures, since a long pool overflows a JavaScript number).

## Word list

`words.txt` is the ENABLE word list (172,823 words), which is in the public domain. Words the game accepts may be missing from it, and the other way round. Swap in any list with `--words`, or replace `words.txt` to change the web version too.

## Tests

`tests/cases.json` holds the CLI's output for 25 cases. Both versions must reproduce it byte for byte:

```
python -m pytest tests
node tests/test_engine.mjs
```

After an intended change to the CLI's output, re-record with `python tests/make_cases.py`.

## Licence

MIT. See [LICENSE](LICENSE).
