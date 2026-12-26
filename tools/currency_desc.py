"""The text of a currency's modifications and requirements, placeholders filled.

The lang templates carry `%1$s` holes that each serializer's
`getDescWithParams()` fills from its own fields, so this mirrors those methods
one serializer at a time. Words are looked up in `ctx.lang`, which makes a
locale rebuild translate both the template and what goes into it.

Most serializers keep their fields under `data`; `extract_socket`,
`upgrade_gear_rarity` and `has_socket_of_type` keep `type` at the top level,
and `lvl_not_max` / `is_less_than_max_tier` read config rather than the entry.
"""

import re

MOD_PREFIX = "library_of_exile.item_modification."
REQ_PREFIX = "library_of_exile.item_requirement."

# ObeliskConfig.MAX_OBELISK_TIER, a server config rather than datapack data
MAX_OBELISK_TIER = 10

_HOLE = re.compile(r"%(?:%|(?:(\d+)\$)?s)")
_COLOR = re.compile("§.")
_LINK = re.compile(r"\[([^\]]*)\]\([^)]*\)")

# AffixFinder -> the Words entry it names itself with
_FINDERS = {
    "SPECIFIC_RARITY": "specific_rarity_affix",
    "RANDOM_AFFIX": "random_affix",
    "LOWEST_RARITY_AFFIX": "lowest_rarity_affix",
    "ALL_AFFIXES": "all_affixes",
    "ALL_PREFIXES": "all_prefixes",
    "ALL_SUFFIXES": "all_suffixes",
}
# UpgradeRarityItemMod.UpgradeType -> (action, affixPlural)
_UPGRADES = {
    "UPGRADE": ("upgrade_rarity", "an_affix"),
    "RANDOMIZE": ("randomize_rarity", "affixes"),
}


def fill(template, args):
    """Java's translatable formatting: `%s`, `%1$s` and `%%`."""
    sequential = iter(range(len(args)))

    def sub(m):
        if m.group(0) == "%%":
            return "%"
        i = int(m.group(1)) - 1 if m.group(1) else next(sequential, len(args))
        return str(args[i]) if 0 <= i < len(args) else m.group(0)

    return _HOLE.sub(sub, template)


def _plain(text):
    return _LINK.sub(r"\1", _COLOR.sub("", text or "")).strip()


def _title(entry_id):
    return " ".join(p[:1].upper() + p[1:]
                    for p in re.split(r"[_:/]", entry_id or "") if p)


def _word(ctx, word):
    return _plain(ctx.raw("mmorpg.word." + word)) or _title(word)


def rarity_name(ctx, rid):
    # the lang key doubles the dot: "mmorpg.rarity..rare"
    return (_plain(ctx.raw("mmorpg.rarity.." + rid))
            or _plain(ctx.raw("mmorpg.rarity." + rid))
            or _title(rid))


def _finder(ctx, data):
    finder = data.get("finder")
    word = _word(ctx, _FINDERS[finder])
    if finder == "SPECIFIC_RARITY":
        return fill(word, [rarity_name(ctx, data.get("target_rar"))])
    return word


def _quality(data):
    window = data["add_quality"]
    low, high = window["min"], window["max"]
    return [f"{low} - {high}" if low != high else low]


def _reroll_affix(ctx, data):
    result = data.get("result_rar")
    rar = (rarity_name(ctx, result) if result in ctx.reg.get("gear_rarity", {})
           else _word(ctx, "random_rarity"))
    return [_finder(ctx, data["finder_data"]), f"{rar} {_word(ctx, 'affix')}"]


def _max_level(ctx):
    balances = ctx.reg.get("game_balance", {})
    balance = balances.get("original_balance") or next(iter(balances.values()), {})
    return balance.get("MAX_LEVEL", 100)


# serializer -> (ctx, entry, entry["data"]) -> the template's arguments
MOD_PARAMS = {
    "add_level": lambda c, e, d: [d["add_levels"]],
    "add_obelisk_spawn_rate": lambda c, e, d: [d["spawn_rate"]],
    "add_obelisk_tier": lambda c, e, d: [d["tier"]],
    "add_obelisk_wave": lambda c, e, d: [d["waves"]],
    "add_potential": lambda c, e, d: [d["add_potential"]],
    "add_quality": lambda c, e, d: _quality(d),
    "add_socket": lambda c, e, d: [d["add_sockets"]],
    "downgrade_affix_rarity": lambda c, e, d: [_finder(c, d["finder_data"])],
    "extract_socket": lambda c, e, d: [_word(c, e["type"].lower())],
    # the game passes the tag id through untranslated
    "force_soul_tag": lambda c, e, d: [d["gear_tag"]],
    "modify_unique_stats": lambda c, e, d: [d["num"]],
    "reroll_affix": lambda c, e, d: _reroll_affix(c, d),
    # here `data` is the finder itself, and older entries have none
    "reroll_affix_numbers": lambda c, e, d: [_word(c, (e.get("data") or "AFFIX").lower())],
    "set_affix_rarity": lambda c, e, d: [_finder(c, d["finder_data"]),
                                         rarity_name(c, d["rar"])],
    "upgrade_affix_rarity": lambda c, e, d: [_finder(c, d)],
    "upgrade_corrupt_affix_rarity": lambda c, e, d: [_finder(c, d)],
    "upgrade_gear_rarity": lambda c, e, d: [_word(c, w) for w in _UPGRADES[e["type"]]],
    "upgrade_jewel_affix_rarity": lambda c, e, d: [_finder(c, d)],
}

REQ_PARAMS = {
    "has_affix_of_rar": lambda c, e, d: [rarity_name(c, d["rar"])],
    "has_rar_affix_or_lower": lambda c, e, d: [rarity_name(c, d["rar"])],
    "has_socket_of_type": lambda c, e, d: [_word(c, e["type"].lower())],
    "is_gear_slot_tag": lambda c, e, d: [
        _plain(c.raw("mmorpg.tag.gear_slot." + d["tag"])) or d["tag"]],
    "is_less_than_max_tier": lambda c, e, d: [MAX_OBELISK_TIER],
    "is_rarity": lambda c, e, d: [rarity_name(c, d["rarity"])],
    "is_skill_gem_rarity": lambda c, e, d: [rarity_name(c, d["rarity"])],
    "is_under_quality": lambda c, e, d: [d["max_quality"]],
    "less_than_x_waves": lambda c, e, d: [d["waves"]],
    "lvl_not_max": lambda c, e, d: [_max_level(c)],
    "map_is_mythic": lambda c, e, d: [rarity_name(c, d["rar"])],
    # MaximumUsesReq.label() is built from the id, never translated
    "max_uses": lambda c, e, d: [
        d["max_uses"], " ".join(p[:1].upper() + p[1:] for p in d["use_id"].split("_"))],
    "obelisk_spawnrate_cap": lambda c, e, d: [d["spawnRateCap"]],
}


def _describe(ctx, ids, registry, prefix, params):
    out = {}
    entries = ctx.reg.get(registry, {})
    for entry_id in sorted(ids):
        template = ctx.raw(prefix + entry_id)
        if not template:
            continue
        entry = entries.get(entry_id) or {}
        build = params.get(entry.get("serializer"))
        args = build(ctx, entry, entry.get("data")) if build else []
        text = fill(template, args)
        if any(m.group(0) != "%%" for m in _HOLE.finditer(template)) and not build:
            print(f"  ! no params for {entry_id} "
                  f"(serializer {entry.get('serializer')}): {template}")
        out[entry_id] = text
    return out


def describe(ctx, rows):
    """(itemMods, itemReqs) for everything the currency rows name."""
    mods, reqs = set(), set()
    for row in rows:
        mods.update(row["mods"])
        mods.update(m["id"] for m in row["modsOneOf"])
        reqs.update(row["req"])
        reqs.update(row["itemReq"])
    return (_describe(ctx, mods, "item_mod", MOD_PREFIX, MOD_PARAMS),
            _describe(ctx, reqs, "item_req", REQ_PREFIX, REQ_PARAMS))
