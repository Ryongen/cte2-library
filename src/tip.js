// What it takes to get from a group and an id to a tooltip, shared by the
// library page and the embeddable widget.
//
// Nothing here touches the page, the address bar or storage, and once a group
// is loaded everything is synchronous: ui.js holds the language in module
// state, so a caller can set it and build in one go.

import { loadGroup } from "./data.js";
import { MIN_LEVEL } from "./scaling.js";
import { buildTooltip } from "./tooltips.js";
import { indexAffixGear } from "./gear.js";

export const GROUP_KEYS = [
  "currency", "affix", "gem", "rune", "unique_gear", "runeword", "aura",
  "supp_gem", "effect", "spell", "prof",
];

// BestiaryGroup.hasRarityPicker is set on the two gem groups alone, but an
// affix rolls its percent in the very same window: AffixData.getMinMax is the
// gear rarity's `stat_percents`, which is what SkillGemBlueprint rolls a gem's
// perc in. So the picker rides on affixes here too - "Any" is the affix's whole
// span, the way the group has always read, and picking a rarity narrows it to
// what that tier can actually roll.
export const RARITY_GROUPS = new Set(["affix", "aura", "supp_gem"]);

export function clampLevel(lvl, scaling) {
  const max = scaling?.maxLevel || 100;
  if (!Number.isFinite(lvl)) return MIN_LEVEL;
  return Math.min(Math.max(lvl, MIN_LEVEL), max);
}

// A rarity id off the url means something only if this version's picker offers
// it: the ids are the pack's own, and one it does not ship would sit in the
// select as a pick that matches nothing and narrows nothing. "Any" is the
// honest fallback, and it is the default anyway.
export function pickableRarity(rid, balance) {
  if (!rid) return null;
  const picks = balance?.pickableRarities || [];
  return picks.includes(rid) ? rid : null;
}

/** The url's settings; null for anything it leaves out. */
export function readParams(params) {
  const int = (key) => {
    const n = parseInt(params.get(key), 10);
    return Number.isFinite(n) ? n : null;
  };
  return {
    v: params.get("v"),
    lvl: int("lvl"),
    slvl: int("slvl"),
    r: params.get("r") || null,
    lang: params.get("lang") || null,
  };
}

/**
 * The wanted version, otherwise the newest - the list's first. `remembered` is
 * asked for a second choice only when the wanted one is not there.
 */
export function pickVersion(versions, wanted, remembered = () => null) {
  const find = (pack) => versions.find((v) => v.pack === pack);
  return find(wanted) || find(remembered()) || versions[0];
}

const indexed = new WeakSet();

const byId = (rows) => new Map((rows || []).map((r) => [r.id, r]));

/** One group's rows, plus the lookups its tooltips need. */
export async function loadTipGroup(version, key) {
  const group = await loadGroup(version, key);
  const rows = group.rows || [];
  const data = { rows, effects: null, spells: null, uniques: null };
  // the affix -> base item mapping is a join across two files, so it is done
  // once here rather than per row on every keystroke
  if (key === "affix" && !indexed.has(group)) {
    indexAffixGear(rows, version.balance.gearTypes);
    indexed.add(group);
  }
  if (key === "spell") {
    // a skill shows the buff it puts up, and the effect rows are where those
    // stats live - one extra fetch for the one group that needs it, rather than
    // a copy of every effect baked into every skill that grants it
    data.effects = byId((await loadGroup(version, "effect")).rows);
    // a skill also draws the skills it triggers, and those are rows of this
    // same group - so this is an index of what is already loaded, not a fetch
    data.spells = byId(rows);
  }
  // a unique in a set names its siblings, and they are rows of this same
  // group - an index of what is already loaded, not a fetch
  if (key === "unique_gear") data.uniques = byId(rows);
  return data;
}

/** The lines of one row's tooltip. `data` is what loadTipGroup returned. */
export function tipLines(row, data, { group, version, scaling, lvl, rarity, skillLvl }) {
  const { lang, translated, balance } = version;
  return buildTooltip(group, row, {
    lvl,
    lang,
    translated,
    balance,
    scaling,
    rarity: rarity && RARITY_GROUPS.has(group)
      ? balance.rarities?.[rarity] || null : null,
    skillLvl,
    effects: data.effects,
    spells: data.spells,
    uniques: data.uniques,
  });
}

export function tipHtml(lines, tag = "div") {
  return lines.map((l) => (
    l.kind === "blank" ? `<${tag} class="sp"></${tag}>`
      : `<${tag} class="tl ${l.kind}">${l.html}</${tag}>`
  )).join("");
}
