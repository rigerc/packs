# /// script
# requires-python = ">=3.11"
# dependencies = ["fastmcp>=4.2,<5", "httpx2", "pyyaml"]
# ///
import json
import os

import httpx2
import yaml
from fastmcp import FastMCP
from fastmcp.server.providers.openapi import MCPType, RouteMap

NAMES = {
    "v2ListAndSearchProjects": "search_projects",
    "v2ShowAProject": "get_project",
    "v2LookUpByExplicitKeysOrALink": "lookup_project",
    "v2BatchLookup": "lookup_projects_batch",
    "v2LookUpAFile": "lookup_file",
    "v2BatchFileLookup": "lookup_files_batch",
    "v2ListAProjectsReviews": "list_project_reviews",
    "v2ListAProjectsFiles": "list_project_files",
    "v2ListAProjectsDependencies": "list_project_dependencies",
    "v2ListAProjectsDependents": "list_project_dependents",
    "v2ListAModpacksContents": "list_modpack_contents",
    "v2ListSimilarProjects": "list_similar_projects",
    "v2ListTheCatalogFilters": "list_catalog_filters",
}

spec = yaml.safe_load(
    httpx2.get("https://moddex.gg/api/docs.openapi", timeout=30).raise_for_status().text
)
# Keep only the endpoints named above.
spec["paths"] = {
    path: item
    for path, item in spec["paths"].items()
    if item.get("get", {}).get("operationId") in NAMES
}

# The YAML has unquoted status codes (200:), which parse as ints; JSON makes them strings.
spec = json.loads(json.dumps(spec, default=str))

token = os.environ.get("MODDEX_TOKEN")
client = httpx2.AsyncClient(
    base_url="https://moddex.gg",
    headers={"Accept": "application/json"}
    | ({"Authorization": f"Bearer {token}"} if token else {}),
    timeout=30,
    follow_redirects=True,  # merged projects answer with a 301
)

mcp = FastMCP.from_openapi(
    openapi_spec=spec,
    client=client,
    name="ModDex",
    mcp_names=NAMES,
    route_maps=[RouteMap(mcp_type=MCPType.TOOL)],
    validate_output=False,
)

if __name__ == "__main__":
    mcp.run()
