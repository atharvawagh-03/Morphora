"""Quick state machine transition tests — no pytest required."""

import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from state_machine import StateMachine
from config import SystemState
from gesture_detector import GestureDetector


def make_fist_hand() -> list[tuple[float, float, float]]:
    landmarks = [(0.0, 0.0, 0.0)] * 21
    landmarks[0] = (0.00, 0.00, 0.00)     # wrist
    landmarks[9] = (0.12, 0.10, 0.00)     # middle_mcp
    landmarks[4] = (0.08, 0.02, 0.00)     # thumb tip
    landmarks[8] = (0.12, 0.04, 0.00)     # index tip
    landmarks[12] = (0.10, 0.05, 0.00)    # middle tip
    landmarks[16] = (0.08, 0.03, 0.00)    # ring tip
    landmarks[20] = (0.07, 0.02, 0.00)    # pinky tip
    return landmarks


def make_open_hand() -> list[tuple[float, float, float]]:
    landmarks = [(0.0, 0.0, 0.0)] * 21
    landmarks[0] = (0.00, 0.00, 0.00)     # wrist
    landmarks[9] = (0.12, 0.12, 0.00)     # middle_mcp
    landmarks[4] = (0.32, 0.10, 0.00)     # thumb tip
    landmarks[8] = (0.42, 0.35, 0.00)     # index tip
    landmarks[12] = (0.50, 0.42, 0.00)    # middle tip
    landmarks[16] = (0.40, 0.36, 0.00)    # ring tip
    landmarks[20] = (0.30, 0.28, 0.00)    # pinky tip
    return landmarks


def make_pinch_hand() -> list[tuple[float, float, float]]:
    landmarks = [(0.0, 0.0, 0.0)] * 21
    landmarks[0] = (0.00, 0.00, 0.00)     # wrist
    landmarks[9] = (0.12, 0.12, 0.00)     # middle_mcp
    landmarks[4] = (0.12, 0.12, 0.00)     # thumb tip
    landmarks[8] = (0.11, 0.13, 0.00)     # index tip
    landmarks[12] = (0.40, 0.38, 0.00)    # middle tip
    landmarks[16] = (0.35, 0.36, 0.00)    # ring tip
    landmarks[20] = (0.30, 0.32, 0.00)    # pinky tip
    return landmarks


def assert_state(sm: StateMachine, expected: SystemState, msg: str) -> None:
    assert sm.state == expected, f"{msg}: expected {expected.name}, got {sm.state.name}"


def run_tests() -> None:
    sm = StateMachine()
    assert_state(sm, SystemState.BUTTERFLY, "initial")

    sm.handle_event("left_fist_open")
    assert_state(sm, SystemState.MORPH_TO_DRAGON, "butterfly to dragon morph")

    sm.state = SystemState.DRAGON
    sm.handle_event("left_fist_open")
    assert_state(sm, SystemState.MORPH_TO_LILY, "dragon to lily morph")

    sm.state = SystemState.LILY
    sm.handle_event("right_pinch")
    assert_state(sm, SystemState.CUBE_OPEN, "lily to cube")

    sm.handle_event("right_pinch")
    assert_state(sm, SystemState.LILY, "cube back to lily")

    sm.state = SystemState.DRAGON
    changed = sm.handle_event("two_hand_open")
    assert changed and sm.state == SystemState.BUTTERFLY, "two-hand reset from dragon"

    sm.state = SystemState.MORPH_TO_DRAGON
    changed = sm.handle_event("two_hand_open")
    assert not changed, "two-hand ignored during morph"

    sm.force_reset()
    assert_state(sm, SystemState.BUTTERFLY, "manual reset")

    detector = GestureDetector()
    detector._left_prev = "neutral"
    detector._left_buffer.extend(["fist", "fist", "fist", "fist"])
    _, _, left_events = detector.update({"Left": make_open_hand(), "Right": None})
    assert left_events == ["left_fist_open"], f"open hand transition missing: {left_events}"

    detector = GestureDetector()
    detector._right_prev = "open"
    detector._right_buffer.extend(["neutral", "neutral", "neutral", "neutral"])
    _, _, right_events = detector.update({"Left": None, "Right": make_pinch_hand()})
    assert right_events == ["right_pinch"], f"pinch transition missing: {right_events}"

    print("All state machine tests passed.")


if __name__ == "__main__":
    run_tests()
