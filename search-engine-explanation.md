# How the search engine works

## The problem
Given a pool of letters, **which groups of words use every letter in the pool exactly once?** We will refer to a group as a combo.

Two immediate problems come to mind with this approach - 1. A long pool has far too many possible groups to try them all, and 2. the same combo can be reached in many orders. So the method has to find every combo, list each one once, and avoid work that cannot lead to an answer.

## What a combo depends on
Suppose we start from the answer and work back. If some words form a combo, then their letters taken together are the pool's letters: the same number of a's, the same number of b's, and so on. The order of the letters plays no part, inside a word or between words, so any same-set of letters (an anagram, even if the word is nonsense) should produce the same signature.

So a word matters to the search only through how many of each letter it has. We need a way to write down those counts that makes three things easy:

1. Tell whether two words have the same letters.
2. Tell whether a word fits in a pool.
3. Take a word out of a pool and see what is left.

## Why use prime numbers?
Every whole number above 1 is a product of primes in exactly one way, apart from order. 42 is 2 × 3 × 7; it is also 6 x 7 but 6 can be further decomposed until we reach all prime number factors, so it is not yet in a finished state until that is done.

Suppose we assign each letter its own prime number, substitute them in, and multiply together the primes of a word's letters. The product of those 'letters' represents a given word's signature. Because a number decomposes into primes in only one way (Fundamental Theorem of Arithmetic), the signature records exactly how many of each letter the word has, and nothing about their order. For the sake of simplicity and easy computation, although any prime numbers could be assigned to each letter, we use the first 26, because smaller primes give smaller signatures: a = 2, b = 3, c = 5, d = 7, e = 11, ..., z = 101.

Suppose three points follow from this:
1. **Same letters (anagrams) produce the same signature.** `bad` and `dab` are both valid words represented by 2 × 3 × 7 = 42. `adb` is an invalid word that is also represented by 2 x 3 x 7 = 42. No word with different letters, nonsense or otherwise, can be 42.
2. **A word's signature being a factor of a letter pool's signature means that the word can be created from that pool.** The pool `abcde` is 2,310. `bed` is 231, which divides it exactly. `add` is 98, which does not; this makes sense because `add` needs two d's and the pool has one.
3. **Taking out a word from a pool of letters is equivalent to dividing the pool of letters' signature by the signature of the word we are taking out of the pool.** 2,310 ÷ 231 = 10, which is 2 × 5. The letters remaining are a and c.

A modulo with remainder 0 between a letter pool's signature and a word's signature answers "can this word be created from this pool of letters?" and, a subsequent division answers "what letters are left?"

## Using every letter within a given pool of letters
Working backwards again, from the last word of a combo. Once every other word is chosen, the last word must use exactly the letters that are left, so its signature must equal the signature of what is left. The same reasoning applies one step earlier; taking a word out of the pool leaves a smaller pool and one fewer word to find, which is the same problem at a smaller size. The engine repeats this until one word remains, then looks it up.

Reiterating our point #1, Words with the same signature are interchangeable here: if `cat` works somewhere, so does `act`. The engine searches each signature once and puts the actual words back at the end. For a letter pool of `catdog`, 5 pairs of signatures account for all 13 combos.

## Why each combo appears once
Three different words can be written in 6 orders, but they are one combo. The engine keeps its signatures in one fixed list, longest words first, and each pick must come at or after the previous pick in that list. Any combo can be put in that order in only one way, so the engine reaches it once.

"At" is allowed because a combo can use the same signature twice. From `catact`, the combos are `act act`, `act cat` and `cat cat`. When the words are put back, words that share a signature are taken in alphabetical order, so `cat act` is not listed as well.

## No remainder
The engine skips a word only when that word cannot lead to a combo:

- **It does not fit** the letters that are left.
- **It is too short.** If 17 letters must make 3 words, the longest has at least 6 letters, since three 5-letter words cover only 15. Picks run longest first, so the next pick is always the longest still to come, and the engine can stop at the first word below that length.
- **It leaves the wrong amount.** The letters left must be enough for the remaining words at the minimum length, and few enough for words no longer than this one.

A word that belongs to a real combo passes all three tests at its turn, so every combo is reached. The engine looks for combos with the fewest words first, and tries longer words first. That is also how results are ranked, so the first 10 it finds are the top 10 and it can stop there.

## Some remainder; a 'near miss'
A near miss is a combo that leaves a few letters unused. The last-word argument still holds with one change: what is left must be the last word plus the unused letters. So the engine tries each way of setting that many letters aside, and looks up the rest.

It does this at the last word, when the pool is already small, because the number of ways grows fast. Out of 17 different letters there are 17 ways to leave out one, 136 to leave out two and 680 to leave out three. Repeated letters count once: `balloon` has 21 pairs of tiles but only 12 different pairs of letters.

## Single words
"Which words can I make?" is a simpler problem. Nothing has to be taken out and searched again, so it is very simple computationally. The engine compares letter counts directly. Counting also suits blank tiles: a word fits if the letters it is short of are no more than the blanks.

## The reroll problem
"Which tiles should I keep?" is a different kind of question, because the new tiles are random. The ideal answer would try every set of tiles to keep against every possible draw. To compute the quantity of possibilities of keeping 16 different tiles, we can use choose: there are 65,536 sets (computable by the sum of every 16 choose k, where 0<=k<=16). If we want to compute the quantity of possibilities if we reroll 5 tiles (not keep), we use the 'stars and bars' method, aka. multichoose: there are 142,506 sets (computable by 26 multichoose 5 =  C(n + k - 1, k)). Now that we've computed the raw number of possibilities, we have to account that they are not all equally likely, similar to how a Z is more rare in a scrabble game than an S.

Proceeding to compute odds for those possibilities:
- **Draws are sampled.** We draw 200 sets of new tiles for each choice (`--trials` changes this) and average the results, or counts how many reach the goal. Every choice is tested with the same random numbers, so a difference between two choices owes less to luck.
- **Sets are searched step by step.** Starting from every tile you haven't marked to reroll, it drops the tile whose loss gives the best result, and repeats. Then it takes the best set it saw and adds or removes single tiles while that helps. For 16 different tiles, the first stage scores 137 sets (countable trivially by n(n+1) div 2, so 16(16+1)/2, and +1 for the set that we start with).

To score a draw, the engine needs the best word in it. The word pool is stored in a tree by their letters, rarest first, so a pool with no q skips every word with a q at once. Anagrams share a place in the tree, for the same reason they share a signature.

While the combo search (no remainder & some remainder) is exact, the reroll algorithm gives an estimate where more trials make its figures more accurate. It also doesn't score every set, so it can miss a slightly better one no matter how many trials it runs.

## In the code
The command line (`anagrammar.py`) and the page (`web/engine.js`) give the same answers.

| Part | `anagrammar.py` | `web/engine.js` |
|---|---|---|
| Signatures | `sig` | `sig` |
| Combos and near misses | `multi_mode` | `multiSearch` |
| Single words | `single_mode` | `singleWords` |
| Reroll | `reroll_plan` | `rerollSteps` |
| Word tree | `build_trie` | `wordTree` |
