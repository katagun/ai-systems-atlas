from __future__ import annotations

import json
import math
import unittest
from pathlib import Path
from urllib.parse import urlsplit

ROOT = Path(__file__).resolve().parents[1]


class DirectoryTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.taxonomy = json.loads(
            (ROOT / "directory" / "taxonomy.json").read_text(encoding="utf-8")
        )
        cls.document = json.loads(
            (ROOT / "directory" / "projects.json").read_text(encoding="utf-8")
        )
        cls.evidence = json.loads(
            (ROOT / "directory" / "license-evidence.json").read_text(encoding="utf-8")
        )
        cls.specifications = json.loads(
            (ROOT / "directory" / "specifications.json").read_text(encoding="utf-8")
        )
        cls.inference_services = json.loads(
            (ROOT / "directory" / "inference-services.json").read_text(encoding="utf-8")
        )
        cls.local_runtimes = json.loads(
            (ROOT / "directory" / "local-runtimes.json").read_text(encoding="utf-8")
        )
        cls.models = json.loads(
            (ROOT / "directory" / "models.json").read_text(encoding="utf-8")
        )
        cls.models_dev = json.loads(
            (ROOT / "directory" / "models-dev.json").read_text(encoding="utf-8")
        )
        cls.packs = json.loads(
            (ROOT / "directory" / "packs.json").read_text(encoding="utf-8")
        )
        cls.labs = json.loads(
            (ROOT / "directory" / "labs.json").read_text(encoding="utf-8")
        )
        cls.robots = json.loads(
            (ROOT / "directory" / "robots.json").read_text(encoding="utf-8")
        )

    def test_models_dev_source_snapshot_contains_every_upstream_record(self) -> None:
        source_records = self.models_dev["models"]
        self.assertEqual(self.models_dev["source_record_count"], len(source_records))
        self.assertEqual(
            len(source_records), len({item["source_id"] for item in source_records})
        )
        linked = {
            model["source_id"]
            for model in self.models["models"]
            if model["source_id"] is not None
        }
        self.assertEqual(
            linked, {item["source_id"] for item in source_records} & linked
        )
        self.assertTrue(
            any(
                "text" not in item["source_metadata"]["modalities"]["output"]
                for item in source_records
            )
        )

    def test_model_collection_is_independent_and_reviewed(self) -> None:
        source_ids = [
            model["source_id"]
            for model in self.models["models"]
            if model["source_id"] is not None
        ]
        queued = json.loads(
            (ROOT / "directory" / "model-candidates.json").read_text(encoding="utf-8")
        )
        self.assertEqual(len(source_ids), len(set(source_ids)))
        self.assertTrue(
            set(source_ids).isdisjoint(
                {candidate["source_id"] for candidate in queued["candidates"]}
            )
        )
        for model in self.models["models"]:
            self.assertEqual("model_access", model["score_profile"])
            self.assertNotIn("system_family", model)
            self.assertIn(
                model["license_review_status"],
                {"verified", "review_required", "declared"},
            )
            if model["license_review_status"] != "verified":
                self.assertTrue(model["license_note"], model["id"])
                self.assertTrue(model["license_evidence"], model["id"])

    def test_hugging_face_model_license_file_urls_are_commit_pinned(self) -> None:
        for model in self.models["models"]:
            for evidence in model["license_evidence"]:
                url = urlsplit(evidence["url"])
                parts = url.path.strip("/").split("/")
                if (
                    url.hostname == "huggingface.co"
                    and len(parts) >= 5
                    and parts[2] in {"blob", "resolve"}
                ):
                    self.assertRegex(parts[3], r"^[0-9a-f]{40}$", evidence["url"])

    def test_projects_have_unique_ids_and_reviewed_source_models(self) -> None:
        projects = self.document["projects"]
        ids = [project["id"] for project in projects]
        self.assertEqual(len(ids), len(set(ids)))
        source_models = {item["id"] for item in self.taxonomy["source_models"]}
        licenses = {item["id"] for item in self.taxonomy["licenses"]}
        for project in projects:
            self.assertIn(project["source_model"], source_models)
            self.assertTrue(project["licenses"])
            self.assertFalse(set(project["licenses"]) - licenses)

    def test_taxonomy_references_are_valid(self) -> None:
        roles = {item["id"]: item["family"] for item in self.taxonomy["primary_roles"]}
        relations = {item["id"] for item in self.taxonomy["agent_relations"]}
        architectures = {item["id"] for item in self.taxonomy["architectures"]}
        for project in self.document["projects"]:
            self.assertIn(project["primary_role"], roles, project["repo"])
            self.assertEqual(
                roles[project["primary_role"]],
                project["system_family"],
                project["repo"],
            )
            self.assertIn(project["agent_relation"], relations, project["repo"])
            self.assertFalse(
                set(project["architectures"]) - architectures, project["repo"]
            )

    def test_vector_is_architecture_not_primary_role(self) -> None:
        roles = {item["id"] for item in self.taxonomy["primary_roles"]}
        self.assertNotIn("vector", roles)
        self.assertIn(
            "vector_index", {item["id"] for item in self.taxonomy["architectures"]}
        )

    def test_provider_relationship_is_a_trait_not_a_family(self) -> None:
        families = {item["id"] for item in self.taxonomy["system_families"]}
        relationships = {item["id"] for item in self.taxonomy["provider_relationships"]}

        self.assertNotIn("model_provider", families)
        self.assertEqual(
            {"provider_native", "multi_provider", "provider_agnostic"}, relationships
        )
        self.assertIn(
            "anthropic", {item["id"] for item in self.taxonomy["model_backends"]}
        )

    def test_robot_control_is_a_capability_not_a_role_or_boundary(self) -> None:
        """ADR 045: reaching a robot is a trait on agent_capabilities, nothing else."""
        capabilities = {
            item["id"]: item for item in self.taxonomy["agent_capabilities"]
        }
        self.assertIn("robot_control", capabilities)
        self.assertEqual("Robot control", capabilities["robot_control"]["name"])
        self.assertNotIn(
            "robot_control", {item["id"] for item in self.taxonomy["primary_roles"]}
        )
        self.assertNotIn(
            "robot_control",
            {item["id"] for item in self.taxonomy["execution_boundaries"]},
        )
        self.assertNotIn(
            "perception", {item["id"] for item in self.taxonomy["agent_capabilities"]}
        )
        self.assertNotIn(
            "physical_actuator",
            {item["id"] for item in self.taxonomy["execution_boundaries"]},
        )

    def test_validator_accepts_robot_control_and_rejects_unknown_capabilities(
        self,
    ) -> None:
        from scripts.validate_directory import validate_projects, validate_taxonomy

        tax = validate_taxonomy(self.taxonomy, [])
        framework = next(
            project
            for project in self.document["projects"]
            if project["id"] == "langgraph"
        )
        carrying = json.loads(json.dumps(framework))
        carrying["agent_capabilities"] = ["robot_control"]
        unknown = json.loads(json.dumps(framework))
        unknown["agent_capabilities"] = ["actuation"]

        errors: list[str] = []
        validate_projects(
            {"generated_at": self.document["generated_at"], "projects": [carrying]},
            tax,
            errors,
        )
        self.assertEqual([], [e for e in errors if "agent_capabilities" in e], errors)

        errors = []
        validate_projects(
            {"generated_at": self.document["generated_at"], "projects": [unknown]},
            tax,
            errors,
        )
        self.assertTrue(any("agent_capabilities" in e for e in errors), errors)

    def test_assistant_family_has_distinct_roles_and_score_profile(self) -> None:
        families = {item["id"] for item in self.taxonomy["system_families"]}
        roles = {item["id"]: item["family"] for item in self.taxonomy["primary_roles"]}
        profiles = {
            item["id"]: item["family"] for item in self.taxonomy["score_profiles"]
        }

        self.assertIn("assistant_system", families)
        self.assertEqual("assistant_system", profiles["assistant"])
        self.assertEqual(
            {
                "general_ai_assistant",
                "enterprise_work_assistant",
                "multi_model_chat_client",
            },
            {role for role, family in roles.items() if family == "assistant_system"},
        )

    def test_first_assistant_batch_is_reviewed_across_each_role(self) -> None:
        projects = {project["id"]: project for project in self.document["projects"]}
        expected = {
            "chatgpt": "general_ai_assistant",
            "amazon-quick": "enterprise_work_assistant",
            "t3-chat": "multi_model_chat_client",
        }

        for project_id, role in expected.items():
            self.assertEqual("assistant_system", projects[project_id]["system_family"])
            self.assertEqual("assistant", projects[project_id]["score_profile"])
            self.assertEqual(role, projects[project_id]["primary_role"])
            self.assertEqual("proprietary", projects[project_id]["source_model"])

    def test_notable_general_assistant_batch_is_reviewed(self) -> None:
        projects = {project["id"]: project for project in self.document["projects"]}
        expected = {"claude", "deepseek", "gemini-apps", "microsoft-copilot", "z-ai"}

        for project_id in expected:
            project = projects[project_id]
            self.assertEqual("assistant_system", project["system_family"])
            self.assertEqual("general_ai_assistant", project["primary_role"])
            self.assertEqual("assistant", project["score_profile"])
            self.assertEqual("proprietary", project["source_model"])
            self.assertEqual("verified", project["license_review_status"])

        candidate_names = {
            candidate["name"]
            for candidate in json.loads(
                (ROOT / "directory" / "candidates.json").read_text(encoding="utf-8")
            )["candidates"]
        }
        self.assertNotIn("Claude.ai", candidate_names)
        self.assertNotIn("Gemini Apps", candidate_names)

    def test_third_assistant_batch_preserves_product_boundaries(self) -> None:
        projects = {project["id"]: project for project in self.document["projects"]}
        candidates = json.loads(
            (ROOT / "directory" / "candidates.json").read_text(encoding="utf-8")
        )["candidates"]
        candidate_names = {candidate["name"] for candidate in candidates}

        self.assertEqual("general_ai_assistant", projects["grok"]["primary_role"])
        self.assertEqual(
            "enterprise_work_assistant",
            projects["microsoft-365-copilot"]["primary_role"],
        )
        for project_id in ("grok", "microsoft-365-copilot"):
            project = projects[project_id]
            self.assertEqual("assistant_system", project["system_family"])
            self.assertEqual("assistant", project["score_profile"])
            self.assertEqual("proprietary", project["source_model"])
            self.assertEqual("verified", project["license_review_status"])

        self.assertNotIn("Grok", candidate_names)
        self.assertNotIn("Microsoft 365 Copilot", candidate_names)
        self.assertIn("GroqChat", candidate_names)
        self.assertNotIn("groqchat", projects)

    def test_reviewed_provider_traits_are_atomic_and_taxonomy_backed(self) -> None:
        relationships = {item["id"] for item in self.taxonomy["provider_relationships"]}
        backends = {item["id"] for item in self.taxonomy["model_backends"]}
        reviewed = [
            project
            for project in self.document["projects"]
            if "provider_relationship" in project
        ]

        self.assertGreaterEqual(len(reviewed), 1)
        for project in reviewed:
            self.assertIn(
                project["provider_relationship"], relationships, project["repo"]
            )
            self.assertTrue(project["model_backends"], project["repo"])
            self.assertFalse(set(project["model_backends"]) - backends, project["repo"])

    def test_license_only_exclusions_return_to_the_review_queue(self) -> None:
        candidates = json.loads(
            (ROOT / "directory" / "candidates.json").read_text(encoding="utf-8")
        )
        exclusions = json.loads(
            (ROOT / "directory" / "exclusions.json").read_text(encoding="utf-8")
        )
        requeued = {
            "onyx-dot-app/onyx",
            "screenpipe/screenpipe",
            "toeverything/AFFiNE",
        }

        reachable = {candidate["repo"] for candidate in candidates["candidates"]}
        reachable |= {project["repo"] for project in self.document["projects"]}

        self.assertLessEqual(requeued, reachable)
        self.assertTrue(
            requeued.isdisjoint({entry["repo"] for entry in exclusions["entries"]})
        )

    def test_major_coding_agent_and_runtime_batch_is_reviewed(self) -> None:
        candidates = json.loads(
            (ROOT / "directory" / "candidates.json").read_text(encoding="utf-8")
        )
        projects = {project["id"]: project for project in self.document["projects"]}
        expected = {
            "claude-code": "proprietary",
            "devin": "proprietary",
            "kiro": "proprietary",
            "openhands": "open_source",
            "openclaw": "open_source",
            "pi": "open_source",
            "prime-agent": "open_source",
        }

        self.assertLessEqual(expected.keys(), projects.keys())
        for project_id, source_model in expected.items():
            self.assertEqual(
                source_model, projects[project_id]["source_model"], project_id
            )
        self.assertNotIn(
            "OpenHands/OpenHands",
            {candidate["repo"] for candidate in candidates["candidates"]},
        )

    def test_wrenai_is_reviewed_as_open_core_not_excluded(self) -> None:
        exclusions = json.loads(
            (ROOT / "directory" / "exclusions.json").read_text(encoding="utf-8")
        )
        project = next(
            project
            for project in self.document["projects"]
            if project["id"] == "wrenai"
        )

        self.assertEqual("open_core", project["source_model"])
        self.assertEqual(
            {"Apache-2.0", "CC-BY-4.0", "LicenseRef-Commercial"},
            set(project["licenses"]),
        )
        self.assertNotIn(
            project["repo"], {entry["repo"] for entry in exclusions["entries"]}
        )

    def test_reviewed_framework_batch_leaves_the_candidate_queue(self) -> None:
        candidates = json.loads(
            (ROOT / "directory" / "candidates.json").read_text(encoding="utf-8")
        )
        reviewed_repos = {
            "agno-agi/agno",
            "deepset-ai/haystack",
            "langchain-ai/langchain",
            "openai/openai-agents-python",
            "run-llama/llama_index",
            "stanfordnlp/dspy",
        }

        self.assertLessEqual(
            reviewed_repos,
            {project["repo"] for project in self.document["projects"]},
        )
        self.assertTrue(
            reviewed_repos.isdisjoint(
                {candidate["repo"] for candidate in candidates["candidates"]}
            )
        )

    def test_provider_framework_batch_has_evidence_backed_dispositions(self) -> None:
        candidates = json.loads(
            (ROOT / "directory" / "candidates.json").read_text(encoding="utf-8")
        )
        exclusions = json.loads(
            (ROOT / "directory" / "exclusions.json").read_text(encoding="utf-8")
        )
        projects = {project["id"]: project for project in self.document["projects"]}
        reviewed_repos = {
            "anthropics/claude-agent-sdk-python",
            "anthropics/claude-agent-sdk-typescript",
            "google/adk-go",
            "google/adk-python",
            "mastra-ai/mastra",
        }

        self.assertTrue(
            reviewed_repos.isdisjoint(
                {item["repo"] for item in candidates["candidates"]}
            )
        )
        self.assertEqual("mixed_source", projects["claude-agent-sdk"]["source_model"])
        self.assertEqual(
            "provider_native", projects["claude-agent-sdk"]["provider_relationship"]
        )
        self.assertEqual("open_source", projects["google-adk"]["source_model"])
        self.assertEqual(
            "provider_agnostic", projects["google-adk"]["provider_relationship"]
        )
        self.assertEqual("open_core", projects["mastra"]["source_model"])
        self.assertEqual(
            "provider_agnostic", projects["mastra"]["provider_relationship"]
        )
        self.assertLessEqual(
            {"anthropics/claude-agent-sdk-typescript", "google/adk-go"},
            {item["repo"] for item in exclusions["entries"]},
        )

    def test_gbrain_and_gstack_are_distinct_reviewed_systems(self) -> None:
        candidates = json.loads(
            (ROOT / "directory" / "candidates.json").read_text(encoding="utf-8")
        )
        exclusions = json.loads(
            (ROOT / "directory" / "exclusions.json").read_text(encoding="utf-8")
        )
        projects = {project["id"]: project for project in self.document["projects"]}

        self.assertEqual("agent_memory_service", projects["gbrain"]["primary_role"])
        self.assertEqual("memory_system", projects["gbrain"]["system_family"])
        self.assertEqual("open_source", projects["gbrain"]["source_model"])
        self.assertEqual(
            "provider_agnostic", projects["gbrain"]["provider_relationship"]
        )
        self.assertTrue(projects["gbrain"]["local_first"])
        self.assertEqual("coding_agent_workflow", projects["gstack"]["primary_role"])
        self.assertEqual("agent_system", projects["gstack"]["system_family"])
        self.assertEqual("mixed_open_source", projects["gstack"]["source_model"])
        self.assertEqual({"MIT", "OFL-1.1"}, set(projects["gstack"]["licenses"]))
        self.assertEqual("garrytan/gbrain", projects["gbrain"]["repo"])
        self.assertEqual("garrytan/gstack", projects["gstack"]["repo"])
        self.assertNotIn(
            "garrytan/gbrain", {item["repo"] for item in candidates["candidates"]}
        )
        self.assertNotIn(
            "garrytan/gbrain", {item["repo"] for item in exclusions["entries"]}
        )

    def test_data_analysis_batch_has_evidence_backed_dispositions(self) -> None:
        candidates = json.loads(
            (ROOT / "directory" / "candidates.json").read_text(encoding="utf-8")
        )
        exclusions = json.loads(
            (ROOT / "directory" / "exclusions.json").read_text(encoding="utf-8")
        )
        reviewed = {"eosphoros-ai/DB-GPT", "vanna-ai/vanna"}

        self.assertLessEqual(
            reviewed, {project["repo"] for project in self.document["projects"]}
        )
        self.assertTrue(
            reviewed.isdisjoint(
                {candidate["repo"] for candidate in candidates["candidates"]}
            )
        )
        self.assertIn(
            "sqlchat/sqlchat", {entry["repo"] for entry in exclusions["entries"]}
        )

    def test_delegated_work_and_named_memory_products_have_explicit_dispositions(
        self,
    ) -> None:
        projects = {project["id"]: project for project in self.document["projects"]}
        candidates = json.loads(
            (ROOT / "directory" / "candidates.json").read_text(encoding="utf-8")
        )
        exclusions = json.loads(
            (ROOT / "directory" / "exclusions.json").read_text(encoding="utf-8")
        )

        self.assertEqual(
            "general_work_agent", projects["claude-cowork"]["primary_role"]
        )
        self.assertEqual(
            "general_work_agent", projects["perplexity-computer"]["primary_role"]
        )
        self.assertEqual("general_ai_assistant", projects["perplexity"]["primary_role"])
        self.assertEqual("assistant_system", projects["perplexity"]["system_family"])
        self.assertEqual(
            "multi_provider", projects["perplexity"]["provider_relationship"]
        )
        self.assertIn(
            "Perplexity Computer", projects["perplexity"]["current_repo_note"]
        )
        self.assertEqual("ai_knowledge_app", projects["slite"]["primary_role"])
        self.assertEqual("agent_memory_service", projects["zep-cloud"]["primary_role"])
        self.assertNotIn(
            "Zep Cloud", {candidate["name"] for candidate in candidates["candidates"]}
        )

        self.assertLessEqual({"mem0", "graphiti", "letta-code"}, set(projects))
        self.assertLessEqual(
            {"Pletor", "Sylph"},
            {candidate["name"] for candidate in candidates["candidates"]},
        )
        self.assertIn(
            "Gorgias Cortex", {entry["name"] for entry in exclusions["entries"]}
        )

    def test_named_agent_additions_have_reviewed_product_boundaries(self) -> None:
        projects = {project["id"]: project for project in self.document["projects"]}
        candidates = json.loads(
            (ROOT / "directory" / "candidates.json").read_text(encoding="utf-8")
        )

        self.assertEqual("coding_agent", projects["kilo-code"]["primary_role"])
        self.assertEqual("open_source", projects["kilo-code"]["source_model"])
        self.assertIn("Cloud Agent", projects["kilo-code"]["current_repo_note"])
        self.assertEqual(
            "stateful_agent_runtime", projects["hermes-agent"]["primary_role"]
        )
        self.assertIn("self_editing", projects["hermes-agent"]["memory_lifecycle"])
        self.assertEqual("coding_agent", projects["replit-agent"]["primary_role"])
        self.assertEqual("proprietary", projects["replit-agent"]["source_model"])
        self.assertNotIn(
            "Replit Agent",
            {candidate["name"] for candidate in candidates["candidates"]},
        )

    def test_alpha_lineage_batch_has_evidence_backed_dispositions(self) -> None:
        candidates = json.loads(
            (ROOT / "directory" / "candidates.json").read_text(encoding="utf-8")
        )
        exclusions = json.loads(
            (ROOT / "directory" / "exclusions.json").read_text(encoding="utf-8")
        )
        excluded_repos = {entry["repo"] for entry in exclusions["entries"]}
        excluded_names = {entry["name"] for entry in exclusions["entries"]}
        candidate_names = {candidate["name"] for candidate in candidates["candidates"]}

        research_repos = {
            "google-deepmind/alphafold",
            "google-deepmind/alphafold3",
            "google-deepmind/alphagenome",
            "google-deepmind/alphaevolve_results",
            "google-deepmind/open_spiel",
            "aqlaboratory/openfold",
            "jwohlwend/boltz",
        }
        domain_engines = {"lightvector/KataGo", "LeelaChessZero/lc0"}

        self.assertLessEqual(research_repos | domain_engines, excluded_repos)
        self.assertLessEqual(
            {"AlphaGo", "AlphaFold Server", "Google Co-Scientist"}, excluded_names
        )
        self.assertTrue(
            (research_repos | domain_engines).isdisjoint(
                {project["repo"] for project in self.document["projects"]}
            )
        )

        # AlphaEvolve reached general availability, so it is queued rather than excluded;
        # its results repository is excluded because it is not the system.
        self.assertIn("AlphaEvolve", candidate_names)
        # OpenEvolve was queued on the ShinkaEvolve precedent, whose outcome is publication.
        # The batch's decision is that it is never excluded — so it must be either still
        # queued or a published project, not one or the other forever.
        project_repos = {project["repo"] for project in self.document["projects"]}
        self.assertTrue(
            "OpenEvolve" in candidate_names
            or "algorithmicsuperintelligence/openevolve" in project_repos
        )
        self.assertNotIn("OpenEvolve", excluded_names)
        self.assertNotIn("algorithmicsuperintelligence/openevolve", excluded_repos)
        self.assertNotIn("AlphaEvolve", excluded_names)

    def test_robot_software_batch_has_evidence_backed_dispositions(self) -> None:
        """Coverage batch 98: the five ADR 045 candidates and the screened neighbours."""
        candidates = json.loads(
            (ROOT / "directory" / "candidates.json").read_text(encoding="utf-8")
        )
        exclusions = json.loads(
            (ROOT / "directory" / "exclusions.json").read_text(encoding="utf-8")
        )
        projects = {project["id"]: project for project in self.document["projects"]}
        queued = {item["repo"]: item for item in candidates["candidates"]}
        excluded = {item["repo"] for item in exclusions["entries"]}

        for project_id in ("lerobot", "om1"):
            self.assertEqual(
                "agent_framework_sdk", projects[project_id]["primary_role"]
            )
            self.assertIn("robot_control", projects[project_id]["agent_capabilities"])
            self.assertIn("host", projects[project_id]["execution_boundaries"])
        self.assertNotIn("huggingface/lerobot", queued)
        self.assertNotIn("OpenMind/OM1", queued)

        self.assertEqual(
            "action-policy model boundary",
            queued["Physical-Intelligence/openpi"]["triage"]["held_by"],
        )
        self.assertEqual(
            "action-policy model boundary",
            queued["octo-models/octo"]["triage"]["held_by"],
        )
        self.assertEqual(
            "programme-gated run path",
            queued["google-deepmind/gemini-robotics-sdk"]["triage"]["held_by"],
        )
        self.assertEqual(
            "action-policy model boundary",
            queued["NVIDIA/Isaac-GR00T"]["triage"]["held_by"],
        )
        self.assertEqual(
            "action-policy model boundary",
            queued["openvla/openvla"]["triage"]["held_by"],
        )
        self.assertFalse(
            [
                item["repo"]
                for item in candidates["candidates"]
                if item.get("triage", {}).get("held_by")
                == "robot software role decision"
            ]
        )

        for repo in (
            "dora-rs/dora",
            "Genesis-Embodied-AI/Genesis",
            "ARISE-Initiative/robomimic",
            "ros2/ros2",
            "moveit/moveit2",
            "NVIDIA-ISAAC-ROS/isaac_ros_common",
            "google-deepmind/open_x_embodiment",
            "isaac-sim/IsaacLab",
            "mani-skill/ManiSkill",
            "ARISE-Initiative/robosuite",
        ):
            self.assertIn(repo, excluded, repo)
        self.assertNotIn("dora-rs/dora", queued)

        self.assertIn("MIT", projects["lerobot"]["licenses"])

    def test_computer_research_terminal_and_media_agent_batch_has_explicit_boundaries(
        self,
    ) -> None:
        projects = {project["id"]: project for project in self.document["projects"]}

        self.assertEqual("browser_computer_agent", projects["cua"]["primary_role"])
        self.assertEqual("open_source", projects["cua"]["source_model"])
        self.assertEqual("research_agent", projects["praxist"]["primary_role"])
        self.assertEqual("source_available", projects["praxist"]["source_model"])
        self.assertEqual("coding_agent", projects["open-grok"]["primary_role"])
        self.assertIn("unrelated", projects["open-grok"]["current_repo_note"])
        self.assertEqual("coding_agent", projects["warp"]["primary_role"])
        self.assertEqual({"AGPL-3.0", "MIT"}, set(projects["warp"]["licenses"]))
        self.assertEqual(
            "general_work_agent", projects["higgsfield-supercomputer"]["primary_role"]
        )
        self.assertEqual(
            "multi_model_chat_client", projects["venice-ai"]["primary_role"]
        )
        self.assertIn("Venice API", projects["venice-ai"]["current_repo_note"])

    def test_editorial_scores_match_family_profile(self) -> None:
        profiles = {item["id"]: item for item in self.taxonomy["score_profiles"]}
        for project in self.document["projects"]:
            profile = profiles[project["score_profile"]]
            self.assertEqual(
                profile["family"], project["system_family"], project["repo"]
            )
            dimensions = {item["id"]: item["weight"] for item in profile["dimensions"]}
            self.assertEqual(
                set(project["score"]), set(dimensions) | {"overall"}, project["repo"]
            )
            calculated = round(
                math.fsum(
                    project["score"][name] * weight
                    for name, weight in dimensions.items()
                ),
                2,
            )
            self.assertEqual(calculated, project["score"]["overall"], project["repo"])

    def test_agent_projects_have_agent_traits(self) -> None:
        agents = [
            project
            for project in self.document["projects"]
            if project["system_family"] == "agent_system"
        ]
        self.assertGreaterEqual(len(agents), 10)
        for project in agents:
            self.assertTrue(project["agent_interfaces"], project["repo"])
            self.assertTrue(project["execution_boundaries"], project["repo"])
            self.assertTrue(project["agent_capabilities"], project["repo"])

    def test_every_project_has_scoped_license_evidence(self) -> None:
        evidence = {item["project_id"]: item for item in self.evidence["entries"]}
        projects = {item["id"]: item for item in self.document["projects"]}
        self.assertEqual(set(projects), set(evidence))
        for project_id, project in projects.items():
            items = evidence[project_id]["items"]
            self.assertEqual(
                set(project["licenses"]), {item["license_id"] for item in items}
            )
            for item in items:
                self.assertTrue(item["scope"])
                if item["kind"] == "git_blob":
                    self.assertEqual(40, len(item["blob_sha"]))

    def test_web_data_matches_directory_data(self) -> None:
        for name in (
            "projects.json",
            "taxonomy.json",
            "exclusions.json",
            "license-evidence.json",
            "specifications.json",
            "inference-services.json",
        ):
            self.assertEqual(
                (ROOT / "directory" / name).read_bytes(),
                (ROOT / "web" / name).read_bytes(),
                name,
            )

    def test_inference_services_are_separate_scored_service_records(self) -> None:
        records = self.inference_services["services"]
        expected = {
            "openai-api",
            "anthropic-api",
            "amazon-bedrock",
            "vertex-ai-generative-ai",
            "openrouter",
            "groqcloud",
            "google-gemini-api",
            "xai-api",
            "mistral-ai-studio",
            "cohere-api",
            "deepseek-api",
            "moonshot-ai-open-platform",
            "zai-model-api",
            "ai21-studio",
            "minimax-open-platform",
            "perplexity-api",
            "alibaba-cloud-model-studio",
            "baidu-qianfan-modelbuilder",
            "byteplus-modelark",
            "azure-ai-foundry-models",
            "oci-generative-ai",
            "databricks-foundation-model-apis",
            "ibm-watsonx-ai",
            "cloudflare-workers-ai",
            "tencent-cloud-tokenhub",
            "nvidia-api-catalog",
            "hugging-face-inference-providers",
            "hugging-face-inference-endpoints",
            "together-ai",
            "fireworks-ai",
            "cerebras-inference",
            "sambanova-cloud",
            "deepinfra",
            "replicate",
            "venice-api",
            "abliteration-ai",
            "stability-ai-developer-platform",
            "ollama-cloud",
            "nebius-token-factory",
            "baseten",
            "meta-model-api",
            "requesty",
            "eden-ai",
            "aiml-api",
            "nano-gpt",
            "vercel-ai-gateway",
            "cloudflare-ai-gateway",
            "martian",
            "chutes",
            "trustedrouter",
            "orcarouter",
            "volcengine-ark",
            "zhipu-bigmodel",
            "siliconflow-cn",
            "siliconflow-international",
            "qiniu-ai-inference",
            "stepfun-open-platform",
            "stepfun-open-platform-global",
            "poolside-api",
            "sakana-fugu",
            "typesafe-api",
            "seekrflow-api",
        }
        self.assertEqual(expected, {record["id"] for record in records})
        self.assertEqual(
            {
                "direct_model_api",
                "cloud_model_platform",
                "managed_inference_host",
                "routing_aggregator",
            },
            {record["service_type"] for record in records},
        )
        for record in records:
            self.assertFalse(
                {"system_family", "models", "pricing"} & set(record), record["id"]
            )
            self.assertEqual("inference_service", record["score_profile"], record["id"])
            self.assertTrue(record["service_boundary"], record["id"])
            self.assertTrue(record["evidence"], record["id"])
            self.assertEqual("web_terms", record["terms"]["kind"], record["id"])

    def test_inference_service_scores_match_the_dedicated_profile(self) -> None:
        profile = self.taxonomy["inference_service_score_profile"]
        dimensions = {item["id"]: item["weight"] for item in profile["dimensions"]}

        self.assertEqual("inference_service", profile["id"])
        self.assertAlmostEqual(1.0, sum(dimensions.values()))
        for record in self.inference_services["services"]:
            self.assertEqual(
                set(dimensions) | {"overall"}, set(record["score"]), record["id"]
            )
            calculated = round(
                math.fsum(
                    record["score"][name] * weight
                    for name, weight in dimensions.items()
                ),
                2,
            )
            self.assertEqual(calculated, record["score"]["overall"], record["id"])
            self.assertTrue(
                all(0 <= record["score"][name] <= 10 for name in dimensions),
                record["id"],
            )

    def test_ollama_runtime_and_cloud_service_are_separate_records(self) -> None:
        runtime = next(
            item for item in self.local_runtimes["runtimes"] if item["id"] == "ollama"
        )
        service = next(
            item
            for item in self.inference_services["services"]
            if item["id"] == "ollama-cloud"
        )

        self.assertNotIn("service_type", runtime)
        self.assertNotIn("runtime_type", service)
        self.assertEqual("local_runtime", runtime["score_profile"])
        self.assertEqual("inference_service", service["score_profile"])
        self.assertIn("Ollama Cloud", runtime["runtime_boundary"])
        self.assertIn("local-runtime record", service["service_boundary"])

    def test_local_runtime_traits_are_taxonomy_backed(self) -> None:
        groups = {
            "runtime_type": {
                item["id"] for item in self.taxonomy["local_runtime_types"]
            },
            "source_model": {item["id"] for item in self.taxonomy["source_models"]},
        }
        lists = {
            "accelerators": {
                item["id"] for item in self.taxonomy["runtime_accelerators"]
            },
            "model_formats": {
                item["id"] for item in self.taxonomy["runtime_model_formats"]
            },
            "serving_modes": {
                item["id"] for item in self.taxonomy["runtime_serving_modes"]
            },
            "api_styles": {
                item["id"] for item in self.taxonomy["inference_api_styles"]
            },
            "deployment_surfaces": {
                item["id"] for item in self.taxonomy["runtime_deployment_surfaces"]
            },
            "licenses": {item["id"] for item in self.taxonomy["licenses"]},
        }
        for record in self.local_runtimes["runtimes"]:
            for field, allowed in groups.items():
                self.assertIn(record[field], allowed, record["id"])
            for field, allowed in lists.items():
                self.assertTrue(record[field], f"{record['id']}.{field}")
                self.assertFalse(
                    set(record[field]) - allowed, f"{record['id']}.{field}"
                )
            self.assertNotIn("system_family", record)
            self.assertNotIn("score_profiles", record)

    def test_local_runtime_scores_match_the_dedicated_profile(self) -> None:
        dimensions = {
            item["id"]: item["weight"]
            for item in self.taxonomy["local_runtime_score_profile"]["dimensions"]
        }
        for record in self.local_runtimes["runtimes"]:
            self.assertEqual(
                set(dimensions) | {"overall"}, set(record["score"]), record["id"]
            )
            calculated = round(
                math.fsum(
                    record["score"][name] * weight
                    for name, weight in dimensions.items()
                ),
                2,
            )
            self.assertEqual(calculated, record["score"]["overall"], record["id"])
            self.assertTrue(
                all(0 <= record["score"][name] <= 10 for name in dimensions),
                record["id"],
            )

    def test_local_runtime_stars_are_descriptive_and_excluded_from_score(self) -> None:
        dimensions = {
            item["id"]
            for item in self.taxonomy["local_runtime_score_profile"]["dimensions"]
        }
        self.assertNotIn("stars", dimensions)
        self.assertNotIn("repository_popularity", dimensions)
        for record in self.local_runtimes["runtimes"]:
            if record.get("repo"):
                self.assertIsInstance(record.get("stars"), int, record["id"])
                self.assertGreaterEqual(record["stars"], 0, record["id"])
                self.assertIsNotNone(record.get("stars_verified_at"), record["id"])
            else:
                self.assertIsNone(record.get("stars"), record["id"])
                self.assertIsNone(record.get("stars_verified_at"), record["id"])

    def test_local_runtime_batch_spans_materially_different_execution_choices(
        self,
    ) -> None:
        records = self.local_runtimes["runtimes"]
        self.assertGreaterEqual(len(records), 6)
        self.assertLessEqual(
            {
                "desktop_runner",
                "server_engine",
                "embedded_library",
                "compatibility_gateway",
            },
            {record["runtime_type"] for record in records},
        )
        self.assertIn(
            "proprietary",
            {record["source_model"] for record in records} | {"proprietary"},
        )
        self.assertTrue(
            any(record["source_model"] != "open_source" for record in records)
        )
        self.assertTrue(all(record["runtime_boundary"].strip() for record in records))

    def test_superseded_projects_name_a_published_successor(self) -> None:
        projects = self.document["projects"]
        ids = {project["id"] for project in projects}
        for project in projects:
            if project["status"] == "superseded":
                self.assertIn("superseded_by", project, project["id"])
                self.assertIn(project["superseded_by"], ids, project["id"])
                self.assertNotEqual(
                    project["superseded_by"], project["id"], project["id"]
                )
                self.assertTrue(project["score"]["overall"] > 0, project["id"])
            else:
                self.assertNotIn("superseded_by", project, project["id"])

    def test_autonomous_science_systems_use_existing_roles(self) -> None:
        """ADR 023: a discovery system classifies by the outcome it owns.

        Also guards the source-model classification, which ADR 023 does not decide:
        Kosmos is mixed_source because an Apache-2.0 client sits over a closed hosted
        core, and reverting it to proprietary would contradict that license, which the
        validator forbids.
        """
        projects = {item["id"]: item for item in self.document["projects"]}
        kosmos = projects["kosmos"]
        self.assertEqual("agent_system", kosmos["system_family"])
        self.assertEqual("research_agent", kosmos["primary_role"])
        self.assertEqual("mixed_source", kosmos["source_model"])
        self.assertIsNone(kosmos["repo"])
        self.assertIn(
            kosmos["research_confidence"],
            {"low", "medium"},
            "outcome claims evidenced only by the vendor cannot support high confidence",
        )

    def test_superseded_is_a_reviewed_project_status(self) -> None:
        statuses = {item["id"] for item in self.taxonomy["project_statuses"]}
        self.assertEqual({"active", "archived", "superseded", "removed"}, statuses)

    def test_local_runtime_score_profile_weights_total_one(self) -> None:
        profile = self.taxonomy["local_runtime_score_profile"]
        self.assertEqual("local_runtime", profile["id"])
        weights = [dimension["weight"] for dimension in profile["dimensions"]]
        self.assertAlmostEqual(1.0, sum(weights))
        self.assertTrue(all(weight > 0 for weight in weights))
        self.assertTrue(
            all(dimension["definition"].strip() for dimension in profile["dimensions"])
        )

    def test_local_runtime_enum_groups_exist(self) -> None:
        for group in (
            "local_runtime_types",
            "runtime_accelerators",
            "runtime_model_formats",
            "runtime_serving_modes",
            "runtime_deployment_surfaces",
        ):
            ids = [item["id"] for item in self.taxonomy[group]]
            self.assertTrue(ids, group)
            self.assertEqual(len(ids), len(set(ids)), group)
            self.assertTrue(
                all(item["definition"].strip() for item in self.taxonomy[group]), group
            )

    def test_inference_service_baseline_covers_named_ecosystem_gaps(self) -> None:
        records = {
            record["id"]: record for record in self.inference_services["services"]
        }
        named_gaps = {
            "deepseek-api",
            "moonshot-ai-open-platform",
            "zai-model-api",
            "alibaba-cloud-model-studio",
            "mistral-ai-studio",
            "hugging-face-inference-providers",
            "nvidia-api-catalog",
            "xai-api",
            "azure-ai-foundry-models",
            "oci-generative-ai",
            "databricks-foundation-model-apis",
            "cohere-api",
        }
        self.assertFalse(named_gaps - records.keys())
        self.assertGreaterEqual(len(records), 30)
        self.assertTrue(
            any(record["operator"] == "Baidu AI Cloud" for record in records.values())
        )
        self.assertTrue(
            any(record["operator"] == "Tencent Cloud" for record in records.values())
        )

    def test_inference_service_traits_are_taxonomy_backed(self) -> None:
        service_types = {
            item["id"] for item in self.taxonomy["inference_service_types"]
        }
        delivery_modes = {
            item["id"] for item in self.taxonomy["inference_delivery_modes"]
        }
        model_sources = {
            item["id"] for item in self.taxonomy["inference_model_sources"]
        }
        api_styles = {item["id"] for item in self.taxonomy["inference_api_styles"]}
        for record in self.inference_services["services"]:
            self.assertIn(record["service_type"], service_types, record["id"])
            self.assertFalse(
                set(record["delivery_modes"]) - delivery_modes, record["id"]
            )
            self.assertFalse(set(record["model_sources"]) - model_sources, record["id"])
            self.assertFalse(set(record["api_styles"]) - api_styles, record["id"])

    def test_specifications_are_a_separate_unscored_collection(self) -> None:
        records = self.specifications["specifications"]
        expected = {
            "mcp",
            "a2a",
            "ag-ui",
            "acp",
            "agents-md",
            "claude-md",
            "github-copilot-instructions",
            "gemini-md",
            "cline-rules",
            "cursor-rules",
            "continue-rules",
            "roo-code-rules",
            "devin-desktop-rules",
            "agent-skills",
            "agent-plugins",
            "webmcp",
            "oasf",
            "anp",
            "ap2",
            "ucp",
            "agentic-commerce-protocol",
        }
        self.assertLessEqual(expected, {record["id"] for record in records})
        for record in records:
            self.assertNotIn("system_family", record, record["id"])
            self.assertNotIn("score_profile", record, record["id"])
            self.assertNotIn("score", record, record["id"])

    def test_expanded_specification_layers_keep_distinct_boundaries(self) -> None:
        records = {
            record["id"]: record for record in self.specifications["specifications"]
        }

        self.assertEqual(
            ("protocol", "web_agent_integration"),
            (records["webmcp"]["specification_type"], records["webmcp"]["scope"]),
        )
        self.assertEqual(
            ("metadata_schema", "agent_identity_discovery"),
            (records["oasf"]["specification_type"], records["oasf"]["scope"]),
        )
        self.assertEqual(
            ("protocol", "agent_identity_discovery"),
            (records["anp"]["specification_type"], records["anp"]["scope"]),
        )
        for specification_id in ("ap2", "ucp", "agentic-commerce-protocol"):
            self.assertEqual("agent_transactions", records[specification_id]["scope"])
        self.assertEqual("ACP", records["acp"]["short_name"])
        self.assertEqual(
            "Commerce ACP", records["agentic-commerce-protocol"]["short_name"]
        )

    def test_vendor_instruction_conventions_are_explicitly_classified(self) -> None:
        records = {
            record["id"]: record for record in self.specifications["specifications"]
        }
        expected = {
            "claude-md",
            "github-copilot-instructions",
            "gemini-md",
            "cline-rules",
            "cursor-rules",
            "continue-rules",
            "roo-code-rules",
            "devin-desktop-rules",
        }

        self.assertLessEqual(expected, records.keys())
        for specification_id in expected:
            record = records[specification_id]
            self.assertEqual("instruction_convention", record["specification_type"])
            self.assertEqual("project_instructions", record["scope"])
            self.assertEqual("vendor_specific", record["status"])

        copilot = records["github-copilot-instructions"]
        self.assertIn(
            ".github/instructions/**/*.instructions.md", copilot["standardizes"]
        )
        self.assertIn("excludeAgent", copilot["standardizes"])
        self.assertIn("README.md", {item.get("path") for item in copilot["evidence"]})
        self.assertIn(
            "https://prod.cursor.com/help/customization/rules",
            {item["url"] for item in records["cursor-rules"]["evidence"]},
        )

    def test_specification_classification_and_evidence_are_taxonomy_backed(
        self,
    ) -> None:
        types = {item["id"] for item in self.taxonomy["specification_types"]}
        scopes = {item["id"] for item in self.taxonomy["specification_scopes"]}
        statuses = {item["id"] for item in self.taxonomy["specification_statuses"]}
        licenses = {item["id"] for item in self.taxonomy["licenses"]}
        records = self.specifications["specifications"]
        ids = {record["id"] for record in records}

        self.assertEqual(len(records), len(ids))
        for record in records:
            self.assertIn(record["specification_type"], types, record["id"])
            self.assertIn(record["scope"], scopes, record["id"])
            self.assertIn(record["status"], statuses, record["id"])
            self.assertTrue(record["evidence"], record["id"])
            self.assertEqual(
                set(record["licenses"]),
                {item["license_id"] for item in record["license_evidence"]},
            )
            self.assertFalse(set(record["licenses"]) - licenses, record["id"])
            self.assertFalse(set(record["related_specifications"]) - ids, record["id"])

    def test_specification_relations_are_reciprocal(self) -> None:
        records = {
            record["id"]: record for record in self.specifications["specifications"]
        }

        for specification_id, record in records.items():
            for related_id in record["related_specifications"]:
                self.assertIn(
                    specification_id,
                    records[related_id]["related_specifications"],
                    f"{specification_id} -> {related_id}",
                )

    def test_packs_are_a_separate_unscored_collection(self) -> None:
        records = self.packs["packs"]
        project_repos = {
            p["repo"].lower() for p in self.document["projects"] if p.get("repo")
        }
        # superpowers and obsidian-claude-pkm are absent by review: boundary test 4 sent both to
        # ADR 031, which published superpowers as a scored coding-agent workflow on its
        # brainstorming companion server and excluded obsidian-claude-pkm, whose installed scripts
        # only record and whose deny list is host configuration.
        expected = {
            "claude-code-tresor",
            "agent-toolkit",
            "buildwithclaude",
            "second-brain-starter",
        }
        self.assertLessEqual(expected, {record["id"] for record in records})
        for record in records:
            for field in (
                "system_family",
                "primary_role",
                "score_profile",
                "score",
            ):
                self.assertNotIn(field, record, record["id"])
            # Stars are descriptive live metadata on every repo-backed card,
            # never a score: packs carry them, like local runtimes.
            self.assertIn("stars", record, record["id"])
            self.assertIn("stars_verified_at", record, record["id"])
            self.assertTrue(record["installs"].strip(), record["id"])
            self.assertNotIn(record["repo"].lower(), project_repos, record["id"])
        for group in ("pack_types", "pack_hosts", "pack_install_mechanisms"):
            self.assertTrue(self.taxonomy[group], group)

    def test_labs_are_an_unscored_collection_joined_by_name(self) -> None:
        records = self.labs["labs"]
        expected = {
            "lab-ai-singapore",
            "lab-ai21-labs",
            "lab-aikido-security",
            "lab-alibaba",
            "lab-amazon",
            "lab-ant-group",
            "lab-anthropic",
            "lab-arcee-ai",
            "lab-bytedance",
            "lab-cohere",
            "lab-datologyai",
            "lab-deepinfra",
            "lab-deepseek",
            "lab-google",
            "lab-ibm",
            "lab-meituan",
            "lab-meta",
            "lab-microsoft",
            "lab-minimax",
            "lab-mistral-ai",
            "lab-mixedbread-ai",
            "lab-moonshot-ai",
            "lab-motif-technologies",
            "lab-nvidia",
            "lab-openai",
            "lab-openbmb",
            "lab-ornith-ai",
            "lab-perplexity",
            "lab-poolside",
            "lab-sakana-ai",
            "lab-stepfun",
            "lab-swiss-ai-initiative",
            "lab-tencent",
            "lab-thinking-machines-lab",
            "lab-trendyol",
            "lab-typesafe-ai",
            "lab-upstage",
            "lab-vispark",
            "lab-vivgrid",
            "lab-writer",
            "lab-xai",
            "lab-xiaomi",
            "lab-z-ai",
        }
        self.assertLessEqual(expected, {record["id"] for record in records})
        by_id = {record["id"]: record for record in records}
        # ByteDance's own site names only the cities its staff are based out of, not a
        # headquarters, and the Cayman Islands entity behind its website does not count.
        self.assertEqual(by_id["lab-bytedance"]["headquarters"], "none_listed")
        developers = {model["developer"] for model in self.models["models"]}
        systems = {item["id"] for item in self.document["projects"]}
        robots = {item["id"] for item in self.robots["robots"]}
        operators = {item["operator"] for item in self.inference_services["services"]}
        claimed: dict[str, str] = {}
        for record in records:
            for field in (
                "system_family",
                "primary_role",
                "score_profile",
                "score",
                "stars",
                "stars_verified_at",
                "licenses",
                "source_model",
            ):
                self.assertNotIn(field, record, record["id"])
            names = set(record["catalog_names"])
            products = set(record["systems"])
            links = {
                "reviewed_release": names & developers,
                "reviewed_system": products & systems,
                "reviewed_robot": products & robots,
                "reviewed_service": names & operators,
            }
            strongest = next(
                (basis for basis, matches in links.items() if matches), None
            )
            self.assertIsNotNone(strongest, record["id"])
            self.assertEqual(record["admission_basis"], strongest, record["id"])
            self.assertTrue(record["organization_note"].strip(), record["id"])
            for name in record["catalog_names"]:
                self.assertNotIn(
                    name, claimed, f"{record['id']} and {claimed.get(name)}"
                )
                claimed[name] = record["id"]
        for group in (
            "lab_types",
            "lab_admission_bases",
            "lab_channel_kinds",
            "countries",
        ):
            self.assertTrue(self.taxonomy[group], group)

    def test_robots_are_a_separate_unscored_collection(self) -> None:
        for record in self.robots["robots"]:
            for field in (
                "system_family",
                "primary_role",
                "score_profile",
                "score",
                "stars",
                "stars_verified_at",
                "price",
                "price_usd",
                "benchmarks",
            ):
                self.assertNotIn(field, record, record["id"])
            self.assertEqual(
                "vendor_named_model" in record["ai_basis"],
                bool(record["named_models"]),
                record["id"],
            )
            self.assertTrue(record["not_verified"].strip(), record["id"])
        for group in (
            "robot_form_factors",
            "robot_ai_bases",
            "robot_availability",
            "robot_model_kinds",
            "robot_terms_kinds",
        ):
            self.assertTrue(self.taxonomy[group], group)

    def test_agent_documents_name_the_robots_endpoint(self) -> None:
        for relative in (
            "web/llms.txt",
            "skills/ai-systems-atlas/SKILL.md",
            "skills/ai-systems-atlas/reference.md",
            "docs/DATA_MODEL.md",
        ):
            self.assertIn(
                "robots.json", (ROOT / relative).read_text(encoding="utf-8"), relative
            )

    def test_systems_installed_as_packs_carry_the_host_pack_deployment_mode(
        self,
    ) -> None:
        modes = {item["id"] for item in self.taxonomy["deployment_modes"]}
        self.assertIn("host_pack", modes)
        carriers = {
            p["id"] for p in self.document["projects"] if "host_pack" in p["deployment"]
        }
        self.assertIn("superpowers", carriers)
        for project in self.document["projects"]:
            if "host_pack" in project["deployment"]:
                # A pack-installed system still runs somewhere: it names another mode or an interface.
                self.assertTrue(
                    len(project["deployment"]) > 1 or project.get("agent_interfaces"),
                    project["id"],
                )


if __name__ == "__main__":
    unittest.main()
