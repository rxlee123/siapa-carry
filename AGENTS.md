# Siapa Carry?

Use the terms in `CONTEXT.md` for names in code, UI text and commit messages. Read `docs/adr/` before changing how the app is hosted or deployed, or how code moves between the two Repos.

- All user-facing text goes through `t()`, with keys in `locales/en.json`. ILMUcode maintains `locales/ms.json`; a missing Bahasa Melayu key falls back to English.
- Secrets go in `.env` and the database in `data/`. Both are gitignored, so API keys, Members' data and uploaded Briefs never reach the repo.
- Two machines push to `main`. Pull before starting, and push small commits.
- A commit made with ILMUcode ends its subject line with `(ILMUcode)`.
