# GitHub is the main copy of each Repo's code

Code is written outside Santai, by the Team's coding agents and by ILMUcode, and pushed to GitHub. The ILMU Repo is never connected to Santai. For the Santai Repo, Santai only pulls from GitHub and publishes. Nobody edits code inside Santai, and Santai's automatic push to GitHub stays off. We keep auto-push off because it writes commits authored "Santai", and it has been seen pushing a live SQLite database despite `.gitignore`. That would put Members' data in a public repo.

## Consequences

- To update the Santai Instance: push to GitHub, pull into the Santai codebase, then publish.
- Santai pulls only when its copy is "simply behind" GitHub and nobody has the codebase open. A single edit made inside Santai blocks every later pull until it is undone.
- Neither Repo ever commits `data/`, the folder that holds the SQLite database.

Sources: Santai's MCP tool reference (https://help.sant.ai/mcp/tools) for pull and publish, and the commit history of a Santai staff codebase with auto-push on (https://github.com/jeremy-santai/Infinite-Whiteboard).
