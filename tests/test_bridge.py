"""
Unit tests for web/bridge.py (the layer between the web page and the engine).

They run with normal Python; no browser or Pyodide is needed.
Run all tests from the project root with:
    python -m unittest discover -s tests -v
"""

import ast
import json
import os
import re
import sys
import unittest

# bridge.py lives in web/ and imports the engine from src/, so Python
# must be able to find both folders.
PROJECT = os.path.join(os.path.dirname(__file__), "..")
sys.path.insert(0, os.path.join(PROJECT, "src"))
sys.path.insert(0, os.path.join(PROJECT, "web"))

import bridge  # noqa: E402
from card import SUITS, Card  # noqa: E402
from data_structures import Queue, Stack  # noqa: E402


# ======================================================================
# Test helpers (they exist only in this file, not in the bridge)
# ======================================================================

def state():
    """The bridge's current state, turned from JSON text back into Python."""
    return json.loads(bridge.get_state())


def move(card_id, destination):
    """bridge.try_move, with its JSON answer turned into a dictionary."""
    return json.loads(bridge.try_move(card_id, destination))


def all_visible_cards(current):
    """Every card listed in a state: waste, foundations and tableau."""
    cards = list(current["waste"])
    for pile in current["foundations"] + current["tableau"]:
        cards.extend(pile)
    return cards


def clear_table():
    """Empty every pile of the bridge's game, to build hand-made positions."""
    game = bridge._game
    for pile_name in list(game.piles):
        if pile_name == "stock":
            game.piles[pile_name] = Queue()
        else:
            game.piles[pile_name] = Stack()
    game.card_locations = {}


def place(pile_name, rank, suit, face_up=True):
    """Put a new card on a pile with the game's own _place helper."""
    card = Card(rank, suit)
    if face_up:
        card.flip_face_up()
    bridge._game._place(card, pile_name)


class BridgeTestCase(unittest.TestCase):
    def setUp(self):
        # Every test starts from the same known deal.
        bridge.new_game(seed=42)

    def find_face_down_tableau_card_id(self):
        """The id of a face-down card (looked up in the engine, not the state)."""
        for card in bridge._game.piles["tableau_6"]:
            if not card.face_up:
                return card.card_id
        self.fail("a new deal always has face-down cards in column 7")


# ======================================================================
# The shape of get_state()
# ======================================================================

class StateShapeTests(BridgeTestCase):

    def test_get_state_returns_json_text_with_every_key(self):
        text = bridge.get_state()
        self.assertIsInstance(text, str)
        current = json.loads(text)
        expected_keys = {"stock_count", "waste", "foundations", "tableau",
                         "draw_count", "moves", "can_undo", "can_redo", "is_won",
                         "score"}
        self.assertEqual(set(current), expected_keys)
        self.assertEqual(len(current["tableau"]), 7)
        self.assertEqual(len(current["foundations"]), 4)

    def test_all_52_cards_are_accounted_for(self):
        current = state()
        self.assertEqual(len(all_visible_cards(current)) + current["stock_count"], 52)

        # Also after some drawing and a recycle.
        for _ in range(30):
            bridge.draw()
        current = state()
        self.assertEqual(len(all_visible_cards(current)) + current["stock_count"], 52)

    def test_new_deal_has_the_klondike_shape(self):
        current = state()
        for column, pile in enumerate(current["tableau"]):
            self.assertEqual(len(pile), column + 1)
            for card in pile[:-1]:
                self.assertFalse(card["face_up"])
            self.assertTrue(pile[-1]["face_up"])
        self.assertEqual(current["stock_count"], 24)
        self.assertEqual(current["waste"], [])
        self.assertEqual(current["foundations"], [[], [], [], []])
        self.assertEqual(current["moves"], 0)
        self.assertFalse(current["can_undo"])
        self.assertFalse(current["can_redo"])
        self.assertFalse(current["is_won"])

    def test_face_down_cards_carry_no_identity(self):
        for card in all_visible_cards(state()):
            if not card["face_up"]:
                self.assertEqual(card, {"face_up": False})

    def test_face_up_cards_have_every_field(self):
        card = state()["tableau"][0][0]
        self.assertEqual(set(card), {"id", "rank", "label", "suit", "colour", "face_up"})
        self.assertIn(card["suit"], SUITS)
        self.assertIn(card["colour"], ("red", "black"))

    def test_labels_match_the_card_ids(self):
        for card in all_visible_cards(state()):
            if card["face_up"]:
                self.assertEqual(card["id"], card["label"] + card["suit"][0].upper())

    def test_same_seed_gives_the_same_deal(self):
        bridge.new_game(seed=7)
        first = bridge.get_state()
        bridge.new_game(seed=7)
        self.assertEqual(bridge.get_state(), first)

        bridge.new_game(seed=8)
        self.assertNotEqual(bridge.get_state(), first)

    def test_new_game_without_a_seed_still_deals(self):
        bridge.new_game()
        self.assertEqual(state()["stock_count"], 24)


# ======================================================================
# Actions: moves, draw, undo, redo
# ======================================================================

class ActionTests(BridgeTestCase):

    def test_legal_move_works_and_updates_the_state(self):
        clear_table()
        place("tableau_0", 8, "spades")
        place("tableau_1", 7, "hearts")
        self.assertTrue(bridge.can_pick_up("7H"))

        self.assertEqual(move("7H", "tableau_0"), {"ok": True, "message": ""})
        current = state()
        self.assertEqual([card["id"] for card in current["tableau"][0]], ["8S", "7H"])
        self.assertEqual(current["tableau"][1], [])
        self.assertEqual(current["moves"], 1)
        self.assertTrue(current["can_undo"])

    def test_illegal_move_passes_the_games_reason_through(self):
        clear_table()
        place("tableau_0", 8, "spades")
        place("tableau_1", 7, "clubs")
        result = move("7C", "tableau_0")
        self.assertFalse(result["ok"])
        self.assertEqual(result["message"],
                         "Colours must alternate: red on black, black on red")

    def test_draw_undo_and_redo_update_the_state(self):
        self.assertTrue(bridge.draw())
        current = state()
        self.assertEqual(current["stock_count"], 23)
        self.assertEqual(len(current["waste"]), 1)
        self.assertTrue(current["waste"][0]["face_up"])
        self.assertEqual(current["moves"], 1)

        self.assertTrue(bridge.undo())
        current = state()
        self.assertEqual(current["stock_count"], 24)
        self.assertEqual(current["waste"], [])
        self.assertFalse(current["can_undo"])
        self.assertTrue(current["can_redo"])

        self.assertTrue(bridge.redo())
        current = state()
        self.assertEqual(current["stock_count"], 23)
        self.assertFalse(current["can_redo"])

    def test_undo_and_redo_with_nothing_to_do_return_false(self):
        self.assertFalse(bridge.undo())
        self.assertFalse(bridge.redo())

    def test_drawing_an_empty_stock_recycles_the_waste(self):
        for _ in range(24):
            bridge.draw()
        self.assertEqual(state()["stock_count"], 0)
        self.assertTrue(bridge.draw())              # the recycle
        current = state()
        self.assertEqual(current["stock_count"], 24)
        self.assertEqual(current["waste"], [])

    def test_move_to_foundation_works_and_updates_the_state(self):
        clear_table()
        place("tableau_0", 5, "spades", face_up=False)
        place("tableau_0", 1, "hearts")
        self.assertEqual(json.loads(bridge.move_to_foundation("AH")),
                         {"ok": True, "message": ""})
        current = state()
        self.assertEqual([card["id"] for card in current["foundations"][0]], ["AH"])
        self.assertEqual(current["tableau"][0][0]["id"], "5S")   # turned face up
        self.assertEqual(current["moves"], 1)
        self.assertTrue(bridge.undo())
        self.assertEqual(state()["foundations"][0], [])

    def test_move_to_foundation_refusal_changes_nothing(self):
        clear_table()
        place("tableau_0", 3, "hearts")
        before = bridge.get_state()
        result = json.loads(bridge.move_to_foundation("3H"))
        self.assertFalse(result["ok"])
        self.assertEqual(result["message"], "That card can't go to a foundation yet")
        self.assertEqual(bridge.get_state(), before)

    def test_last_card_to_a_foundation_wins(self):
        clear_table()
        for number, suit in enumerate(SUITS):
            for rank in range(1, 14):
                if (suit, rank) != ("spades", 13):
                    place(f"foundation_{number}", rank, suit)
        place("tableau_0", 13, "spades")
        self.assertFalse(state()["is_won"])

        spades = SUITS.index("spades")
        self.assertTrue(move("KS", f"foundation_{spades}")["ok"])
        self.assertTrue(state()["is_won"])


# ======================================================================
# Phase 4A: score, seeds, Restart Deal and Draw 1 / Draw 3
# ======================================================================

class ScoreSeedAndModeTests(BridgeTestCase):

    def tearDown(self):
        bridge.set_draw_count(1)   # leave the shared game in Draw 1 for other tests

    def test_score_is_in_the_state_and_follows_undo(self):
        clear_table()
        place("tableau_0", 5, "spades", face_up=False)
        place("tableau_0", 1, "hearts")
        self.assertEqual(state()["score"], 0)
        self.assertTrue(move("AH", "foundation_0")["ok"])
        self.assertEqual(state()["score"], 15)          # 10 + 5 for the turned-over card
        bridge.undo()
        self.assertEqual(state()["score"], 0)
        bridge.redo()
        self.assertEqual(state()["score"], 15)

    def test_new_game_remembers_its_seed(self):
        bridge.new_game(seed=1234)
        self.assertEqual(bridge._seed, 1234)
        bridge.new_game()                               # a random seed is chosen
        self.assertIsInstance(bridge._seed, int)

    def test_restart_deal_replays_the_same_deal_from_the_start(self):
        bridge.new_game()                               # random seed, as in the browser
        start = bridge.get_state()
        bridge.draw()
        bridge.draw()
        self.assertEqual(state()["moves"], 2)

        self.assertTrue(bridge.restart_deal())
        self.assertEqual(bridge.get_state(), start)     # same cards, moves 0, score 0
        self.assertFalse(state()["can_undo"])

    def test_restart_deal_keeps_the_draw_mode(self):
        bridge.set_draw_count(3)
        start = bridge.get_state()
        bridge.draw()
        bridge.restart_deal()
        self.assertEqual(state()["draw_count"], 3)
        self.assertEqual(bridge.get_state(), start)

    def test_set_draw_count_deals_a_new_game(self):
        bridge.draw()
        self.assertTrue(bridge.set_draw_count(3))
        current = state()
        self.assertEqual(current["draw_count"], 3)
        self.assertEqual(current["moves"], 0)
        self.assertEqual(current["stock_count"], 24)
        bridge.draw()
        self.assertEqual(len(state()["waste"]), 3)      # Draw 3 really draws three

    def test_set_draw_count_refuses_other_values(self):
        before = bridge.get_state()
        for bad in [2, 0, "3", None, 3.0, True]:
            with self.subTest(count=bad):
                self.assertIs(bridge.set_draw_count(bad), False)   # must not raise
                self.assertEqual(bridge.get_state(), before)


# ======================================================================
# Invalid input: always a polite "no", never an exception
# ======================================================================

class InvalidInputTests(BridgeTestCase):

    def assert_refused(self, card_id, destination):
        before = bridge.get_state()
        result = move(card_id, destination)        # must not raise
        self.assertFalse(result["ok"])
        self.assertIsInstance(result["message"], str)
        self.assertNotEqual(result["message"], "")
        self.assertEqual(bridge.get_state(), before)   # nothing changed

    def test_unknown_card_id(self):
        self.assert_refused("ZZ", "tableau_0")

    def test_unknown_pile_name(self):
        top_card = state()["tableau"][0][-1]["id"]
        self.assert_refused(top_card, "tableau_99")

    def test_face_down_card(self):
        self.assert_refused(self.find_face_down_tableau_card_id(), "tableau_0")

    def test_card_onto_its_own_pile(self):
        top_card = state()["tableau"][3][-1]["id"]
        self.assert_refused(top_card, "tableau_3")

    def test_values_that_are_not_text(self):
        # JavaScript could send null (None in Python) or a number by mistake.
        self.assert_refused(None, "tableau_0")
        self.assert_refused("AH", None)
        self.assert_refused(5, "tableau_0")

    def test_move_to_foundation_with_bad_input_is_refused(self):
        face_down = self.find_face_down_tableau_card_id()
        for bad_id in ["ZZ", None, 5, face_down]:
            with self.subTest(card_id=bad_id):
                before = bridge.get_state()
                result = json.loads(bridge.move_to_foundation(bad_id))   # must not raise
                self.assertFalse(result["ok"])
                self.assertNotEqual(result["message"], "")
                self.assertEqual(bridge.get_state(), before)

    def test_can_pick_up_with_bad_ids_returns_false(self):
        self.assertIs(bridge.can_pick_up("ZZ"), False)
        self.assertIs(bridge.can_pick_up(None), False)
        self.assertIs(bridge.can_pick_up(self.find_face_down_tableau_card_id()), False)


# ======================================================================
# The files the browser loads
# ======================================================================

class WebFilesTests(unittest.TestCase):

    BROWSER_FILES = ["web/bridge.py", "src/game.py", "src/card.py",
                     "src/data_structures.py"]

    def test_browser_python_files_do_not_import_ui_libraries(self):
        """The browser has no PyQt6, so nothing it loads may import it."""
        for relative_path in self.BROWSER_FILES:
            with open(os.path.join(PROJECT, relative_path), encoding="utf-8") as file:
                tree = ast.parse(file.read())
            for node in ast.walk(tree):
                if isinstance(node, ast.Import):
                    names = [alias.name for alias in node.names]
                elif isinstance(node, ast.ImportFrom):
                    names = [node.module or ""]
                else:
                    continue
                for name in names:
                    with self.subTest(file=relative_path, module=name):
                        self.assertFalse(name.startswith(("PyQt", "pygame", "tkinter")))

    def test_every_python_file_listed_in_app_js_exists(self):
        """If a .py file is renamed, the web page would break; this catches it."""
        with open(os.path.join(PROJECT, "web", "app.js"), encoding="utf-8") as file:
            listed = re.findall(r'"([^"]+\.py)"', file.read())
        self.assertEqual(len(listed), 4)
        for path in listed:
            with self.subTest(path=path):
                self.assertTrue(os.path.isfile(os.path.join(PROJECT, "web", path)))

    def test_web_pip_layouts_match_the_desktop(self):
        """app.js keeps a copy of PIP_LAYOUTS from table_view.py; both must be equal.

        The copy sits between two marker lines in app.js and is written as
        JSON, so Python can read it with json.loads.
        """
        from table_view import PIP_LAYOUTS   # the desktop file (needs PyQt6, like test_ui_smoke)

        with open(os.path.join(PROJECT, "web", "app.js"), encoding="utf-8") as file:
            source = file.read()
        block = source.split("// PIP_LAYOUTS-START")[1].split("// PIP_LAYOUTS-END")[0]
        # Keep only the {...} part: drop "const PIP_LAYOUTS =" and the final ";".
        web_layouts = json.loads(block[block.index("{"):block.rindex("}") + 1])

        converted = {}
        for rank, pips in web_layouts.items():
            converted[int(rank)] = [tuple(pip) for pip in pips]
        self.assertEqual(converted, PIP_LAYOUTS)


if __name__ == "__main__":
    unittest.main()
