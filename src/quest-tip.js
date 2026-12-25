// Cards for links to the CTE2 Quest Viewer, a site of its own. Its data and
// icons are read from there, so they are always the ones the link leads to.

import { COLORS } from "./mcfmt.js";

const VIEWER = "https://ryongen.github.io/CTE2-Quest-Viewer/";
const PATHS = [VIEWER, `${VIEWER}index.html`, VIEWER.slice(0, -1)];
const MAX_ROWS = 8;

/** { chapter, id } for a link into the viewer, id null for a whole chapter. */
export function parseQuestLink(url) {
  if (!PATHS.includes(url.origin + url.pathname)) return null;
  const match = url.hash.match(/^#\/([^/]+)(?:\/([^/]+))?\/?$/);
  if (!match) return null;
  try {
    return { chapter: decodeURIComponent(match[1]), id: match[2]?.toUpperCase() || null };
  } catch {
    return null; // a stray % in the address
  }
}

async function loadQuests() {
  const res = await fetch(`${VIEWER}data/quests.json`);
  if (!res.ok) throw new Error(`quests.json: HTTP ${res.status}`);
  const { chapters, icons } = await res.json();
  return {
    icons: new Set(icons),
    chapters: new Map(chapters.map((chapter) => [chapter.filename, chapter])),
    quests: new Map(chapters.flatMap((chapter) => (
      chapter.quests.map((quest) => [quest.id, { quest, chapter }])))),
  };
}

/** The card's html. `once` caches a load by key; throws if there is no such quest. */
export async function questTipHtml({ chapter: filename, id }, once) {
  const { icons, chapters, quests } = await once("quests", loadQuests);
  if (id) {
    // by id alone, as the viewer does: a quest may have moved to another chapter
    const found = quests.get(id);
    if (!found) throw new Error(`no quest called "${id}"`);
    return questHtml(found.quest, found.chapter, icons);
  }
  const chapter = chapters.get(filename);
  if (!chapter) throw new Error(`no quest chapter called "${filename}"`);
  return chapterHtml(chapter, icons);
}

function questHtml(quest, chapter, icons) {
  return top(quest, icons, line("sub", chapter.title) + line("flavor", quest.subtitle))
    + list("Tasks", quest.tasks, icons)
    + list("Rewards", quest.rewards, icons);
}

function chapterHtml(chapter, icons) {
  const n = chapter.quests.length;
  return top(chapter, icons, chapter.subtitle.map((text) => line("flavor", text)).join("")
    + line("sub", `${n} ${n === 1 ? "quest" : "quests"}`));
}

function top({ icon, title }, icons, rest) {
  return `<span class="quest-top">${iconHtml(icon, icons)}`
    + `<span class="quest-text">${line("title", title)}${rest}</span></span>`;
}

function line(kind, text) {
  const html = fmt(text);
  return html && `<span class="tl ${kind}">${html}</span>`;
}

function list(label, entries, icons) {
  if (!entries.length) return "";
  const more = entries.length - MAX_ROWS;
  return `<span class="sp"></span><span class="tl quest-label">${label}</span>`
    + entries.slice(0, MAX_ROWS).map((entry) => row(entry, icons)).join("")
    + (more > 0 ? `<span class="tl sub">+${more} more</span>` : "");
}

function row(entry, icons) {
  const count = entry.count ?? entry.item?.count;
  const amount = count > 1 && !saysAmount(plain(entry.name), count)
    ? `<span class="quest-count">×${count}</span>` : "";
  return `<span class="tl quest-row">${iconHtml(entry.icon, icons)}`
    + `<span class="quest-name">${fmt(entry.name)}</span>${amount}</span>`;
}

/**
 * Whether a name has the amount in it: "5 Something", "5x Something" or
 * "Something x5". Not "Something 5", where the number is a tier.
 */
function saysAmount(name, count) {
  return new RegExp(`^${count}\\s+\\S|(^|[^\\w.])([x×]\\s?${count}|${count}\\s?[x×])(?!\\w)`, "i")
    .test(name);
}

// ------------------------------------------------------------------ icons

function split(id) {
  const at = id.indexOf(":");
  return at < 0 ? ["minecraft", id] : [id.slice(0, at), id.slice(at + 1)];
}

function iconPath(icon, icons) {
  if (icon?.texture) {
    const [ns, path] = split(icon.texture);
    return `textures/${ns}/${path.startsWith("textures/") ? "" : "textures/"}${path}`
      + (path.endsWith(".png") ? "" : ".png");
  }
  if (icon?.gui) return `gui/${icon.gui}.png`;
  if (icon?.item) {
    const [ns, path] = split(icon.item);
    // the viewer has no picture for some items, and lists those it has
    if (icons.has(`${ns}:${path}`)) return `icons/${ns}/${path}.png`;
  }
  return null;
}

function iconHtml(icon, icons) {
  const path = iconPath(icon, icons);
  return path
    ? `<span class="quest-icon"><img src="${escapeHtml(`${VIEWER}assets/${path}`)}" alt=""></span>`
    : '<span class="quest-icon none"></span>';
}

// ------------------------------------------------------------------ text

function escapeHtml(s) {
  return s.replace(/[&<>"]/g, (c) => (
    { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]
  ));
}

// too dark to read on the card; the texts use none of these today
const LIFTED = { 0: "#8b93a1", 1: "#7c7cff", 4: "#e05050", 5: "#d060d0", 8: "#8b93a1", 9: "#7c7cff" };

const STYLES = {
  l: "font-weight:700", o: "font-style:italic", k: "filter:blur(2px)",
};
const DECORATIONS = { n: "underline", m: "line-through" };

/**
 * The quest book's text as html. Not mcfmt.js's toHtml: these texts use & for
 * codes with \& for a real one, and what is no code stays as it is.
 */
function fmt(text) {
  const src = String(text ?? "").trim().replace(/§/g, "&");
  let html = "";
  let buffer = "";
  let color = null;
  let styles = new Set();

  const flush = () => {
    if (!buffer) return;
    const css = [...styles].filter((code) => STYLES[code]).map((code) => STYLES[code]);
    const deco = [...styles].filter((code) => DECORATIONS[code]).map((code) => DECORATIONS[code]);
    if (color) css.push(`color:${color}`);
    if (deco.length) css.push(`text-decoration:${deco.join(" ")}`);
    html += css.length ? `<span style="${css.join(";")}">${escapeHtml(buffer)}</span>`
      : escapeHtml(buffer);
    buffer = "";
  };

  for (let i = 0; i < src.length; i += 1) {
    const code = src[i + 1]?.toLowerCase();
    if (src[i] === "\\" && code === "&") {
      buffer += "&";
      i += 1;
    } else if (src[i] === "&" && /^[0-9a-fk-or]$/.test(code)) {
      flush();
      i += 1;
      if (COLORS[code] || code === "r") {
        color = LIFTED[code] || COLORS[code] || null;
        styles = new Set();
      } else {
        styles.add(code);
      }
    } else {
      buffer += src[i];
    }
  }
  flush();
  return html;
}

function plain(text) {
  return String(text ?? "").replace(/[&§][0-9a-fk-or]/gi, "").trim();
}
