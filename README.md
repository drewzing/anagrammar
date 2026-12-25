# anagrammar
**Use game-agnostic version in the browser:** https://drewzing.github.io/anagrammar/

Find words in a pool of letters, or split the whole pool into multi-word combos that use every letter once. Scrabble engine alternative; more powerful than most sites. 
- splits the whole pool into combos of two or more words that use each letter once
- ranks combos by fewest words, then longest words
- shows near misses that leave 1 to 3 letters unused, each in its own section
- has no letter limit, so a 25-letter pool works the same as a 7-letter pool
- filters combos by a word that must appear, or by letters that some word must start with
- groups and sorts results SQL-style (`--group-by`, `--order-by`)
- looks up words by pattern (`*`, `?`) with the same filters and sorting
- Reroll: simulates rerolls and says which letters in the pool to keep
- run on your own computer, reads *Towers of Babble*'s own word list and each word's game stats

## Use the game's word list (local only)
Requirements: Python 3 + web browser. To tie to *Towers of Babble*'s word list you need the path handy.

The public page and the default command line use ENABLE. A copy on your own computer can read the word list, the cursed and blocked words and each word's type, budget and effects straight from your installed copy of the game:
1. Download the [latest release](https://github.com/drewzing/anagrammar/releases/latest): **Source code (zip)** under Assets. Unzip it. Or `git clone https://github.com/drewzing/anagrammar`.
2. Find the game folder: in Steam, right-click *Towers of Babble* → **Manage** → **Browse local files**. It is usually `<Steam library>\steamapps\common\Towers of Babble`.
3. In the anagrammar folder, run:

   ```
   python serve.py --game "<game folder>"
   ```

   and open the address it prints (http://127.0.0.1:8000). Leave that window open while you use the page; press Ctrl+C or close the window to stop it. The command line takes the same `--game` option.

To skip `--game` every time, set the `ANAGRAMMAR_GAME` environment variable to the game folder.

anagrammar is read only; nothing from the game is copied into this repository or sent anywhere. `serve.py` listens on your computer only. When it starts, it asks GitHub whether a newer version is out and says so in its window; add `--no-update-check` to turn that off. The game's word data belongs to Everybody House Games, and Steam's terms allow personal use only.

With game data loaded:
- normal results use the game's words; cursed words and blocked words are left out of them and listed in their own sections at the end
- `--attrs` shows each word's type (tower, harvester, mod), budget, Scrabble score and effect
- stats use the game's own names, such as `attack speed aura` and `damage aura`; the data file's names (`firerate buff aura`) still work
- `--order-by` takes any attribute, such as `armor`, `slow` or `burn aura`; words without it sort last
- `--has` and `--where` filter by attribute, `--type` by type

### After a game update
Restart `serve.py` after the game updates, so it reads the new files.

| Read from your install at every launch | Stored in anagrammar, may need an update |
|---|---|
| the word list | display names for stats, such as `attack speed aura` (a new stat still shows, under the data file's name) |
| cursed and blocked words | type names (tower, harvester, mod) |
| each word's type, budget, stats and effects, and the game's explanation of each stat | letter odds and reroll costs, if you made a `local/odds.json` (anagrammar warns when the game's code has changed since) |
| | the Game Mechanics tab's other texts, dated on the tab |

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

Arranging results, SQL-style (number fields sort high first, `word` A to Z; add `:asc` or `:desc` to choose; ties keep the default order):

```
python anagrammar.py aelrstnodcipmughb --group-by first --order-by sc
python anagrammar.py aelrstnodcipmughb --multi --group-by none --order-by longest,word
```

Looking up words (no letters needed):

```
python anagrammar.py --lookup "qu?z*"
python anagrammar.py --lookup "*ing" --game "<game folder>" --type tower --order-by budget
```

Reroll (which tiles in the letter pool to keep before rerolling the rest):

```
python anagrammar.py --reroll aeirqtx
python anagrammar.py --reroll aeirqtx --keep q --goal every
python anagrammar.py --reroll aeirqtx --game "<game folder>" --goal budget --trials 500
```

Rerolls are simulated with Scrabble tile counts ("Estimated odds"). A local `local/odds.json`, never committed, can hold finer odds and the reroll ore cost; the output then says "Game odds".

With the game's data:

```
python anagrammar.py aelrstnodcipmughb --game "<game folder>" --attrs
python anagrammar.py aelrstnodcipmughb --game "<game folder>" --group-by type --order-by budget:desc
python anagrammar.py aelrstnodcipmughb --game "<game folder>" --where type=tower --order-by armor:desc
python anagrammar.py aelrstnodcipmughb --game "<game folder>" --multi --has "burn aura"
```

| Option | Mode | Meaning |
|---|---|---|
| `--min N` | both | Shortest word allowed (default 3) |
| `--blanks N` | single | Wildcard tiles (ignored in multi mode) |
| `--req LETTERS` | single | Letters every word must contain; letters not in the pool are ignored, with a warning |
| `--prefix TEXT` | single | Words that start with TEXT, e.g. `pre` keeps `preset`; `"pre, un"` keeps words that start with either. Also works with `--lookup`, and with `--reroll` except `--goal every` |
| `--multi` | | Find combos that use every letter |
| `--max-words N` | multi | Most words per combo (default 3) |
| `--include WORD` | multi | A word every combo must contain |
| `--starts LETTERS` | multi | Each letter must start some word in the combo |
| `--contains LETTERS [--contains-mode MODE]` | multi | Keep combos with these letters. `word` (default): one word has them all, any order; `run`: one word has them together, in order; `combo`: the combo uses them (none left over). A letter that isn't in your letters can't match: the output says which one, without searching |
| `--near [N]` | multi | Also show combos that leave up to N letters unused (bare `--near` means 2) |
| `--top N` | multi | Combos to print per section (default 10) |
| `--out FILE` | multi | Write every combo to FILE instead of printing the top N |
| `--words FILE` | both | Use another word list, one word per line |
| `--game DIR` | both | Read the word list and word stats from your *Towers of Babble* folder (default: `ANAGRAMMAR_GAME`) |
| `--attrs` | both | With game data: show type, budget, Scrabble score and effect per word |
| `--group-by FIELD` | both | Single: `length` (default), `type`, `first`, `none`. Multi: `left` (default), `words`, `none` |
| `--order-by FIELD[:asc\|:desc],...` | both | Single: `word` (default), `length`, `budget`, `sc`. Multi: `rank` (default), `word`, `budget`, `sc`, `longest`. With game data, any attribute too. Numbers sort high first. Not with `--out` |
| `--has NAME` | both | With game data: keep words that have this attribute. Multi: a combo needs one such word. Repeatable |
| `--where "NAME OP VALUE"` | both | With game data: keep matching words, e.g. `"armor>5"`, `type=tower`. Ops `> >= < <= = !=`. Repeatable; all must match |
| `--type LIST` | both | With game data: only these types, e.g. `tower,mod` (default all). Multi: every word must be one |
| `--filter "EXPR"` | both | An SQL-style filter; see [Advanced filter](#advanced-filter). Combines with the other options by AND |
| `--lookup [PATTERN]` | | List words matching PATTERN (`*` any letters, `?` one letter; blank = all). Takes the filter and arrange options |
| `--reroll POOL` | | Keep or reroll advice for the letter pool POOL |
| `--keep LETTERS` | reroll | Letters always kept |
| `--toss LETTERS` | reroll | Letters always rerolled. A tile can't be both kept and tossed |
| `--goal GOAL` | reroll | `longest` (default), `every` (uses every letter), `budget` (best word's budget), `filter` (a word matching `--has`/`--where`/`--type`/`--filter`/`--prefix`); `budget` and `filter` need game data. `longest` and `budget` count only words that match those options, e.g. `--goal budget --type mod --has multishot` for the highest-budget multishot mod |
| `--rerolls N` | reroll | Plan for up to N rerolls (1 to 8, default 1), keeping the same tiles each time. The 1 reroll figures are the same whatever N is. Chance goals give the chance of a hit within 1..N rerolls; `longest` and `budget` give the expected value when rerolling stops once the letter pool beats what more rerolls are expected to give. The figures are a floor, since choosing again after each reroll can only do better. With an odds file that has a reroll cost, the output also gives the total ore cost per schedule, under the schedule's `label` when the file gives one |
| `--trials N`, `--seed N` | reroll | Practice draws for each set of tiles it tries keeping (default 200; more give steadier results but take longer), random seed (default 1) |
| `--odds FILE` | reroll | Letter odds file (default `local/odds.json` when present; `none` for Scrabble tile counts) |

`type`, `budget` and attributes need game data. `sc` is the word's Scrabble score and works on any list.

Sample output:

```
$ python anagrammar.py aelrstnodcipmughb --multi --top 5

demographics blunt
demographic blunts
punchboards gimlet
phlebograms induct
campgrounds blithe

Showing top 5. Use --top N to show more, or --out FILE to save them all.
```

### Advanced filter
`--filter` takes an expression, like an SQL `WHERE` clause:

```
python anagrammar.py aelrstnodcipmughb --game "<game folder>" --filter "type = tower AND budget > 40"
python anagrammar.py aelrstnodcipmughb --filter "word LIKE 'pro*' OR word CONTAINS 'qu'"
python anagrammar.py aelrstnodcipmughb --game "<game folder>" --filter "HAS 'attack speed aura' AND NOT type IN (mod, harvester)"
python anagrammar.py aelrstnodcipmughb --game "<game folder>" --multi --filter "ALL(type = tower)"
python anagrammar.py aelrstnodcipmughb --game "<game folder>" --multi --filter "COMBO(budget > 120 AND words = 2)"
python anagrammar.py --lookup --game "<game folder>" --filter "'damage aura' > 30"
```

- Fields: `word`, `length`, `scrabble` (or `sc`), `letters` (the word's letters, any order) and, with game data, `type`, `cat` (`normal`, `cursed`, `blocked`), `budget` and any attribute. Quote names with spaces. The older attribute names (`firerate buff aura`) and types (`action`, `quality`) still work.
- Operators: `= != < <= > >=`, `LIKE 'pattern'` (`*` any run, `?` one letter, as in `--lookup`), `IN (a, b)`, `CONTAINS 'letters'` (all of them, any order), `HAS 'attribute'`, `AND`, `OR`, `NOT` and parentheses. `NOT` binds tightest, then `AND`, then `OR`. Keywords can be any case.
- Multi: a combo is kept when any of its words matches. `ALL(...)` needs every word to match. `COMBO(...)` tests the combo itself, with `words` (how many), `left` (letters left over), `budget`, `scrabble` and `letters`.
- Mistakes are reported with the position, e.g. `--filter: position 7: expected a value after =, found the end.`

`--filter` also works with `--lookup` and as the `--goal filter` target in Reroll.

## How the search works
Each letter maps to a prime, and a word's signature is the product of its letters' primes. Anagrams share a signature, and a word fits in a pool when the pool's product divides by the word's with no remainder. The search groups the word list by signature, orders groups longest first, and builds combos depth-first, so each combo is found once and results come out already ranked. Near misses use a combinatorics approach by excluding individual letters or combinations of letters until the desired result set is obtained.

`web/engine.js` is a port of the same search (BigInt signatures, since a long pool overflows a JavaScript number).

## Word list
`enable-words.txt` is the ENABLE word list (172,823 words), compiled by Mendel Cooper, Alan Beale and others, who released it into the public domain. Words the game accepts may be missing from it, and the other way round: the game's own list has about 27,000 words ENABLE lacks, such as `qi` and `za`. Use the game's list with `--game` (see above), swap in any list with `--words`, or replace `enable-words.txt` to change the web version too.

## Tests
`tests/cases.json` holds the CLI's output for 279 cases. Both versions must reproduce it byte for byte. The game cases use `tests/fixtures/fake_game`, a made-up folder in the game's file layout; it holds no data from the game.

```
python -m pytest tests
node tests/test_engine.mjs
```

After an intended change to the CLI's output, re-record with `python tests/make_cases.py`. With `ANAGRAMMAR_GAME` set, `tests/test_real_game.py` also checks that your installed copy loads.

## AI Disclosure
I came up with this project, decided what it does and how it looks and feels, reviewed and tested it as it was built, built this README, and approved every release; Claude wrote most of the code, tests and documentation under my direction, and ran most automated checks.

## License
MIT, for the code in this repository. See [LICENSE](LICENSE). Game data excluded.
