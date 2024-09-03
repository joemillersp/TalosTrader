"""Focused privacy-scanner tests; all credential-like values are synthetic."""

import importlib.util
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest


SCRIPT = Path(__file__).with_name("audit-repository.py")
SPEC = importlib.util.spec_from_file_location("audit_repository", SCRIPT)
audit = importlib.util.module_from_spec(SPEC)
sys.modules[SPEC.name] = audit
SPEC.loader.exec_module(audit)


class DetectorTests(unittest.TestCase):
    def test_literals_are_detected_but_placeholders_and_guids_are_not(self):
        credential = "gh" + "p_" + "A" * 36
        findings = audit.scan_text('api_key="' + credential + '"', "fixture")
        self.assertIn("provider credential", {finding.category for finding in findings})
        self.assertIn("credential assignment", {finding.category for finding in findings})
        safe = '\n'.join([
            'api_key="YOUR_API_KEY"',
            'password="${LOCAL_PASSWORD}"',
            'const password = settings.password;',
            'id="2adf1a46-9d7d-4a3f-9c19-6eab208b2e91"',
            'contact="contributors@example.invalid"',
        ])
        self.assertEqual(set(), audit.scan_text(safe, "fixture"))

    def test_utf16_paths_and_real_domain_emails_are_detected_and_redacted(self):
        personal_path = "C:" + "\\Users\\" + "PrivatePerson" + "\\project"
        personal_email = "private.person" + "@" + "mail.invalid-domain.org"
        data = (personal_path + "\n" + personal_email).encode("utf-16-le")
        categories = {finding.category for finding in audit.scan_bytes(data, "fixture")}
        self.assertIn("personal filesystem path", categories)
        self.assertIn("email address", categories)
        safe = audit.safe_location(personal_path + " " + personal_email)
        self.assertNotIn("PrivatePerson", safe)
        self.assertNotIn(personal_email, safe)

    def test_contributor_metadata_allowlist_is_narrow(self):
        self.assertEqual(set(), audit.scan_identity(
            "fixture", "TalosTrader Contributors", "contributors@example.invalid"
        ))
        self.assertEqual(2, len(audit.scan_identity(
            "fixture", "Private Person", "private.person" + "@" + "mail.invalid-domain.org"
        )))

    def test_sensitive_artifacts_are_checked_even_when_contents_are_excluded(self):
        self.assertTrue(audit.excluded("TalosTrader.Server/obj/generated.json"))
        self.assertTrue(audit.scan_path("TalosTrader.Server/obj/generated.json", "fixture", historical=True))
        self.assertTrue(audit.scan_path(".env.local", "fixture"))
        self.assertEqual(set(), audit.scan_path(".env.example", "fixture"))


class RepositoryTests(unittest.TestCase):
    def test_removed_secrets_remain_detectable_in_history_and_output_is_redacted(self):
        with tempfile.TemporaryDirectory(prefix="talos-audit-") as temp:
            repo = Path(temp)
            env = dict(os.environ)
            env.update({
                "GIT_AUTHOR_NAME": "TalosTrader Contributors",
                "GIT_AUTHOR_EMAIL": "contributors@example.invalid",
                "GIT_COMMITTER_NAME": "TalosTrader Contributors",
                "GIT_COMMITTER_EMAIL": "contributors@example.invalid",
            })

            def git(*args):
                subprocess.run(["git", "-C", temp, *args], env=env, capture_output=True, check=True)

            git("init", "--quiet")
            git("config", "commit.gpgsign", "false")
            (repo / "sample.txt").write_text("Safe example.\n", encoding="utf-8")
            git("add", "sample.txt")
            git("commit", "--quiet", "-m", "Add safe example")
            findings, _, _ = audit.audit(repo, False)
            self.assertEqual(set(), findings)

            secret = "gh" + "p_" + "B" * 36
            (repo / "sample.txt").write_text('api_key="' + secret + '"\n', encoding="utf-8")
            git("add", "sample.txt")
            git("commit", "--quiet", "-m", "Add synthetic credential fixture")
            (repo / "sample.txt").write_text("Removed fixture.\n", encoding="utf-8")
            git("add", "sample.txt")
            git("commit", "--quiet", "-m", "Remove fixture")
            result = subprocess.run(
                [sys.executable, str(SCRIPT), "--repo", temp],
                capture_output=True, text=True, check=False,
            )
            self.assertEqual(1, result.returncode, result.stderr)
            self.assertIn("provider credential", result.stdout)
            self.assertIn("blob ", result.stdout)
            self.assertNotIn(secret, result.stdout + result.stderr)


if __name__ == "__main__":
    unittest.main()
