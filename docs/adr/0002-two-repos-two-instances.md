# Two Repos and two Instances

Each Entry has its own Repo and its own Instance. The ILMU Repo is built first. It runs the ILMU Instance on rxlee.com, which uses the ILMU API and offers Bahasa Melayu. On 4 Dec the Santai Repo is created from the ILMU Repo with its full history, and it is published to Santai the same day, to find Santai hosting problems while there is still time to fix them. Until Jom Bina submission, every ILMU Repo commit is merged into the Santai Repo. The Santai Repo's own changes stay small (the name and the AI configuration) so those merges stay clean. After submission the Santai Repo carries on alone. It is hosted on Santai and uses Santai AI.

## Considered options

- **One Instance that switches from ILMU AI to Santai AI on submission day.** Rejected for two reasons. Santai Hack Week judges "artifacts that you build on" Santai, so the Santai Entry must be hosted there. Jom Bina judging runs from 9 to 14 Dec, so a switch at the Santai deadline (9 Dec) would change the app while ILMU judges are using it.
- **One Repo with two configurations.** Rejected by the Team. Separate Repos keep each Entry's name, history and late changes independent.
- **Creating the Santai Repo only at Jom Bina submission (8 Dec).** Rejected because it would leave about 25 hours for all the Santai-specific work. Several Santai hosting limits are unknown, and hitting one of them on deadline day would put the Santai Entry at risk.

## Consequences

- The ILMU Repo is tagged `jom-bina-submission` at Jom Bina submission. After that it takes only fixes that keep the ILMU Instance working. This lasts until 14 Dec, or until the January finals if the ILMU Entry reaches the Top 10.
- Code that is not specific to one Instance, including a generic adapter for Anthropic-compatible AI APIs, is written in the ILMU Repo, so merging it into the Santai Repo is clean.
- Each Instance has its own database. The Real User's Groups exist only in the ILMU Instance, so the Santai Entry's demo uses Sample Groups.
- Google and Microsoft sign-in must allow both Instances' addresses as redirects.
- The ILMU Instance must stay up until 14 Dec, and until the January finals if the ILMU Entry reaches the Top 10.
