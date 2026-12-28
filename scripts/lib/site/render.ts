import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
    categoryClass,
    categoryLabel,
    categoryLines,
    chapterLines,
    colorCss,
    countQuests,
    lineData,
    lineIds,
    needLines,
    packLines,
    token,
    type Line,
    type LineMap,
} from "./lines.ts";
import { compareCopies, matchProjects, type SharedProject } from "./match.ts";
import { mapNeeds, type Need, type Needs } from "./needs.ts";
import {
    configFileCount,
    typeCounts,
    typeLabel,
    type ConfigGroup,
    type Page,
    type ProjectEntry,
} from "./page.ts";
import type { Chapter, Quest, QuestLink } from "./quests.ts";
import {
    capitalize,
    countAll,
    escapeHtml as e,
    inARow,
    nameKey,
    plural,
    quoteUrl,
    singular,
    sortBy,
} from "./text.ts";
import { countThemes, mainMods, mapThemes, PLAIN_CATEGORIES, type Theme } from "./themes.ts";

/**
 * Turns page data into HTML. A page opens with the pack's themes as metro lines: the mods that
 * define a theme are the stops on its line, and the ring around a mod shows every line it is on. On
 * the front page the packs are the lines. The full list follows.
 */

export const TEMPLATES = join(import.meta.dirname, "..", "..", "..", "templates", "site");

/** A list this long gets a heading per letter, and a strip to jump between them. */
export const MIN_LETTERED = 40;
/** The background mixes the colours of this many lines. */
const MESH_COLORS = 5;
/** A folder with this many config files gets a heading of its own. */
const MIN_FOLDER = 3;

const VIEWS =
    '<div class="views" role="group" aria-label="Group mods by">' +
    '<button type="button" data-view="" aria-pressed="true">Categories</button>' +
    '<button type="button" data-view="needs" aria-pressed="false">Dependencies</button></div>';

const SIDES =
    '<select id="side" class="pick" aria-label="Needed on"><option value="">Any side</option>' +
    '<option value="CLIENT">Needed on client</option>' +
    '<option value="SERVER">Needed on server</option>' +
    '<option value="BOTH">Needed on both</option></select>';

// site.js adds the packs, and enables both once a pack is chosen.
const COMPARE =
    '<select id="with" class="pick" aria-label="Compare with" disabled>' +
    '<option value="">To compare, choose a pack</option></select>' +
    '<button id="swap" class="plain" type="button" hidden>Swap</button>';

/** Fills the {{fields}} of a template. Checks the template, because the values may hold {{word}} too. */
export function fillTemplate(template: string, values: Record<string, string>): string {
    return template.replace(/\{\{([a-z_]+)\}\}/g, (_, field: string) => {
        if (!Object.hasOwn(values, field)) throw new Error(`Unknown page template field: ${field}`);
        return values[field]!;
    });
}

function fillPage(name: string, values: Record<string, string>): string {
    const read = (file: string) => readFileSync(join(TEMPLATES, file), "utf8");
    const css = read("site.css") + colorCss();
    return fillTemplate(read(name), { ...values, css, script: read("site.js") });
}

const count = (number: number): string => `<span class="n">${number}</span>`;

function external(url: string, label: string, name?: string): string {
    const title = name === undefined ? "" : ` aria-label="${e(name)}"`;
    // The page opens links in a new tab through its base element.
    return `<a href="${e(url)}"${title}>${e(label)}</a>`;
}

function renderMesh(classes: string[]): string {
    const colors = classes.slice(0, MESH_COLORS);
    const blobs = Array.from(
        { length: colors.length ? MESH_COLORS : 0 },
        (_, at) => `<i style="--m:var(--${colors[at % colors.length]})"></i>`,
    );
    return `<div class="mesh" aria-hidden="true">${blobs.join("")}</div>`;
}

const percent = (value: number): string => `${Number(value.toPrecision(4))}%`;

/** Leaves out what authors add after the name, such as "(JEI)" or " - Dynamic Lights". */
const shortName = (name: string): string => name.split(/ [-–|([]/)[0]!.trim() || name;

function renderIcon(project: ProjectEntry): string {
    // The initials show while the image loads, and stay if it fails.
    const image = project.iconUrl ? `<img src="${e(project.iconUrl)}" alt="" loading="lazy">` : "";
    return `<span class="icon" aria-hidden="true">${e(project.monogram)}${image}</span>`;
}

/** One mod on a line. Its ring has a part for each line it is on, given as their colours. */
function renderStop(project: ProjectEntry, colors: readonly string[]): string {
    const share = 100 / colors.length;
    const parts = colors.map(
        (color, at) => `var(--${color}) ${percent(at * share)} ${percent((at + 1) * share)}`,
    );
    const isShared = colors.length > 1;
    const ring = isShared ? ` style="--ring:conic-gradient(${parts.join(",")})"` : "";
    const inside =
        `<span class="disc"${ring}>${renderIcon(project)}</span>` +
        `<span class="stop-name">${e(shortName(project.name))}</span>`;
    // The script lights up the same mod on its other lines.
    const mod = isShared && project.slug ? ` data-mod="${e(project.slug)}"` : "";
    const [link] = project.links;
    return link
        ? `<li><a class="stop" href="${e(link.url)}"${mod}>${inside}</a></li>`
        : `<li><span class="stop"${mod}>${inside}</span></li>`;
}

const moreStops = (rest: number, owner: string): string =>
    `<span class="disc">+${rest}</span>` +
    `<span class="stop-name">more<span class="vh"> in ${e(owner)}</span></span>`;

function renderTheme(projects: ProjectEntry[], theme: Theme): string {
    const line = token(theme.category);
    const label = categoryLabel(theme.category);
    const stops = theme.mods.map((mod) => {
        const categories = projects[mod]!.categories.filter((c) => !PLAIN_CATEGORIES.includes(c));
        return renderStop(projects[mod]!, categories.map(categoryClass));
    });
    const rest = theme.count - theme.mods.length;
    if (rest > 0) {
        // Only a script can filter the list.
        const more = moreStops(rest, label);
        stops.push(
            `<li class="rest"><button type="button" class="stop" data-choose="${line}">${more}</button></li>`,
        );
    }
    return (
        `<section class="theme ${categoryClass(theme.category)}"><h2><button type="button" class="pill" ` +
        `data-choose="${line}" disabled>${e(label)} ${count(theme.count)}</button></h2>` +
        `<ul class="stops">${stops.join("")}</ul></section>`
    );
}

/** The quests as one line, with a stop for each chapter in the order of play. */
function renderRoute(chapters: Chapter[], map: LineMap): string {
    const classes = chapters.map(({ id }) => map.lines[map.positions.get(id)!]!.css);
    const stops = chapters.map(
        ({ id, title, quests }, at) =>
            `<li><a class="stop ${classes[at]}" href="#quest/${e(id)}" target="_self"><span class="disc">` +
            `${quests.length}</span><span class="stop-name">${e(title)}</span></a></li>`,
    );
    // A gradient needs two colours.
    const colors = (classes.length > 1 ? classes : [...classes, ...classes]).map(
        (css) => `var(--${css})`,
    );
    return (
        `<section class="theme route" style="--run:linear-gradient(90deg,${colors.join(",")})"><h2><button type="button" ` +
        `class="pill" data-go="quests" disabled>Quests ${count(countQuests(chapters))}</button></h2>` +
        `<ul class="stops">${stops.join("")}</ul></section>`
    );
}

function renderNetwork(page: Page, themes: Theme[], chapterMap: LineMap): string {
    const lines = themes.map((theme) => renderTheme(page.projects, theme));
    if (page.chapters.length) lines.push(renderRoute(page.chapters, chapterMap));
    if (lines.length === 0) return "";
    const label = `What ${e(page.name)} is about`;
    return `<section class="network" id="network" aria-label="${label}">\n${lines.join("\n")}</section>`;
}

const describeVersions = (page: Page): string =>
    `${page.version === null ? "Not released yet" : `Version ${page.version}`}, ` +
    `Minecraft ${page.mcVersion}, ${page.loader}`;

/** The number of projects of each type, and of quests. */
function describeContents(page: Page): string {
    const parts = typeCounts(page.projects).map(([type, number]) => {
        const label = typeLabel(type).toLowerCase();
        return `${number} ${number === 1 ? singular(label) : label}`;
    });
    if (page.chapters.length) parts.push(plural(countQuests(page.chapters), "quest"));
    return parts.join(", ") || "No projects yet";
}

/** What the pack holds, then what it is about unless its own tagline says that. */
function describeSummary(page: Page, themes: Theme[]): string {
    const mods = page.projects.filter((project) => project.type === "MOD").length;
    const { chapters } = page;
    const parts = [
        ...(mods ? [plural(mods, "mod")] : []),
        ...(chapters.length
            ? [`${plural(countQuests(chapters), "quest")} in ${plural(chapters.length, "chapter")}`]
            : []),
    ];
    const sentences = parts.length ? [`${inARow(parts, "and")}.`] : [];
    if (themes.length && page.tagline === undefined) {
        const names = themes.slice(0, 3).map((t) => categoryLabel(t.category).toLowerCase());
        const are = themes.length === 1 ? "theme is" : "themes are";
        sentences.push(`The biggest ${are} ${inARow(names, "and")}.`);
    }
    return sentences.join(" ");
}

function renderAbout(page: Page): string {
    const parts = [
        ...(page.tagline === undefined ? [] : [`<p class="tagline">${e(page.tagline)}</p>`]),
        ...page.description.map((paragraph) => `<p>${e(paragraph)}</p>`),
    ];
    if (page.links.length) {
        const links = page.links.map(({ url, label }) => external(url, label));
        parts.push(`<p class="actions">${links.join("")}</p>`);
    }
    return parts.length ? `<div class="about">${parts.join("")}</div>` : "";
}

type Section = { id: string; label: string; count: number; body: string };

function renderTabs(sections: Section[]): string {
    if (sections.length < 2) return "";
    const tabs = sections.map(
        (section, at) =>
            `<button type="button" class="tab" data-tab="${section.id}" aria-pressed="${at === 0}">` +
            `${e(section.label)} ${count(section.count)}</button>`,
    );
    return `<div class="tabs" role="group" aria-label="Show">${tabs.join("")}</div>`;
}

const renderSection = (section: Section, owner: string): string =>
    `<section class="section" data-section="${section.id}" aria-label="${e(section.label)} in ${e(owner)}">` +
    `<h2>${e(section.label)} ${count(section.count)}</h2>\n${section.body}</section>`;

const renderSearch = (words: string): string =>
    `<div class="find" role="search"><input id="q" class="search" type="search" placeholder="${e(words)}" ` +
    `aria-label="${e(words)}" autocomplete="off" spellcheck="false"></div>`;

function renderTools(lineName: string, everything: string, map: LineMap, extra: string): string {
    // site.js adds the lines, because they differ between the lists.
    const lines = map.lines.length
        ? `<select id="line" class="pick" aria-label="${lineName}"><option value="">${everything}</option></select>`
        : "";
    return (
        `<div class="tools" id="tools">${lines}${extra}` +
        '<label class="switch"><input id="compact" type="checkbox" autocomplete="off">Compact</label></div>\n' +
        '<div class="strip" id="strip" role="group" aria-label="Jump to letter" hidden></div>'
    );
}

const renderList = (rows: string[]): string =>
    `<div class="list"><ul>\n${rows.join("\n")}\n</ul></div>`;

/** What sorts before A or after Z shares one heading, so that no heading comes twice. */
function letterOf(name: string): string {
    const first = nameKey(name)[0].slice(0, 1);
    if (first < "a") return "#";
    return first <= "z" ? first.toUpperCase() : "Other";
}

/** Puts a heading before the first row of each letter if the list is long. */
function withLetters(rows: string[], names: string[], note = ""): string[] {
    if (rows.length < MIN_LETTERED) return rows;
    return rows.flatMap((row, at) => {
        const letter = letterOf(names[at]!);
        if (at > 0 && letter === letterOf(names[at - 1]!)) return [row];
        const extra = at === 0 && note ? `<p class="note">${e(note)}</p>` : "";
        return [`<li class="letter"><h3 tabindex="-1">${letter}</h3>${extra}</li>`, row];
    });
}

function renderRow(
    project: ProjectEntry,
    o: { attributes: string; needs?: string; categories?: string; side: string; links: string },
): string {
    const description = project.description
        ? `<p class="desc">${e(project.description)}</p>`
        : '<p class="desc none">No description available</p>';
    // The name leads to the project's own page, on every page of the site.
    const [link] = project.links;
    const name = link
        ? `<a class="name" href="${e(link.url)}" target="_blank">${e(project.name)}</a>`
        : `<span class="name">${e(project.name)}</span>`;
    const categories = o.categories ? `<p class="cats">${o.categories}</p>` : "";
    return (
        `<li class="row" data-item${o.attributes}>${renderIcon(project)}` +
        `<div class="what">${name}${description}${o.needs ?? ""}</div>${categories}` +
        `<span class="side">${o.side}</span><span class="links">${o.links}</span></li>`
    );
}

/** What the script needs to draw and group a row, and the address of the row. */
function needAttributes(need: Need, needs: Needs): string {
    const idOf = (position: number) => needs.byPosition.get(position)!.id;
    const id = need.dependents ? ` data-id="${need.id}"` : "";
    // Direct needs come first, in the order of the row's text.
    const all = [...need.direct, ...need.indirect].map(idOf).join(" ");
    const wanted = need.direct.length ? ` data-needs="${all}"` : "";
    const under = need.group === undefined ? "" : ` data-under="${idOf(need.group)}"`;
    return ` id="mod/${need.id}"${id}${wanted}${under}`;
}

/** The links lead to the rows. With the script, they lead to the groups of the Dependencies view. */
function renderNeeds(projects: ProjectEntry[], need: Need, needs: Needs): string {
    const parts: string[] = [];
    if (need.direct.length) {
        const names = need.direct.map((at) => {
            const address = `#mod/${needs.byPosition.get(at)!.id}`;
            return `<a href="${address}" target="_self">${e(projects[at]!.name)}</a>`;
        });
        parts.push(`<span>Needs ${names.join(", ")}</span>`);
    }
    if (need.dependents) {
        const by = `Needed by ${plural(need.dependents, "mod")}`;
        parts.push(`<span><a class="by">${by}</a></span>`);
    }
    return parts.length ? `<p class="needs">${parts.join(" ")}</p>` : "";
}

function renderProjects(page: Page, type: string, map: LineMap, needs: Needs): string[] {
    const isMod = type === "MOD";
    const entries = [...page.projects.entries()].filter(([, project]) => project.type === type);
    const rows = entries.map(([position, project]) => {
        const need = needs.lines.length ? needs.byPosition.get(position) : undefined;
        const side = capitalize(project.side);
        const inOrder = sortBy(project.categories, (c) => [map.positions.get(c) ?? 0, c]);
        const lines = isMod ? ` data-lines="${e(lineIds(map, project.categories))}"` : "";
        return renderRow(project, {
            attributes: ` data-side="${e(project.side)}"${need ? needAttributes(need, needs) : ""}${lines}`,
            needs: need && renderNeeds(page.projects, need, needs),
            categories: isMod
                ? inOrder
                      .map((c) => `<span class="${categoryClass(c)}">${e(categoryLabel(c))}</span>`)
                      .join("")
                : "",
            // Most projects are needed on both sides, so only the others are marked.
            side:
                project.side === "BOTH"
                    ? '<span class="vh">Needed on: Both</span>'
                    : `<span class="vh">Needed on: </span>${e(side)}`,
            links:
                project.links
                    .map(({ url, label }) => external(url, label, `${project.name} on ${label}`))
                    .join("") || '<span class="nolink">No page</span>',
        });
    });
    const names = entries.map(([, project]) => project.name);
    return withLetters(rows, names, "No mark: needed on both");
}

function renderSteps(label: string, values: string[], css = ""): string {
    const kind = css ? ` class="${css}"` : "";
    const steps = values.map((value) => `<dd${kind}>${value}</dd>`).join("");
    return values.length ? `<div><dt>${label}</dt>${steps}</div>` : "";
}

/** What comes before a quest, or rules it out. */
function renderQuestLink(link: QuestLink, names: Map<string, string>): string {
    // Every other link on the page opens a new tab.
    const targets = link.targets.map(
        (target) => `<a href="#quest/${e(target)}" target="_self">${e(names.get(target)!)}</a>`,
    );
    if (link.kind === "exclusive") return renderSteps("Rules out", [inARow(targets, "and")]);
    if (link.kind === "min")
        return renderSteps("After", [`${link.count} of ${targets.join(", ")}`]);
    return renderSteps("After", [inARow(targets, link.kind === "any" ? "or" : "and")]);
}

function renderQuest(quest: Quest, line: Line, names: Map<string, string>): string {
    const optional = quest.optional ? '<span class="tag">Optional</span>' : "";
    const description = quest.description.map((text) => `<p class="desc">${e(text)}</p>`).join("");
    // Keeps a number on one line with its item.
    const rewards = e(quest.rewards.join(", ")).replaceAll(" × ", "&nbsp;×&nbsp;");
    const steps = [
        renderSteps(quest.tasks.length === 1 ? "Task" : "Tasks", quest.tasks.map(e), "task"),
        renderSteps("Rewards", rewards ? [rewards] : [], "reward"),
        ...quest.links.map((link) => renderQuestLink(link, names)),
    ].join("");
    return (
        `<li class="row quest" data-item id="quest/${e(quest.id)}" data-lines="${e(line.id)}">` +
        `<div class="what"><h4 class="name" tabindex="-1">${e(quest.title)}</h4>${optional}${description}` +
        `${steps && `<dl>${steps}</dl>`}</div></li>`
    );
}

function renderQuests(chapters: Chapter[], map: LineMap): string {
    const names = new Map([
        ...chapters.map(({ id, title }) => [id, `all of ${title}`] as const),
        ...chapters.flatMap(({ quests }) => quests.map(({ id, title }) => [id, title] as const)),
    ]);
    const rows = chapters.flatMap(({ id, title, quests }) => {
        const line = map.lines[map.positions.get(id)!]!;
        const heading =
            `<li class="group ${line.css}" id="quest/${e(id)}"><h3 tabindex="-1">${e(title)} ` +
            `${count(quests.length)}</h3></li>`;
        return [heading, ...quests.map((quest) => renderQuest(quest, line, names))];
    });
    return renderList(rows);
}

/** Lists the files, with a heading for each folder that holds several. */
function renderFiles({ files }: ConfigGroup): string {
    const folderOf = (file: string) => file.slice(0, Math.max(file.indexOf("/"), 0));
    const sizes = countAll(files.map(folderOf));
    const isLarge = (folder: string) => folder !== "" && sizes.get(folder)! >= MIN_FOLDER;
    const loose = files
        .filter((file) => !isLarge(folderOf(file)))
        .map((file) => `<li data-item data-counted>${e(file)}</li>`);
    // Each file keeps its whole path for the search and for screen readers.
    const folders = [...sizes.keys()].filter(isLarge).map((folder) => {
        const inside = files
            .filter((file) => folderOf(file) === folder)
            .map((file) => e(file.slice(folder.length + 1)))
            .map(
                (file) =>
                    `<li data-item data-counted><span class="vh">${e(folder)}/</span>${file}</li>`,
            );
        return `<div class="folder" data-group><h4>${e(folder)} ${count(inside.length)}</h4><ul>${inside.join("")}</ul></div>`;
    });
    return (
        (loose.length ? `<ul>${loose.join("")}</ul>` : "") +
        (folders.length ? `<div class="folders">${folders.join("")}</div>` : "")
    );
}

function renderConfigs(page: Page): string {
    const highlights = page.configs.map(({ name, description, tags, file }) => {
        const marks = tags.map((tag) => `<span class="tag">${e(tag)}</span>`).join("");
        const path = file === undefined ? "" : `<code>${e(file)}</code>`;
        return `<li data-item><strong>${e(name)}</strong>${marks}<p>${e(description)}</p>${path}</li>`;
    });
    const groups = page.configGroups.map(
        (group) =>
            `<div class="files" data-group><h3>${e(group.name)} ${count(group.files.length)}</h3>` +
            `${renderFiles(group)}</div>`,
    );
    const curated = highlights.length ? `<ul class="highlights">${highlights.join("")}</ul>` : "";
    return `<div class="configs">${curated}${groups.join("")}</div>`;
}

function renderHome(page: Page, canCompare: boolean): string {
    const compare = canCompare
        ? `<a href="../index.html#line=${page.id}" target="_self">Compare</a>`
        : "";
    return `<nav class="home" aria-label="Site">${compare}<a href="../index.html" target="_self">All packs</a></nav>`;
}

/** Renders one pack. The links lead to the front page, and to a comparison there. */
export function renderPage(page: Page, links: { home?: boolean; compare?: boolean } = {}): string {
    const { projects, chapters } = page;
    const lineMap = categoryLines(projects.filter((project) => project.type === "MOD"));
    const needs = mapNeeds(projects);
    const needMap = needLines(projects, needs);
    const themes = mapThemes(projects, needs);
    const chapterMap = chapterLines(chapters);
    const quests = countQuests(chapters);
    const configs = configFileCount(page);

    const sections = typeCounts(projects).map(([type, number]): Section => ({
        id: token(type),
        label: typeLabel(type),
        count: number,
        body: renderList(renderProjects(page, type, lineMap, needs)),
    }));
    if (quests) {
        // Directly after the mods, if there are any.
        const body = renderQuests(chapters, chapterMap);
        const place = sections[0]?.id === "mod" ? 1 : 0;
        sections.splice(place, 0, { id: "quests", label: "Quests", count: quests, body });
    }
    if (configs) {
        const body = renderConfigs(page);
        sections.push({ id: "config", label: "Config files", count: configs, body });
    }

    const summary = describeSummary(page, themes);
    const platforms = page.platforms.join(" and ");
    const search = `Search ${plural(projects.length, "project")}`;
    const about = page.tagline === undefined ? "" : `${page.tagline} `;
    return fillPage("page.html", {
        title: e(`${page.name}, a Minecraft ${page.mcVersion} modpack`),
        description: e(`${about}${describeContents(page)}. ${describeVersions(page)}.`),
        home: links.home ? renderHome(page, links.compare === true) : "",
        pack_name: e(page.name),
        summary: summary && `<p class="summary">${e(summary)}</p>`,
        // Phones leave the platforms out: every row links to them.
        facts: `${e(describeVersions(page))}<span class="where">, ${e(platforms)}</span>`,
        about: renderAbout(page),
        mesh: renderMesh(themes.map((theme) => categoryClass(theme.category))),
        network: renderNetwork(page, themes, chapterMap),
        search: renderSearch(quests ? `${search} and ${plural(quests, "quest")}` : search),
        tabs: renderTabs(sections),
        tools: renderTools(
            "Category",
            "All mods",
            lineMap,
            SIDES + (needMap.lines.length ? VIEWS : ""),
        ),
        lines: lineData({ "": lineMap, needs: needMap, quests: chapterMap }),
        source: [
            "Descriptions, icons and categories come from Modrinth.",
            "Projects without a Client or Server mark are needed on both.",
            ...(needMap.lines.length
                ? ["Dependencies are those that mod authors list on Modrinth and CurseForge."]
                : []),
            ...(quests ? ["Quests come from the pack's own quest book."] : []),
        ].join(" "),
        sections:
            sections.map((section) => renderSection(section, page.name)).join("\n") ||
            '<p class="nothing">This pack has no projects yet.</p>',
    });
}

/** What sets the pack apart: its tagline, or else what its mods are most often about. */
function renderPackThemes(page: Page): string {
    if (page.tagline !== undefined) return `<span>${e(page.tagline)}</span>`;
    const top = countThemes(page.projects)
        .slice(0, 3)
        .map(([category, number]) => `${number} ${categoryLabel(category).toLowerCase()}`);
    return top.length ? `<span>Includes ${e(inARow(top, "and"))} mods</span>` : "";
}

/** One pack on the front page. `holders` has the colours of the packs that hold a project, by key. */
function renderPackLine(page: Page, line: Line, holders: Map<string, string[]>): string {
    const mods = mainMods(page.projects, mapNeeds(page.projects)).map((at) => page.projects[at]!);
    const stops = mods.map((mod) => renderStop(mod, holders.get(mod.keys[0] ?? "") ?? []));
    const address = `${page.id}/index.html`;
    const rest = page.projects.length - mods.length;
    if (rest > 0) {
        stops.push(
            `<li class="rest"><a class="stop" href="${address}">${moreStops(rest, page.name)}</a></li>`,
        );
    }
    return (
        `<section class="theme pack ${line.css}"><h2><a class="pill" href="${address}">${e(line.label)}</a></h2>` +
        `<p class="pack-facts"><span class="holds">${e(describeContents(page))}</span>${renderPackThemes(page)}` +
        `<span>${e(describeVersions(page))}</span></p>` +
        `<ul class="stops">${stops.join("")}</ul></section>`
    );
}

/** What the script needs to compare two packs, besides which packs have the project. */
function copyAttributes({ project, packs, copies, keys }: SharedProject): string {
    const all = packs.map(({ id }) => [id, copies.get(id)!] as const);
    const isSame = all.every(([, one], at) =>
        all.slice(at + 1).every(([, other]) => compareCopies(one, other) === "same"),
    );
    let attributes = "";
    if (!isSame) {
        // Hashes stay out of the page. A number says as much: which packs have the same file in this row.
        const counts = countAll(all.flatMap(([, copy]) => [...copy.files]));
        const shared = [...counts.keys()].filter((file) => counts.get(file)! > 1).sort();
        const numbers = (files: Set<string>) =>
            shared.flatMap((file, number) => (files.has(file) ? [number] : []));
        const data = Object.fromEntries(
            all.map(([id, copy]) => [id, [copy.version, ...numbers(copy.files)]]),
        );
        attributes = ` data-copies="${e(JSON.stringify(data))}"`;
    }
    const isOn = (platform: string) => [...keys].some((key) => key.startsWith(`${platform} `));
    if (project.type === "MOD" && !isOn("modrinth")) {
        // The script says so when nothing connects such a mod with another build of it.
        attributes += ` data-only="${isOn("curseforge") ? "curseforge" : "own"}"`;
    }
    return attributes;
}

function renderShared(item: SharedProject, map: LineMap): string {
    const { project, packs, copies } = item;
    const ids = packs.map(({ id }) => id);
    const links = ids.map((id) => {
        const line = map.lines[map.positions.get(id)!]!;
        const search = quoteUrl(copies.get(id)!.name);
        return `<a class="${line.css}" href="${id}/index.html#q=${search}">${e(line.label)}</a>`;
    });
    return renderRow(project, {
        attributes: `${copyAttributes(item)} data-lines="${lineIds(map, ids)}"`,
        side: project.type === "MOD" ? "" : e(singular(typeLabel(project.type))),
        links: links.join(""),
    });
}

/** Renders the front page: every listed pack, and every project with the packs that hold it. */
export function renderIndex(pages: Page[]): string {
    const map = packLines(pages);
    const shared = matchProjects(pages);
    const holders = new Map(
        shared.flatMap(({ keys, packs }) => {
            const colors = packs.map(({ id }) => map.lines[map.positions.get(id)!]!.css);
            return [...keys].map((key) => [key, colors] as const);
        }),
    );
    const several = shared.filter(({ packs }) => packs.length > 1).length;
    const summary = `${plural(pages.length, "pack")} with ${plural(shared.length, "project")}.`;
    const rows = withLetters(
        shared.map((item) => renderShared(item, map)),
        shared.map(({ project }) => project.name),
    );
    return fillPage("index.html", {
        title: "Modpacks",
        description: `Minecraft modpacks and what is in them: ${summary}`,
        summary,
        overlap: several ? `${several} of ${shared.length} are in more than one pack.` : "",
        mesh: renderMesh(map.lines.map(({ css }) => css)),
        network: pages.map((page, at) => renderPackLine(page, map.lines[at]!, holders)).join("\n"),
        search: renderSearch(`Search ${plural(shared.length, "project")}`),
        tools: renderTools("Pack", "All packs", map, pages.length > 1 ? COMPARE : ""),
        lines: lineData({ "": map }),
        sections: renderSection(
            { id: "all", label: "All projects", count: shared.length, body: renderList(rows) },
            "these packs",
        ),
    });
}
