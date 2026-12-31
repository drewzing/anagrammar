// What the Game Mechanics tab and the hover notes say. Both read topics, so a
// change here, or in the game's own text, shows in both.

// Names are compared in lowercase with hyphens as spaces: Multi-Harvest is multi harvest.
const plain = (name) => name.toLowerCase().replaceAll("-", " ");

const topics = new Map(); // plain name -> { name, text, note }
export const topic = (name) => topics.get(plain(name || ""));

// When the texts in this file were last checked against the game.
export const AS_OF = "24 December 2026";

// Each stat in anagrammar's own words, for a page without game files. With them,
// the game's own text is used instead. Names match the game's.
const WRITTEN = [
  ["Armor", "Blocks armor / (armor + 6.67) of damage taken: 10 armor blocks 60%. Every hit deals at least 0.2."],
  ["Armor Aura", "Nearby buildings gain X% armor. More points: stronger and wider."],
  ["Attack Speed", "Attacks per second = (attack speed / 2) ^ 0.78, up to 10 (at about 38)."],
  ["Attack Speed Aura", "Nearby buildings attack X% faster. More points: stronger and wider."],
  ["Burn Aura", "Burns nearby enemies for X damage per second. More points: stronger and wider."],
  ["Chain", "Shots bounce to X more targets, weaker each time. Bounces apply other specials, but not Multishot, Chain or Pierce."],
  ["Crit", "Chance to deal extra damage. More points raise the chance (up to 50%) and the damage."],
  ["Curse", "Cursed enemies take X% more damage from everything. Refreshes, doesn't stack."],
  ["Damage Aura", "Nearby buildings deal X% more damage. More points: stronger and wider."],
  ["Harvest Amount", "Resources taken per harvest."],
  ["Harvest Aura", "Nearby buildings harvest X% more, and faster. More points: stronger and wider."],
  ["Harvest Interval", "Time per harvest. Faster also shortens the cooldown after it."],
  ["Heal Aura", "Heals nearby buildings X health per second. More points: stronger and wider."],
  ["Knockback", "Hits push enemies back, further with more points. Minibosses and bosses are immune."],
  ["Meta-Words", "Letters of buildings in a line, across or down, that spell a word. Each building in it gains half that word's normal bonus."],
  ["Multi Harvest", "Each harvest can also take from up to X more nodes in range, if they are free and the right type."],
  ["Multishot", "X extra shots every time it fires. They carry the tower's other specials too, such as Splash."],
  ["Pierce", "Shots pass through X more targets in a line. Those hits apply other specials, but not Multishot, Chain or Pierce."],
  ["Poison", "Hits deal X damage per tick for 3 seconds. Overlaps."],
  ["Semantic Bonuses", "A mod that suits a building's meaning adds up to 50% damage or harvesting. Each mod can do this once a round, with whichever word gets it first."],
  ["Shred", "Hits cut enemy armor by X for 4 seconds. Overlaps. Each point also adds 2% damage to minibosses and bosses."],
  ["Slow", "Hits slow enemies for 2 seconds, up to 80% at 300 points. Refreshes, doesn't stack."],
  ["Slow Aura", "Slows nearby enemies X%, up to 66%. Doesn't stack with Slow: the stronger applies."],
  ["Splash", "Shots explode for part of the hit's damage and apply other specials, but not Multishot, Chain or Pierce. More points: stronger and wider."],
  ["Stun", "Chance to stun for 0.6 seconds, up to 100% at 100 points. Elites, minibosses and bosses resist more each time."],
].map(([name, text]) => ({ name, text }));
// What the game's text leaves out.
const NOTES = { splash: "Each enemy splashed gets its own crit roll." };

// Stats the game shows but doesn't explain.
const BASICS = [
  [["dmg", "damage"], "Damage", "How much each shot deals."],
  [["hp", "toughness"], "Health", "Damage a building can take. Shown as hp or toughness."],
  [["range"], "Range", "How far a building reaches."],
  [["every"], "Every", "Seconds between attacks, or between harvests."],
];
// Other names a stat goes by in the results.
const SAME = { harvest: "harvest amount", "harvest speed": "harvest interval" };

const ESTIMATED = "New tiles are drawn by Scrabble tile counts, without blanks. The game's own draw differs a little, so these are estimates.";
const VOWELS = " The fewer vowels you hold, the likelier a vowel.";

// stats: the game's own explanations, [{ name, text }], or [] to use the written ones.
// odds: the parsed odds file, or null.
// Returns the topics the tab lists under Stats, by name.
export function setTopics(stats, odds) {
  topics.clear();
  const list = [];
  for (const [keys, name, text] of BASICS) {
    const t = { name, text };
    for (const k of keys) topics.set(k, t);
    list.push(t);
  }
  for (const { name, text } of stats.length ? stats : WRITTEN) {
    const t = { name, text, note: NOTES[plain(name)] };
    topics.set(plain(name), t);
    list.push(t);
  }
  for (const [from, to] of Object.entries(SAME)) {
    if (topics.has(to) && !topics.has(from)) topics.set(from, topics.get(to));
  }
  topics.set("budget", {
    name: "Budget",
    text: "How much punch a word packs, and the best single measure of one: the points it spends on stats, each at its own price. A higher Scrabble score usually means more.",
  });
  topics.set("reroll odds", {
    name: "Reroll odds",
    text: odds ? `New tiles are drawn with the game's letter odds, from local/odds.json.${odds.rule && odds.rule.slope > 0 ? VOWELS : ""}` : ESTIMATED,
  });
  return list.sort((a, b) => (a.name < b.name ? -1 : 1));
}
