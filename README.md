<img src="assets/icon.svg" width="64" height="64" alt="">

# Siapa Carry?

Split a group assignment fairly, and show who did what.

One student pastes or uploads the assignment brief. AI drafts the tasks with effort points. The group claims tasks through one shared link, a bar shows each member's share of the effort, and a receipt at the end shows who did what. That receipt can go to the lecturer or into a peer evaluation form.

Built for [ILMUcode: Jom Bina](https://hackathon.ilmu.ai/competitions/2) (YTL AI Labs), 1–8 December 2026. Status: in development.

- [CONTEXT.md](CONTEXT.md): the terms this repo uses
- [docs/adr/](docs/adr/): decisions and the reasons for them

## Running locally

See [`.env.example`](.env.example) for the available environment variables.

```bash
bun install
cp .env.example .env
bun dev
```

## Credits

Built with ILMUcode and other AI coding tools. Runs on Bun, Hono and SQLite. Task drafting uses the ILMU API.
