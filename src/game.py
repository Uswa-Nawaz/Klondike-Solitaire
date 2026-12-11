from card import ACE, KING, create_deck, shuffle_deck
from data_structures import Queue, Stack

TABLEAU_COUNT = 7
FOUNDATION_COUNT = 4

# ---- Scoring (Windows "Standard" scoring) ----------------------------
POINTS_WASTE_TO_TABLEAU = 5
POINTS_TO_FOUNDATION = 10          # from the waste or from a column
POINTS_FLIP = 5                    # a face-down column card is turned over
POINTS_FOUNDATION_TO_TABLEAU = -15
RECYCLE_PENALTY = {1: -100, 3: -20}   # turning the waste over, per draw mode


class KlondikeGame:
    # manages the entire game state: the piles, the cards, and the undo/redo history.

    def __init__(self, rng=None):
        self.draw_count = 1 # how many cards to draw from the stock at once. The game uses 1 or 3

        self.piles = {} # dictionary that stores all the game piles (tableau, foundation, stock, waste)
        self.card_locations = {} # track where every card currently is
        self.undo_stack = Stack() # stores actions the player has performed
        self.redo_stack = Stack() # stores actions that have been undone and can be repeated.

        self.new_game(rng) # creating the game object automatically starts a new game.

    # ==================================================================
    # Setup
    # ==================================================================

    def new_game(self, rng=None):
        #creating all the piles
        self.piles = {} #empty dictionary to store all the piles

        for column in range(TABLEAU_COUNT): # creating the tableau piles
            self.piles[f"tableau_{column}"] = Stack()

        for number in range(FOUNDATION_COUNT): # creating the foundation piles
            self.piles[f"foundation_{number}"] = Stack()

        self.piles["waste"] = Stack()
        self.piles["stock"] = Queue()

        # It clears the previous card-location information 
        self.card_locations = {}
        # and creates fresh undo and redo histories.
        self.undo_stack = Stack()
        self.redo_stack = Stack()
        self.score = 0 # every new deal starts at 0 points

        # ---- Array, create and shuffle the 52-card deck --------
        deck = create_deck() # array because the program needs to access cards by their index while dealing
        shuffle_deck(deck, rng)

        # ---- Deal the tableau ------------

        next_card = 0
        for column in range(TABLEAU_COUNT):
            pile_name = f"tableau_{column}"
            for _ in range(column + 1):
                self._place(deck[next_card], pile_name)
                next_card += 1

            self.piles[pile_name].peek().flip_face_up()

        # ---- The remaining 24 cards go into the stock Queue ---------
        while next_card < len(deck):
            self._place(deck[next_card], "stock")
            next_card += 1

    # ==================================================================
    # Public methods (used by the UI and the tests)
    # ==================================================================

    def move_cards(self, card_id, destination):
        error, source_name, moving_cards = self._check_pick_up(card_id)
        if error:
            return (False, error)

        error = self._check_destination(moving_cards, source_name, destination)
        if error:
            return (False, error)

        # ---- Step 2: CHANGE (all checks passed) ---------------------
        count = len(moving_cards)
        flipped = self._apply_move(source_name, destination, count)
        points = self._add_points(self._points_for_move(source_name, destination, flipped))

        self._record({
            "action": "move",
            "source": source_name,
            "destination": destination,
            "count": count,
            "flipped": flipped,
            "points": points,   # the score change actually applied (for undo/redo)
        })
        return (True, "")

    def draw_from_stock(self):
        stock = self.piles["stock"]
        waste = self.piles["waste"]

        if stock.is_empty():
            if waste.is_empty():
                return False
            self._recycle_waste()
            points = self._add_points(RECYCLE_PENALTY.get(self.draw_count, 0))
            self._record({"action": "recycle", "points": points})
            return True

        drawn = self._draw_cards(self.draw_count)
        self._record({"action": "draw", "count": drawn, "points": 0})
        return True

    def undo(self):

        if self.undo_stack.is_empty():
            return False

        record = self.undo_stack.pop()   # LIFO: the most recent action
        action = record["action"]
        if action == "move":
            self._undo_move(record)
        elif action == "draw":
            self._undo_draw(record["count"])
        else:
            self._undo_recycle()

        # Take back exactly the points this action added (or removed).
        self.score -= record["points"]

        # Keep the record so the action can be redone.
        self.redo_stack.push(record)
        return True

    def redo(self):
        if self.redo_stack.is_empty():
            return False

        record = self.redo_stack.pop()
        action = record["action"]
        if action == "move":
            self._apply_move(record["source"], record["destination"], record["count"])
        elif action == "draw":
            self._draw_cards(record["count"])
        else:
            self._recycle_waste()

        # Redo starts from the same position as the first time, so the
        # same score change applies again.
        self.score += record["points"]

        self.undo_stack.push(record)
        return True

    def can_undo(self):
        return not self.undo_stack.is_empty()

    def can_redo(self):
        return not self.redo_stack.is_empty()

    def move_count(self):

        return len(self.undo_stack)

    def can_pick_up(self, card_id):
        error, _, _ = self._check_pick_up(card_id)
        return error == ""

    def is_won(self):
        for number in range(FOUNDATION_COUNT):
            if len(self.piles[f"foundation_{number}"]) != 13:
                return False
        return True

    def find_foundation_for(self, card_id):
        # Name of a foundation this card may move to right now, or None.
        # Only READS the game, using the same checks as move_cards.
        # A non-Ace fits at most one foundation (the one holding its suit);
        # an Ace goes to the first empty one, because we check them in order.
        error, source_name, moving_cards = self._check_pick_up(card_id)
        if error:
            return None
        for number in range(FOUNDATION_COUNT):
            destination = f"foundation_{number}"
            if self._check_destination(moving_cards, source_name, destination) == "":
                return destination
        return None

    def move_to_foundation(self, card_id):
        # Shortcut (double-click): move the card to a foundation that accepts it.
        # It ends in move_cards, so the undo stack gets a normal "move" record
        # and undo/redo work exactly as for any other move.
        destination = self.find_foundation_for(card_id)
        if destination is None:
            return (False, "That card can't go to a foundation yet")
        return self.move_cards(card_id, destination)

    # ==================================================================
    # Helpers for the player: auto-complete and hints (web Phase 4B)
    # ==================================================================

    def can_auto_complete(self):
        """True when the rest of the game can be played automatically.

        Condition: the stock and the waste are empty, every column card is
        face up, and the game is not won yet.

        Why this always wins: cards only enter a column through legal moves,
        so every column is a run going DOWN by one rank. Take the remaining
        card with the smallest rank: any card above it would be even smaller,
        and there is none, so it is on TOP of its column. Every smaller card
        of its suit is already on the foundations, so it can always go there.
        Repeat until all 52 cards are home.
        """
        if not self.piles["stock"].is_empty() or not self.piles["waste"].is_empty():
            return False
        if self.is_won():
            return False
        for column in range(TABLEAU_COUNT):
            for card in self.piles[f"tableau_{column}"]:   # walk the column
                if not card.face_up:
                    return False
        return True

    def auto_complete_step(self):
        """Move ONE column top card to its foundation (one step of auto-complete).

        Returns (card_id, source, destination), or None (and changes nothing)
        when auto-complete is not allowed. The move goes through move_cards,
        so it is a normal undoable move worth the normal +10 points.
        """
        if not self.can_auto_complete():
            return None
        for column in range(TABLEAU_COUNT):
            source = f"tableau_{column}"
            pile = self.piles[source]
            if pile.is_empty():
                continue
            card_id = pile.peek().card_id
            destination = self.find_foundation_for(card_id)
            if destination is not None:
                self.move_cards(card_id, destination)
                return (card_id, source, destination)
        return None   # not reached when can_auto_complete() is True (see above)

    def get_hints(self):
        """Useful legal moves, best first. Only READS the game.

        Returns a list of (kind, card_id, source, destination):
          1. "foundation": the waste top or a column top can go to a foundation
          2. "uncover":    the first face-up card of a column, lying on a
                           face-down card, can move to another column, so the
                           face-down card would be turned over
          3. "waste":      the waste top can go onto a column
          4. "draw" (card_id None): draw from the stock, or "recycle" when
                           the stock is empty and the waste is not
        Left out on purpose, so hints never go round in circles: moving part
        of a run, moving a run that already starts at the bottom of its
        column (such as a King), and foundation -> column moves.

        Cost: the columns are walked once (n cards), and each candidate card
        is checked against at most 7 columns and 4 foundations with O(1)
        checks: O(n + c*c + c*f) for c = 7 columns and f = 4 foundations.
        """
        hints = []
        waste = self.piles["waste"]

        # 1. Cards that can go to a foundation.
        top_piles = []
        if not waste.is_empty():
            top_piles.append("waste")
        for column in range(TABLEAU_COUNT):
            if not self.piles[f"tableau_{column}"].is_empty():
                top_piles.append(f"tableau_{column}")
        for pile_name in top_piles:
            card_id = self.piles[pile_name].peek().card_id
            destination = self.find_foundation_for(card_id)
            if destination is not None:
                hints.append(("foundation", card_id, pile_name, destination))

        # 2. Moves that turn over a face-down card.
        for column in range(TABLEAU_COUNT):
            source = f"tableau_{column}"
            base = self._first_face_up_on_face_down(source)
            if base is None:
                continue
            error, _, moving_cards = self._check_pick_up(base.card_id)
            if error:
                continue
            for destination in self._tableau_destinations(moving_cards, source):
                hints.append(("uncover", base.card_id, source, destination))

        # 3. The waste card onto a column.
        if not waste.is_empty():
            card = waste.peek()
            for destination in self._tableau_destinations([card], "waste"):
                hints.append(("waste", card.card_id, "waste", destination))

        # 4. Otherwise: draw, or turn the waste over.
        if not self.piles["stock"].is_empty():
            hints.append(("draw", None, "stock", "waste"))
        elif not waste.is_empty():
            hints.append(("recycle", None, "waste", "stock"))
        return hints

    # ==================================================================
    # Checks (these only READ the game; they never change it)
    # ==================================================================

    def _check_pick_up(self, card_id):
        # checks whether the selected card exists in the dictionary.
        if card_id not in self.card_locations:
            return ("Unknown card", None, [])

        # HashMap
        entry = self.card_locations[card_id] # find actual Card object.
        card = entry["card"]
        source_name = entry["pile"] # find name of the pile containing it.
        source = self.piles[source_name]

        if source_name == "stock":
            return ("Cards in the stock cannot be moved", source_name, [])
        if not card.face_up:
            return ("Face-down cards cannot be moved", source_name, [])

        # Waste and foundations: only the top card may move.
        if not self._is_tableau(source_name):
            if source.peek() is not card:
                return ("Only the top card of this pile can be moved", source_name, [])
            return ("", source_name, [card])

        # Tableau: walk the column from bottom to top (O(n) traversal).
        # Once we reach the chosen card, collect it and everything above it.
        moving_cards = []
        found = False
        for pile_card in source:
            if pile_card is card:
                found = True
            if found:
                moving_cards.append(pile_card)

        # Every card in the group must sit legally on the one below it.
        for position in range(1, len(moving_cards)):
            lower = moving_cards[position - 1]
            upper = moving_cards[position]
            if not self._fits_on_tableau_card(upper, lower):
                return (
                    "The cards on top must go down by one and alternate colours",
                    source_name,
                    [],
                )

        return ("", source_name, moving_cards)

    def _check_destination(self, moving_cards, source_name, destination):
        """May these cards be placed on 'destination'? Returns "" or a reason."""
        if destination not in self.piles:
            return "Unknown destination"
        if destination == source_name:
            return "The cards are already in that pile"
        if destination in ("stock", "waste"):
            return "Cards cannot be placed on the stock or the waste"

        first = moving_cards[0]          # the bottom card of the moving group
        target = self.piles[destination]

        if self._is_tableau(destination):
            if target.is_empty():
                if first.rank != KING:
                    return "Only a King can go on an empty column"
                return ""
            top = target.peek()
            if first.colour == top.colour:
                return "Colours must alternate: red on black, black on red"
            if first.rank != top.rank - 1:
                return "The card must be exactly one rank lower"
            return ""

        # Otherwise the destination is a foundation.
        if self._is_foundation(source_name):
            return "Cards cannot move from one foundation to another"
        if len(moving_cards) != 1:
            return "Only one card at a time can go to a foundation"
        if target.is_empty():
            if first.rank != ACE:
                return "A foundation must start with an Ace"
            return ""
        top = target.peek()
        if first.suit != top.suit:
            return "A foundation must keep the same suit"
        if first.rank != top.rank + 1:
            return "The card must be exactly one rank higher"
        return ""

    def _fits_on_tableau_card(self, card, target):
        """Tableau rule: opposite colour and exactly one rank lower."""
        return card.colour != target.colour and card.rank == target.rank - 1

    def _is_tableau(self, pile_name):
        return pile_name.startswith("tableau_")

    def _is_foundation(self, pile_name):
        return pile_name.startswith("foundation_")

    def _first_face_up_on_face_down(self, pile_name):
        """The first face-up card of a column, if it lies on a face-down card.

        Walks the column from bottom to top (O(n)). Returns None when the
        column is empty, or when its first face-up card is at the bottom
        (moving that run would turn nothing over).
        """
        below = None
        for card in self.piles[pile_name]:
            if card.face_up:
                if below is not None and not below.face_up:
                    return card
                return None
            below = card
        return None

    def _tableau_destinations(self, moving_cards, source_name):
        """Columns these cards may legally move to (for hints).

        Every empty column is the same, so only the first one is offered.
        """
        destinations = []
        offered_empty_column = False
        for column in range(TABLEAU_COUNT):
            destination = f"tableau_{column}"
            if self._check_destination(moving_cards, source_name, destination) != "":
                continue
            if self.piles[destination].is_empty():
                if offered_empty_column:
                    continue
                offered_empty_column = True
            destinations.append(destination)
        return destinations

    def _points_for_move(self, source_name, destination, flipped):
        # The score rule for one legal move (Windows Standard scoring).
        points = 0
        if source_name == "waste" and self._is_tableau(destination):
            points += POINTS_WASTE_TO_TABLEAU
        elif self._is_foundation(destination):
            points += POINTS_TO_FOUNDATION
        elif self._is_foundation(source_name) and self._is_tableau(destination):
            points += POINTS_FOUNDATION_TO_TABLEAU
        if flipped:
            points += POINTS_FLIP
        return points

    # ==================================================================
    # Changes (the ONLY methods that put cards into piles)
    # ==================================================================

    def _add_points(self, points):
        """Change the score, but never below 0. Returns the change ACTUALLY made.

        Example: score 3, a move worth -15 -> the score becomes 0, so the
        applied change is -3. That -3 is stored in the undo record, so undo
        adds back exactly 3 (storing -15 would wrongly give 15).
        """
        new_score = max(0, self.score + points)
        applied = new_score - self.score
        self.score = new_score
        return applied

    def _record(self, record):
        """Save a NEW action on the undo stack and forget the redo history.

        Once the player does something new, the old "future" that redo
        could return to no longer exists, so the redo stack is cleared.
        """
        self.undo_stack.push(record)
        self.redo_stack.clear()

    def _apply_move(self, source_name, destination, count):
        """Move 'count' cards and flip the newly exposed card (no rule checks).

        Called by move_cards (after its checks) and by redo.
        Returns True if a face-down card was flipped face up.
        """
        self._transfer(source_name, destination, count)
        return self._flip_exposed_card(source_name)

    def _draw_cards(self, count):
        """Move up to 'count' cards from the stock to the waste, face up.

        Called by draw_from_stock and by redo. Returns how many were drawn
        (fewer than 'count' if the stock runs out).
        """
        stock = self.piles["stock"]
        drawn = 0
        while drawn < count and not stock.is_empty():
            card = stock.dequeue()       # FIFO: the front card of the stock
            card.flip_face_up()
            self._place(card, "waste")   # push onto the waste + record location
            drawn += 1
        return drawn

    def _undo_move(self, record):
        """Reverse a move: re-hide the flipped card FIRST, then move cards back."""
        source = self.piles[record["source"]]

        # Step 1: if the move exposed a face-down card and flipped it, that
        # card is still the top of the source pile. Turn it face down now,
        # BEFORE the returning cards cover it again.
        if record["flipped"]:
            source.peek().flip_face_down()

        # Step 2: move the same number of cards back (pop_many/push_many).
        # No rule checks: we return to a position that already existed.
        self._transfer(record["destination"], record["source"], record["count"])

    def _undo_draw(self, count):
        """Put the last 'count' drawn cards back at the FRONT of the stock.

        The Queue only adds at the back, so we use FIFO operations only:
          1. Pop the drawn cards off the waste onto a temporary Stack.
             If c1, c2, c3 were drawn, c3 was on top of the waste, so after
             this reversal c1 is on top of the temporary Stack.
          2. Pop the temporary Stack (c1, c2, c3), turn each face down and
             enqueue it at the BACK of the stock.
          3. ROTATE: dequeue each of the cards that were already in the
             stock and enqueue it again at the back. After that, c1, c2, c3
             are at the front, in their original order.
        Cost: O(n) for n cards in the stock (at most 24).
        """
        stock = self.piles["stock"]
        waste = self.piles["waste"]
        cards_already_in_stock = len(stock)

        # Step 1: waste -> temporary stack (reverses the order).
        temporary = Stack()
        for _ in range(count):
            temporary.push(waste.pop())

        # Step 2: temporary stack -> back of the stock, face down.
        while not temporary.is_empty():
            card = temporary.pop()
            card.flip_face_down()
            self._place(card, "stock")   # enqueue + record location

        # Step 3: rotate the older cards behind the returned ones.
        for _ in range(cards_already_in_stock):
            self._place(stock.dequeue(), "stock")

    def _undo_recycle(self):
        """Move the stock back to the waste exactly as before the recycle.

        After a recycle the stock holds c1..cN (c1 at the front) and the
        waste is empty. Dequeuing gives c1 first; pushing each onto the
        waste rebuilds c1 at the bottom and cN on top, all face up.
        """
        stock = self.piles["stock"]
        while not stock.is_empty():
            card = stock.dequeue()
            card.flip_face_up()
            self._place(card, "waste")   # push + record location

    def _place(self, card, pile_name):
        """Put ONE card on top of a pile AND record where it is.

        Used for dealing, drawing, recycling and undo. Together with _transfer,
        this is the only code that puts cards into piles, so the
        card_locations dictionary can never be forgotten or get out of date.
        (The leading underscore means "for use inside this class only".)
        """
        pile = self.piles[pile_name]
        if pile_name == "stock":
            pile.enqueue(card)   # the stock is a Queue
        else:
            pile.push(card)      # every other pile is a Stack

        # HashMap update, O(1).
        self.card_locations[card.card_id] = {"card": card, "pile": pile_name}

    def _transfer(self, source_name, destination, count):
        """Move the top 'count' cards of one Stack onto another, keeping order.

        Uses the linked list underneath the Stacks: no card is copied,
        the existing nodes are unlinked from one list and linked to another.
        """
        # pop_many: walk 'count' nodes back from the top (O(count)) and cut
        # them off in O(1). 'group' is a LinkedList holding those nodes.
        group = self.piles[source_name].pop_many(count)

        # HashMap update for every moving card. This must happen BEFORE
        # push_many, because push_many hands the nodes over to the
        # destination and leaves 'group' empty.
        for card in group:
            self.card_locations[card.card_id]["pile"] = destination

        # push_many: link the group onto the destination's top in O(1).
        self.piles[destination].push_many(group)

    def _flip_exposed_card(self, pile_name):
        """After cards leave a tableau column, turn its new top card face up.

        Returns True if a card was flipped, False otherwise. The dictionary
        needs no update: it refers to the same Card object.
        """
        if not self._is_tableau(pile_name):
            return False
        column = self.piles[pile_name]
        if column.is_empty():
            return False
        top = column.peek()
        if top.face_up:
            return False
        top.flip_face_up()
        return True

    def _recycle_waste(self):
        """Move every waste card back into the stock in the ORIGINAL draw order.

        If cards were drawn in the order c1, c2, ... cN, the waste Stack holds
        c1 at the bottom and cN on top. Popping alone would give cN first
        (the wrong order), so we reverse twice:

          1. pop every card from the waste and push it onto a temporary
             Stack. Each pop/push reverses the order, so c1 ends up on top.
          2. pop from the temporary Stack (c1, c2, ... cN) and enqueue each
             card into the stock. c1 is at the front again, as originally.
        """
        waste = self.piles["waste"]
        temporary = Stack()

        # Step 1: waste -> temporary stack (reverses the order).
        while not waste.is_empty():
            temporary.push(waste.pop())

        # Step 2: temporary stack -> stock queue, face down.
        while not temporary.is_empty():
            card = temporary.pop()
            card.flip_face_down()
            self._place(card, "stock")   # enqueue + record location
