"""
anagrammar.py - find words (or multi-word combos) built from a set of letters.

No letter limit. Each letter in the input can be used once
(repeat a letter in the input to allow it twice).

Usage:
    python anagrammar.py LETTERS [--min N] [--req LETTERS] [--words FILE] [--blanks N]
    python anagrammar.py LETTERS --multi [--max-words N] [--include WORD] [--top N] [--out FILE]
    python anagrammar.py --lookup PATTERN [--has/--where/--group-by/--order-by/--attrs/--kinds]

Single-word mode examples:
    python anagrammar.py aelrstnodcipmughb
    python anagrammar.py aelrstnodcipmughb --min 5
    python anagrammar.py aelrstnodcipmughb --blanks 1   (one wildcard tile)
    python anagrammar.py aelrstnodcipmughb --req g      (every word contains g)
  --req letters your letters don't have are ignored, with a warning.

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
  Combos are grouped by the letters they leave over; when nothing is found,
  the first --near (up to 3) that finds something is suggested.

Look up words by pattern (* any run of letters, ? one letter; blank = every word):
    python anagrammar.py --lookup "tr*"
    python anagrammar.py --lookup "?ot" --game "<game folder>" --attrs

Arrange the output (SQL-style). Number fields sort high first, word A to Z
and rank best first; add :asc or :desc to choose:
    python anagrammar.py aelrstnodcipmughb --group-by first --order-by sc
    python anagrammar.py aelrstnodcipmughb --multi --order-by longest --group-by none

Towers of Babble data, read from your own install (see README; nothing is copied):
    python anagrammar.py aelrstnodcipmughb --game "<game folder>" --attrs
    python anagrammar.py aelrstnodcipmughb --game "<game folder>" --order-by armor
    python anagrammar.py aelrstnodcipmughb --game "<game folder>" --where kind=tower --has "burn aura"
    python anagrammar.py aelrstnodcipmughb --game "<game folder>" --kinds tower,mod
  Attributes use the game's labels (attack speed aura); the older names
  (firerate buff aura) still work, as do the kinds action and quality (now mod).
  Set ANAGRAMMAR_GAME to the game folder to skip --game.

Word list: any plain text file with one word per line.
Default: words.txt next to this script. Good free lists on GitHub:
  - dwyl/english-words  -> words_alpha.txt (~370k words, includes obscure ones)
  - ENABLE / enable1.txt (~173k words, common word-game list)
"""

import argparse
import os
import re
import sys
from collections import Counter, defaultdict
from itertools import product
from pathlib import Path

import babble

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


# Standard Scrabble tile values, a-z.
TILES = [1, 3, 3, 2, 1, 4, 2, 4, 1, 8, 5, 1, 3, 1, 1, 3, 10, 1, 1, 1, 1, 4, 4, 8, 4, 10]


def sc(word):
    return sum(TILES[ord(ch) - A] for ch in word)


# --group-by and --order-by fields. kind and budget need the game's data.
SINGLE_GROUPS = ["length", "kind", "first", "none"]
SINGLE_ORDERS = ["word", "length", "budget", "sc"]
MULTI_GROUPS = ["left", "words", "none"]
MULTI_ORDERS = ["rank", "word", "budget", "sc", "longest"]
GAME_FIELDS = {"kind", "budget"}
KIND_ORDER = babble.KIND_ORDER
# Fields that sort A to Z (or best first) by default; every number sorts high first.
LOW_FIRST = {"word", "rank"}
NEAR_MAX = 3        # the highest --near the left-over suggestion tries


def parse_order(text):
    """"budget,word" -> [("budget", True), ("word", False)]: numbers high first."""
    out = []
    for part in text.split(","):
        field, _, way = part.strip().partition(":")
        if way not in ("", "asc", "desc"):
            sys.exit(f"--order-by: use FIELD, FIELD:asc or FIELD:desc, not {part.strip()}")
        out.append((field, way == "desc" or (way == "" and field not in LOW_FIRST)))
    return out


def canonical(name, names):
    """An attribute's name as the game labels it: the names used before v1.2
    (firerate buff aura for attack speed aura, and so on) are aliases."""
    if names and name not in names:
        alt = babble.ALIASES.get(name)
        if alt in names:
            return alt
    return name


def parse_kinds(text):
    """--kinds "tower,mod" -> {"tower", "mod"}; None when every kind is wanted."""
    kinds = set()
    for k in re.split(r"[,\s]+", text.strip().lower()):
        if not k:
            continue
        k = babble.KIND_ALIASES.get(k, k)
        if k not in KIND_ORDER:
            sys.exit(f"--kinds: use tower, harvester or mod, not {k}")
        kinds.add(k)
    return kinds or None


def req_warning(ignored, pool):
    """The sentence for --req letters the pool lacks. ignored: {letter: count}."""
    items = []
    for ch, n in sorted(ignored.items()):
        if pool[ch] == 0:
            items.append(ch * n)
        else:
            items.append(f"another {ch}" if n == 1 else f"{n} more {ch}")
    text = items[0] if len(items) == 1 else ", ".join(items[:-1]) + " and " + items[-1]
    if sum(ignored.values()) == 1:
        return f"Must contain letters: {text} isn't in your letters, so it's being ignored."
    return f"Must contain letters: {text} aren't in your letters, so they're being ignored."


def arrange(items, order, keys, value=None):
    """Sort items by each (field, desc) in order; ties keep the incoming order.
    A field not in keys is a game attribute: value(item, field) gives its
    number, or None, and items without it sort last either way."""
    items = list(items)
    for field, desc in reversed(order):
        if field in keys:
            items.sort(key=keys[field], reverse=desc)
        else:
            def k(it, field=field, desc=desc):
                v = value(it, field)
                return (-1 if desc else 1, 0) if v is None else (0, v)
            items.sort(key=k, reverse=desc)
    return items


FILTER = re.compile(r"^\s*(.+?)\s*(>=|<=|!=|>|<|=)\s*(.+?)\s*$")
TEXT_FIELDS = {"kind", "cat"}


def word_value(game, w, name):
    """A word's value for a filter or sort field, or None if it has none."""
    if name == "length":
        return len(w)
    if name == "sc":
        return sc(w)
    info = game.get(w)
    if info is None:
        return None
    if name in TEXT_FIELDS:
        return info[name]
    if name == "budget":
        return float(info["budget"])
    return info["attrs"].get(name)


def make_filter(game, has, where):
    """A test for --has and --where, or None when neither is given."""
    if not has and not where:
        return None
    names = {n for info in game.values() for n in info["attrs"]}
    known = names | TEXT_FIELDS | {"budget", "length", "sc"}
    tests = []
    for name in has:
        name = canonical(name.strip().lower(), names)
        if name not in names:
            sys.exit(f"--has: no word has an attribute called {name}.")
        tests.append(lambda w, name=name: word_value(game, w, name) is not None)
    for expr in where:
        m = FILTER.match(expr.lower())
        if not m:
            sys.exit(f'--where: use "NAME OP VALUE", e.g. "armor>5", not {expr}')
        name, op, want = m.groups()
        name = canonical(name, names)
        if name not in known:
            sys.exit(f"--where: no word has an attribute called {name}.")
        if name in TEXT_FIELDS:
            if op not in ("=", "!="):
                sys.exit(f"--where: {name} can only use = or !=.")
            if name == "kind":
                want = babble.KIND_ALIASES.get(want, want)
        else:
            try:
                want = float(want)
            except ValueError:
                sys.exit(f"--where: {name} needs a number, not {want}")
        cmp = {">": lambda a, b: a > b, ">=": lambda a, b: a >= b,
               "<": lambda a, b: a < b, "<=": lambda a, b: a <= b,
               "=": lambda a, b: a == b, "!=": lambda a, b: a != b}[op]

        def t(w, name=name, want=want, cmp=cmp):
            v = word_value(game, w, name)
            return v is not None and cmp(v, want)
        tests.append(t)
    return lambda w: all(t(w) for t in tests)


def grouped(items, key, group_sort):
    """Split items into (group, items) pairs, groups sorted by group_sort."""
    groups = {}
    for it in items:
        groups.setdefault(key(it), []).append(it)
    return sorted(groups.items(), key=lambda g: group_sort(g[0]))


def row(word, info):
    """One fixed-width details line: word, kind, budget, Scrabble score, effect."""
    return f"{word:<15} {info['kind']:<9} {info['budget']:>7} {sc(word):>3}  {info['effect']}"


def print_extras(game, show, fits):
    """The game's cursed and blocked words that fit, after the normal results."""
    if not game:
        return
    for cat in ("cursed", "blocked"):
        ws = sorted((w for w, info in game.items() if info["cat"] == cat and fits(w)),
                    key=lambda w: (-len(w), w))
        if ws:
            print(f"\n--- {cat} words ---")
            for w in ws:
                print(show(w))


def load_words(path):
    try:
        with open(path, encoding="utf-8", errors="ignore") as f:
            words = {w.strip().lower() for w in f}
            # Entries with anything outside a-z can't be built from a-z letters.
            return {w for w in words if w and letters_only(w) == w}
    except FileNotFoundError:
        sys.exit(f"Word list not found: {path}\n"
                 "Download one (see top of this script) and save it as words.txt.")


def list_words(args, hits, game, fits, summary):
    """Print words arranged and grouped, a summary line, then cursed and blocked words."""
    show = (lambda w: row(w, game[w])) if args.attrs else (lambda w: w)
    keys = {"word": lambda w: w, "length": len, "sc": sc,
            "budget": lambda w: float(game[w]["budget"])}
    hits = arrange(sorted(hits), args.order, keys, lambda w, f: game[w]["attrs"].get(f))
    if args.group == "none":
        if hits:
            print()
        for w in hits:
            print(show(w))
    else:
        key, group_sort, heading = {
            "length": (len, lambda n: -n, lambda n: f"{n} letters"),
            "kind": (lambda w: game[w]["kind"],
                     lambda k: (KIND_ORDER.index(k) if k in KIND_ORDER else len(KIND_ORDER), k),
                     lambda k: k),
            "first": (lambda w: w[0], lambda c: c, lambda c: c),
        }[args.group]
        for g, ws in grouped(hits, key, group_sort):
            print(f"\n--- {heading(g)} ---")
            for w in ws:
                print(show(w))
    print(f"\n{summary(len(hits))}")
    print_extras(game, show, fits)


def single_mode(args, letters, pool, must, words, game):
    max_len = len(letters) + args.blanks

    def fits(w):
        return (args.min <= len(w) <= max_len
                and all(w.count(ch) >= n for ch, n in must.items())
                and can_build(Counter(w), pool, args.blanks)
                and (args.match is None or args.match(w))
                and (args.kind_ok is None or args.kind_ok(w)))

    hits = [w for w in words if w.isalpha() and fits(w)]
    list_words(args, hits, game, fits, lambda n: f"{n} words from {len(letters)} letters.")


def pattern_regex(pattern):
    """--lookup PATTERN as a regex: * any run of letters, ? one letter, blank = all."""
    if not pattern:
        return re.compile(r"[a-z]*\Z")
    return re.compile("".join("[a-z]*" if c == "*" else "[a-z]" if c == "?" else c
                              for c in pattern) + r"\Z")


def lookup_mode(args, words, game):
    pattern = "".join(c for c in args.lookup.lower() if "a" <= c <= "z" or c in "*?")
    rx = pattern_regex(pattern)

    def fits(w):
        return (rx.match(w) is not None
                and (args.match is None or args.match(w))
                and (args.kind_ok is None or args.kind_ok(w)))

    hits = [w for w in words if w.isalpha() and fits(w)]
    list_words(args, hits, game, fits,
               lambda n: f"{n} word{'s' if n != 1 else ''} match {pattern or '*'}.")


def multi_mode(args, letters, pool, words, game):
    if args.blanks:
        print("Note: --blanks is ignored in multi mode.\n")

    pool_sig = sig(letters)
    total = len(letters)
    show = (lambda w: row(w, game[w])) if args.attrs else (lambda w: w)

    def extra_fits(w):
        return (args.min <= len(w) <= len(letters) and pool_sig % sig(w) == 0
                and (args.match is None or args.match(w))
                and (args.kind_ok is None or args.kind_ok(w)))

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
            if args.attrs and inc in game:
                print("\n--- word details ---")
                print(show(inc))
            print_extras(game, show, extra_fits)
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
            # --has / --where: at least one word must match.
            if args.match and not any(args.match(w) for w in ws):
                continue
            yield ws, out, " ".join(ws) + tail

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
                        for _, _, line in expand(combo, out):
                            f.write(line + "\n")
                            count += 1
                            if count % 1000000 == 0:
                                print(f"  ...{count:,} combinations so far",
                                      file=sys.stderr)
                if show_sections:
                    f.write("\n")
        print(f"Wrote {count:,} combinations to {args.out}")
        print_extras(game, show, extra_fits)
        return

    # Find the top N per section: search 1 word, then 2, and so on, and
    # stop each section once N combos are found. Fewer words rank higher.
    keys = {"rank": lambda it: it[0], "word": lambda it: it[3],
            # An --include word may not be in the game's list: it counts as 0.
            "budget": lambda it: sum(float(game[w]["budget"]) for w in it[1] if w in game),
            "sc": lambda it: sum(sc(w) for w in it[1]),
            "longest": lambda it: max(len(w) for w in it[1])}
    group_by = {
        "words": (lambda it: len(it[1]), lambda n: n, words_heading),
        # Combos that leave nothing over get no heading of their own.
        "left": (lambda it: it[2], lambda o: (len(o), o),
                 lambda o: f"--- left: {o} ---" if o else None),
    }
    def combo_value(it, field):
        vals = [game[w]["attrs"][field] for w in it[1]
                if w in game and field in game[w]["attrs"]]
        return sum(vals) if vals else None

    def top_items(d):
        """The best --top combos that leave d letters over, and whether --top cut them off."""
        items = []          # (rank, words, left over, line)
        for k in range(1, max_words + 1):
            for combo, out in combos_of(k, d):
                for ws, left, line in expand(combo, out):
                    if len(items) >= args.top:
                        break
                    items.append((len(items), ws, left, line))
                if len(items) >= args.top:
                    break
            if len(items) >= args.top:
                return items, True
        return items, False

    grand_total = 0
    any_capped = False
    shown_words = set()
    for d in range(near + 1):
        if show_sections:
            print(section_heading(d))
        items, capped = top_items(d)
        any_capped = any_capped or capped
        items = arrange(items, args.order, keys, combo_value)
        if args.group == "none":
            parts = [(None, items)] if items else []
        else:
            key, group_sort, heading = group_by[args.group]
            parts = [(heading(g), its) for g, its in grouped(items, key, group_sort)]
        for heading_line, its in parts:
            if heading_line:
                print(("" if show_sections else "\n") + heading_line)
            elif not show_sections:
                print()
            for it in its:
                print(it[3])
                shown_words.update(it[1])
        if show_sections and not items:
            print("(none)")
        grand_total += len(items)

    if grand_total == 0:
        print("No combinations found. Try raising --max-words, lowering --min, "
              "or adding --near.")
        # Suggest the first higher --near that finds something.
        for d in range(near + 1, NEAR_MAX + 1):
            items, capped = top_items(d)
            if items:
                n = f"at least {len(items)}" if capped else str(len(items))
                print(f"Try --near {d}: it finds {n} combination"
                      f"{'s' if capped or len(items) != 1 else ''}.")
                break
    elif any_capped:
        per = " per section" if show_sections else ""
        print(f"\nShowing top {args.top}{per}. Use --top N to show more, "
              "or --out FILE to save them all.")
    else:
        print(f"\n{grand_total} combination{'s' if grand_total != 1 else ''} found.")
    detailed = sorted(w for w in shown_words if w in game)
    if args.attrs and detailed:
        print("\n--- word details ---")
        for w in detailed:
            print(show(w))
    print_extras(game, show, extra_fits)


def main():
    p = argparse.ArgumentParser(description="Find words or multi-word combos from given letters.")
    p.add_argument("letters", nargs="?", default=None,
                   help="the letters you have, e.g. aelrstnodcipmughb")
    p.add_argument("--lookup", nargs="?", const="", default=None, metavar="PATTERN",
                   help="list words matching PATTERN instead (* any run of letters, "
                        "? one letter; blank lists every word); no LETTERS needed")
    p.add_argument("--min", type=int, default=3, help="minimum word length (default 3)")
    p.add_argument("--blanks", type=int, default=0, help="number of wildcard letters (default 0)")
    p.add_argument("--req", default="",
                   help="letters every result must contain, e.g. --req q or --req qz; "
                        "letters you don't have are ignored, with a warning")
    p.add_argument("--words", default="",
                   help="word list file, one word per line (default: words.txt)")
    p.add_argument("--game", default="",
                   help="read the word list from your Towers of Babble install "
                        "folder (default: the ANAGRAMMAR_GAME environment variable)")
    p.add_argument("--attrs", action="store_true",
                   help="with game data: show each word's kind, budget, "
                        "Scrabble score and effect")
    p.add_argument("--has", action="append", default=[], metavar="NAME",
                   help="with game data: keep words that have this attribute, "
                        'e.g. --has "burn aura" (multi: a combo needs one such word)')
    p.add_argument("--where", action="append", default=[], metavar="EXPR",
                   help='with game data: keep words that match, e.g. --where "armor>5" '
                        "or --where kind=tower (ops > >= < <= = !=)")
    p.add_argument("--kinds", default="",
                   help="with game data: show only these kinds, e.g. --kinds tower,mod "
                        "(tower, harvester, mod; default all). Multi: every word "
                        "in a combo must be one of them")
    p.add_argument("--group-by", dest="group", default="",
                   help="single: length (default), kind, first, none; "
                        "multi: left (default), words, none")
    p.add_argument("--order-by", dest="order", default="",
                   help="FIELD[:asc|:desc][,...]. Numbers sort high first, word "
                        "A to Z. single: word (default), length, budget, sc; "
                        "multi: rank (default), word, budget, sc, longest")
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
    if args.multi and args.top < 1:
        sys.exit("--top must be 1 or more.")
    if args.lookup is not None:
        if args.letters is not None:
            sys.exit("Give LETTERS or --lookup PATTERN, not both.")
        if args.multi:
            sys.exit("--lookup can't be used with --multi.")
    elif args.letters is None:
        p.error("give LETTERS, or --lookup PATTERN")

    letters = letters_only(args.letters or "")
    pool = Counter(letters)
    # Required letters the pool can't supply are dropped from the requirement.
    must, ignored = Counter(), Counter()
    for ch, n in Counter(letters_only(args.req)).items():
        must[ch] = min(n, pool[ch])
        if n > pool[ch]:
            ignored[ch] = n - pool[ch]
    must = +must

    groups, orders = ((MULTI_GROUPS, MULTI_ORDERS) if args.multi
                      else (SINGLE_GROUPS, SINGLE_ORDERS))
    default_group, default_order = groups[0], orders[0]
    arranged = bool(args.group or args.order)
    args.group = args.group or default_group
    args.order = parse_order(args.order or default_order)
    if args.group not in groups:
        sys.exit(f"--group-by must be one of: {', '.join(groups)}")

    if args.words and args.game:
        sys.exit("Use --words or --game, not both.")
    game_dir = args.game or ("" if args.words else os.environ.get("ANAGRAMMAR_GAME", ""))
    game = {}
    if game_dir:
        import babble
        try:
            game = babble.load(game_dir)
        except (OSError, ValueError, KeyError) as e:
            sys.exit(f"Couldn't read the game's word list: {e}")
        words = {w for w, info in game.items() if info["cat"] == "normal"}
    else:
        words = load_words(args.words or str(Path(__file__).with_name("words.txt")))

    attr_names = {n for info in game.values() for n in info["attrs"]}
    args.order = [(canonical(f, attr_names), desc) for f, desc in args.order]
    for field, _ in args.order:
        if field not in orders and field not in attr_names:
            sys.exit(f"--order-by must use: {', '.join(orders)}"
                     + (", or an attribute name" if game else ""))
    if (args.has or args.where) and not game:
        sys.exit("--has and --where need the game's data (--game).")
    args.match = make_filter(game, args.has, args.where)
    needs_game = GAME_FIELDS & ({args.group} | {f for f, _ in args.order})
    if needs_game and not game:
        sys.exit(f"--group-by/--order-by {sorted(needs_game)[0]} needs the game's data (--game).")
    if args.attrs and not game:
        sys.exit("--attrs needs the game's data (--game).")
    if args.kinds and not game:
        sys.exit("--kinds needs the game's data (--game).")
    kinds = parse_kinds(args.kinds)
    args.kind_ok = (lambda w: game[w]["kind"] in kinds) if kinds else None
    if args.kind_ok:
        words = {w for w in words if args.kind_ok(w)}
    if args.multi and args.out and (arranged or args.attrs):
        sys.exit("--out saves every combo in rank order; it can't be used with "
                 "--group-by, --order-by or --attrs.")

    if args.lookup is not None:
        lookup_mode(args, words, game)
        return
    if ignored:
        print(req_warning(ignored, pool), file=sys.stderr)
    if args.multi:
        multi_mode(args, letters, pool, words, game)
    else:
        single_mode(args, letters, pool, must, words, game)


if __name__ == "__main__":
    main()
