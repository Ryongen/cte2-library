// The wiki screen, as a web page.
//
// Mirrors NewWikiScreen's widget set: a group rail, a level box, a rarity
// picker on the groups that have one, per-group filters, a search box with a
// "search tooltips" toggle, and the entry list. Selecting an entry shows its
// tooltip, built at the level currently in the box.

import { loadVersions, loadVersion, iconUrl } from "./data.js";
import { Scaling, SkillLevel, MIN_LEVEL } from "./scaling.js";
import {
  tooltipText, normalizeSearch, skillTagName, gearSlotName, affixTypeName,
} from "./tooltips.js";
import { titleCase } from "./stats.js";
import { gearTypeName } from "./gear.js";
import { t, setUiLocale, applyUi } from "./ui.js";
import { countUsage, countVisit } from "./usage.js";
import {
  GROUP_KEYS, RARITY_GROUPS, clampLevel, pickableRarity, readParams,
  pickVersion, loadTipGroup, tipLines, tipHtml,
} from "./tip.js";

// each rail entry's English name; the key doubles as the icon's file name
const GROUP_NAMES = {
  currency: "Currency",
  affix: "Affixes",
  gem: "Gems",
  rune: "Runes",
  unique_gear: "Unique Gear",
  runeword: "Runewords",
  aura: "Auras",
  supp_gem: "Support Gems",
  effect: "Status Effects",
  spell: "Spells",
  prof: "Profession EXP",
};

// which filter dimensions each group offers, and the ui.js string naming each
// `gear` is the resolved list - which base items an affix can actually roll
// on, the way GroupFilterType.AFFIX_SLOTS works. `slot` is the raw tag rule
// behind it, kept because several affix pools overlap on one item and the tag
// is the only way to ask for one of them.
// `cat` is the site's own grouping over the base items - "Chest",
// "Two-Handed Weapon" - built in build_gear_categories and shipped on every
// gear type. It rides alongside `gear`/`slot` rather than replacing them,
// because the exact base item is still the question half the time.
const FILTERS = {
  affix: [["type", "affixType"], ["cat", "category"],
          ["gear", "baseItem"], ["slot", "tag"]],
  unique_gear: [["cat", "category"], ["slot", "baseItem"],
                ["set", "set"], ["league", "league"]],
  runeword: [["cat", "category"], ["runeCount", "runeCount"], ["slot", "slot"]],
  spell: [["cls", "class"], ["tag", "tag"], ["style", "style"]],
  effect: [["type", "type"], ["tag", "tag"]],
  supp_gem: [["style", "style"]],
  aura: [["style", "style"]],
  gem: [["gemType", "gemType"], ["tier", "tier"]],
  rune: [["tier", "tier"]],
  currency: [["rarity", "rarity"]],
  prof: [["profession", "profession"], ["tier", "tier"]],
};

const state = {
  versions: [],
  version: null,
  locale: null,         // a meta.locales id, or null for English
  scaling: null,
  group: "unique_gear",
  rows: [],
  filtered: [],
  selected: null,
  lvl: MIN_LEVEL,
  // a skill gem's own rank. null means "whatever this skill's natural max is",
  // which is the answer people actually want and is per-entry, so it cannot be
  // a number in the box until someone types one
  skillLvl: null,
  data: null,           // loadTipGroup's rows and lookups for this group
  cats: null,           // gear category key -> {name, order}
  rarity: null,
  search: "",
  searchTooltips: false,
  filters: {},          // dim -> Set(values)
  tooltipCache: new WeakMap(),
};

const $ = (sel) => document.querySelector(sel);

// ------------------------------------------------------------------ boot

async function boot() {
  countVisit();
  state.versions = await loadVersions();
  if (!state.versions.length) {
    $("#list").innerHTML = '<p class="empty">No data yet. Run tools/extract.py.</p>';
    return;
  }
  const params = new URLSearchParams(location.search);
  const url = readParams(params);
  const pick = pickVersion(state.versions, url.v,
    () => localStorage.getItem("cte2.version"));

  if (params.get("g")) state.group = params.get("g");
  if (url.lvl != null) state.lvl = url.lvl;
  if (url.slvl != null) state.skillLvl = url.slvl;
  // checked against the version's own picker once that has loaded, below
  state.rarity = url.r;
  // checked against the version's own list once that has loaded
  state.locale = url.lang || stored("cte2.lang");

  renderVersionPicker();
  renderGroupRail();
  await selectVersion(pick.pack, params.get("id"));
  wireControls();
}

async function selectVersion(pack, selectId) {
  state.version = await loadVersion(pack, state.locale);
  // a language this version does not translate falls back to English
  state.locale = state.version.locale;
  setUiLocale(state.locale, state.version.translated);
  applyUi();
  state.scaling = new Scaling(state.version.balance);
  state.cats = new Map((state.version.balance.gearCategories || [])
    .map((c) => [c.key, c]));
  state.lvl = clampLevel(state.lvl, state.scaling);
  state.rarity = pickableRarity(state.rarity, state.version.balance);
  localStorage.setItem("cte2.version", pack);
  $("#version").value = pack;
  renderLangPicker();
  $("#level").max = String(state.scaling.maxLevel);
  $("#level").value = String(state.lvl);
  renderGroupRail();
  await selectGroup(state.group, selectId);
}

async function selectGroup(key, selectId) {
  if (!GROUP_KEYS.includes(key)) key = "unique_gear";
  state.group = key;
  state.filters = {};
  state.selected = null;
  state.tooltipCache = new WeakMap();

  const { version } = state;
  const data = await loadTipGroup(version, key);
  // another group or version was picked while this one loaded
  if (state.group !== key || state.version !== version) return;
  state.data = data;
  state.rows = data.rows;
  renderGroupRail();
  renderFilters();
  applyFilter();

  // land on something rather than an empty pane - a deep-linked entry if the
  // url named one, otherwise the first row so the tooltip is never blank
  const wanted = selectId && state.rows.find((r) => r.id === selectId);
  const row = wanted || state.filtered[0];
  if (row) select(row, { scroll: Boolean(wanted) });
  else { renderSkillLevel(); renderTooltip(); }
  syncUrl();
}

// ------------------------------------------------------------------ render

function renderVersionPicker() {
  const sel = $("#version");
  sel.innerHTML = state.versions
    .map((v) => `<option value="${v.pack}">${v.pack}</option>`).join("");
}

// Only what this version translates, each with how much of it - a third at
// best, since the pack adds its content in English alone.
function renderLangPicker() {
  const locales = state.version.meta.locales || [];
  $("#lang-ctl").hidden = !locales.length;
  $("#lang").innerHTML = `<option value="">English</option>` + locales.map((l) =>
    `<option value="${esc(l.id)}"${l.id === state.locale ? " selected" : ""}>${
      esc(l.name)} · ${l.coverage}%</option>`).join("");
  // lets the browser pick CJK glyphs for the right script
  document.documentElement.lang = state.locale
    ? state.locale.replace(/_(\w+)$/, (_, r) => "-" + r.toUpperCase()) : "en";
}

function renderGroupRail() {
  const counts = state.version?.meta?.counts || {};
  // the version's own names, translated when a language is picked; these
  // English ones only fill in before the first version has loaded
  const names = state.version?.balance?.groupNames || {};
  $("#rail").innerHTML = GROUP_KEYS.map((key) => `
    <button class="grp${key === state.group ? " on" : ""}" data-group="${key}">
      <img src="${iconUrl("group", key + ".png")}" alt="" width="20" height="20">
      <span class="lbl">${esc(names[key] || GROUP_NAMES[key])}</span>
      <span class="n">${counts[key] ?? ""}</span>
    </button>`).join("");
}

function renderRarityPicker() {
  const host = $("#rarity");
  if (!RARITY_GROUPS.has(state.group)) {
    host.hidden = true;
    return;
  }
  host.hidden = false;
  const picks = state.version.balance.pickableRarities || [];
  const rarities = state.version.balance.rarities || {};
  host.innerHTML = `<span>${esc(t("rarity"))}</span><select id="rarity-sel">
    <option value="">${esc(t("anyFull"))}</option>
    ${picks.map((rid) => `<option value="${esc(rid)}"${
      rid === state.rarity ? " selected" : ""}>${esc(rarities[rid]?.name || rid)}</option>`).join("")}
  </select>`;
}

/**
 * The skill-level box, for the one group whose entries have a level of their
 * own. Its max is the *selected* skill's ceiling, because that is per entry -
 * a stance caps at 4 (12 with gear) where a spell caps at 20 (28). The typed
 * value is kept across selections and clamped for display, so stepping through
 * a class's skills at "rank 20" does not silently reset to something else.
 */
function renderSkillLevel() {
  const host = $("#skill-ctl");
  const box = $("#skill-level");
  if (state.group !== "spell") { host.hidden = true; return; }
  host.hidden = false;
  const skill = state.selected
    ? new SkillLevel(state.selected, state.scaling, state.skillLvl) : null;
  box.max = skill ? String(skill.maxLvl) : "";
  box.placeholder = skill ? t("maxN", { n: skill.natural }) : t("max");
  box.value = state.skillLvl == null ? "" : String(skill ? skill.lvl : state.skillLvl);
}

function renderFilters() {
  renderRarityPicker();
  const dims = FILTERS[state.group] || [];
  const host = $("#filters");
  if (!dims.length) { host.innerHTML = ""; return; }

  host.innerHTML = dims.map(([dim, label]) => {
    const values = new Set();
    for (const row of state.rows) {
      for (const v of row.filters?.[dim] || []) if (v) values.add(v);
    }
    if (!values.size) return "";
    const opts = [...values]
      .map((v) => [v, filterLabel(dim, v), filterOrder(dim, v)])
      .sort((a, b) => a[2] - b[2] || a[1].localeCompare(b[1]))
      .map(([v, text]) =>
        `<option value="${esc(v)}">${esc(text)}</option>`).join("");
    return `<label class="filter"><span>${esc(t(label))}</span>
      <select data-dim="${dim}"><option value="">${esc(t("any"))}</option>${opts}</select>
    </label>`;
  }).join("");
}

/**
 * A dimension's own ordering, where the data carries one.
 *
 * Class is the only dimension that does: the pack numbers its spell folders
 * (`0_1_brawler` ... `3_1_wizard`), which puts the twelve player classes ahead
 * of gear spells, summons and mercenaries. Alphabetical would interleave them.
 */
function filterOrder(dim, value) {
  if (dim === "cat") return state.cats?.get(value)?.order ?? 0;
  if (dim !== "cls") return 0;
  return state.version?.balance?.spellClasses?.[value]?.order ?? 0;
}

/** A filter value's display text - ids that lang can name, get named. */
function filterLabel(dim, value) {
  const balance = state.version?.balance;
  if (dim === "cls") {
    return balance?.spellClasses?.[value]?.name || titleCase(value);
  }
  if (dim === "cat") return state.cats?.get(value)?.name || titleCase(value);
  if (dim === "set") return balance?.itemSets?.[value]?.name || titleCase(value);
  if (dim === "gear" || (dim === "slot" && state.group === "unique_gear")) {
    return gearTypeName(balance?.gearTypes, value);
  }
  if (dim === "slot" && state.group === "affix") {
    const text = balance && state.version.lang["mmorpg.tag.gear_slot." + value];
    if (text) return text;
  }
  if (dim === "slot" && state.group === "runeword") {
    return gearSlotName(state.version.lang, value);
  }
  if (dim === "tag") {
    return skillTagName(state.version.lang, value,
      state.group === "effect" ? ["effect", "spell"] : ["spell", "effect"]);
  }
  if (dim === "type" && state.group === "affix") {
    const text = affixTypeName(state.version.translated, value);
    if (text !== value) return text;
  }
  return titleCase(value);
}

function matches(row) {
  for (const [dim, set] of Object.entries(state.filters)) {
    if (!set || !set.size) continue;
    const have = row.filters?.[dim] || [];
    // same dimension is OR, different dimensions AND - the game's GearSlot rule
    if (!have.some((v) => set.has(v))) return false;
  }
  if (state.search) {
    const q = normalizeSearch(state.search);
    const inName = normalizeSearch(row.name).includes(q) || row.id.includes(q)
      || Boolean(row.nameEn && normalizeSearch(row.nameEn).includes(q));
    if (inName) return true;
    if (!state.searchTooltips) return false;
    return tooltipFor(row).text.includes(q);
  }
  return true;
}

function applyFilter() {
  state.filtered = state.rows.filter(matches);
  renderList();
}

function renderList() {
  const host = $("#list");
  $("#count").textContent =
    t("count", { n: state.filtered.length, total: state.rows.length });
  if (!state.filtered.length) {
    host.innerHTML = `<p class="empty">${esc(t("nothing"))}</p>`;
    return;
  }
  const icon = state.group;
  host.innerHTML = state.filtered.map((row, i) => {
    const src = state.group === "spell"
      ? iconUrl("spell", row.id + ".png") : iconUrl("group", icon + ".png");
    return `<button class="row${row === state.selected ? " on" : ""}" data-i="${i}">
      <img src="${src}" alt="" width="18" height="18" loading="lazy"
           onerror="this.src='${iconUrl("group", icon + ".png")}'">
      <span class="nm">${esc(row.name)}</span>
      <span class="id">${esc(row.id)}</span>
    </button>`;
  }).join("");
}

function tooltipFor(row) {
  const stamp = `${state.lvl}|${state.rarity || ""}|${state.skillLvl ?? ""}`;
  let entry = state.tooltipCache.get(row);
  if (entry && entry.stamp === stamp) return entry;
  const lines = tipLines(row, state.data, {
    group: state.group,
    version: state.version,
    scaling: state.scaling,
    lvl: state.lvl,
    rarity: state.rarity,
    skillLvl: state.skillLvl,
  });
  entry = { stamp, lines, text: tooltipText(lines) };
  state.tooltipCache.set(row, entry);
  return entry;
}

const NARROW = window.matchMedia("(max-width: 900px)");

function select(row, { scroll = false, reveal = false } = {}) {
  state.selected = row;
  renderList();
  renderSkillLevel();
  renderTooltip();
  if (scroll) {
    // a deep-linked entry can be thousands of rows down; put it on screen.
    // Scrolls the list box alone - scrollIntoView would drag the whole page
    // along on a phone, where the page itself scrolls.
    const list = $("#list");
    const i = state.filtered.indexOf(row);
    const el = i >= 0 && list.querySelector(`[data-i="${i}"]`);
    if (el) {
      const box = list.getBoundingClientRect();
      const at = el.getBoundingClientRect();
      list.scrollTop += at.top - box.top - (list.clientHeight - at.height) / 2;
    }
  }
  // on a phone the tooltip is below the list, off screen; a tap should show it
  if (reveal && NARROW.matches) $("#tip").scrollIntoView({ block: "start" });
  syncUrl();
}

function renderTooltip() {
  const host = $("#tip");
  if (!state.selected) {
    host.innerHTML = `<p class="empty">${esc(t("pick"))}</p>`;
    return;
  }
  const { lines } = tooltipFor(state.selected);
  host.innerHTML = `<div class="tooltip">${tipHtml(lines)}</div>`;
}

// ------------------------------------------------------------------ events

function wireControls() {
  $("#rail").addEventListener("click", (e) => {
    const btn = e.target.closest("[data-group]");
    if (!btn) return;
    countUsage(`group-${btn.dataset.group}`);
    selectGroup(btn.dataset.group);
  });

  $("#list").addEventListener("click", (e) => {
    const btn = e.target.closest("[data-i]");
    if (btn) select(state.filtered[Number(btn.dataset.i)], { reveal: true });
  });

  // an entry the tooltip names - the skill this one triggers, the other pieces
  // of a set - is one hop away and already a row of the current group, so this
  // is a selection and not a navigation
  $("#tip").addEventListener("click", (e) => {
    const btn = e.target.closest("[data-entry]");
    if (!btn) return;
    const row = state.rows.find((r) => r.id === btn.dataset.entry);
    if (row) select(row, { scroll: true, reveal: true });
  });

  $("#filters").addEventListener("change", (e) => {
    const sel = e.target.closest("[data-dim]");
    if (!sel) return;
    const set = new Set();
    if (sel.value) set.add(sel.value);
    state.filters[sel.dataset.dim] = set;
    applyFilter();
  });

  $("#rarity").addEventListener("change", (e) => {
    if (e.target.id !== "rarity-sel") return;
    state.rarity = e.target.value || null;
    state.tooltipCache = new WeakMap();
    renderTooltip();
    if (state.search && state.searchTooltips) applyFilter();
    syncUrl();
  });

  $("#search").addEventListener("input", (e) => {
    countUsage("search");
    state.search = e.target.value.trim();
    applyFilter();
  });

  $("#search-tips").addEventListener("change", (e) => {
    state.searchTooltips = e.target.checked;
    if (state.search) applyFilter();
  });

  $("#level").addEventListener("input", (e) => {
    state.lvl = clampLevel(parseInt(e.target.value, 10), state.scaling);
    state.tooltipCache = new WeakMap();
    renderTooltip();
    if (state.search && state.searchTooltips) applyFilter();
    syncUrl();
  });

  $("#skill-level").addEventListener("input", (e) => {
    // an empty box is not zero - it means "this skill's natural max", which is
    // a different number for every entry and so cannot be typed once
    const v = parseInt(e.target.value, 10);
    state.skillLvl = Number.isFinite(v) ? Math.max(v, 0) : null;
    state.tooltipCache = new WeakMap();
    renderTooltip();
    if (state.search && state.searchTooltips) applyFilter();
    syncUrl();
  });

  $("#version").addEventListener("change", (e) => selectVersion(e.target.value));

  $("#lang").addEventListener("change", (e) => {
    state.locale = e.target.value || null;
    store("cte2.lang", state.locale);
    selectVersion(state.version.pack, state.selected?.id);
  });
}

function syncUrl() {
  const p = new URLSearchParams();
  p.set("v", state.version.pack);
  p.set("g", state.group);
  if (state.lvl !== MIN_LEVEL) p.set("lvl", String(state.lvl));
  if (state.skillLvl != null) p.set("slvl", String(state.skillLvl));
  if (state.rarity) p.set("r", state.rarity);
  if (state.locale) p.set("lang", state.locale);
  if (state.selected) p.set("id", state.selected.id);
  history.replaceState(null, "", `?${p}`);
}

// storage can be missing or throw (private windows, blocked site data), and a
// language pick is a convenience - losing it must not break the page
function stored(key) {
  try { return localStorage.getItem(key); } catch { return null; }
}

function store(key, value) {
  try {
    if (value) localStorage.setItem(key, value);
    else localStorage.removeItem(key);
  } catch { /* not remembered, still applied */ }
}

function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => (
    { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

boot().catch((err) => {
  document.querySelector("#list").innerHTML =
    `<p class="empty">Failed to load: ${esc(err.message)}</p>`;
  console.error(err);
});
