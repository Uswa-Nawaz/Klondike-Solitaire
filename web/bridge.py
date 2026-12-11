"""
The bridge between the web page (JavaScript) and the Klondike engine (Python).

In the browser, Pyodide runs this file next to the unchanged engine files
(card.py, data_structures.py, game.py). JavaScript calls the functions
below and then redraws the table from get_state().

Two simple rules keep the bridge easy to understand:
  1. It contains NO game rules. Every decision is made by KlondikeGame;
     the bridge only calls its public methods and reports the answer.
  2. Every function returns only a str (often JSON text) or a bool.
     Pyodide turns those into JavaScript values automatically, so the
     page never has to manage Python objects.

It also runs with normal Python, so tests/test_bridge.py can test it
without a browser.
"""

import json
import random

from card import RANK_LABELS
from game import FOUNDATION_COUNT, TABLEAU_COUNT, KlondikeGame

# The one game the web page plays (new_game() at the bottom of this file
# deals it), and the seed of its current deal, so Restart Deal can replay it.
_game = KlondikeGame()
_seed = None


# ======================================================================
# Actions (JavaScript calls these when the player does something)
# ======================================================================

def new_game(seed=None):
    """Deal a new game and remember its seed. The same seed always gives the same deal.

    Without a seed, a random one is chosen. KlondikeGame.new_game() already
    accepts a random-number generator and passes it to shuffle_deck(), so
    the engine needs no change for this.
    """
    global _seed
    if seed is None:
        seed = random.randrange(1, 2**31)
    _seed = seed
    _game.new_game(random.Random(_seed))


def restart_deal():
    """Deal the CURRENT game again from the start: same shuffle, same draw mode.

    Moves, undo/redo history and score start again from zero.
    """
    _game.new_game(random.Random(_seed))
    return True


def set_draw_count(count):
    """Switch between Draw 1 and Draw 3. This always deals a new game.

    Only the numbers 1 and 3 are accepted; anything else returns False
    and changes nothing.
    """
    if not _is_draw_count(count):
        return False
    _game.draw_count = count
    new_game()
    return True


def get_seed():
    """The seed of the current deal as JSON text (e.g. "123456"), so the page can save it."""
    return json.dumps(_seed)


def load_game(seed, draw_count, actions_json):
    """Rebuild a saved game: deal 'seed' in 'draw_count' mode, then replay the actions.

    actions_json is JSON text of a list such as
        [{"type": "draw"}, {"type": "move", "card": "7H", "to": "tableau_2"},
         {"type": "foundation", "card": "AS"}, {"type": "undo"}, {"type": "redo"}]
    Every action goes through the engine's normal methods, so the rules are
    checked again and the score, undo and redo history come back exactly.

    Returns True when every action worked. If anything is wrong (bad input,
    an unknown action, or a move the engine refuses, for example after the
    rules were changed by an update), it returns False and deals a fresh
    random game in the previous draw mode, so the page can carry on normally.
    """
    previous_draw_count = _game.draw_count
    if _replay(seed, draw_count, actions_json):
        return True
    _game.draw_count = previous_draw_count
    new_game()
    return False


def can_pick_up(card_id):
    """True if the game allows this card (and the cards on it) to be picked up."""
    # A card id is always text such as "7H". Anything else (for example
    # null from JavaScript) is simply "no", instead of an error.
    if not isinstance(card_id, str):
        return False
    return _game.can_pick_up(card_id)


def try_move(card_id, destination):
    """Ask the game to move a card (and the cards on it) to a pile.

    Returns JSON text: {"ok": true, "message": ""} when the move was made,
    or {"ok": false, "message": "<the game's reason>"} when it was refused.
    """
    if not isinstance(card_id, str) or not isinstance(destination, str):
        return _result(False, "Unknown card or pile")
    moved, reason = _game.move_cards(card_id, destination)
    return _result(moved, reason)


def move_to_foundation(card_id):
    """Double-click shortcut: send a card to a foundation that accepts it.

    The engine chooses the foundation and checks the rules. Returns the same
    JSON as try_move: {"ok": true/false, "message": "..."}.
    """
    if not isinstance(card_id, str):
        return _result(False, "Unknown card")
    moved, reason = _game.move_to_foundation(card_id)
    return _result(moved, reason)


def draw():
    """Click on the stock: draw a card, or turn the waste over when the stock is empty."""
    return _game.draw_from_stock()


def undo():
    return _game.undo()


def redo():
    return _game.redo()


def auto_complete_step():
    """Move one card to a foundation during auto-complete.

    Returns JSON text: {"ok": true, "card": "5H", "from": "tableau_3", "to": "foundation_1"},
    or {"ok": false, ...} with nulls when auto-complete is not possible.
    """
    step = _game.auto_complete_step()
    if step is None:
        return json.dumps({"ok": False, "card": None, "from": None, "to": None})
    card_id, source, destination = step
    return json.dumps({"ok": True, "card": card_id, "from": source, "to": destination})


def get_hints():
    """The engine's hints as JSON text: [{"kind", "card", "from", "to"}, ...], best first.

    "card" is null for the "draw" and "recycle" hints.
    """
    hints = []
    for kind, card_id, source, destination in _game.get_hints():
        hints.append({"kind": kind, "card": card_id, "from": source, "to": destination})
    return json.dumps(hints)


# ======================================================================
# Reading the game (JavaScript calls this after every action)
# ======================================================================

def get_state():
    """A snapshot of the whole table as JSON text, ready for drawing.

    Piles are lists of cards from BOTTOM to TOP (the order they are drawn).
    The stock is only a number: its cards are face down, and the page
    draws them as one pile.
    """
    foundations = []
    for number in range(FOUNDATION_COUNT):
        foundations.append(_pile_data(f"foundation_{number}"))

    tableau = []
    for column in range(TABLEAU_COUNT):
        tableau.append(_pile_data(f"tableau_{column}"))

    state = {
        "stock_count": len(_game.piles["stock"]),
        "waste": _pile_data("waste"),
        "foundations": foundations,
        "tableau": tableau,
        "draw_count": _game.draw_count,
        "moves": _game.move_count(),
        "can_undo": _game.can_undo(),
        "can_redo": _game.can_redo(),
        "is_won": _game.is_won(),
        "score": _game.score,
        "can_auto_complete": _game.can_auto_complete(),
    }
    return json.dumps(state)


# ======================================================================
# Helpers (the leading underscore means "used only inside this file")
# ======================================================================

def _card_data(card):
    """One card as a small dictionary.

    A face-down card is sent WITHOUT its identity, so the page (and anyone
    looking at it with the browser's developer tools) cannot know what it is.
    """
    if not card.face_up:
        return {"face_up": False}
    return {
        "id": card.card_id,
        "rank": card.rank,
        "label": RANK_LABELS.get(card.rank, str(card.rank)),
        "suit": card.suit,
        "colour": card.colour,
        "face_up": True,
    }


def _pile_data(pile_name):
    """Every card of a pile, bottom first. Iterating a Stack visits bottom -> top."""
    cards = []
    for card in _game.piles[pile_name]:
        cards.append(_card_data(card))
    return cards


def _result(ok, message):
    return json.dumps({"ok": ok, "message": message})


def _is_draw_count(value):
    """Only the whole numbers 1 and 3 (True, 3.0 or "3" are refused)."""
    return isinstance(value, int) and not isinstance(value, bool) and value in (1, 3)


def _replay(seed, draw_count, actions_json):
    """load_game's work. Returns False at the first problem."""
    if not isinstance(seed, int) or isinstance(seed, bool) or not _is_draw_count(draw_count):
        return False
    if not isinstance(actions_json, str):
        return False
    try:
        actions = json.loads(actions_json)
    except ValueError:            # not valid JSON text
        return False
    if not isinstance(actions, list):
        return False

    _game.draw_count = draw_count
    new_game(seed)
    for action in actions:
        if not _replay_action(action):
            return False
    return True


def _replay_action(action):
    """Do one saved action with the engine. True if the engine accepted it."""
    if not isinstance(action, dict):
        return False
    kind = action.get("type")
    card_id = action.get("card")
    destination = action.get("to")

    if kind == "move":
        if not isinstance(card_id, str) or not isinstance(destination, str):
            return False
        moved, _ = _game.move_cards(card_id, destination)
        return moved
    if kind == "foundation":
        if not isinstance(card_id, str):
            return False
        moved, _ = _game.move_to_foundation(card_id)
        return moved
    if kind == "draw":
        return _game.draw_from_stock()
    if kind == "undo":
        return _game.undo()
    if kind == "redo":
        return _game.redo()
    return False                  # an unknown action


# Deal the first game with a remembered seed, so Restart Deal always works.
new_game()
