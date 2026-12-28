# RxGraph UI redesign

Branch `feat/ui-redesign`. Front end only: **no change to the database schema, seed data, API contracts, auth, session,
role or CSRF logic.**

## 1. Audit of the current UI

**Score: 5 / 10.** The data and the graph engine are good and the look has a real identity. A first-time visitor still
has to work too hard, and the landing page makes one claim that is false.

### A factual error, first
The landing hero says *"Warfarin and simvastatin never meet in a table. Amiodarone connects them."* The seeded data
(DDInter) **does** record warfarin with simvastatin, severity **Minor**; the patient page for Robert Vance shows it. The
hero graph leaves Minor pairs out "to keep it readable" and then labels the gap "no documented interaction".

A true example exists in the same data, for the patient behind the headline numbers:

| Leilani Okoro (synthetic, six medicines) | Record in the data |
|---|---|
| hydrochlorothiazide with losartan | **none** |
| hydrochlorothiazide with ibuprofen | Moderate |
| ibuprofen with losartan | Moderate |

"13 chains" also needs care. Her screening returns 12 pair records and 13 chains. Some chains end at a pair that has no
record at all; the others end at a pair whose only record is unrated. So the page says "13 chains through other drugs",
never "13 interactions the table missed".

### What a first-time visitor cannot figure out
- **What to do.** Two hero buttons, then three more cards, then five login cards of near-identical prose.
- **Which patient matters.** The headline example (12 against 25) belongs to a doctor the visitor has to guess.
- **The result.** On the patient page at 1440x900 the graph starts below the fold. Above it: a legend box, hop tabs, a
  view toggle, a play button, severity filters and evidence filters.
- **The words.** "Hop", "candidate pathway", "documented", "hypothesis" all arrive before any result.

### Where navigation fails
- Signed out, "Product" and "Explore graph" both lead to a login wall.
- Signed in, "Product" means "Patients". History is hidden in a hamburger menu. "Admin" is a fifth item.
- "How it works", "System", "Status", "Guide" and "Viva demo guides" overlap.

### Clutter
Ten controls in the top bar (four links, Guide, status pill, Ctrl K hint, username, role badge, hamburger). The status
pill repeats on every page a fact that matters on one. A background gradient drifts forever and explains nothing.
`legacy.css` (1,048 lines) sits under three other stylesheets.

### Mobile
At 390 px the hop tabs on the patient page are clipped mid-word.

Before: [landing](assets/redesign/before-landing-desktop.jpg), [dashboard](assets/redesign/before-dashboard-desktop.jpg),
[patient](assets/redesign/before-patient-desktop.jpg) (mobile: `before-*-mobile.jpg`).

## 2. Information architecture

Navigation follows the work: **Patients → one patient → pair records and chains → explain one.**

| Who | Top bar | Menu |
|---|---|---|
| Visitor | How it works, Under the hood, Sign in | Take the tour, Status, Guides, GitHub |
| Doctor | Patients, Explore, History, Database lab | How it works, Under the hood, Status, Guides, tour, GitHub, Sign out |
| Admin | Console, Patients, Database lab | the same, without History |

- The status pill becomes a dot (the words stay for screen readers); it still links to `/status`.
- The command palette stays on Ctrl/Cmd K; its visible hint goes.
- "Guide" moves into the menu. The browser test that clicks it now opens the menu first.
- No route is removed or renamed, so bookmarks and the README links keep working.

## 3. Story arc and effects

Landing page, one signature effect per beat.

| Beat | What the visitor sees | Effect | What the effect explains |
|---|---|---|---|
| 1. Silence | Two of her drugs and a real pair query that returns 0 rows | the query resolves once | a table lookup has nothing to say |
| 2. Reveal | Scrolling walks the same regimen: pairs, one bridge, two bridges | **scrollytelling** with a pinned graph | each extra hop is what finds more |
| 2b. The chain | hydrochlorothiazide, ibuprofen, losartan light up | **particles** flowing along the chain, coloured by severity | it is a path, read end to end |
| 3. The numbers | 12 against 25, with what the 13 are | **count-up** | the size of the difference |
| 4. A patient | One button opens Leilani's real screening | **magnetic** primary button | this is the next step |
| 5. Proof | Live counts, service status, the test record | none | quiet on purpose |
| 6. Depth | How it works, Under the hood, Database lab | none | |

Inside the product:

| Screen | Change | Effect |
|---|---|---|
| Patients | **Bento** summary where every tile filters or opens something | hover only |
| Patient | Verdict sentence, then graph and findings side by side, a chain explained by default | the particle flow on the selected chain; frosted **glass** on the explanation panel |
| Explore, History, Database lab, Admin | New shell, tokens and spacing; behaviour unchanged | none |

Fallbacks: with `prefers-reduced-motion` the scrolling story is a plain stack of still frames, numbers are final, no
particles, no magnet. Nothing uses WebGL. The graph code is loaded after first paint. Severity keeps its shape
(triangle, diamond, square) and its word, never colour alone.

## 4. Design tokens

The gold-on-deep-blue identity stays; it already reads as this project. It is tightened so colour carries meaning.

| Token | Value | Use |
|---|---|---|
| `--bg` | `#070a12` | page |
| `--surface` | `#0d1524` | panels |
| `--ice` | `#eef1f6` | text |
| `--muted` | `#a3adbd` | secondary text |
| `--gold` | `#deb780` | **only** things you can act on, and the revealed chain's glow |
| severity | `#ef4444`, `#f59e0b`, `#3b82f6` | **only** severity, always with a shape and a word |

Type: Newsreader for the few large statements and figures, Manrope for interface text, JetBrains Mono for queries and
record numbers (all already self-hosted with their OFL files in `app/fonts`). Scale 13 / 15 / 18 / 24 / 36 / 60.
Spacing on a 4 px base. Motion: 120 ms (press), 240 ms (state), 600 ms (reveal), `cubic-bezier(0.2, 0.7, 0.2, 1)`.

## 5. Dependencies

**None added.** `position: sticky` and `IntersectionObserver` do the scrolling story, the existing `d3-force` canvas
engine gets the particles, and the existing count-up hook does the numbers. A motion library would add bytes to do what
30 lines do here.

## 6. Risks and how they are tested

| Risk | Test |
|---|---|
| The landing example drifts from the data again | unit test recomputes it from the curated dataset with the reference graph |
| Scrolling feels hijacked | no wheel or touch handlers; keyboard and anchors checked in the browser |
| Particles cost battery | run only while the chain is on screen and the tab visible; off with reduced motion |
| A redesign breaks a viva demo | Database lab logic untouched; existing integration and browser tests |
| Selector churn hides a regression | keep existing test ids; change a test only where the interface moved |

## 7. Critique of this plan, and what was cut

Read as a sceptical design lead:

- **Liquid distortion between pair and graph view: cut.** It smears the one comparison the visitor needs to make. The
  engine already draws the new links in, which is the transition that explains.
- **Optical refraction: cut.** It only works in some browsers and makes text behind the panel harder to read. Plain
  frosted glass, on the navigation and the explanation panel only.
- **Kinetic headline letters: cut.** The headline does not need help. The motion budget goes to the query returning
  nothing, which does.
- **Magnetic everything: cut to one button.** Buttons that move away from a small touch target are a bug.
- **A separate spring library for dragging: cut.** The force layout already behaves like springs.
- **Cursor proximity glow on every card, tilt, drifting background: cut.** Default decoration.
- **A particle background: never planned.** Particles appear only on real chains from the data.
- **Bento for its own sake: challenged.** Kept only because every tile is a filter or a link; a tile that only shows a
  number is not allowed.

## 8. What was built, measured

### Before and after (1440 px and 390 px)

| Screen | Before | After |
|---|---|---|
| Landing | ![](assets/redesign/before-landing-desktop.jpg) | ![](assets/redesign/after-landing-desktop.jpg) |
| Patients | ![](assets/redesign/before-dashboard-desktop.jpg) | ![](assets/redesign/after-dashboard-desktop.jpg) |
| Patient | ![](assets/redesign/before-patient-desktop.jpg) | ![](assets/redesign/after-patient-desktop.jpg) |
| Landing, phone | ![](assets/redesign/before-landing-mobile.jpg) | ![](assets/redesign/after-landing-mobile.jpg) |
| Patients, phone | ![](assets/redesign/before-dashboard-mobile.jpg) | ![](assets/redesign/after-dashboard-mobile.jpg) |
| Patient, phone | ![](assets/redesign/before-patient-mobile.jpg) | ![](assets/redesign/after-patient-mobile.jpg) |

### Checks

Measured on a local production build (MacBook Air M4). Not yet measured on the Vercel preview.

- Lighthouse 12, landing page, three runs each. Desktop: performance 100, accessibility 100. Phone profile: performance
  89 to 92, accessibility 100, largest contentful paint 3.3 to 3.8 s, total blocking time 10 ms or less, layout shift 0.
  The largest element on a phone is the SQL block, and it is the reason the phone score is below 100.
- axe (WCAG 2 A and AA rules), 12 screens at both widths, reduced motion: no violations after the fixes.
- No horizontal scroll at 390 px and no console errors on any route.
- Keyboard: sign-in works without a mouse; landing, patients and patient screens show a focus ring on every stop checked.
  This was scripted, not a manual screen-reader pass.
- All 11 suites pass on fresh PostgreSQL 16 and Neo4j 5 databases (counts in `data/quality/results.json`).

### Changes from the plan

- The plan dimmed the story steps that were not active. It failed contrast (1.7 to 2.6 to 1) and was removed.
- The "Try this" badge and pulsing dots on the patient screen were removed: the new order of the page does their job.
- Sign-in marks the account that owns the story patient.

### Schema, seed data, API contracts and auth

Unchanged.

### Rating and weak spots

**7/10.** The landing page and patient screen now make the point without help. What holds it back:

- The database lab got a new header and tabs only. Its panels are still the old, dense, inline-styled ones.
- On a phone the plain-language explanation of a chain sits below the graph, not beside it.
- Admin, History, How it works and Under the hood only moved into the new shell; they were not redesigned.
- The new dense graph in Explore is as hard to read as before.
- "13 chains" counts paths, not 13 missed interactions: 5 of them join pairs with no record, the rest join pairs whose
  record is unrated. The landing page says so, but a quick reader can still overread the headline number.
- The walkthrough video in the README still shows the old interface.
- Not tested on a real phone, Safari or Firefox; no frame-rate measurement was taken.
