"""
anagrammar.py - find words (or multi-word combos) built from a set of letters.

No letter limit. Each letter in the input can be used once
(repeat a letter in the input to allow it twice).

Usage:
    python anagrammar.py LETTERS [--min N] [--req LETTERS] [--words FILE] [--blanks N]
    python anagrammar.py LETTERS --multi [--max-words N] [--include WORD] [--top N] [--out FILE]

Single-word mode examples:
    python anagrammar.py aelrstnodcipmughb
    python anagrammar.py aelrstnodcipmughb --min 5
    python anagrammar.py aelrstnodcipmughb --blanks 1   (one wildcard tile)
    python anagrammar.py aelrstnodcipmughb --req g      (every word contains g)

Multi-word mode (every letter used exactly once):
    python anagrammar.py aelrstnodcipmughb --multi
    python anagrammar.py aelrstnodcipmughb --multi --max-words 4
    python anagrammar.py aelrstnodcipmughb --multi --include trouble
    python anagrammar.py aelrstnodcipmughb --multi --starts p   (a word starts with p)
    python anagrammar.py aelrstnodcipmughb --multi --near       (also 1-2 letters short)
    python anagrammar.py aelrstnodcipmughb --multi --near 3     (up to 3 letters short)
    python anagrammar.py aelrstnodcipmughb --multi --out combos.txt

  Ranking: fewest words first, then longest words first.
  --min also sets the shortest word allowed inside a combo (default 3).
  --top applies to each section when --near is used.
  --blanks is ignored in multi mode.

Word list: any plain text file with one word per line.
Default: words.txt next to this script. Good free lists on GitHub:
  - dwyl/english-words  -> words_alpha.txt (~370k words, includes obscure ones)
  - ENABLE / enable1.txt (~173k words, common word-game list)
"""

import argparse
import sys
from collections import Counter, defaultdict
from itertools import product
from pathlib import Path

A = ord("a")


def letters_only(s):
    """Keep a-z only, lowercased. Accented and other non-ASCII letters are dropped."""
    return "".join(c for c in s.lower() if "a" <= c <= "z")


def can_build(word_counts, pool, blanks):
    short = 0
    for ch, n in word_counts.items():
        have = pool.get(ch, 0)
        if n > have:
            short += n - have
            if short > blanks:
                return False
    return True


# One prime per letter. A word's "signature" is the product of its letters'
# primes, so anagrams share a signature, and a word fits inside a letter
# pool exactly when the pool's product divides evenly by the word's product.
PRIMES = [2, 3, 5, 7, 11, 13, 17, 19, 23, 29, 31, 37, 41,
          43, 47, 53, 59, 61, 67, 71, 73, 79, 83, 89, 97, 101]


def sig(word):
    p = 1
    for ch in word:
        p *= PRIMES[ord(ch) - A]
    return p


def load_words(path):
    try:
        with open(path, encoding="utf-8", errors="ignore") as f:
            words = {w.strip().lower() for w in f}
            # Entries with anything outside a-z can't be built from a-z letters.
            return {w for w in words if w and letters_only(w) == w}
    except FileNotFoundError:
        sys.exit(f"Word list not found: {path}\n"
                 "Download one (see top of this script) and save it as words.txt.")


def single_mode(args, letters, pool, must, words):
    max_len = len(letters) + args.blanks
    hits = [w for w in words
            if w.isalpha() and args.min <= len(w) <= max_len
            and all(w.count(ch) >= n for ch, n in must.items())
            and can_build(Counter(w), pool, args.blanks)]

    hits.sort(key=lambda w: (-len(w), w))
    current = None
    for w in hits:
        if len(w) != current:
            current = len(w)
            print(f"\n--- {current} letters ---")
        print(w)
    print(f"\n{len(hits)} words from {len(letters)} letters.")


def multi_mode(args, letters, pool, words):
    if args.blanks:
        print("Note: --blanks is ignored in multi mode.\n")

    pool_sig = sig(letters)
    total = len(letters)

    # Handle --include: take that word out of the pool up front.
    prefix = []
    max_words = args.max_words
    inc = letters_only(args.include)
    if inc:
        inc_sig = sig(inc)
        if pool_sig % inc_sig:
            sys.exit(f'"{inc}" can\'t be built from {letters}.')
        prefix = [inc]
        pool_sig //= inc_sig
        total -= len(inc)
        max_words -= 1
        if total == 0:
            print(inc)
            print("\n1 combination found.")
            return
        if max_words < 1:
            sys.exit("--include uses up all of --max-words; raise --max-words.")

    # Candidate words, grouped by signature (anagrams together).
    groups = defaultdict(list)
    for w in words:
        if w.isalpha() and args.min <= len(w) <= total:
            s = sig(w)
            if pool_sig % s == 0:
                groups[s].append(w)
    for ws in groups.values():
        ws.sort()

    # Order signatures longest first. Picking words in this order means each
    # combo is found once, and the search yields combos already in rank order.
    sigs = sorted(groups, key=lambda s: (-len(groups[s][0]), s))
    lens = [len(groups[s][0]) for s in sigs]
    index = {s: i for i, s in enumerate(sigs)}
    min_len = args.min

    def removals(rem, d):
        """Every distinct way to leave d letters out of the pool `rem`.
        Yields (product of the left-out letters, left-out letters)."""
        counts = []
        for li, p in enumerate(PRIMES):
            n = 0
            while rem % p == 0:
                rem //= p
                n += 1
            if n:
                counts.append((li, p, n))

        def go(pos, d, prod, out):
            if d == 0:
                yield prod, out
                return
            if pos == len(counts):
                return
            li, p, n = counts[pos]
            for take in range(min(n, d), -1, -1):
                yield from go(pos + 1, d - take, prod * p ** take,
                              out + chr(A + li) * take)
        yield from go(0, d, 1, "")

    def combos_of(k, d):
        """Yield (combo, leftover letters) for every k-word combo that leaves
        exactly d letters unused, best ranked first."""
        def last_word(rem, floor, chosen):
            # Try each way of leaving d letters out; what remains must be one word.
            if d == 0:
                i = index.get(rem)
                if i is not None and i >= floor:
                    yield chosen + [i], ""
                return
            for out_prod, out in removals(rem, d):
                i = index.get(rem // out_prod)
                if i is not None and i >= floor:
                    yield chosen + [i], out

        def rec(rem, rem_len, cands, left, chosen):
            if left == 1:
                yield from last_word(rem, chosen[-1], chosen)
                return
            use = rem_len - d                # letters the remaining words must use
            need = -(-use // left)           # next word must be at least this long
            for pos, j in enumerate(cands):
                L = lens[j]
                if L < need:
                    break
                s = sigs[j]
                if rem % s:
                    continue
                nrem = rem // s
                nlen = rem_len - L
                nuse = nlen - d
                if nuse < min_len * (left - 1) or nuse > L * (left - 1):
                    continue
                if left == 2:
                    yield from rec(nrem, nlen, None, 1, chosen + [j])
                else:
                    sub = [c for c in cands[pos:] if nrem % sigs[c] == 0]
                    yield from rec(nrem, nlen, sub, left - 1, chosen + [j])

        if total - d < min_len * k:
            return
        if k == 1:
            yield from last_word(pool_sig, 0, [])
            return
        yield from rec(pool_sig, total, list(range(len(sigs))), k, [])

    starts = list(letters_only(args.starts))

    def expand(combo, out):
        tail = f"   [left: {out}]" if out else ""
        for pick in product(*(groups[sigs[i]] for i in combo)):
            ws = prefix + list(pick)
            # --starts: each listed letter must begin at least one word.
            if starts and not all(any(w[0] == c for w in ws) for c in starts):
                continue
            yield " ".join(ws) + tail

    n_letters = len(letters)

    def section_heading(d):
        if d == 0:
            return f"\n=== All {n_letters} letters used ==="
        return (f"\n=== {n_letters - d} of {n_letters} letters used "
                f"({d} left over) ===")

    def words_heading(n):
        return f"--- {n} word{'s' if n != 1 else ''} ---"

    near = args.near
    show_sections = near > 0

    # Save everything to a file: full search up to --max-words.
    if args.out:
        count = 0
        with open(args.out, "w", encoding="utf-8") as f:
            for d in range(near + 1):
                if show_sections:
                    f.write(section_heading(d).lstrip("\n") + "\n")
                for k in range(1, max_words + 1):
                    for combo, out in combos_of(k, d):
                        for line in expand(combo, out):
                            f.write(line + "\n")
                            count += 1
                            if count % 1000000 == 0:
                                print(f"  ...{count:,} combinations so far",
                                      file=sys.stderr)
                if show_sections:
                    f.write("\n")
        print(f"Wrote {count:,} combinations to {args.out}")
        return

    # Print the top N per section: search 1 word, then 2, and so on, and
    # stop each section once N combos are printed. Fewer words rank higher.
    grand_total = 0
    any_capped = False
    for d in range(near + 1):
        if show_sections:
            print(section_heading(d))
        shown = 0
        for k in range(1, max_words + 1):
            printed_heading = False
            for combo, out in combos_of(k, d):
                for line in expand(combo, out):
                    if shown >= args.top:
                        break
                    if not printed_heading:
                        print(("" if show_sections else "\n")
                              + words_heading(k + len(prefix)))
                        printed_heading = True
                    print(line)
                    shown += 1
                if shown >= args.top:
                    break
            if shown >= args.top:
                any_capped = True
                break
        if show_sections and shown == 0:
            print("(none)")
        grand_total += shown

    if grand_total == 0:
        print("No combinations found. Try raising --max-words, lowering --min, "
              "or adding --near.")
    elif any_capped:
        per = " per section" if show_sections else ""
        print(f"\nShowing top {args.top}{per}. Use --top N to show more, "
              "or --out FILE to save them all.")
    else:
        print(f"\n{grand_total} combination{'s' if grand_total != 1 else ''} found.")


def main():
    p = argparse.ArgumentParser(description="Find words or multi-word combos from given letters.")
    p.add_argument("letters", help="the letters you have, e.g. aelrstnodcipmughb")
    p.add_argument("--min", type=int, default=3, help="minimum word length (default 3)")
    p.add_argument("--blanks", type=int, default=0, help="number of wildcard letters (default 0)")
    p.add_argument("--req", default="",
                   help="letters every result must contain, e.g. --req q or --req qz")
    p.add_argument("--words", default=str(Path(__file__).with_name("words.txt")),
                   help="word list file, one word per line (default: words.txt)")
    p.add_argument("--multi", action="store_true",
                   help="find combos of words that use every letter exactly once")
    p.add_argument("--max-words", type=int, default=3,
                   help="multi mode: most words per combo (default 3)")
    p.add_argument("--include", default="",
                   help="multi mode: word that must appear in every combo")
    p.add_argument("--near", type=int, nargs="?", const=2, default=0,
                   help="multi mode: also show near misses that leave up to N "
                        "letters unused, in sections by letters used "
                        "(--near alone means 2)")
    p.add_argument("--starts", default="",
                   help="multi mode: some word in each combo must start with this "
                        "letter (e.g. --starts p; --starts pb needs one word "
                        "starting with p and one starting with b)")
    p.add_argument("--top", type=int, default=10,
                   help="multi mode: how many combos to print (default 10)")
    p.add_argument("--out", default="",
                   help="multi mode: save every combo to this file")
    args = p.parse_args()

    letters = letters_only(args.letters)
    pool = Counter(letters)
    must = Counter(letters_only(args.req))
    # If a required letter isn't in the pool, add it so it can be used.
    for ch, n in must.items():
        if pool[ch] < n:
            letters += ch * (n - pool[ch])
            pool[ch] = n

    words = load_words(args.words)

    if args.multi:
        multi_mode(args, letters, pool, words)
    else:
        single_mode(args, letters, pool, must, words)


if __name__ == "__main__":
    main()
