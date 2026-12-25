# 06. The Next.js 16 upgrade and refactor

This page explains the upgrade of RxGraph from **Next.js 14.2 / React 18** to **Next.js 16.5 / React 19**, what had to change, how I proved nothing broke,
and what is still open. Read it with [02-what-changed.md](02-what-changed.md) (section 14) and [security.md](security.md).

Two commits on branch `chore/next-16-upgrade`:

| Commit | What |
|---|---|
| `feat(deps): upgrade to Next.js 16.5.3, React 19 and ESLint 10` | the upgrade and the changes it forces |
| `refactor(ui): type caught errors as unknown with a shared errorMessage helper` | one small, safe clean-up |

## 1. Why upgrade at all

`npm audit` reported 11 Next.js advisories and 4 PostCSS advisories (one critical, one high) against Next 14. The report said the only fix was Next 16.
Before this change I had reasoned that the app does not use the affected features (Server Actions, the image optimizer, rewrites). That reasoning
was fine for a coursework demo, but "we are on a vulnerable framework version, here is why it does not matter" is a weak sentence in an interview.
After the upgrade: **`npm audit` reports 0 vulnerabilities** ([results/npm-audit-after-next16.txt](results/npm-audit-after-next16.txt)).

## 2. What had to change (and why)

| # | Change | Why Next 16 forces it | Files |
|---|---|---|---|
| 1 | `middleware.ts` renamed to `proxy.ts`, function renamed `middleware` to `proxy` | Next 16 renamed the convention. Same code, same matcher. It now runs on the Node.js runtime (it used to run on the Edge runtime). `jose` works on both, so the JWT check is unchanged | `proxy.ts` |
| 2 | `cookies()` is now awaited | In Next 16 the request APIs (`cookies`, `headers`, `params`) are asynchronous only | `app/page.tsx` |
| 3 | Route `params` is now a Promise | same reason. `{ params }: { params: Promise<{ id: string }> }` and `(await params).id`. The role check still runs **before** the id is read | `app/api/patients/[id]/route.ts`, `.../analyze-risk/route.ts` |
| 4 | `next lint` replaced by the ESLint command line | Next 16 removed `next lint`. New flat config `eslint.config.mjs` (same rules as before: Next "core-web-vitals", `tests/` and `scripts/` not linted); script is `eslint . --max-warnings=0`. `.eslintrc.json` deleted | `eslint.config.mjs`, `package.json` |
| 5 | React 19 hook rules fixed or annotated | `eslint-config-next@16` turns on the React 19 rule set. Details in section 3 | 8 files |
| 6 | `tsconfig.json` and `next-env.d.ts` rewritten | Next 16 rewrites them on first build (`"jsx": "react-jsx"`, generated route types). Committed as Next wrote them | both |
| 7 | CI: `npm audit` now fails the build on any high or critical advisory | there are none left, so it can be a real gate instead of "report only" | `.github/workflows/ci.yml` |
| 8 | Turbopack | Next 16 builds with Turbopack by default. Nothing to change: this app has no custom webpack config. Build prints `Next.js 16.5.3 (Turbopack)` | none |

Things the migration guide lists that did **not** apply here (checked, nothing to do): no `next/image`, no parallel routes, no AMP, no
`serverRuntimeConfig`, no `unstable_` cache APIs, no Server Actions, no Sass.

## 3. The React 19 lint rules, and what I did with each

ESLint found 13 problems after the upgrade. None is a bug the tests could see; they are style rules from React 19's recommended set.

| Rule | Count | What I did |
|---|---|---|
| `react-hooks/immutability` | 3 | In DBMS Studio three loader functions were called before the line that declares them. I turned them into `function` declarations, which JavaScript hoists. Same behaviour |
| `react-hooks/purity` | 1 | `AddPatientModal` made a random demo MRN with `Math.random()` while rendering. It now uses the lazy form `useState(() => ...)`, so it runs once |
| `react-hooks/set-state-in-effect` | 9 | These are the usual "when the page opens, call `setLoading(true)` and fetch" effects (admin, guides, patient page, navbar, command palette, DBMS Studio). React 19 would rather you use a data-fetching library or event handlers. **I left them as they are**, each with a one-line `eslint-disable-next-line ... -- reason` comment, because rewriting them changes behaviour at runtime and the goal here was "works exactly as before". This is the tracked follow-up in section 6 |

## 4. The refactor

Sixteen places in the browser code wrote `catch (err: any)` and then read `err.message`, which TypeScript could not check. They now write
`catch (err)` and call `errorMessage(err)` from `lib/ui/error-message.ts`. The helper returns the message if there is one and `undefined` if not,
so `errorMessage(err) || 'friendly fallback'` behaves exactly like the old `err.message || 'friendly fallback'`.
What an interviewer hears: "`unknown` is the honest type of something you caught; the helper narrows it once instead of trusting `any` sixteen times."

I deliberately did **not** split the 2,226-line `app/dbms-studio/page.tsx` or rewrite state handling. Those are real improvements but each would
need its own tests; mixing them into a framework upgrade is how upgrades go wrong.

## 5. How I proved it still works

Same machine, same databases (PostgreSQL 16; the test-only fake Neo4j, see [03](03-build-run-test.md)), same commands, before and after:

| Check | Before (Next 14) | After (Next 16) |
|---|---|---|
| secret scan, lint, type check | pass | pass |
| unit tests (TypeScript) | 69 / 69 | **69 / 69** |
| Python tests | 15 / 15 | **15 / 15** |
| integration | 30 / 30 | **30 / 30** |
| auth + RBAC | 26 / 26 | **26 / 26** |
| hardening | 50 / 50 | **50 / 50** |
| browser (Playwright, desktop + mobile) | 8 / 8 | **8 / 8** |
| mutation sanity (deliberate bugs caught) | 10 / 10 | **10 / 10** |
| `npm audit --omit=dev` | 2 groups (1 critical, 1 high) | **0 vulnerabilities** |

Total **198 checks, identical**. I also built the old version next to the new one, logged in as the doctor and the admin, and took screenshots of
the dashboard, patient page, DBMS Studio, alerts, guides, architecture, admin and login at desktop width, plus dashboard and patient at 390 px phone width.
**The screens match**: 6 of the 11 images are pixel-identical, and the rest differ only in things that change on every run: the login page's background
graph is laid out randomly on each load, and the alerts and patient pages show a higher assessment number (#9 instead of #8) because the
test runs created more assessments. One architecture-page pixel differs. No browser console errors on either version.
A clean `npm ci`, lint and type check also pass from a fresh checkout of the branch.

## 6. Still open (honest list)

- Nine fetch-on-mount effects carry a lint exception (section 3). Follow-up: a small `useFetch` hook or React `use()` with Suspense, one page at a time, each with its own test.
- `npm ci` prints peer-dependency warnings about plugins inside `eslint-config-next` that list ESLint 9 as their newest supported version.
  The Next team documents ESLint 10 support from `eslint-config-next@16.4`, and lint passes, so I kept ESLint 10. If it ever misbehaves, `npm i -D eslint@9` is the fallback.
- The Content-Security-Policy still allows inline scripts (Next injects them). The fix, nonces, is the follow-up already listed in [security.md](security.md).
- `docs/reviews/*` are the original course submission papers. They say "Next.js 14" and "Edge middleware" because that was true when they were written, and I did not rewrite history.
- Docker was still not run here; CI is what exercises real PostgreSQL and Neo4j.

## 7. If it goes wrong: rollback

The old code is the merge commit before this branch (`e547338`). `git revert -m 1 <merge commit>` returns to Next 14 in one step. Nothing in the
database or the API contract changed, so no data migration is involved either way.

## 8. Interview version (30 seconds)

"I upgraded the app from Next 14 to 16 to close the open security advisories. The breaking changes were small and mechanical: middleware became proxy,
cookies and route params became async, `next lint` was replaced by plain ESLint, and React 19 added stricter hook rules. I proved nothing changed by
running all 198 checks before and after and comparing screenshots of the old and new builds. npm audit went from a critical finding to zero."
