# Choosing a mod

Use this when you want to compare mods before you add one to a pack.

## Steps

1. Search Modrinth for mods that fit the pack's Minecraft version and loader:

    ```sh
    task mods:find PACK=<id> -- <query>
    ```

2. Look at a candidate on [ModDex](https://moddex.gg), which joins the Modrinth and CurseForge pages of a mod:

    ```sh
    task mods:info PACK=<id> -- <slug or link>
    ```

3. Add the one you want, then check it:

    ```sh
    task mods:add PACK=<id> -- <slug>
    task doctor PACK=<id>
    ```

## Reading the result

- **Rating**: most mods have few ratings or none. Read the written reviews rather than trust an average of three.
- **Modrinth, CurseForge**: the page and the newest file for the pack's Minecraft version and loader. If the slugs differ, use both in `task mods:link`. Compare the file names first: a page can hold an older version or, rarely, another mod.
- **Conflicts**: only what this mod's own pages declare. Few authors declare any, so "none" is no proof; test the pack.
- **Similar mods**: suggestions for the same version and loader.

A mod whose author blocks downloads outside the CurseForge app still shows a CurseForge page. See [mod not on a platform](mod-not-on-modrinth.md) before you link it.

## With an AI agent

`.mcp.json` gives agents the same data, and reviews, through the `moddex` MCP server. It needs `uv`, which `mise install` provides.

No account is needed. For a higher request limit, create a token on ModDex and set `MODDEX_TOKEN` in `.env` for `task mods:info`, or export it in the shell that starts the agent.

## Verify it worked

`task mods:info PACK=bastionpack -- jei` prints "In the pack yes" and a NeoForge file for each platform.
