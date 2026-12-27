# Wrong mod side

Use this when `task doctor` reports a side mismatch, a client crashes with a missing mod, the server crashes loading a client-only mod, or players are told a mod "is not installed on the client".

## Why it happens

Pakku derives each mod's `side` from Modrinth metadata, which does not always match what the mod needs. A mod marked `SERVER` is `client: unsupported` in the `.mrpack`, so the client never loads it.

## Fix

1. Run `task doctor PACK=<id>`. It compares the lock with Modrinth and prints a snippet like:

    ```json
    "projects": {
        "create": { "side": "BOTH" }
    }
    ```

2. Merge that into `projects` in `packs/<id>/pakku.json` (keep existing entries). Or, from `packs/<id>/`, run `java -jar ../../pakku.jar cfg prj -s BOTH <slug>` (the flag goes before the slug).
3. Rebuild: `task build PACK=<id>`.

Explicit overrides on mods Modrinth tags as both-sides are intentional and are not flagged. `export_server_side_projects_to_client` is `false` by default and Pakku does not write default values to `pakku.json`.

Last resort for the server only: list the jar in `MODRINTH_EXCLUDE_FILES` in `server/.env` (or `server/<id>.env`). Prefer fixing `side`, because the published pack stays wrong otherwise.

## Verify it worked

`task doctor PACK=<id>` reports "Mod sides match Modrinth" (or only your intentional overrides), `task build PACK=<id>` succeeds and `task server:smoke PACK=<id>` reaches the ready line.
