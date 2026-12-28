# DDInter demo subset: attribution and licence notice

This directory holds a **derived subset of DDInter**. It is licensed separately from the rest of this
repository (the code is MIT; this data is not).

## Source

DDInter, an online drug-drug interaction database. http://ddinter.scbdd.com

> Xiong G, Yang Z, Yi J, Wang N, Wang L, Zhu H, Wu C, Lu A, Chen X, Liu S, Hou T, Cao D.
> DDInter: an online drug-drug interaction database towards improving clinical decision-making and
> patient safety. *Nucleic Acids Research* 50(D1):D1200-D1207, 2022.

## Licence

DDInter is released under **Creative Commons Attribution-NonCommercial-ShareAlike 4.0 International
(CC BY-NC-SA 4.0)**: https://creativecommons.org/licenses/by-nc-sa/4.0/ . This subset is an adaptation of
that data and is therefore shared under the same licence (see `LICENSE.md`).

- **Attribution (BY):** credit DDInter and the paper above wherever this data or anything derived from it is shown.
- **NonCommercial (NC):** this data may not be used for commercial purposes. The RxGraph demo is an
  educational, non-commercial course project.
- **ShareAlike (SA):** anything you build from this subset and share must be shared under CC BY-NC-SA 4.0 as well.

## What was changed

- Only drugs on a short list of widely used generic medicines were kept (`scripts/data/subset-selection.ts`),
  and every DDInter pair between two of those drugs was kept. Nothing else was added.
- Severity is DDInter's own level (Major, Moderate, Minor, Unknown). **Unknown means DDInter has not rated the
  pair; the demo shows it as "unrated".** No level was added, changed or guessed.
- DDInter's ATC group letters (the code letters of the DDInter download files a pair appears in) are kept per pair.
- Pairs that appear in several download files are kept once. Pairs are unordered.
- Drug names are lower-cased. DDInter's "Acetylsalicylic acid" is displayed as "aspirin"; the DDInter id and
  original name stay in `drugs.json` and in the database provenance table.
- The class labels in `drugs.json` are plain labels written for this demo. **They are not DDInter data.**
- The pairs found in this copy of DDInter are the pairs in the subset. Some well-known pairs are simply not in
  the DDInter files this subset was built from, and none was added.

## What is NOT here

- No data from MecDDI (all rights reserved) is used anywhere in this repository: no mechanism categories,
  no drug identifiers, no structures.
- The raw DDInter download files and the full dumps are not committed. Rebuilding the subset from them is a
  maintainer step: `DDINTER_RAW_DIR=/absolute/path npm run data:ddinter-subset` (see `manifest.json` for the
  SHA-256 of each raw file the committed subset was built from).

## Medical disclaimer

This is an educational database-systems prototype with synthetic patients. It is not a clinical decision
support system and is not medical advice.

## Files

| File | Content |
|---|---|
| `drugs.json` | id, display name, DDInter id and name, demo class label |
| `pairs.json` | `[drug_a id, drug_b id, DDInter level, ATC letters]`, drug_a id < drug_b id |
| `manifest.json` | counts, severity breakdown, SHA-256 of the raw inputs and of the two derived files |
| `LICENSE.md` | licence summary and link to the full legal code |
