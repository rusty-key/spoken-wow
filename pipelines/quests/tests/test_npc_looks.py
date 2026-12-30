"""Which body each look of an NPC has (export_npc_looks.py)."""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "tools"))

from export_npc_looks import look_bodies, shared_looks  # noqa: E402


def creature(*displays):
    return {"displays": [{"displayId": d} for d in displays]}


def test_only_the_looks_of_a_creature_with_several_are_kept_from_every_build():
    sets = {"1": {"creatures": {"68": creature(3167), "5": creature(100)}},
            "2": {"creatures": {"68": creature(5446), "5": creature(100)}}}
    assert shared_looks(sets) == {3167, 5446}


def test_a_look_has_its_models_body_and_one_the_client_lacks_is_left_out():
    displays = [{"ID": "3167", "ModelID": "49"}, {"ID": "9", "ModelID": "7"}, {"ID": "10", "ModelID": "8"}]
    models = [{"ID": "49", "FileDataID": "1011653"}, {"ID": "7", "FileDataID": "123"}]
    assert look_bodies({3167, 9, 10, 11}, displays, models, {1011653: "human-male"}) == {3167: "human-male", 9: "other"}
