# RxGraph v2: design notes

Audience: a recruiter with two minutes who may not be technical, and an examiner who is. Both must see, without being told, that this is a finished, deployed, end-to-end system.

## Direction

Calm clinical instrument. Almost everything is quiet slate and bone-white type. **Colour is data**: the only saturated colours on screen are severity (red, amber, blue) and the enzyme violet that marks mechanism and hypothesis. The one bold element is the multi-hop graph.

## Palette (named)

| Name | Hex | Use |
|---|---|---|
| Ward | `#101b27` | page |
| Chart | `#162231` | panels, tables |
| Bench | `#1d2b3c` | raised, hover, inputs |
| Rule | `#2d3f54` | hairlines |
| Bone | `#e8edf2` | text, primary button fill |
| Fog | `#9aabbd` | secondary text |
| Mist | `#7b8da1` | tertiary text (AA on Ward) |
| Major | `#ff6b5f` | solid heavy line + triangle |
| Moderate | `#f0b13c` | solid medium line + diamond |
| Minor | `#62a8ff` | thin solid line + square |
| Enzyme | `#b49cff` | enzymes, dashed hypothesis edges |

Severity is never colour-only: line weight, marker shape and a text label carry it too. Hypotheses are always dashed violet and say "hypothesis through CYP3A4"; documented facts are never dashed.

## Type

- Newsreader (variable serif, weight about 340) for headlines, big numerals and card titles; Manrope (variable sans) for everything else. Both are self-hosted by `next/font/local` (OFL licences in `app/fonts/`), so there is no external font request and no layout shift.
- JetBrains Mono (self-hosted): SQL, Cypher, ids and tabular numerals only. No mono "data labels".
- Scale: 13 / 15 / 17 / 22 / 30 / 44. Body measure under 70 characters.

## Layout concept

```
header:  [glyph RxGraph]  Product  Explore graph  How it works  System   ......  (status dot) (user)

patient page
+-------------------------------------------------+------------------+
| name, MRN, age, condition            [Add drug]  |                  |
| medicines: chip chip chip chip (x remove)        |  Findings /      |
| +---------------- graph stage ----------------+  |  Selected /      |
| | hops 1|2|3   pairwise|graph   filters  play |  |  Query           |
| |            (canvas, dot grid)                |  |                  |
| | pairwise finds 2 - the graph finds 7         |  |                  |
| +----------------------------------------------+  |                  |
| prescriptions table                              |                  |
+-------------------------------------------------+------------------+
mobile: one column, stage first, panel below.

landing:  left-aligned copy | live graph hero (the real story) ; path chooser ;
          honest numbers ; flow ; SQL vs Cypher ; footer with disclaimer
```

Alignment: left everywhere; centred text only in empty states.

## Review against the generic defaults, and what changed

- First draft used indigo + cyan with gradient washes. Dropped: that is the template look. Accent is now Bone (primary buttons are bone-filled, Vercel style) and violet is reserved for mechanism.
- First draft had numbered 01/02/03 steps and mono eyebrows. Dropped: the how-it-works strip is a connected flow drawn as a line, and there are no eyebrows or mono data labels.
- First draft used identical rounded cards. Now panels, tables, rails and a full-bleed stage have different shapes; radius is 6 px for controls and 10 px for panels.
- Headlines have no single accented word.
- No fade-and-slide on sections. Motion answers actions: hop expansion, edges drawing in, risk glowing once, the add-medicine diff, the pathway playback.

## Principles

1. Color is data. 2. Say what changed (diff banner, counts per hop, pairwise vs graph counter). 3. Hypotheses never look like facts. 4. No fake numbers: every figure comes from an API or is labelled as a curated demo subset. 5. Plain words; errors say what happened and what to do; no browser dialogs.

## Visual language (portfolio family)

- Palette tokens live in `app/globals.css`: ink `--bg #070a12`, teal `#1f6f78`, steel `#6fc3c9`, ember `#c9803f`, gold `#deb780`, plum `#3b2250`, ice `#eef1f6`, muted `#a3adbd`, hairline `rgba(182,202,228,.15)`. Gold is the one accent for actions. Severity colours are separate and unchanged: red Major, amber Moderate, blue Minor, each with a glyph and a text label.
- `app/shell.css` loads last. It holds the mesh backdrop (static; drifts only with reduced motion set to no-preference and a visible tab), glass tiles with a cursor glow, buttons, and the shared control look.
- Primitives in `components/ui/`: `Tile`, `SegmentedTabs` (sliding thumb, aria-pressed), `ToggleChip` (checkbox-style, aria-pressed), `ControlGroup` (visible label above a group of controls), `Stat` (serif numeral, counts up once), `Ambient` (one delegated rAF-throttled pointer handler for the glow and a 4 degree tilt; off for coarse pointers and reduced motion).
- One memorable moment per page: landing = the hero graph under a serif headline; dashboard = the focal hidden-pathway number; patient and explore = the graph stage.
- Graph canvas: dark glass stage, muted jewel-tone class colours, soft node glows, edge opacity by severity, labels only for searched drugs plus hovered or selected nodes above 25 nodes, and an on-canvas caption chip that states exactly what is shown.
