import random

SUITS = ("hearts", "diamonds", "clubs", "spades")
RED_SUITS = ("hearts", "diamonds")

# One letter per suit, used to build short card ids.
SUIT_LETTERS = {"hearts": "H", "diamonds": "D", "clubs": "C", "spades": "S"}

# Ranks are stored as numbers so rules can use arithmetic
RANK_LABELS = {1: "A", 11: "J", 12: "Q", 13: "K"}

ACE = 1
KING = 13


class Card:

    def __init__(self, rank, suit):

        if isinstance(rank, bool) or not isinstance(rank, int):
            raise ValueError(f"rank must be an int, got {rank!r}")
        if rank < ACE or rank > KING:
            raise ValueError(f"rank must be between {ACE} and {KING}, got {rank}")
        if suit not in SUITS:
            raise ValueError(f"suit must be one of {SUITS}, got {suit!r}")

        self.rank = rank
        self.suit = suit
        self.face_up = False

    @property
    def colour(self):
        #'red' for hearts and diamonds, 'black' for clubs and spades.
        if self.suit in RED_SUITS:
            return "red"
        return "black"

    @property
    def card_id(self):
        #Short unique name such as 'AH', '10S' or 'KD'.
        #Used later as the key in the card-location dictionary (HashMap).

        label = RANK_LABELS.get(self.rank, str(self.rank))
        return label + SUIT_LETTERS[self.suit]

    # ------------------------------------------------------------------
    # Changing face state
    # ------------------------------------------------------------------
    # Two explicit methods instead of one toggling flip(): every caller
    # knows which state it wants, and calling either method twice is
    # harmless (a toggle called twice would silently undo itself).

    def flip_face_up(self):
        self.face_up = True

    def flip_face_down(self):
        self.face_up = False

    def __repr__(self):
        #Readable text for debugging and test failures
        if self.face_up:
            state = "up"
        else:
            state = "down"
        return f"{self.card_id}({state})"


def create_deck():
    #Return a new Python list of 52 face-down Cards in a fixed order.
    deck = []
    for suit in SUITS:
        for rank in range(ACE, KING + 1):
            deck.append(Card(rank, suit))
    return deck


def shuffle_deck(deck, rng=None):
    if rng is None:
        rng = random.Random()

    # range(start, stop, step): from the last index down to 1 (stop is excluded).
    for i in range(len(deck) - 1, 0, -1):
        j = rng.randint(0, i)

        # Swap deck[i] and deck[j] using a temporary variable.
        temp = deck[i]
        deck[i] = deck[j]
        deck[j] = temp
