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
    if isinstance(count, bool) or not isinstance(count, int) or count not in (1, 3):
        return False
    _game.draw_count = count
    new_game()
    return True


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


# Deal the first game with a remembered seed, so Restart Deal always works.
new_game()
