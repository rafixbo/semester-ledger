# Contributing to SemesterLedger

Thanks for helping students keep their semester money alive. This project
is small, dependency-free, and readable — contributions should keep it
that way.

## Ground rules

- **Zero runtime dependencies.** Do not add packages to `package.json`.
  If the Node >= 22 standard library can do it, that is how we do it.
- **Money is integer minor units.** No floats for amounts, anywhere.
  Parse and format only at the edges (`src/core/money.js`).
- **No bank/mobile-money integration.** Manual records and CSV import are
  the model. Credential-based sync, scraping, and unofficial APIs are out
  of scope permanently.
- **English only** in code, comments, UI strings, and docs.
- **Core stays pure.** Domain logic in `src/core/` takes plain records and
  returns plain records — no I/O, no database, no HTTP. That is what
  makes it unit-testable.

## Getting set up

Requires Node.js >= 22. Nothing to install.

```bash
git clone https://github.com/rafixbo/semester-ledger.git
cd semester-ledger
node src/cli.js demo     # seeded demo data on http://localhost:4321
npm test                 # node --test
npm run lint             # syntax + TODO/FIXME + secret-pattern checks
```

Demo login: `demo@semesterledger.local` / `demo1234` (demo seed only).

## Making a change

1. Open an issue first for anything larger than a bug fix, so we can agree
   on scope before you write code.
2. Branch from `main`, keep the change focused, and match the existing
   style: small modules, explicit names, comments that explain *why*.
3. Add or update tests in `test/` for any core-logic or API change. Bug
   fixes should include a regression test that fails without the fix.
4. Update the docs your change touches: `docs/API.md` for endpoints,
   `docs/USER-GUIDE.md` for features, `CHANGELOG.md` under an
   "Unreleased" heading.
5. Run `npm run lint && npm test` and the CLI smoke checks
   (`node src/cli.js version`, `node src/cli.js doctor`) before pushing.
6. Open a pull request describing what changed, why, and how you tested
   it. CI runs lint and tests on Node 22 and 24, plus a Docker build.

## Especially welcome contributions

- **Import templates** for more mobile-money and bank statement CSV
  formats, with a sanitized sample file in `examples/`.
- **Translations** of the UI and user guide.
- Accessibility fixes in the PWA (keyboard flow, contrast, screen-reader
  labels).
- Analytics views that answer a real student question.

## Reporting bugs

Include: what you did, what you expected, what happened, your Node version
(`node --version`), and how you run it (direct, Docker, Compose). Never
paste a real database file, session cookie, or password into an issue.
For security issues, see [SECURITY.md](SECURITY.md) — do not file them
publicly.

## License

By contributing, you agree that your contributions are licensed under the
[MIT License](LICENSE).
