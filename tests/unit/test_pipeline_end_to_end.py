"""
tests/unit/test_pipeline_end_to_end.py

Runs the REAL preprocessing pipeline (prepare_ddinter -> prepare_mecddi ->
build_drug_mapping -> validate_data) on a tiny hand-made fixture and checks the
outputs. The fixture CSVs are written in a temporary directory by this test and are
labelled FIXTURE: they are not pharmacological data and are never used by the app.

The older tests in test_data_invariants.py check helper logic; these check the actual
scripts, and one test corrupts an output to prove the validator can fail.
"""
import os
import sys
import tempfile
import unittest

import pandas as pd

sys.path.insert(0, os.path.abspath("scripts/preprocessing"))
from prepare_ddinter import process_ddinter  # noqa: E402
from prepare_mecddi import process_mecddi  # noqa: E402
from build_drug_mapping import build_mappings  # noqa: E402
from validate_data import run_validation  # noqa: E402

MECH_FILES = [
    "Affected cellular transport",
    "Affected excretion pathways",
    "Affected gastrointestinal absorption",
    "Affected intra_extra-hepatic metabolism",
    "Affected organization distribution",
    "Pharmacodynamic additive effects",
    "Pharmacodynamic antagonistic effects",
]


def write_fixture(root, ddinter_rows=None):
    """FIXTURE data: three made-up drug names (alpha, beta, gamma) in both sources."""
    dd = os.path.join(root, "raw", "ddinter")
    mec = os.path.join(root, "raw", "mecddi")
    os.makedirs(dd)
    os.makedirs(mec)
    rows = ddinter_rows or [
        # (id_a, name_a, id_b, name_b, level)
        ("DDInter1", "Alpha", "DDInter2", "Beta", "Major"),
        ("DDInter2", "Beta", "DDInter1", "Alpha", "Major"),  # same pair, reversed
        ("DDInter2", "Beta", "DDInter3", "Gamma", "Moderate"),
    ]
    pd.DataFrame(rows, columns=["DDInterID_A", "Drug_A", "DDInterID_B", "Drug_B", "Level"]).to_csv(
        os.path.join(dd, "ddinter_downloads_code_A.csv"), index=False
    )
    pd.DataFrame(
        [
            ("M1", "alpha", "1", "KEY1", "C", "Small molecule", "ClassX", "DiseaseX"),
            ("M2", "BETA ", "2", "KEY2", "C", "Small molecule", "ClassY", "DiseaseY"),
            ("M4", "Delta", "4", "KEY4", "C", "Small molecule", "ClassZ", "DiseaseZ"),
        ],
        columns=["Drug_ID", "Drug_Name", "PubChem_CID", "InChIKey", "Canonical_SMILES", "Drug_Type", "Therapeutic_Class", "Disease_Class"],
    ).to_csv(os.path.join(mec, "Drug General Information.csv"), index=False)
    pd.DataFrame([("M1", "M2"), ("M4", "M2")], columns=["A_Drug_ID", "B_Drug_ID"]).to_csv(
        os.path.join(mec, "Drug-Drug-Interaction-Pair.csv"), index=False
    )
    for name in MECH_FILES:
        rows = [("M2", "M1", name)] if name == "Pharmacodynamic additive effects" else []
        pd.DataFrame(rows, columns=["A_Drug_ID", "B_Drug_ID", "Mechanism_Category"]).to_csv(
            os.path.join(mec, f"{name}.csv"), index=False
        )
    return dd, mec


def run_pipeline(root, **kw):
    dd, mec = write_fixture(root, **kw)
    proc = os.path.join(root, "processed")
    process_ddinter(raw_dir=dd, out_dir=proc)
    process_mecddi(raw_dir=mec, out_dir=proc)
    build_mappings(proc_dir=proc)
    return proc


class TestPipelineEndToEnd(unittest.TestCase):
    def test_pipeline_output_passes_validation_and_has_expected_shape(self):
        with tempfile.TemporaryDirectory() as root:
            proc = run_pipeline(root)
            report = run_validation(proc_dir=proc)
            self.assertEqual(report["status"], "PASSED", [c for c in report["checks"] if not c["passed"]])

            pairs = pd.read_csv(os.path.join(proc, "canonical_ddi_pairs.csv"))
            drugs = pd.read_csv(os.path.join(proc, "canonical_drugs.csv"))
            # Reversed duplicate (1,2)/(2,1) collapses to one pair; M4-M2 adds one; Beta-Gamma adds one.
            self.assertTrue((pairs["drug_a_id"] < pairs["drug_b_id"]).all())
            self.assertEqual(len(pairs), len(set(zip(pairs["drug_a_id"], pairs["drug_b_id"]))))
            lowered = [n.lower() for n in drugs["canonical_name"]]
            # alpha, beta, gamma (DDInter) and alpha, BETA, Delta (MecDDI): 4 distinct drugs, not 6.
            self.assertEqual(sorted(lowered), ["alpha", "beta", "delta", "gamma"])
            self.assertEqual(len(pairs), 3)

    def test_shared_pair_keeps_severity_and_mechanism_from_each_source(self):
        with tempfile.TemporaryDirectory() as root:
            proc = run_pipeline(root)
            drugs = pd.read_csv(os.path.join(proc, "canonical_drugs.csv"))
            idof = dict(zip([n.lower() for n in drugs["canonical_name"]], drugs["drug_id"]))
            pairs = pd.read_csv(os.path.join(proc, "canonical_ddi_pairs.csv"))
            a, b = sorted([idof["alpha"], idof["beta"]])
            row = pairs[(pairs.drug_a_id == a) & (pairs.drug_b_id == b)]
            self.assertEqual(len(row), 1)
            sev = pd.read_csv(os.path.join(proc, "canonical_ddi_severities.csv"))
            self.assertEqual(sev[sev.pair_id == int(row.pair_id.iloc[0])].severity_level.tolist(), ["Major"])
            mech = pd.read_csv(os.path.join(proc, "canonical_ddi_mechanisms.csv"))
            self.assertIn(
                "Pharmacodynamic additive effects",
                mech[mech.pair_id == int(row.pair_id.iloc[0])].mechanism_category.tolist(),
            )

    def test_conflicting_severities_for_one_pair_are_rejected(self):
        rows = [
            ("DDInter1", "Alpha", "DDInter2", "Beta", "Major"),
            ("DDInter2", "Beta", "DDInter1", "Alpha", "Minor"),
        ]
        with tempfile.TemporaryDirectory() as root:
            with self.assertRaises(ValueError):
                run_pipeline(root, ddinter_rows=rows)

    def test_validator_fails_when_output_is_corrupted(self):
        with tempfile.TemporaryDirectory() as root:
            proc = run_pipeline(root)
            path = os.path.join(proc, "canonical_ddi_pairs.csv")
            df = pd.read_csv(path)
            df.loc[0, ["drug_a_id", "drug_b_id"]] = [df.loc[0, "drug_b_id"], df.loc[0, "drug_a_id"]]  # break a < b
            df.to_csv(path, index=False)
            report = run_validation(proc_dir=proc)
            self.assertEqual(report["status"], "FAILED")
            failed = [c["check"] for c in report["checks"] if not c["passed"]]
            self.assertIn("canonical_pair_ordering", failed)


if __name__ == "__main__":
    unittest.main()
