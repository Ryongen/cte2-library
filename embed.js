// Tooltips on another site's links to the library and to the quest viewer.
//
//   <link rel="stylesheet" href="https://ryongen.github.io/cte2-library/embed.css">
//   <script type="module" src="https://ryongen.github.io/cte2-library/embed.js"></script>
//
// Hovering or focusing a link opens a card, and a link with the class
// `cte2-card` gets its card in the page. Everything that decides what a card
// says is in src/tip.js, the same code the library page runs, and for quests in
// src/quest-tip.js. When anything goes wrong the link is simply left as it was.

import { loadVersions, loadVersion, resolveLocale } from "./src/data.js";
import { Scaling } from "./src/scaling.js";
import { setUiLocale } from "./src/ui.js";
import {
  GROUP_KEYS, clampLevel, pickableRarity, readParams, pickVersion,
  loadTipGroup, tipLines, tipHtml,
} from "./src/tip.js";
import { parseQuestLink, questTipHtml } from "./src/quest-tip.js";

// what a link has to point at, wherever this file itself was served from
const LIBRARY = new URL("https://ryongen.github.io/cte2-library/");
const KEPT_PARAMS = ["v", "lvl", "slvl", "r", "lang"];

const OPEN_DELAY = 150;
const CLOSE_DELAY = 300; // long enough to cross from the link to the card
const SWEEP_DELAY = 100;
const NEAR = "400px";
const GAP = 6;           // between link and card
const EDGE = 8;          // between card and viewport
const HOVER_ID = "cte2-hover-card";

// ------------------------------------------------------------------ links

/**
 * { group, id, params } for a link to a library entry, { quest } for one to the
 * quest viewer, otherwise null.
 */
function parseLink(link) {
  let url;
  try { url = new URL(link.href); } catch { return null; }
  const quest = parseQuestLink(url);
  if (quest) return { quest };
  if (url.origin !== LIBRARY.origin || url.pathname !== LIBRARY.pathname) return null;
  const params = url.searchParams;
  const group = params.get("g");
  const id = params.get("id");
  return id && GROUP_KEYS.includes(group) ? { group, id, params } : null;
}

/** The link with a card that an event landed in. Links in our own cards do not count. */
function linkAt(target) {
  const link = target?.closest?.("a[href]");
  if (!link || link.closest(".cte2-tooltip")) return null;
  return parseLink(link) ? link : null;
}

function entryUrl(source, id) {
  const url = new URL(LIBRARY);
  url.searchParams.set("g", source.group);
  url.searchParams.set("id", id);
  for (const key of KEPT_PARAMS) {
    const value = source.params.get(key);
    if (value != null) url.searchParams.set(key, value);
  }
  return url.href;
}

// ------------------------------------------------------------------ loading

const loaded = new Map(); // key -> promise, forgotten again if it fails

function once(key, load) {
  let promise = loaded.get(key);
  if (!promise) {
    promise = load();
    loaded.set(key, promise);
    promise.catch(() => loaded.delete(key));
  }
  return promise;
}

function loadBundle(pack, locale) {
  return once(`${pack}|${locale || ""}`, async () => {
    const version = await loadVersion(pack, locale);
    return { version, scaling: new Scaling(version.balance) };
  });
}

function loadEntries({ version }, group) {
  return once(`${version.pack}|${version.locale || ""}|${group}`, async () => {
    const data = await loadTipGroup(version, group);
    return { data, rows: new Map(data.rows.map((row) => [row.id, row])) };
  });
}

let warned = false;

function warnOnce(message) {
  if (warned) return;
  warned = true;
  console.warn(`CTE2 Library embed: ${message}`);
}

/** The card's content for a link, or null when there is nothing to show. */
async function loadContent(link) {
  const source = parseLink(link);
  if (!source) return null;
  try {
    if (source.quest) {
      return { nodes: toNodes(await questTipHtml(source.quest, once)), lang: "en" };
    }
    const want = readParams(source.params);
    const { pack } = pickVersion(await once("versions", loadVersions), want.v);
    // the English bundle holds the list that turns es_mx into es_es, and its
    // files are the ones every other language is laid over anyway
    let bundle = await loadBundle(pack, null);
    const locale = resolveLocale(bundle.version.meta, want.lang);
    if (locale) bundle = await loadBundle(pack, locale);
    const { data, rows } = await loadEntries(bundle, source.group);
    const row = rows.get(source.id);
    if (!row) {
      warnOnce(`no ${source.group} called "${source.id}"`);
      return null;
    }
    const { version, scaling } = bundle;
    // ui.js has one language at a time and the next link may want another, so
    // nothing may be awaited between here and the finished lines
    setUiLocale(version.locale, version.translated);
    const lines = tipLines(row, data, {
      group: source.group,
      version,
      scaling,
      lvl: clampLevel(want.lvl, scaling),
      rarity: pickableRarity(want.r, version.balance),
      skillLvl: want.slvl,
    });
    return {
      nodes: toNodes(tipHtml(lines, "span"), source),
      lang: (version.locale || "en").replace("_", "-"),
    };
  } catch (err) {
    warnOnce(err.message);
    return null;
  }
}

/**
 * The tooltip's html as nodes that are safe among a host page's styles: every
 * class prefixed, one shared class to reset by, and entry buttons as links.
 */
function toNodes(html, source) {
  const template = document.createElement("template");
  template.innerHTML = html;
  for (const button of template.content.querySelectorAll("[data-entry]")) {
    const link = document.createElement("a");
    link.href = entryUrl(source, button.dataset.entry);
    link.className = button.className;
    link.append(...button.childNodes);
    button.replaceWith(link);
  }
  // a base stat row is a flex row: keep its name and value in one item, or all
  // of a sentence, so that no span of it becomes a column of its own
  for (const row of template.content.querySelectorAll(".base")) {
    const pair = document.createElement("span");
    pair.className = row.querySelector(":scope > .k") ? "pair" : "sentence";
    pair.append(...[...row.childNodes].filter((node) => !node.classList?.contains("bullet")));
    row.append(pair);
  }
  for (const img of template.content.querySelectorAll("img")) {
    img.addEventListener("error", () => {
      img.parentElement.classList.add("cte2-none");
      img.remove();
    });
  }
  for (const el of template.content.querySelectorAll("*")) {
    el.className = ["part", ...el.classList].map((name) => `cte2-${name}`).join(" ");
  }
  return template.content;
}

// Spans throughout: an inline card can land inside a <p>, where a <div> is not
// allowed.
function makeCard(kind) {
  const card = document.createElement("span");
  card.className = `cte2-tooltip cte2-${kind}`;
  return card;
}

function fill(card, content) {
  card.lang = content.lang;
  card.replaceChildren(content.nodes);
}

// ------------------------------------------------------------------ hover card

const hoverCard = makeCard("hover");
hoverCard.id = HOVER_ID;
hoverCard.setAttribute("role", "tooltip");

let shown = null;      // { link, href, line, before, during }
let pending = null;    // { link, timer }
let closeTimer = 0;
let overLink = null;   // the link under the pointer
let overCard = false;
let focusLink = null;  // the link with keyboard focus
let waitForMove = false;

const isHeld = (link) => link === overLink || link === focusLink;

function request(link) {
  cancelPending();
  if (shown?.link === link || hasInlineCard(link)) return;
  const mine = { link };
  mine.timer = setTimeout(async () => {
    const content = await loadContent(link);
    if (pending !== mine) return; // moved on while it loaded
    pending = null;
    if (content && link.isConnected && !hasInlineCard(link)) show(link, content);
  }, OPEN_DELAY);
  pending = mine;
}

function cancelPending() {
  if (pending) clearTimeout(pending.timer);
  pending = null;
}

/** Drop or keep what is open and on its way, after pointer or focus moved. */
function settle() {
  if (pending && !isHeld(pending.link)) cancelPending();
  if (!shown) return;
  if (isHeld(shown.link) || overCard || hoverCard.querySelector(":focus-visible")) {
    stopClosing();
  } else if (!closeTimer) {
    closeTimer = setTimeout(hide, CLOSE_DELAY);
  }
}

function stopClosing() {
  clearTimeout(closeTimer);
  closeTimer = 0;
}

function show(link, content) {
  hide();
  const before = link.getAttribute("aria-describedby");
  const during = before ? `${before} ${HOVER_ID}` : HOVER_ID;
  link.setAttribute("aria-describedby", during);
  fill(hoverCard, content);
  document.body.append(hoverCard);
  hoverCard.scrollTop = 0;
  shown = { link, href: link.href, line: lineUnderPointer(link), before, during };
  place();
}

function hide() {
  stopClosing();
  if (!shown) return;
  const { link, before, during } = shown;
  shown = null;
  overCard = false;
  hoverCard.remove();
  // the page may have changed the attribute meanwhile; then only our id goes
  const now = link.getAttribute("aria-describedby");
  const rest = now === during ? before
    : (now || "").split(/\s+/).filter((id) => id && id !== HOVER_ID).join(" ");
  if (rest) link.setAttribute("aria-describedby", rest);
  else if (before === "") link.setAttribute("aria-describedby", "");
  else link.removeAttribute("aria-describedby");
}

let pointerY = 0;

/** Which line of a wrapped link the card belongs to. */
function lineUnderPointer(link) {
  if (link !== overLink) return 0;
  const line = [...link.getClientRects()]
    .findIndex((r) => pointerY >= r.top && pointerY <= r.bottom);
  return Math.max(line, 0);
}

/**
 * The size of the box fixed elements are laid out in. Not clientWidth: where a
 * page keeps a gutter for a scrollbar it has not got, that counts the gutter.
 */
function fixedBox() {
  const probe = document.createElement("span");
  probe.style.cssText = "all:initial;position:fixed;inset:0;visibility:hidden;pointer-events:none";
  document.body.append(probe);
  const box = probe.getBoundingClientRect();
  probe.remove();
  return box;
}

/**
 * Below the link, else above, else beside it, else on the roomier side with
 * the card scrolling in what is there. The link stays clickable in all four.
 */
function place() {
  const rects = shown.link.getClientRects();
  const at = rects[shown.line] || rects[0];
  const { width, height } = fixedBox();
  if (!at || at.bottom < 0 || at.top > height || at.right < 0 || at.left > width) {
    hide();
    return;
  }
  const cardWidth = hoverCard.offsetWidth;
  // the height it wants, not the one a previous call limited it to
  const wanted = Math.min(height - 2 * EDGE,
    hoverCard.scrollHeight + hoverCard.offsetHeight - hoverCard.clientHeight);
  const below = height - EDGE - (at.bottom + GAP);
  const above = at.top - GAP - EDGE;
  const clamp = (n, size, room) => Math.max(EDGE, Math.min(n, room - EDGE - size));

  let left = clamp(at.left, cardWidth, width);
  let top;
  let limit = wanted;
  if (wanted <= below) {
    top = at.bottom + GAP;
  } else if (wanted <= above) {
    top = at.top - GAP - wanted;
  } else if (at.right + GAP + cardWidth <= width - EDGE) {
    left = at.right + GAP;
    top = clamp(at.top, wanted, height);
  } else if (at.left - GAP - cardWidth >= EDGE) {
    left = at.left - GAP - cardWidth;
    top = clamp(at.top, wanted, height);
  } else {
    limit = Math.min(wanted, Math.max(above, below));
    top = clamp(below >= above ? at.bottom + GAP : at.top - GAP - limit, limit, height);
  }
  hoverCard.style.left = `${left}px`;
  hoverCard.style.top = `${top}px`;
  hoverCard.style.maxHeight = `${limit}px`;
}

let frame = 0;

function placeSoon(e) {
  if (!shown || frame || e.target === hoverCard) return;
  frame = requestAnimationFrame(() => {
    frame = 0;
    if (shown) place();
  });
}

function pointerAt(target) {
  const link = linkAt(target);
  const entered = link && link !== overLink;
  overLink = link;
  overCard = hoverCard.contains(target);
  if (entered) request(link);
  settle();
}

function onPointerOver(e) {
  if (e.pointerType === "touch" || waitForMove) return;
  pointerY = e.clientY;
  pointerAt(e.target);
}

function onPointerOut(e) {
  // no relatedTarget: the pointer left the window
  if (e.pointerType !== "touch" && !e.relatedTarget) pointerAt(null);
}

function onPointerDown(e) {
  if (e.pointerType === "touch" && shown && !hoverCard.contains(e.target)) hide();
}

function onFocusIn(e) {
  const link = linkAt(e.target);
  focusLink = link?.matches(":focus-visible") ? link : null;
  if (focusLink) request(focusLink);
  settle();
}

function onFocusOut() {
  focusLink = null;
  // the next element has focus only once this event is over
  queueMicrotask(settle);
}

function onKeyDown(e) {
  if (e.key !== "Escape" || !(shown || pending)) return;
  cancelPending();
  hide();
  // with the card gone the browser reports whatever was behind it as hovered;
  // that is not a hover until the pointer really moves
  waitForMove = true;
  document.addEventListener("pointermove", (move) => {
    waitForMove = false;
    onPointerOver(move);
  }, { once: true, passive: true });
}

// ------------------------------------------------------------------ inline cards

const inline = new Map(); // link -> { href, card }, card null until rendered

const hasInlineCard = (link) => Boolean(inline.get(link)?.card);

const nearby = new IntersectionObserver((entries) => {
  for (const { isIntersecting, target } of entries) {
    if (!isIntersecting) continue;
    nearby.unobserve(target);
    renderInline(target);
  }
}, { rootMargin: NEAR });

async function renderInline(link) {
  const entry = inline.get(link);
  if (!entry) return;
  const content = await loadContent(link);
  // without content the link keeps its hover card, which will try again
  if (!content || inline.get(link) !== entry || !link.isConnected) return;
  const card = makeCard("inline");
  fill(card, content);
  entry.card = card;
  insertInline(link, card);
  if (pending?.link === link) cancelPending();
  if (shown?.link === link) hide();
}

// asked by tag as well as by style: a table can be styled inline-block and a
// list item inline, and neither makes them part of the text around them
const BLOCK_TAGS = "address, article, aside, blockquote, body, dd, details, div, dl, dt, "
  + "fieldset, figcaption, figure, footer, form, h1, h2, h3, h4, h5, h6, header, hr, li, "
  + "main, nav, ol, p, pre, section, summary, table, td, th, ul";

function isBlock(el) {
  if (el.matches(BLOCK_TAGS)) return true;
  const { display, float, position } = getComputedStyle(el);
  if (/^(inline|contents|none|ruby)/.test(display)) return false;
  // these compute to block but sit in a line of text all the same
  return float === "none" && position !== "absolute" && position !== "fixed";
}

/** After the text the link is in, behind the cards of the links before it. */
function insertInline(link, card) {
  let child = link;
  while (!isBlock(child.parentElement)) child = child.parentElement;
  let next = child.nextSibling;
  while (next && !endsText(next, link)) next = next.nextSibling;
  child.parentElement.insertBefore(card, next);
}

function endsText(node, link) {
  if (node.nodeType !== Node.ELEMENT_NODE) return false;
  for (const [other, { card }] of inline) {
    if (card === node) {
      return Boolean(link.compareDocumentPosition(other) & Node.DOCUMENT_POSITION_FOLLOWING);
    }
  }
  return isBlock(node);
}

// ------------------------------------------------------------------ page changes

let sweepTimer = 0;

function sweepSoon() {
  sweepTimer ||= setTimeout(sweep, SWEEP_DELAY);
}

/**
 * Catch up with the page. A second run with nothing changed does nothing, so
 * the one our own insertions cause is also the last.
 */
function sweep() {
  sweepTimer = 0;
  if (shown && (!shown.link.isConnected || shown.link.href !== shown.href)) hide();
  if (pending && !pending.link.isConnected) cancelPending();

  const cards = new Set([hoverCard]);
  for (const [link, entry] of inline) {
    if (!link.isConnected || link.href !== entry.href
        || !link.classList.contains("cte2-card")) {
      nearby.unobserve(link);
      entry.card?.remove();
      inline.delete(link);
    } else if (entry.card && !entry.card.isConnected) {
      // the page took the card out; back to hover rather than fight over it
      entry.card = null;
    } else if (entry.card) {
      if (!entry.card.parentElement.contains(link)) insertInline(link, entry.card);
      cards.add(entry.card);
    }
  }
  // copies of a card, from a page that saves and restores its html
  for (const card of document.querySelectorAll(".cte2-tooltip")) {
    if (!cards.has(card)) card.remove();
  }
  for (const link of document.querySelectorAll("a.cte2-card[href]")) {
    if (inline.has(link) || !linkAt(link)) continue;
    inline.set(link, { href: link.href, card: null });
    nearby.observe(link);
  }
}

// ------------------------------------------------------------------ start

function start() {
  const passive = { passive: true };
  document.addEventListener("pointerover", onPointerOver, passive);
  document.addEventListener("pointerout", onPointerOut, passive);
  document.addEventListener("pointerdown", onPointerDown, passive);
  document.addEventListener("focusin", onFocusIn);
  document.addEventListener("focusout", onFocusOut);
  // capture: a page's own Escape handling may stop the event, and scroll
  // events of inner boxes do not bubble
  document.addEventListener("keydown", onKeyDown, true);
  document.addEventListener("scroll", placeSoon, { capture: true, passive: true });
  window.addEventListener("resize", placeSoon);
  window.addEventListener("pagehide", hide);
  // the document and not the body, which a page may replace whole
  new MutationObserver(sweepSoon).observe(document, {
    childList: true, subtree: true, attributes: true, attributeFilter: ["href", "class"],
  });
  sweep();
}

// a second copy under another url is a module of its own, so the mark has to be
// on the page
const STARTED = Symbol.for("cte2-library.embed");
if (!document[STARTED]) {
  document[STARTED] = true;
  start();
}
