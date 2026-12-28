# Publish pack pages

Use this when you want a public website that shows what is in each pack: its mods by theme, their dependencies, the quests and the config files, with a front page that compares packs.

## Build the pages

```sh
task site:build
```

This writes `site/index.html` and a page for each pack to `site/<id>/`. Open `site/index.html` in a browser; no server is needed. `task site:build PACK=<id>` writes one page only. `site/` is not in Git.

Names, icons, descriptions and categories come from Modrinth and are kept in `packs/<id>/build/`. Add `-- --refresh-meta` to fetch them again. The version is the pack's latest release tag; a pack without one says "Not released yet".

## Add your own words

Everything works without it, but `packs/<id>/site.json` adds text to a page. Every field is optional:

```json
{
    "tagline": "Quiet harbours and strange magic",
    "description": "First paragraph.\n\nSecond paragraph.",
    "links": [{ "label": "Discord", "url": "https://example.com/invite" }],
    "configs": [
        {
            "name": "Slower hunger",
            "description": "Food lasts longer than in vanilla.",
            "tags": ["Balance"],
            "file": "config/some-mod.toml"
        }
    ],
    "listed": true
}
```

- `links` must be `https`.
- `configs` puts changes you are proud of above the file list. `file` must be a file that the pack ships.
- `"listed": false` leaves the pack out of the site. `task site:build PACK=<id>` still builds its page for you.

`task packs:new` does not copy `site.json`.

## Quests

If the pack ships Ember's Questing and its quests, the page has a tab for them. Hidden quests are left out. The item names come from the mods' jars, so they are kept in `packs/<id>/site-names.json`, which you commit. When the build warns about missing names, read them again:

```sh
task setup PACK=<id>
task site:build PACK=<id> -- --refresh-names
```

The game's own names come from the server that `task world:pregen` leaves behind. Without one, add `--minecraft-jar <file>` with the client jar from your launcher.

## Publish on GitHub Pages

In your GitHub repository, open Settings, Pages and set **Source** to **GitHub Actions**. From then on `site.yml` publishes the pages on every push to `main` that changes a pack. To publish without a push, run the Site workflow by hand.

## What becomes public

Project names and links, each project's version on the comparison, config file paths, visible quests, and the text in `site.json`. Not on the pages: the contents of config files, files that Git ignores, jar names and hashes, mods with `"export": false`, `README.md` and `NOTES.md`, and hidden quests.

Icons load from Modrinth's servers when somebody opens a page.

## Verify it worked

`task site:build` prints the path of each page and no `Warning:` lines. After a push to `main`, the Site run in the Actions tab shows the address of the site in its `deploy` job.
