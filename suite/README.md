# Suite shared files (the master copies)

Files every app in the suite keeps an identical copy of. This folder holds the
master; each repo's CI runs `check-shared.sh`, which fails when a copy differs.

| Master | Copy in each repo | Where |
|---|---|---|
| `LAUNCHER-INTEGRATION.md` | `LAUNCHER-INTEGRATION.md` | every repo |
| `auth-handoff.tsx` | `app/_components/auth-handoff.tsx` | cookie-auth apps (Tax, Insurance, Recipes, Media) |

To change one: edit it here and merge, then in each repo run

    curl -fsSL https://raw.githubusercontent.com/danielmlevy1/assistant-kit/main/suite/check-shared.sh -o /tmp/cs.sh && bash /tmp/cs.sh --fix

and commit the result. Never edit a repo's copy on its own. These files are not
part of the npm package (`files` is `dist` only).
