<picture>
  <source media="(max-width: 640px)" srcset="docs/assets/banner-phone.svg">
  <img src="docs/assets/banner.svg" width="100%" alt="Drug Interactions: finds interactions that sit two or three drugs away, which pairwise checks miss">
</picture>

<p align="center">
<br>
<b>Course project</b> &nbsp;·&nbsp; PES University DBMS Experiential Learning, Level 3 &nbsp;·&nbsp; <a href="#try-it">Try it</a> &nbsp;·&nbsp; <a href="docs/GUIDE.md">Technical guide</a>
</p>

## Watch the walkthrough

https://github.com/user-attachments/assets/7f4a48be-d55d-4cf4-839e-3bb7b294d6f4

<sub>About 50 seconds: the problem, the approach, how it fits together, then a real run of the project's data-invariant tests (11 passed).</sub>

## The problem

Most interaction checkers look at two drugs at a time. But a patient on several medicines can have a risk that only shows up through a third drug.

```text
Warfarin ──(Major)── Amiodarone ──(Major)── Simvastatin
   └──────────── no direct record in the demo data ────────────┘
```

In the demo data there are records for warfarin with amiodarone and for amiodarone with simvastatin, but none for warfarin with simvastatin. A pairwise check says nothing. A graph search finds amiodarone sitting between them, with the severity of each link, and flags the chain for a clinician to look at. A path is a candidate for review, not proof of an interaction.

## What it does

<table>
  <tr>
    <td width="33%" valign="top"><h3>Screens a regimen</h3>Pick a synthetic patient and check their prescriptions for direct interactions in one database call.</td>
    <td width="33%" valign="top"><h3>Follows chains</h3>Searches up to 3 steps through the interaction graph and draws what it finds.</td>
    <td width="33%" valign="top"><h3>Keeps roles apart</h3>Doctors and admins get different pages, enforced in the app and again inside PostgreSQL.</td>
  </tr>
</table>

## How it works

<picture>
  <source media="(max-width: 640px)" srcset="docs/assets/flow-phone.svg">
  <img src="docs/assets/flow.svg" width="100%" alt="Clinician in a Next.js app, PostgreSQL for patients and prescriptions, Neo4j for interaction edges, a bounded search of 2 to 3 hops, then review">
</picture>

PostgreSQL keeps what must stay consistent: patients, prescriptions, users and audit records. Neo4j keeps what is naturally a network: drugs and the interactions between them. In SQL a three-step search needs repeated self-joins. In Neo4j it is one short pattern.

## The data

| Stage | Size |
|---|---|
| Preprocessing of the DDInter and MecDDI sources | 219,040 canonical interaction pairs ([audit report](docs/reviews/PHASE1_AGENT_AUDIT.md)) |
| Demo databases seeded by this repository | 10 drugs, 9 interaction pairs, synthetic patients |

Loading the full processed dataset is not enabled in the import script.

## What the database design shows

- **Normal forms:** interaction data split into pairs, severities and mechanisms to remove multi-valued dependencies (4NF); the patient and drug tables are in BCNF
- **Constraints that carry rules:** each pair is stored once (`drug_a_id < drug_b_id`), hop count is limited to 1 to 3, and patient rows must be marked synthetic
- **In-database logic:** a PL/pgSQL screening function and an audit trigger that keeps summary counts correct
- **Access control:** JWT sessions in HttpOnly cookies, bcrypt passwords, route protection in Next.js middleware, and separate PostgreSQL roles for doctors and admins

## Try it

You need Docker and Node.js 18 or 20.

```bash
git clone https://github.com/Saatwik-V/drug-interaction-risk-discovery.git
cd drug-interaction-risk-discovery
npm install
cp .env.example .env
docker compose up -d
```

Then seed both databases and start the app. The seed commands are in the [technical guide](docs/GUIDE.md#4-seed-relational--graph-databases). Open `http://localhost:3000` and sign in with the demo accounts the seed creates:

| Role | Username | Password |
|---|---|---|
| Doctor | `dr_sharma` | `<SEED_DOCTOR_PASSWORD from .env.local>` |
| Admin | `admin` | `<SEED_ADMIN_PASSWORD from .env.local>` |

```bash
npm run test:integration                    # PostgreSQL, Neo4j and API checks (databases running)
npm run test:auth                           # sign-in and role checks (databases running)
python3 -m unittest discover tests/unit/    # data invariant tests (needs pandas)
```

<details>
<summary><b>Documents</b></summary>

<br>

| Document | What it covers |
|---|---|
| [ER diagram](docs/database-design/ER_Diagram_Final.pdf) | Entities and relationships |
| [Relational schema](docs/database-design/Relational_Schema_Final.pdf) | Tables, keys and constraints |
| [Graph schema](docs/database-design/GRAPH_SCHEMA.md) | The Neo4j model |
| [Normalization](docs/database-design/NORMALIZATION.md) | Dependencies through 4NF |
| [Why two databases](docs/database-design/TECHNOLOGY_JUSTIFICATION.md) | The reasoning |

</details>

<sub>An academic prototype on synthetic patients. It is not a clinical or prescribing tool. Data sources: DDInter (CC BY-NC-SA 4.0) and MecDDI (educational and non-commercial research use). No licence file is included yet.</sub>
