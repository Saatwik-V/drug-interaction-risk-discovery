# Data Directory

This directory stores datasets, fixtures, schemas, and data manifests for the **Patient-Specific Multi-Hop Drug Interaction Risk Discovery** project.

> [!IMPORTANT]
> **Status (v2):** the public demo is built from the committed DDInter subset in `ddinter-subset/` (CC BY-NC-SA 4.0, own notice and licence) and the synthetic patients, doctors and a small curated enzyme layer in `curated/`. Raw and full processed dumps are never committed; MecDDI (all rights reserved) is never used in the repository. See `docs/08-v2-data-and-api.md`. Any other dataset still needs its licence verified before use.

## Subdirectory Structure

- `raw/`: Unmodified external source files (when acquired). Large files are excluded from git.
- `samples/`: Small, reproducible, sample fixtures used for local unit and integration tests.
- `processed/`: Transformed datasets ready for staging or database loading.
- `synthetic/`: Generated synthetic patient and prescription records used for testing application flows and benchmarking.
- `ddinter-subset/`: the committed derived DDInter subset (drugs, pairs, manifest with checksums, NOTICE and LICENSE). Rebuilt by a maintainer with `DDINTER_RAW_DIR=... npm run data:ddinter-subset`.
- `curated/`: synthetic patients and demo accounts, curated enzyme/transporter roles (labelled as not from DDInter), short pair notes.
- `quality/`: the recorded test numbers served by `/api/system/quality`.
- `manifests/`: Metadata records capturing source URLs, download timestamps, checksums, and license information for data provenance.

## Operating Guidelines

1. **Explicit Separation**: Synthetic patient records must remain strictly isolated from sourced biomedical evidence.
2. **Provenance Tracking**: All external biomedical data must have an entry in `manifests/` detailing its source, license, version, and schema assumptions.
3. **No Fabricated Evidence**: Do not invent pharmacological connections or candidate pathways. Only genuine, sourced biomedical relationships should populate the knowledge graph.
