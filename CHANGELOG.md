# Changelog

Newest first. "Game data" means a copy on your own computer linked to your *Towers of Babble* files.

## [1.6.5] - 2026-12-31

**Changed**
- Game Mechanics: the Multishot and Semantic Bonuses explanations are reworded.

## [1.6.4] - 2026-12-31

**Changed**
- Reroll: on phones and tablets, Must contain, Starts with, filters and Trials fold into Options. Rerolls now comes right after Goal.
- Solve: Options also starts folded on tablets.
- Phones: the note about linking your game files is one line.
- Phones: with several rerolls, the results no longer repeat "1 reroll, 2 rerolls" in every row.
- Multi word: the public page hides the Scrabble column while combos are grouped by letters left, where every row in a section has the same score.
- The smallest text is larger, and the setup link and the letters on Reroll tiles are easier to read.

**Fixed**
- On screens narrower than 354 pixels, the Mechanics tab was cut off and the page scrolled sideways.
- Combos line up with their type and budget when an effect takes two lines.

## [1.6.3] - 2026-12-25

**Fixed**
- Combos: a combo with two words from the same letters, such as `act cat`, is listed once. It also showed as `cat act`.

## [1.6.2] - 2026-12-24

**Added**
- Reroll: Starts with, on the page and as `--prefix` with `--reroll`.
- Starts with takes several beginnings, such as `pre, un`, and keeps words that start with any of them. On the command line, `--prefix "pre, un"`.

## [1.6.1] - 2026-12-24

**Fixed**
- Import opens its menu again. It did nothing in 1.6.
- Reroll: with several rerolls, the table says what its figures are, such as "Expected highest budget".

## [1.6] - 2026-12-24

**Added**
- Game Mechanics tab: what budget, reroll odds and each stat mean. With game data, the stat text is the game's own.
- Hover notes with the same text, on the Budget header, stat names, sort and filter choices, and the reroll odds. On a phone, tap a stat name.
- The public page says what linking your game files adds, and how to do it.
- `serve.py` says when a newer release is out. `--no-update-check` turns that off.
- README: what is read from the game at every launch, and what is stored.

**Changed**
- Reroll compares "Current longest word" (or highest budget) with the figure after rerolling.
- Reroll no longer estimates how long a search takes.
- `words.txt` is now `enable-words.txt` and credits its authors at the top. Lines that start with `#` are skipped in any word list.

**Fixed**
- Tower damage, tower range and harvester range include the adjustment the game makes when it loads them. Filters on them may match different words.

## [1.5] - 2026-12-24

**Added**
- Reroll: select a column header to sort by it.
- Reroll: each Trials choice shows its margin of error.

**Changed**
- Reroll is about 3 to 10 times faster, with the same answers. On the command line, small pools take slightly longer.
- Solve, Dictionary and filters are faster, most of all with game data.
- Reroll: options come first, best at the top. Selecting a row leaves its kept tiles and lowers Rerolls by one.
- Multi word: an opened combo stands apart from its words.
- Rack is now Letter pool, also in the command line's output. Edit as text is now Advanced edit.
- Filters the page writes use single quotes. Double quotes still work.

**Fixed**
- Searches that showed the word "constructor" failed.
- Reroll says when Must contain limits the results, with a button to clear it.

## [1.4] - 2026-12-23

**Added**
- Reset puts a tab back to how it first opened.
- Import copies your letters from another tab.
- Single word: hovering a word shows the tiles that remain and the best word they make.
- Reroll: Must contain counts only words with the letters you choose.
- Reroll: choosing a row leaves its kept tiles in the letter box.
- Advanced filter shows how many words match, how the filter reads, and which parts do nothing.
- The public page counts visits and feature use with GoatCounter. Letters, words and filters are never sent, and copies you run yourself send nothing.
- The tests run on GitHub at every push.

**Changed**
- The Type column on combos lists every word's type.
- "Keep every letter" names the word behind it.
- Clicking a tab puts the cursor in its letter box.
- The Advanced filter box grows with its text.
- Errors are easier to see.

## [1.3] - 2026-12-23

**Added**
- Empty results name the settings behind them, with buttons to clear them.
- Dictionary says when a word is cursed or blocked.
- Show more combos in Multi word.
- A notice when the results no longer match what is typed.

**Changed**
- `--kinds` is now `--type`, and Kind is now Type. `--kinds` no longer works.
- Look up is now Dictionary, and Keep or reroll is now Reroll.
- Reroll plans for up to 8 rerolls (was 4), lists the top 10 options first, and gives no advice when nothing matches.
- "Starts with" in Multi word is now "First letters".
- Shorter labels, help behind ? buttons, column dividers, and Search beside the letters on wide screens.

## [1.2] - 2026-12-21

**Added**
- Look up tab (`--lookup`): find words by pattern with `*` and `?`.
- Keep or reroll tab (`--reroll`): which tiles to keep for the highest budget, the longest word, every letter, or a filter. `--keep`, `--toss` and up to 4 `--rerolls`.
- Starts with (`--prefix`) for single words, and Contains letters (`--contains`) for combos.
- SQL-style filter (`--filter`) with AND, OR, NOT, LIKE, IN, HAS and more.
- A results header that stays in view, for grouping, sorting and filtering.
- Empty results suggest what to change. Must-contain letters you don't have are ignored, with a warning.

**Changed**
- Stats use the game's own names, such as attack speed aura. The old names still work.
- Types are tower, harvester and mod.
- Number fields sort high first, and Multi word groups by letters left.
- Combos show as rows with type, budget and the longest word's effect.

## [1.1.2] - 2026-12-20

- README rewritten.

## [1.1.1] - 2026-12-20

- `--top` below 1 is an error instead of "No combinations found".
- Wording fixes in About.

## [1.1] - 2026-12-20

**Added**
- `serve.py --game` runs the page on your computer with the game's word list, cursed and blocked words, and each word's type, budget and effects.
- Grouping, sorting, attribute filters and word details on the page.
- `--game`, `--attrs`, `--group-by`, `--order-by`, `--has` and `--where` on the command line.

## [1.0] - 2026-12-20

- First release: single words, combos that use every letter, and near misses, on the command line and a web page, with the ENABLE word list.

[1.6.5]: https://github.com/drewzing/anagrammar/releases/tag/v1.6.5
[1.6.4]: https://github.com/drewzing/anagrammar/releases/tag/v1.6.4
[1.6.3]: https://github.com/drewzing/anagrammar/releases/tag/v1.6.3
[1.6.2]: https://github.com/drewzing/anagrammar/releases/tag/v1.6.2
[1.6.1]: https://github.com/drewzing/anagrammar/releases/tag/v1.6.1
[1.6]: https://github.com/drewzing/anagrammar/releases/tag/v1.6
[1.5]: https://github.com/drewzing/anagrammar/releases/tag/v1.5
[1.4]: https://github.com/drewzing/anagrammar/releases/tag/v1.4
[1.3]: https://github.com/drewzing/anagrammar/releases/tag/v1.3
[1.2]: https://github.com/drewzing/anagrammar/releases/tag/v1.2
[1.1.2]: https://github.com/drewzing/anagrammar/releases/tag/v1.1.2
[1.1.1]: https://github.com/drewzing/anagrammar/releases/tag/v1.1.1
[1.1]: https://github.com/drewzing/anagrammar/releases/tag/v1.1
[1.0]: https://github.com/drewzing/anagrammar/releases/tag/v1.0
