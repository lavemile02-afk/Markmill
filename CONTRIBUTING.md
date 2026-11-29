# Contributing

Thank you for helping. Markmill is a small project; please open an issue
before a large change, so we can agree on the approach first.

## Development setup (Windows)

- Node 24 and [uv](https://docs.astral.sh/uv/). No system Python is needed.
- `cd app && npm ci && npm run fetch-uv && npm run dev` starts the app from the
  repository; it installs engines from `engines/` like the released app.
- Checks before a pull request:
  - `cd app && npm run typecheck && node --test scripts/test-*.ts`
  - `python -m unittest discover -s engines/tests` (any Python 3.12+)

See `docs/architecture.md` and `docs/writing-a-tool.md`.

## Rules

- Code, comments, UI text and public docs in English.
- Every dependency and every model: check the licence of the code **and of
  the weights**, and add it to `THIRD_PARTY_LICENSES.md`. No AGPL or GPL
  dependency in the shipped app.
- No Docker, and nothing the user has to install by hand.
- Never a silent failure: count inputs and outputs and report every gap.
- Never commit private or copyrighted documents, recordings, tokens or `.env`
  files, not even as test data. Generate small test files instead.
- Small, focused commits with clear messages in the imperative.

By contributing, you agree that your contribution is licensed under the MIT
licence of the project.
