"""
anagrammar.py - find words (or multi-word combos) built from a set of letters.

No letter limit. Each letter in the input can be used once
(repeat a letter in the input to allow it twice).

Usage:
    python anagrammar.py LETTERS [--min N] [--req LETTERS] [--words FILE] [--blanks N]
    python anagrammar.py LETTERS --multi [--max-words N] [--include WORD] [--top N] [--out FILE]
    python anagrammar.py --lookup PATTERN [--has/--where/--filter/--group-by/--order-by/--attrs/--type]

Single-word mode examples:
    python anagrammar.py aelrstnodcipmughb
    python anagrammar.py aelrstnodcipmughb --min 5
    python anagrammar.py aelrstnodcipmughb --blanks 1   (one wildcard tile)
    python anagrammar.py aelrstnodcipmughb --req g      (every word contains g)
    python anagrammar.py aelrstnodcipmughb --prefix pre (words that start with pre)
    python anagrammar.py aelrstnodcipmughb --prefix "pre, un" (start with pre or un)
  --req letters your letters don't have are ignored, with a warning.

Multi-word mode (every letter used exactly once):
    python anagrammar.py aelrstnodcipmughb --multi
    python anagrammar.py aelrstnodcipmughb --multi --max-words 4
    python anagrammar.py aelrstnodcipmughb --multi --include trouble
    python anagrammar.py aelrstnodcipmughb --multi --starts p   (a word starts with p)
    python anagrammar.py aelrstnodcipmughb --multi --contains ght  (a word has g, h and t)
    python anagrammar.py aelrstnodcipmughb --multi --contains ght --contains-mode run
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
    python anagrammar.py aelrstnodcipmughb --game "<game folder>" --where type=tower --has "burn aura"
    python anagrammar.py aelrstnodcipmughb --game "<game folder>" --type tower,mod
    python anagrammar.py aelrstnodcipmughb --game "<game folder>" --filter "type = tower AND budget > 40"
  Attributes use the game's labels (attack speed aura); the older names
  (firerate buff aura) still work, as do the types action and quality (now mod).
  Set ANAGRAMMAR_GAME to the game folder to skip --game.

Word list: any plain text file with one word per line; lines that
start with # are skipped. Default: enable-words.txt next to this script.
Good free lists on GitHub:
  - dwyl/english-words  -> words_alpha.txt (~370k words, includes obscure ones)
  - ENABLE / enable1.txt (~173k words, common word-game list)
"""

import argparse
import json
import math
import os
import re
import sys
from collections import Counter, defaultdict
from itertools import combinations_with_replacement, product
from pathlib import Path

import babble

A = ord("a")


def letters_only(s):
    """Keep a-z only, lowercased. Accented and other non-ASCII letters are dropped."""
    return "".join(c for c in s.lower() if "a" <= c <= "z")


def prefix_list(s):
    """--prefix TEXT as a tuple: "pre, un" is ("pre", "un"). Commas or spaces separate."""
    return tuple(p for p in map(letters_only, re.split(r"[, \t\r\n]", s)) if p)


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


# --group-by and --order-by fields. type and budget need the game's data.
SINGLE_GROUPS = ["length", "type", "first", "none"]
SINGLE_ORDERS = ["word", "length", "budget", "sc"]
MULTI_GROUPS = ["left", "words", "none"]
MULTI_ORDERS = ["rank", "word", "budget", "sc", "longest"]
GAME_FIELDS = {"type", "budget"}
TYPE_ORDER = babble.TYPE_ORDER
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


def parse_types(text):
    """--type "tower,mod" -> {"tower", "mod"}; None when every type is wanted."""
    types = set()
    for k in re.split(r"[,\s]+", text.strip().lower()):
        if not k:
            continue
        k = babble.TYPE_ALIASES.get(k, k)
        if k not in TYPE_ORDER:
            sys.exit(f"--type: use tower, harvester or mod, not {k}")
        types.add(k)
    return types or None


def missing_text(ignored, pool):
    """Letters the pool lacks, as words: (text, how many). ignored: {letter: count}."""
    items = []
    for ch, n in sorted(ignored.items()):
        if pool[ch] == 0:
            items.append(ch * n)
        else:
            items.append(f"another {ch}" if n == 1 else f"{n} more {ch}")
    text = items[0] if len(items) == 1 else ", ".join(items[:-1]) + " and " + items[-1]
    return text, sum(ignored.values())


def req_warning(ignored, pool):
    """The sentence for --req letters the pool lacks. ignored: {letter: count}."""
    text, n = missing_text(ignored, pool)
    if n == 1:
        return f"Must contain letters: {text} isn't in your letters, so it's being ignored."
    return f"Must contain letters: {text} aren't in your letters, so they're being ignored."


def contains_warning(missing, pool):
    """The sentence for --contains letters the pool lacks: no combo can match."""
    text, n = missing_text(missing, pool)
    verb = "isn't" if n == 1 else "aren't"
    return f"Contains letters: {text} {verb} in your letters, so nothing can match."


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
TEXT_FIELDS = {"type", "cat"}
# The values type and cat take: any other value is an error, not an empty list.
TEXT_VALUES = {"type": TYPE_ORDER, "cat": ["normal", "cursed", "blocked"]}


def or_list(items):
    """["a", "b", "c"] -> "a, b or c"."""
    return items[0] if len(items) == 1 else ", ".join(items[:-1]) + " or " + items[-1]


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
            if name == "type":
                want = babble.TYPE_ALIASES.get(want, want)
            if want not in TEXT_VALUES[name]:
                sys.exit(f"--where: unknown {name} {want}: use {or_list(TEXT_VALUES[name])}.")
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


# ---------------------------------------------------------------- --filter
#
# An SQL-style expression, parsed by hand (web/engine.js has a twin written to
# the same grammar, so errors match word for word):
#
#   expr    := and (OR and)*
#   and     := not (AND not)*
#   not     := NOT not | primary
#   primary := "(" expr ")" | ALL "(" expr ")" | COMBO "(" expr ")"
#            | HAS name | field compare
#   compare := op value | LIKE value | CONTAINS value | IN "(" value ("," value)* ")"
#
# Keywords are case-insensitive. A field or value is a bare word or a quoted
# string ('...' or "..."); numbers may have a sign and a decimal point.
# Multi: a combo is kept when any word matches; ALL(e) needs every word,
# COMBO(e) tests the combo's own fields.

FILTER_KEYWORDS = {"and", "or", "not", "like", "in", "contains", "has", "all", "combo"}
COMPARE_OPS = {"=", "!=", "<", "<=", ">", ">="}


class FilterError(Exception):
    """A --filter problem at a 1-based character position."""

    def __init__(self, pos, reason):
        super().__init__(f"--filter: position {pos}: {reason}.")
        self.pos = pos
        self.reason = reason


def is_digit(c):
    return "0" <= c <= "9"


def is_name_start(c):
    return "a" <= c <= "z" or "A" <= c <= "Z" or c == "_"


def filter_tokens(text):
    """Tokens as (type, source text, 1-based position, value). Types: ( ) ,
    op, num, str, name, kw, end."""
    toks = []
    i, n = 0, len(text)
    while i < n:
        c = text[i]
        nxt = text[i + 1] if i + 1 < n else ""
        if c in " \t\r\n":
            i += 1
        elif c in "(),":
            toks.append((c, c, i + 1, c))
            i += 1
        elif c in "<>!=":
            two = text[i:i + 2]
            if two in ("<=", ">=", "!="):
                toks.append(("op", two, i + 1, two))
                i += 2
            elif c == "!":
                raise FilterError(i + 1, 'unexpected "!" (use != or NOT)')
            else:
                toks.append(("op", c, i + 1, c))
                i += 1
        elif c in "'\"":
            j = text.find(c, i + 1)
            if j < 0:
                raise FilterError(i + 1, "this quote is never closed")
            toks.append(("str", text[i:j + 1], i + 1, text[i + 1:j].lower()))
            i = j + 1
        elif (is_digit(c) or (c == "." and is_digit(nxt))
              or (c == "-" and (is_digit(nxt) or (nxt == "." and is_digit(text[i + 2:i + 3]))))):
            j = i + 1
            while j < n and is_digit(text[j]):
                j += 1
            if j < n and text[j] == ".":
                j += 1
                while j < n and is_digit(text[j]):
                    j += 1
            toks.append(("num", text[i:j], i + 1, float(text[i:j])))
            i = j
        elif is_name_start(c):
            j = i + 1
            while j < n and (is_name_start(text[j]) or is_digit(text[j]) or text[j] == "-"):
                j += 1
            word = text[i:j]
            kind = "kw" if word.lower() in FILTER_KEYWORDS else "name"
            toks.append((kind, word, i + 1, word.lower()))
            i = j
        else:
            raise FilterError(i + 1, f'unexpected "{c}"')
    toks.append(("end", "", n + 1, None))
    return toks


def describe(tok):
    if tok[0] == "end":
        return "the end"
    return tok[1] if tok[0] == "str" else f'"{tok[1]}"'


def glob_match(pattern, text):
    """* matches any run, ? one character, anything else itself."""
    pi = ti = 0
    star, mark = -1, 0
    while ti < len(text):
        if pi < len(pattern) and (pattern[pi] == "?" or pattern[pi] == text[ti]):
            pi += 1
            ti += 1
        elif pi < len(pattern) and pattern[pi] == "*":
            star, mark = pi, ti
            pi += 1
        elif star >= 0:
            pi = star + 1
            mark += 1
            ti = mark
        else:
            return False
    while pi < len(pattern) and pattern[pi] == "*":
        pi += 1
    return pi == len(pattern)


def contains_all(text, letters):
    """Does text hold every character of letters, counting repeats, in any order?"""
    have = Counter(text)
    return all(have[c] >= k for c, k in Counter(letters).items())


def sorted_letters(s):
    return "".join(sorted(s))


class FilterParser:
    """Compiles an expression to test(w, ws, left) -> bool. w is the word being
    tested (None inside COMBO), ws the combo's words, left its letters left over."""

    def __init__(self, text, game, names, multi):
        self.toks = filter_tokens(text)
        self.i = 0
        self.game = game
        self.names = names
        self.multi = multi
        self.inside = None          # None, "all" or "combo"
        self.word_only = True       # no ALL or COMBO: the test looks at w alone

    def peek(self):
        return self.toks[self.i]

    def take(self):
        t = self.toks[self.i]
        self.i += 1
        return t

    def is_kw(self, word):
        t = self.peek()
        return t[0] == "kw" and t[3] == word

    def expect(self, kind):
        t = self.peek()
        if t[0] != kind:
            raise FilterError(t[2], f'expected "{kind}", found {describe(t)}')
        return self.take()

    def parse(self):
        e = self.parse_or()
        t = self.peek()
        if t[0] != "end":
            raise FilterError(t[2], f"expected AND, OR or the end, found {describe(t)}")
        return e

    def parse_or(self):
        left = self.parse_and()
        while self.is_kw("or"):
            self.take()
            right = self.parse_and()
            left = (lambda a, b: lambda w, ws, lo: a(w, ws, lo) or b(w, ws, lo))(left, right)
        return left

    def parse_and(self):
        left = self.parse_not()
        while self.is_kw("and"):
            self.take()
            right = self.parse_not()
            left = (lambda a, b: lambda w, ws, lo: a(w, ws, lo) and b(w, ws, lo))(left, right)
        return left

    def parse_not(self):
        if self.is_kw("not"):
            self.take()
            e = self.parse_not()
            return lambda w, ws, lo: not e(w, ws, lo)
        return self.parse_primary()

    def parse_primary(self):
        t = self.peek()
        if t[0] == "(":
            self.take()
            e = self.parse_or()
            self.expect(")")
            return e
        if t[0] == "kw" and t[3] in ("all", "combo"):
            word = t[3].upper()
            if not self.multi:
                raise FilterError(t[2], f"{word}(...) needs --multi")
            if self.inside:
                raise FilterError(t[2], f"{word}(...) can't go inside ALL(...) or COMBO(...)")
            self.take()
            self.expect("(")
            self.word_only = False
            self.inside = t[3]
            e = self.parse_or()
            self.inside = None
            self.expect(")")
            if t[3] == "all":
                return lambda w, ws, lo: all(e(x, ws, lo) for x in ws)
            return lambda w, ws, lo: e(None, ws, lo)
        if t[0] == "kw" and t[3] == "has":
            return self.parse_has()
        if t[0] in ("name", "str"):
            return self.parse_compare()
        raise FilterError(t[2], f"expected a field name, found {describe(t)}")

    def parse_has(self):
        t = self.take()
        if self.inside == "combo":
            raise FilterError(t[2], "HAS can't be used inside COMBO(...)")
        if not self.game:
            raise FilterError(t[2], "HAS needs the game's data (--game)")
        n = self.peek()
        if n[0] not in ("name", "str"):
            raise FilterError(n[2], f"expected an attribute name after HAS, found {describe(n)}")
        self.take()
        name = canonical(n[3], self.names)
        if name not in self.names:
            raise FilterError(n[2], f"no word has an attribute called {n[3]}")
        game = self.game
        return lambda w, ws, lo: w in game and name in game[w]["attrs"]

    def field(self, t):
        """(type, getter(w, ws, left)) for a field token. Types: num, text, set."""
        name, pos, game = t[3], t[2], self.game
        if self.inside == "combo":
            if name == "budget" and not game:
                raise FilterError(pos, "budget needs the game's data (--game)")
            fields = {
                "words": ("num", lambda w, ws, lo: len(ws)),
                "left": ("set", lambda w, ws, lo: sorted_letters(lo)),
                "budget": ("num", lambda w, ws, lo: sum(float(game[x]["budget"])
                                                        for x in ws if x in game)),
                "scrabble": ("num", lambda w, ws, lo: sum(sc(x) for x in ws)),
                "sc": ("num", lambda w, ws, lo: sum(sc(x) for x in ws)),
                "letters": ("set", lambda w, ws, lo: sorted_letters("".join(ws))),
            }
            if name in fields:
                return fields[name]
            raise FilterError(pos, f"unknown COMBO field {name}: use words, left, budget, "
                                   "scrabble or letters")
        fields = {
            "word": ("text", lambda w, ws, lo: w),
            "length": ("num", lambda w, ws, lo: len(w)),
            "scrabble": ("num", lambda w, ws, lo: sc(w)),
            "sc": ("num", lambda w, ws, lo: sc(w)),
            "letters": ("set", lambda w, ws, lo: sorted_letters(w)),
        }
        if name in fields:
            return fields[name]
        if name in ("type", "cat", "budget"):
            if not game:
                raise FilterError(pos, f"{name} needs the game's data (--game)")
            typ = "num" if name == "budget" else "text"
            return typ, lambda w, ws, lo: word_value(game, w, name)
        attr = canonical(name, self.names)
        if attr in self.names:
            return "num", lambda w, ws, lo: word_value(game, w, attr)
        if game:
            raise FilterError(pos, f"unknown field {name}: use word, length, scrabble, "
                                   "letters, type, cat, budget or an attribute name")
        raise FilterError(pos, f"unknown field {name}: use word, length, scrabble or letters")

    def value(self, typ, fname, after, exact=False):
        """One value for a field of type typ; after names what came before it.
        exact: the value is compared whole (=, !=, IN), so type and cat must
        name a value they can take."""
        t = self.peek()
        if t[0] not in ("num", "str", "name"):
            raise FilterError(t[2], f"expected a value{after}, found {describe(t)}")
        self.take()
        if typ == "num":
            if t[0] != "num":
                raise FilterError(t[2], f"{fname} needs a number, found {describe(t)}")
            return t[3]
        if t[0] == "num":
            raise FilterError(t[2], f"{fname} needs text, found {describe(t)}")
        v = t[3]
        if fname == "type":
            v = babble.TYPE_ALIASES.get(v, v)
        if exact and typ == "text" and fname in TEXT_VALUES and v not in TEXT_VALUES[fname]:
            raise FilterError(t[2], f"unknown {fname} {v}: use {or_list(TEXT_VALUES[fname])}")
        return sorted_letters(v) if typ == "set" else v

    def parse_compare(self):
        ft = self.take()
        fname = ft[3]
        typ, get = self.field(ft)
        op = self.peek()
        if op[0] == "op":
            self.take()
            if typ != "num" and op[3] not in ("=", "!="):
                raise FilterError(op[2], f"{fname} is text: use =, !=, LIKE, IN or CONTAINS")
            want = self.value(typ, fname, f" after {op[1]}", True)
            test = {"=": lambda a, b: a == b, "!=": lambda a, b: a != b,
                    "<": lambda a, b: a < b, "<=": lambda a, b: a <= b,
                    ">": lambda a, b: a > b, ">=": lambda a, b: a >= b}[op[3]]
        elif op[0] == "kw" and op[3] in ("like", "contains"):
            self.take()
            if typ == "num":
                raise FilterError(op[2], f"{op[3].upper()} needs a text field, and {fname} is a number")
            want = self.value("text", fname, f" after {op[3].upper()}")
            test = (lambda a, b: glob_match(b, a)) if op[3] == "like" else contains_all
        elif op[0] == "kw" and op[3] == "in":
            self.take()
            self.expect("(")
            wants = [self.value(typ, fname, " in the IN list", True)]
            while self.peek()[0] == ",":
                self.take()
                wants.append(self.value(typ, fname, " in the IN list", True))
            self.expect(")")
            want = wants
            test = lambda a, b: a in b
        else:
            raise FilterError(op[2], f"expected an operator after {fname} (=, !=, <, <=, >, >=, "
                                     f"LIKE, IN or CONTAINS), found {describe(op)}")

        def check(w, ws, lo, get=get, test=test, want=want):
            v = get(w, ws, lo)
            return v is not None and test(v, want)
        return check


def compile_filter(text, game, names, multi):
    """--filter EXPR -> test(w, ws, left), or None for a blank expression.
    test.word_only is True when the expression has no ALL or COMBO."""
    if not text.strip():
        return None
    try:
        parser = FilterParser(text, game, names, multi)
        test = parser.parse()
    except FilterError as e:
        sys.exit(str(e))
    test.word_only = parser.word_only
    return test


def grouped(items, key, group_sort):
    """Split items into (group, items) pairs, groups sorted by group_sort."""
    groups = {}
    for it in items:
        groups.setdefault(key(it), []).append(it)
    return sorted(groups.items(), key=lambda g: group_sort(g[0]))


def row(word, info):
    """One fixed-width details line: word, type, budget, Scrabble score, effect."""
    return f"{word:<15} {info['type']:<9} {info['budget']:>7} {sc(word):>3}  {info['effect']}"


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
                 "Download one (see top of this script) and save it as enable-words.txt.")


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
            "type": (lambda w: game[w]["type"],
                     lambda k: (TYPE_ORDER.index(k) if k in TYPE_ORDER else len(TYPE_ORDER), k),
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
                and (not args.prefix or w.startswith(args.prefix))
                and all(w.count(ch) >= n for ch, n in must.items())
                and can_build(Counter(w), pool, args.blanks)
                and (args.match is None or args.match(w))
                and (args.type_ok is None or args.type_ok(w))
                and (args.filt is None or args.filt(w, [w], "")))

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
                and (not args.prefix or w.startswith(args.prefix))
                and (args.match is None or args.match(w))
                and (args.type_ok is None or args.type_ok(w))
                and (args.filt is None or args.filt(w, [w], "")))

    hits = [w for w in words if w.isalpha() and fits(w)]
    list_words(args, hits, game, fits,
               lambda n: f"{n} word{'s' if n != 1 else ''} match {pattern or '*'}.")


def multi_mode(args, letters, pool, words, game):
    if args.blanks:
        print("Note: --blanks is ignored in multi mode.\n")

    pool_sig = sig(letters)
    total = len(letters)
    show = (lambda w: row(w, game[w])) if args.attrs else (lambda w: w)

    contains = letters_only(args.contains)
    mode = args.contains_mode
    # A Contains letter the pool lacks can never be used: say so, skip the search.
    missing = Counter(contains) - Counter(letters)
    if missing:
        print(contains_warning(missing, Counter(letters)))
        return

    def combo_ok(ws, left):
        """--contains and --filter for one combo (a word list and its letters left)."""
        if contains:
            if mode == "word" and not any(contains_all(w, contains) for w in ws):
                return False
            if mode == "run" and not any(contains in w for w in ws):
                return False
            if mode == "combo" and not contains_all("".join(ws), contains):
                return False
        # --filter: kept when any word matches (ALL and COMBO look at the whole combo).
        return args.filt is None or any(args.filt(w, ws, left) for w in ws)

    def extra_fits(w):
        # A cursed or blocked word is checked as a one-word combo.
        return (args.min <= len(w) <= len(letters) and pool_sig % sig(w) == 0
                and (args.match is None or args.match(w))
                and (args.type_ok is None or args.type_ok(w))
                and combo_ok([w], ""))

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

        if impossible or total - d < min_len * k:
            return
        if k == 1:
            yield from last_word(pool_sig, 0, [])
            return
        yield from rec(pool_sig, total, list(range(len(sigs))), k, [])

    starts = list(letters_only(args.starts))

    # Each test here needs at least one word of a combo to pass it. When no
    # word that fits the pool passes one, nothing can match, so skip the search.
    tests = [lambda w, c=c: w[0] == c for c in starts]
    if args.match:
        tests.append(args.match)
    if contains and mode == "word":
        tests.append(lambda w: contains_all(w, contains))
    if contains and mode == "run":
        tests.append(lambda w: contains in w)
    if args.filt and args.filt.word_only:
        tests.append(lambda w: args.filt(w, [w], ""))
    cands = prefix + [w for ws in groups.values() for w in ws]
    impossible = any(not any(t(w) for w in cands) for t in tests)

    def picks(combo):
        """Every choice of one word per group. When a combo uses a group twice
        (groups next to each other), its words are taken in list order, so
        "act cat" isn't listed again as "cat act"."""
        runs = [combinations_with_replacement(groups[sigs[i]], combo.count(i))
                for i in dict.fromkeys(combo)]
        for parts in product(*runs):
            yield [w for part in parts for w in part]

    def expand(combo, out):
        tail = f"   [left: {out}]" if out else ""
        for pick in picks(combo):
            ws = prefix + pick
            # --starts: each listed letter must begin at least one word.
            if starts and not all(any(w[0] == c for w in ws) for c in starts):
                continue
            # --has / --where: at least one word must match.
            if args.match and not any(args.match(w) for w in ws):
                continue
            if not combo_ok(ws, out):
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


# ---------------------------------------------------------------- keep or reroll
#
# A reroll replaces every rack tile except the kept ones, drawing the new
# tiles one at a time; the rack keeps its size. Draws use Scrabble tile counts
# (98 tiles, no blanks) unless an odds file is given. An odds file (local/,
# never committed) can hold the game's own weights and vowel rule.

GOALS = {"longest": "longest word", "every": "uses every letter",
         "budget": "highest budget word", "filter": "attribute target"}
CHANCE_GOALS = {"every", "filter"}
# Scrabble tile counts a-z, without the two blanks: 98 tiles.
TILE_COUNTS = [9, 2, 2, 4, 12, 2, 3, 2, 9, 1, 1, 4, 2, 6, 8, 2, 1, 6, 4, 6, 4, 2, 2, 1, 2, 1]
ESTIMATED = "Estimated odds (Scrabble tile counts)"
GAME_ODDS = "Game odds"
RULE_KEYS = ("empty_share", "target", "base", "slope", "min", "max")
DEFAULT_TRIALS = 200
SETS_SHOWN = 10
MAX_REROLLS = 8
MASK = 0xFFFFFFFF
# Rerolls 2 to N draw from a second stream, seeded with seed ^ LATER_SEED, so
# every trial's first reroll is the same whatever --rerolls is.
LATER_SEED = 0x9E3779B9


def mulberry32(seed):
    """The mulberry32 PRNG: returns a function giving the next uint32.
    web/engine.js has the same generator, so a seed gives the same draws."""
    state = [seed & MASK]

    def nxt():
        a = state[0] = (state[0] + 0x6D2B79F5) & MASK
        t = ((a ^ (a >> 15)) * (a | 1)) & MASK
        t = ((t + (((t ^ (t >> 7)) * (t | 61)) & MASK)) & MASK) ^ t
        return (t ^ (t >> 14)) & MASK
    return nxt


def parse_odds(data):
    """An odds file's JSON (a dict) -> {weights: 26 ints, vowels: 26 bools,
    rule: {RULE_KEYS...} or None, cost: [(label, ore steps)] or None}.
    Raises ValueError when malformed."""
    if not isinstance(data, dict):
        raise ValueError("expected a JSON object")
    given = data.get("weights") or {}
    weights = []
    for i in range(26):
        w = given.get(chr(A + i), TILE_COUNTS[i])
        if not isinstance(w, int) or isinstance(w, bool) or w < 0:
            raise ValueError(f"weight for {chr(A + i)} must be a whole number")
        weights.append(w)
    rule = data.get("vowel_rule")
    vowels = set(letters_only((rule or {}).get("vowels", "aeiou")))
    if rule is not None:
        out = {}
        for k in RULE_KEYS:
            v = rule.get(k)
            if not isinstance(v, (int, float)) or isinstance(v, bool):
                raise ValueError(f"vowel_rule.{k} must be a number")
            out[k] = float(v)
        rule = out
        for pool in (True, False):
            if not any(weights[i] for i in range(26) if (chr(A + i) in vowels) == pool):
                raise ValueError("the vowel rule needs vowels and consonants with weight")
    if not sum(weights):
        raise ValueError("weights are all 0")
    # cost: {name: [ore for reroll 1, 2, ...]}, one list per schedule, or
    # {name: {"label": "shown name", "ore": [...]}} to show a label instead.
    cost = data.get("cost")
    if cost is not None:
        if not isinstance(cost, dict) or not cost:
            raise ValueError("cost must map names to lists of ore amounts")
        out = []
        for name, steps in cost.items():
            label = name
            if isinstance(steps, dict):
                label = steps.get("label", name)
                if not isinstance(label, str) or not label.strip():
                    raise ValueError(f"cost.{name}.label must be text")
                steps = steps.get("ore")
            if (not isinstance(steps, list) or len(steps) < MAX_REROLLS
                    or any(not isinstance(x, int) or isinstance(x, bool) or x < 0
                           for x in steps)):
                raise ValueError(f"cost.{name} must list {MAX_REROLLS} or more whole ore amounts")
            out.append((label, steps))
        cost = out
    return {"weights": weights, "vowels": [chr(A + i) in vowels for i in range(26)],
            "rule": rule, "cost": cost}


def read_odds(path):
    """Read an odds file. Returns (odds, file data)."""
    try:
        data = json.loads(Path(path).read_text(encoding="utf-8"))
        return parse_odds(data), data
    except (OSError, ValueError) as e:
        sys.exit(f"Couldn't read the odds file {path}: {e}")


def odds_stale(data, game_dir):
    """True when the odds file names a game code hash and the installed game's
    code no longer matches it (the game has updated since)."""
    want = data.get("sha256")
    if not want or not game_dir:
        return False
    import hashlib
    try:
        dll = babble.find_assets(game_dir).parent / "Managed" / data.get("source", "Assembly-CSharp.dll")
        return hashlib.sha256(dll.read_bytes()).hexdigest() != want.lower()
    except OSError:
        return False


def make_drawer(odds):
    """draw(rng, held_vowels, held_tiles) -> letter index 0-25.
    Without odds: one pick weighted by tile count. With a vowel rule: the
    chance of a vowel comes from the vowel share of the tiles held (kept and
    already drawn), clamped; then a weighted pick within vowels or consonants."""
    weights = odds["weights"] if odds else TILE_COUNTS

    def table(idx):
        cum, tot = [], 0
        for i in idx:
            tot += weights[i]
            cum.append((tot, i))
        return cum, tot

    def pick(rng, cum, tot):
        x = (rng() * tot) >> 32
        for c, i in cum:
            if x < c:
                return i

    every, total = table(range(26))
    rule = odds and odds["rule"]
    if not rule:
        return lambda rng, hv, hn: pick(rng, every, total)
    vow = table([i for i in range(26) if odds["vowels"][i]])
    con = table([i for i in range(26) if not odds["vowels"][i]])

    def draw(rng, hv, hn):
        r = hv / hn if hn else rule["empty_share"]
        p = min(max(rule["base"] + rule["slope"] * (rule["target"] - r), rule["min"]), rule["max"])
        return pick(rng, *(vow if rng() / 4294967296 < p else con))
    return draw


class Node:
    __slots__ = ("kids", "end", "budget", "match", "depth", "sub_depth", "sub_budget", "sub_match")

    def __init__(self, depth):
        self.kids = {}
        self.end = False
        self.budget = 0.0
        self.match = False
        self.depth = depth
        self.sub_depth = 0
        self.sub_budget = 0.0
        self.sub_match = False


RARE_FIRST = "jqxzwkvfybhgmpudclotnraise"  # letters by how few ENABLE words have them


def build_trie(words, min_len, budget_of, match):
    """(root, order): words keyed by their letters, rarest first (order), so a
    pool without q skips every q word at once. Each node keeps the best value
    in its subtree so the searches can prune."""
    order = [ord(ch) - A for ch in RARE_FIRST]
    by_rank = {A + c: A + i for i, c in enumerate(order)}
    root = Node(0)
    for w in words:
        if not w.isalpha() or len(w) < min_len:
            continue
        node = root
        for ch in sorted(w.translate(by_rank)):
            c = order[ord(ch) - A]
            nxt = node.kids.get(c)
            if nxt is None:
                nxt = node.kids[c] = Node(node.depth + 1)
            node = nxt
        node.end = True
        node.budget = max(node.budget, budget_of(w))
        node.match = node.match or (match is not None and match(w))

    def fill(node):
        node.sub_depth = node.depth if node.end else 0
        node.sub_budget = node.budget
        node.sub_match = node.match
        for k in node.kids.values():
            fill(k)
            node.sub_depth = max(node.sub_depth, k.sub_depth)
            node.sub_budget = max(node.sub_budget, k.sub_budget)
            node.sub_match = node.sub_match or k.sub_match
    sys.setrecursionlimit(max(sys.getrecursionlimit(), 2000))
    fill(root)
    return root, order


def make_scorer(root, order, goal, min_len, max_words):
    """score(cnt, n) -> the goal's value for a rack (cnt: 26 counts, n tiles)."""
    def longest(node, cnt, best):
        if node.end and node.depth > best:
            best = node.depth
        for c, k in node.kids.items():
            if cnt[c] and k.sub_depth > best:
                cnt[c] -= 1
                best = longest(k, cnt, best)
                cnt[c] += 1
        return best

    def budget(node, cnt, best):
        if node.end and node.budget > best:
            best = node.budget
        for c, k in node.kids.items():
            if cnt[c] and k.sub_budget > best:
                cnt[c] -= 1
                best = budget(k, cnt, best)
                cnt[c] += 1
        return best

    def matches(node, cnt):
        if node.match:
            return True
        for c, k in node.kids.items():
            if cnt[c] and k.sub_match:
                cnt[c] -= 1
                hit = matches(k, cnt)
                cnt[c] += 1
                if hit:
                    return True
        return False

    def split(cnt, n, left):
        """Can n tiles be used up by at most `left` words? Some word must use
        the rarest tile, and in the tree such a word starts with it."""
        for c in order:
            if cnt[c]:
                break
        if left == 1:
            return whole(cnt)
        k = root.kids.get(c)
        if k is None:
            return False
        cnt[c] -= 1
        hit = walk(k, cnt, n - 1, left)
        cnt[c] += 1
        return hit

    def whole(cnt):
        """Do all the tiles make one word?"""
        node = root
        for c in order:
            for _ in range(cnt[c]):
                node = node.kids.get(c)
                if node is None:
                    return False
        return node.end

    def walk(node, cnt, n, left):
        if node.end and (n == 0 or (n >= min_len and split(cnt, n, left - 1))):
            return True
        if n == 0:
            return False
        for c, k in node.kids.items():
            if cnt[c]:
                cnt[c] -= 1
                hit = walk(k, cnt, n - 1, left)
                cnt[c] += 1
                if hit:
                    return True
        return False

    if goal == "longest":
        return lambda cnt, n: longest(root, cnt, 0)
    if goal == "budget":
        return lambda cnt, n: budget(root, cnt, 0.0)
    if goal == "filter":
        return lambda cnt, n: 1 if matches(root, cnt) else 0
    return lambda cnt, n: 1 if max_words > 0 and n >= min_len and split(cnt, n, max_words) else 0


def fmt_fixed(x, places):
    """x rounded half up to `places` decimals, the same in web/engine.js."""
    scale = 10 ** places
    n = math.floor(abs(x) * scale + 0.5)
    sign = "-" if x < 0 and n else ""
    whole, frac = divmod(n, scale)
    return f"{sign}{whole}.{frac:0{places}d}"


def reroll_plan(rack, pins, goal, trials, seed, scorer, drawer, vowels, tick=None, tosses="",
                rerolls=1):
    """Find the keep set with the best expected goal value.

    rack: the rack's letters; pins: letters always kept and tosses: letters
    always rerolled (disjoint sub-multisets).
    Every keep set is scored with the same seed (common random numbers), so
    differences between sets come from the keep choice, not the luck of the draw.
    The first reroll of every trial comes from its own stream, so its figures
    are the same whatever `rerolls` is.
    Search: from keeping everything, drop the one letter that helps most, down
    to the pins (greedy, not every subset); then take single-letter swaps that
    still help.

    rerolls: up to this many rerolls, keeping the same tiles each time. Chance
    goals count the trials with a hit within r rerolls. Longest and budget
    stop at the first rack worth more than rerolling on would be expected to
    give (the racks are independent given the kept tiles, so that expected
    value comes from all the racks drawn for the set).

    Returns (sets, best key, now total, tiles): sets maps a keep key (sorted
    letters) to [total over trials for `rerolls`, order evaluated, totals for
    1..rerolls]; tiles is
    (letter, keep, pinned, tossed, score) per rack tile."""
    n = len(rack)
    full = Counter(rack)
    pinned = Counter(pins)
    tossed = Counter(tosses)
    avail = full - tossed  # the most of each letter a keep set may hold
    memo = {}
    sets = {}

    def value(cnt):
        key = "".join(chr(A + i) * cnt[i] for i in range(26) if cnt[i])
        v = memo.get(key)
        if v is None:
            v = memo[key] = scorer(cnt, n)
        return v

    def evaluate(keep):
        key = "".join(sorted(keep.elements()))
        if key in sets:
            return sets[key][0]
        first_rng = mulberry32(seed)               # every trial's first reroll
        later_rng = mulberry32(seed ^ LATER_SEED)  # rerolls 2 to N
        base = [0] * 26
        for ch, m in keep.items():
            base[ord(ch) - A] = m
        kv = sum(m for ch, m in keep.items() if vowels[ord(ch) - A])
        kn = sum(keep.values())
        chance = goal in CHANCE_GOALS
        hits = [0] * rerolls  # chance goals: trials with a hit within r + 1
        samples = []          # longest and budget: every rack's value
        firsts = []           # and the first reroll's racks alone
        for _ in range(trials):
            first = None
            for r in range(rerolls):
                rng = later_rng if r else first_rng
                cnt = base[:]
                hv, hn = kv, kn
                for _ in range(n - kn):
                    c = drawer(rng, hv, hn)
                    cnt[c] += 1
                    hn += 1
                    if vowels[c]:
                        hv += 1
                if not chance:
                    samples.append(value(cnt))
                    if r == 0:
                        firsts.append(samples[-1])
                elif first is None and value(cnt):
                    first = r
            if first is not None:
                for r in range(first, rerolls):
                    hits[r] += 1
        if chance:
            totals = hits
        else:
            # Expected value with r rerolls left: E[max(rack, value with r - 1 left)].
            # One reroll averages the first reroll's racks only, so it holds
            # whatever `rerolls` is; later ones average every rack drawn.
            totals = []
            prev = None
            for r in range(rerolls):
                acc = 0.0 if goal == "budget" else 0
                for v in (firsts if prev is None else samples):
                    acc += v if prev is None else max(v, prev)
                total = acc / rerolls if prev is not None else acc
                totals.append(total)
                prev = total / trials
        sets[key] = [totals[-1], len(sets), totals]
        if tick:
            tick(len(sets))
        return totals[-1]

    def better(a, b):
        """Is keep key a better than b: higher total, then more kept, then found first."""
        ta, tb = sets[a], sets[b]
        return (ta[0], len(a), -ta[1]) > (tb[0], len(b), -tb[1])

    evaluate(full)  # keeping everything: the rack's value now
    cur = Counter(avail)
    evaluate(cur)
    best = "".join(sorted(cur.elements()))
    while any(cur[ch] > pinned[ch] for ch in cur):
        step = None
        for ch in sorted(cur):
            if cur[ch] > pinned[ch]:
                k = cur - Counter(ch)
                t = evaluate(k)
                if step is None or t > step[0]:
                    step = (t, k)
        cur = step[1]
        key = "".join(sorted(cur.elements()))
        if better(key, best):
            best = key
    # Single-letter swaps from the best set while one strictly helps.
    for _ in range(n):
        cur = Counter(best)
        moves = []
        for ch in sorted(full):
            if cur[ch] > pinned[ch]:
                moves.append(cur - Counter(ch))
            if cur[ch] < avail[ch]:
                moves.append(cur + Counter(ch))
        top = best
        for k in moves:
            evaluate(k)
            key = "".join(sorted(k.elements()))
            if sets[key][0] > sets[top][0]:
                top = key
        if top == best:
            break
        best = top

    # Per tile, in rack order: (letter, keep, pinned, tossed, score). The score
    # is what keeping that tile adds to the goal's total, given the rest of the
    # best set. Pins take a letter's first tiles, tosses the next ones.
    keep = Counter(best)
    tiles = []
    used, pin_used, toss_used = Counter(), Counter(), Counter()
    for ch in rack:
        is_pin = pin_used[ch] < pinned[ch]
        is_toss = not is_pin and toss_used[ch] < tossed[ch]
        if is_pin:
            pin_used[ch] += 1
        if is_toss:
            toss_used[ch] += 1
        kept = not is_toss and used[ch] < keep[ch]
        if kept:
            used[ch] += 1
            diff = sets[best][0] - evaluate(keep - Counter(ch))
        else:
            diff = evaluate(keep + Counter(ch)) - sets[best][0]
        tiles.append((ch, kept, is_pin, is_toss, diff))
    return sets, best, sets["".join(sorted(rack))][0], tiles


def reroll_mode(args, words, game, odds, odds_label):
    rack = letters_only(args.reroll)
    if not rack:
        sys.exit("--reroll: give the letter pool, e.g. --reroll aeiqrtx")
    if args.trials < 1:
        sys.exit("--trials must be 1 or more.")
    if not 1 <= args.rerolls <= MAX_REROLLS:
        sys.exit(f"--rerolls: use 1 to {MAX_REROLLS}.")
    pins = letters_only(args.keep)
    if Counter(pins) - Counter(rack):
        sys.exit(f"--keep: {pins} isn't part of the letter pool {rack}.")
    tosses = letters_only(args.toss)
    if Counter(tosses) - Counter(rack):
        sys.exit(f"--toss: {tosses} isn't part of the letter pool {rack}.")
    over = Counter(pins) + Counter(tosses) - Counter(rack)
    if over:
        ch = min(over)
        sys.exit(f"--keep and --toss: the letter pool {rack} has {rack.count(ch)} {ch}, "
                 f"not {pins.count(ch) + tosses.count(ch)}.")
    goal = args.goal
    if goal in ("budget", "filter") and not game:
        sys.exit(f"--goal {goal} needs the game's data (--game).")
    if (goal == "filter" and args.match is None and args.type_ok is None and args.filt is None
            and not args.prefix):
        sys.exit("--goal filter needs --has, --where, --type, --filter or --prefix.")

    def budget_of(w):
        return float(game[w]["budget"]) if w in game else 0.0
    # --type has already narrowed the word list, so with no --has, --where,
    # --filter or --prefix every word left matches.
    match = None
    if goal == "filter" or (goal != "every" and (args.match or args.filt or args.prefix)):
        has_where, filt, prefix = args.match, args.filt, args.prefix
        match = lambda w: ((not prefix or w.startswith(prefix))
                           and (has_where is None or has_where(w))
                           and (filt is None or filt(w, [w], "")))
    if match and goal in ("longest", "budget"):
        # The best length or budget among the words that match.
        words = [w for w in words if match(w)]
        match = None
    root, order = build_trie(words, args.min, budget_of, match)
    scorer = make_scorer(root, order, goal, args.min, args.max_words)
    drawer = make_drawer(odds)
    vowels = odds["vowels"] if odds and odds["rule"] else [False] * 26
    sets, best, now, tiles = reroll_plan(rack, pins, goal, args.trials, args.seed,
                                         scorer, drawer, vowels, tosses=tosses,
                                         rerolls=args.rerolls)
    cost = odds["cost"] if odds else None
    print(format_reroll(rack, pins, goal, args, odds_label, sets, best, now, tiles, tosses,
                        cost))


def reroll_text(goal, total, trials, signed=False):
    """A total over trials as the goal's figure: chance goals in percent (1 place)."""
    if goal in CHANCE_GOALS:
        s = fmt_fixed(total * 100 / trials, 1)
    else:
        s = fmt_fixed(total / trials, 2)
    if signed and not s.startswith("-") and s.strip("0.") != "":
        s = "+" + s
    return s


def format_reroll(rack, pins, goal, args, odds_label, sets, best, now, tiles, tosses="",
                  cost=None):
    T = args.trials
    N = args.rerolls
    out = []
    pin_note = f", always keeping {', '.join(pins)}" if pins else ""
    pin_note += f", always rerolling {', '.join(tosses)}" if tosses else ""
    out.append(f"Letter pool: {rack} ({len(rack)} tiles{pin_note}).")
    if goal == "every":
        rule = f"at most {args.max_words} words of at least {args.min} letters"
    else:
        rule = f"words of at least {args.min} letters"
    out.append(f"Goal: {GOALS[goal]} ({rule}).")
    up_to = f", up to {N} rerolls" if N > 1 else ""
    out.append(f"{odds_label}. {T} trials per keep set{up_to}, seed {args.seed}.")
    out.append("\n--- letters ---")
    for ch, kept, pinned, tossed, diff in tiles:
        choice = "keep" if kept else "reroll"
        note = "  pinned" if pinned else "  tossed" if tossed else ""
        out.append(f"{ch}  {choice:<6}  {reroll_text(goal, diff, T, True):>7}{note}")
    keep = Counter(best)
    rerolled = "".join(sorted((Counter(rack) - keep).elements()))
    kept = "".join(sorted(keep.elements()))
    out.append("")
    out.append(f"Keep {', '.join(kept) or 'nothing'}; reroll {', '.join(rerolled) or 'nothing'}.")
    unit = {"longest": " letters", "budget": "", "every": "%", "filter": "%"}[goal]
    lead = {"longest": "Expected longest word", "budget": "Expected highest budget",
            "every": "Chance of using every letter", "filter": "Chance of a matching word"}[goal]
    after = "after this reroll" if N == 1 else f"within {N} rerolls"
    out.append(f"{lead}: {reroll_text(goal, sets[best][0], T)}{unit} {after}, "
               f"{reroll_text(goal, now, T)}{unit} now.")
    if N > 1:
        each = "%" if unit == "%" else ""
        steps = " / ".join(reroll_text(goal, t, T) + each for t in sets[best][2])
        out.append(f"After 1 to {N} rerolls: {steps}{'' if each else unit}.")
        if goal not in CHANCE_GOALS:
            out.append("Rerolling stops once the letter pool beats what more rerolls are expected to give.")
        out.append("These figures are a floor: they keep the same tiles every time, and "
                   "choosing again after each reroll can only do better.")
        if cost:
            out.append("Ore cost of " + str(N) + " rerolls: "
                       + ", ".join(f"{sum(steps[:N])} ({name})" for name, steps in cost) + ".")
    # Sets tried only to score a pinned or tossed tile (and keeping
    # everything, when a tile is tossed) are left out of the list.
    avail = Counter(rack) - Counter(tosses)
    ranked = sorted((k for k in sets
                     if not Counter(pins) - Counter(k) and not Counter(k) - avail),
                    key=lambda k: (-sets[k][0], -len(k), sets[k][1]))
    shown = ranked[:SETS_SHOWN]
    out.append(f"\n--- keep sets tried ({len(shown)} best of {len(ranked)}) ---")
    width = max(len(rack), 6)
    if N == 1:
        out.append(f"{'keep':<{width}}  {'reroll':<{width}}  expected")
    else:
        heads = "".join(f"  {str(r) + (' rerolls' if r > 1 else ' reroll'):>9}"
                        for r in range(1, N + 1))
        out.append(f"{'keep':<{width}}  {'reroll':<{width}}{heads}")
    for k in shown:
        r = "".join(sorted((Counter(rack) - Counter(k)).elements()))
        if N == 1:
            figs = f"  {reroll_text(goal, sets[k][0], T):>8}"
        else:
            figs = "".join(f"  {reroll_text(goal, t, T):>9}" for t in sets[k][2])
        out.append(f"{k or '-':<{width}}  {r or '-':<{width}}{figs}")
    return "\n".join(out)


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
                   help="word list file, one word per line (default: enable-words.txt)")
    p.add_argument("--game", default="",
                   help="read the word list from your Towers of Babble install "
                        "folder (default: the ANAGRAMMAR_GAME environment variable)")
    p.add_argument("--attrs", action="store_true",
                   help="with game data: show each word's type, budget, "
                        "Scrabble score and effect")
    p.add_argument("--has", action="append", default=[], metavar="NAME",
                   help="with game data: keep words that have this attribute, "
                        'e.g. --has "burn aura" (multi: a combo needs one such word)')
    p.add_argument("--where", action="append", default=[], metavar="EXPR",
                   help='with game data: keep words that match, e.g. --where "armor>5" '
                        "or --where type=tower (ops > >= < <= = !=)")
    p.add_argument("--filter", default="", metavar="EXPR",
                   help='an SQL-style filter, e.g. --filter "type = tower AND budget > 40"; '
                        "see README, Advanced filter. Multi: a combo needs one matching "
                        "word; ALL(...) needs every word, COMBO(...) tests the combo")
    p.add_argument("--prefix", default="", metavar="TEXT",
                   help="single, --lookup and --reroll: keep words that start with TEXT; "
                        'separate several with commas ("pre, un") to keep words that '
                        "start with any of them")
    p.add_argument("--contains", default="", metavar="LETTERS",
                   help="multi: keep combos with these letters, per --contains-mode")
    p.add_argument("--contains-mode", default="word", metavar="MODE",
                   help="multi: word (default: one word has all the letters, any order), "
                        "run (one word has them together, in order) or combo "
                        "(the combo uses them: none left over)")
    p.add_argument("--type", dest="types", metavar="LIST", default="",
                   help="with game data: show only these types, e.g. --type tower,mod "
                        "(tower, harvester, mod; default all). Multi: every word "
                        "in a combo must be one of them")
    p.add_argument("--group-by", dest="group", default="",
                   help="single: length (default), type, first, none; "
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
    p.add_argument("--reroll", default=None, metavar="POOL",
                   help="keep or reroll: which tiles in the letter pool to keep before a reroll; "
                        "no LETTERS needed")
    p.add_argument("--keep", default="",
                   help="reroll: letters always kept (pinned)")
    p.add_argument("--toss", default="",
                   help="reroll: letters always rerolled")
    p.add_argument("--goal", default="longest", choices=list(GOALS),
                   help="reroll: longest (default), every (uses every letter, "
                        "with --max-words and --min), budget (best word's budget) "
                        "or filter (a word matching --has/--where/--type/--filter/--prefix); "
                        "longest and budget count only words matching those too; "
                        "budget and filter need game data")
    p.add_argument("--rerolls", type=int, default=1,
                   help=f"reroll: plan for up to N rerolls, keeping the same tiles "
                        f"(1 to {MAX_REROLLS}, default 1)")
    p.add_argument("--trials", type=int, default=DEFAULT_TRIALS,
                   help=f"reroll: simulated rerolls per keep set (default {DEFAULT_TRIALS})")
    p.add_argument("--seed", type=int, default=1, help="reroll: random seed (default 1)")
    p.add_argument("--odds", default="",
                   help="reroll: letter odds file (default local/odds.json when "
                        "present, or the ANAGRAMMAR_ODDS environment variable; "
                        "none means Scrabble tile counts)")
    args = p.parse_args()
    if args.multi and args.top < 1:
        sys.exit("--top must be 1 or more.")
    if args.reroll is not None:
        if args.letters is not None:
            sys.exit("Give LETTERS or --reroll POOL, not both.")
        if args.lookup is not None:
            sys.exit("--reroll can't be used with --lookup.")
        if args.multi:
            sys.exit("--reroll can't be used with --multi.")
    elif args.lookup is not None:
        if args.letters is not None:
            sys.exit("Give LETTERS or --lookup PATTERN, not both.")
        if args.multi:
            sys.exit("--lookup can't be used with --multi.")
    elif args.letters is None:
        p.error("give LETTERS, --lookup PATTERN or --reroll POOL")
    args.prefix = prefix_list(args.prefix)
    if args.prefix and args.multi:
        sys.exit("--prefix can't be used with --multi; use --starts.")
    if letters_only(args.contains) and not args.multi:
        sys.exit("--contains only works with --multi.")
    if args.contains_mode not in ("word", "run", "combo"):
        sys.exit("--contains-mode: use word, run or combo.")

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
        words = load_words(args.words or str(Path(__file__).with_name("enable-words.txt")))

    attr_names = {n for info in game.values() for n in info["attrs"]}
    args.order = [(canonical(f, attr_names), desc) for f, desc in args.order]
    for field, _ in args.order:
        if field not in orders and field not in attr_names:
            sys.exit(f"--order-by must use: {', '.join(orders)}"
                     + (", or an attribute name" if game else ""))
    if (args.has or args.where) and not game:
        sys.exit("--has and --where need the game's data (--game).")
    args.match = make_filter(game, args.has, args.where)
    args.filt = compile_filter(args.filter, game, attr_names, args.multi)
    needs_game = GAME_FIELDS & ({args.group} | {f for f, _ in args.order})
    if needs_game and not game:
        sys.exit(f"--group-by/--order-by {sorted(needs_game)[0]} needs the game's data (--game).")
    if args.attrs and not game:
        sys.exit("--attrs needs the game's data (--game).")
    if args.types and not game:
        sys.exit("--type needs the game's data (--game).")
    types = parse_types(args.types)
    args.type_ok = (lambda w: game[w]["type"] in types) if types else None
    if args.type_ok:
        words = {w for w in words if args.type_ok(w)}
    if args.multi and args.out and (arranged or args.attrs):
        sys.exit("--out saves every combo in rank order; it can't be used with "
                 "--group-by, --order-by or --attrs.")

    if args.lookup is not None:
        lookup_mode(args, words, game)
        return
    if args.reroll is not None:
        odds_path = args.odds or os.environ.get("ANAGRAMMAR_ODDS", "")
        if not odds_path:
            local = Path(__file__).with_name("local") / "odds.json"
            odds_path = str(local) if local.is_file() else "none"
        odds, label = None, ESTIMATED
        if odds_path != "none":
            odds, data = read_odds(odds_path)
            label = GAME_ODDS
            if odds_stale(data, game_dir):
                print("Game odds: the game has updated since the odds file was made, "
                      "so its odds may be out of date.", file=sys.stderr)
        reroll_mode(args, words, game, odds, label)
        return
    if ignored:
        print(req_warning(ignored, pool), file=sys.stderr)
    if args.multi:
        multi_mode(args, letters, pool, words, game)
    else:
        single_mode(args, letters, pool, must, words, game)


if __name__ == "__main__":
    main()
