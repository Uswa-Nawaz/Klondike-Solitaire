// Klondike Solitaire - the web page's JavaScript.
//
// This file contains NO game rules and keeps NO copy of the game.
// It does three things:
//   1. Load Python (Pyodide) and the engine files into the browser.
//   2. Draw the table from bridge.get_state() (the render function).
//   3. Turn taps, drags and double-taps into bridge calls, then draw the
//      table again.
// The only things it remembers are display-only: which card is selected
// (like selected_card_id in the desktop version's table_view.py), the
// press or drag in progress, which screen is open, and whether a game is
// in progress (so the menu can offer Resume).
// Two things are kept in the browser's localStorage: the player's stats,
// and a SAVE of the current game. The save is not a copy of the table:
// it is the deal's seed plus the list of actions, which bridge.load_game()
// replays through the engine after a reload.

// ---------------------------------------------------------------------
// Settings
// ---------------------------------------------------------------------

// The Python files Pyodide needs, relative to this page (web/index.html).
// The engine is downloaded from src/, so there is only ONE copy of the rules.
const PYTHON_FILES = [
  "../src/data_structures.py",
  "../src/card.py",
  "../src/game.py",
  "bridge.py",
];

// "︎" asks for the plain text symbol, so phones don't draw emoji hearts.
const SUIT_SYMBOLS = {
  hearts: "♥︎",
  diamonds: "♦︎",
  clubs: "♣︎",
  spades: "♠︎",
};

// Pip positions for number cards 2-10, copied from PIP_LAYOUTS in
// src/table_view.py. Each pip is [x, y] as a fraction of the card's width
// and height. tests/test_bridge.py checks that both copies are identical,
// so the block between the two marker lines must stay valid JSON.
// PIP_LAYOUTS-START
const PIP_LAYOUTS = {
  "2": [[0.5, 0.25], [0.5, 0.75]],
  "3": [[0.5, 0.25], [0.5, 0.5], [0.5, 0.75]],
  "4": [[0.32, 0.25], [0.68, 0.25],
        [0.32, 0.75], [0.68, 0.75]],
  "5": [[0.32, 0.25], [0.68, 0.25],
        [0.5, 0.5],
        [0.32, 0.75], [0.68, 0.75]],
  "6": [[0.32, 0.25], [0.68, 0.25],
        [0.32, 0.5], [0.68, 0.5],
        [0.32, 0.75], [0.68, 0.75]],
  "7": [[0.32, 0.25], [0.68, 0.25],
        [0.5, 0.375],
        [0.32, 0.5], [0.68, 0.5],
        [0.32, 0.75], [0.68, 0.75]],
  "8": [[0.32, 0.25], [0.68, 0.25],
        [0.5, 0.375],
        [0.32, 0.5], [0.68, 0.5],
        [0.5, 0.625],
        [0.32, 0.75], [0.68, 0.75]],
  "9": [[0.32, 0.25], [0.68, 0.25],
        [0.32, 0.417], [0.68, 0.417],
        [0.5, 0.5],
        [0.32, 0.583], [0.68, 0.583],
        [0.32, 0.75], [0.68, 0.75]],
  "10": [[0.32, 0.25], [0.68, 0.25],
         [0.5, 0.333],
         [0.32, 0.417], [0.68, 0.417],
         [0.32, 0.583], [0.68, 0.583],
         [0.5, 0.667],
         [0.32, 0.75], [0.68, 0.75]]
};
// PIP_LAYOUTS-END

// How much of a covered card shows in a column (as a part of the card height),
// the same values as the desktop version.
const FACE_DOWN_GAP = 0.11;
const FACE_UP_GAP = 0.23;
const FACE_UP_GAP_COMPACT = 0.32; // compact cards have a bigger corner rank
const WASTE_FAN_GAP = 0.28; // Draw 3 sideways overlap (part of the card width)

// Cards narrower than this (in pixels) are drawn in the simpler "compact" style.
const COMPACT_CARD_WIDTH = 70;

const HELP_MESSAGE = "Drag a card, or click it and then click where it should go. Double-click sends a card to a foundation.";
const MESSAGE_DURATION_MS = 3000;
const HELP_DURATION_MS = 6000;

// A press becomes a drag only after the pointer moves this far (pixels).
// Fingers wobble more than mice, so touch gets a bigger allowance.
const DRAG_THRESHOLD_MOUSE = 6;
const DRAG_THRESHOLD_TOUCH = 10;

// Tapping the selected card again within this time sends it to a foundation.
const DOUBLE_TAP_MS = 350;

// Where the browser remembers things between visits (localStorage keys).
const DRAW_MODE_KEY = "klondike-draw-mode";
const STATS_KEY = "klondike-stats-v1";
const SAVE_KEY = "klondike-save-v1";

// Hint: how long the card and its destination glow.
const HINT_GLOW_MS = 1500;

// Auto-complete: how long one card takes to fly to its foundation.
const AUTO_STEP_MS = 180;

// Win animation (bouncing cards).
const WIN_MAX_MS = 12000;          // it stops by itself after about 12 seconds
const WIN_LAUNCH_GAP_MS = 220;     // a new card leaves a foundation this often
const WIN_BOUNCE = 0.75;           // a bounce keeps 75% of the speed (loses 25%)

// Canvas card colours: the same as --card-cream, --card-edge, --card-red,
// --card-black in style.css.
const CANVAS_COLOURS = { cream: "#fbf5e6", edge: "#d6c49a", red: "#b3261e", black: "#1e1e24" };

// ---------------------------------------------------------------------
// Page elements and the small amount of page state
// ---------------------------------------------------------------------

const table = document.getElementById("table");
const toast = document.getElementById("toast");
const resumeButton = document.getElementById("resume-button");
const newGameButton = document.getElementById("new-game-button");
const loadStatus = document.getElementById("load-status");
const menuButton = document.getElementById("menu-button");
const gameActions = document.getElementById("game-actions");
const undoButton = document.getElementById("undo-button");
const redoButton = document.getElementById("redo-button");
const topBar = document.getElementById("top-bar");
const hintButton = document.getElementById("hint-button");
const autoButton = document.getElementById("auto-button");
const winMoves = document.getElementById("win-moves");
const winTime = document.getElementById("win-time");
const winScore = document.getElementById("win-score");
const winBadges = document.getElementById("win-badges");
const statsBody = document.getElementById("stats-body");
const statsNote = document.getElementById("stats-note");
const movesValue = document.getElementById("moves-value");
const timeValue = document.getElementById("time-value");
const scoreValue = document.getElementById("score-value");
const drawButtonWide = document.getElementById("draw-button-wide");
const drawButtonNarrow = document.getElementById("draw-button-narrow");
const dialog = document.getElementById("dialog");
const dialogMessage = document.getElementById("dialog-message");
const dialogYesButton = document.getElementById("dialog-yes-button");
const gameScreen = document.getElementById("game-screen");

// The same width as "max-width: 900px" in style.css: the drop-down layout.
const narrowScreen = window.matchMedia("(max-width: 900px)");

// True when the player asked their system for less motion: then there is
// no win animation and auto-complete cards don't fly.
const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");

let bridge = null;      // the Python bridge module, once Pyodide has loaded it
let selected = null;    // the selected card: { cardId: "7H", pile: "tableau_2", time: ... }, or null
let press = null;       // the mouse button / finger that is down right now, or null
let drag = null;        // the cards being dragged right now, or null
let gameInProgress = false;           // true from New Game until the game is won
let instructionsReturnTo = "menu";    // where Back on the Instructions screen goes
let statsReturnTo = "menu";           // where Back on the Stats screen goes
let toastTimer = null;
let dialogAction = null;              // what the dialog's yes-button will do

// Hints: the engine's list (fetched on the first Hint press) and which one
// to show next. Both are forgotten after every action (see render).
let hintList = null;
let hintIndex = 0;
let hintTimer = null;

let autoRunning = false;   // true while auto-complete moves the cards
let savedGame = null;      // { seed, draw_count, actions: [...], elapsed_ms }, or null
let stats = loadStats();   // { draw1: {...}, draw3: {...} }, see "Stats" below
let statsCanBeSaved = true;

// The game timer (display only, like the desktop's GamePage timer).
// It counts milliseconds in two parts:
//   timeBefore:   time from earlier running periods (before pauses)
//   runningSince: when the current running period started, or null when paused
let timerStarted = false;   // becomes true with the first action of a deal
let timeBefore = 0;
let runningSince = null;

// =====================================================================
// 1. Loading Python
// =====================================================================

async function startPython() {
  try {
    // loadPyodide comes from the <script> tag in index.html. If that
    // download failed, it does not exist and we jump to "catch".
    const pyodide = await loadPyodide();

    // Copy each .py file into Pyodide's own (in-memory) folder, where
    // Python's "import" can find it.
    for (const path of PYTHON_FILES) {
      const response = await fetch(path, { cache: "no-cache" });
      if (!response.ok) {
        throw new Error(`Could not download ${path} (status ${response.status})`);
      }
      const fileName = path.split("/").pop(); // ../src/game.py -> game.py
      pyodide.FS.writeFile(fileName, await response.text());
    }

    bridge = pyodide.pyimport("bridge"); // a normal Python import

    // A game saved on an earlier visit is replayed, so Resume can continue
    // it. Otherwise use the draw mode chosen last time (Draw 1 if none).
    const resumed = resumeSavedGame();
    if (!resumed) {
      callBridge(() => bridge.set_draw_count(loadDrawMode()));
    }
    // A game left unfinished on an earlier visit (and not resumed) was lost.
    settleUnfinishedGames(resumed ? modeKey(savedGame.draw_count) : null);
    updateMenu();
    newGameButton.disabled = false;
    newGameButton.textContent = "New Game";
    loadStatus.hidden = true;
  } catch (error) {
    console.error(error);
    newGameButton.textContent = "Unavailable";
    loadStatus.textContent = "Couldn't load Python — check your connection";
    loadStatus.classList.add("error");
  }
}

// Every call into Python goes through here. If Python raises an error,
// the player sees a friendly message and the page keeps working.
// Returns the call's result, or null if it failed.
function callBridge(action) {
  if (bridge === null) {
    return null;
  }
  try {
    return action();
  } catch (error) {
    console.error(error);
    showMessage("Something went wrong — please try that again.", true);
    return null;
  }
}

function getState() {
  return callBridge(() => JSON.parse(bridge.get_state()));
}

// =====================================================================
// 2. Drawing the table
// =====================================================================

// Rebuild the whole table from a fresh state. 52 cards are quick to
// redraw, and drawing everything from scratch means the page can never
// show an old position.
function render() {
  const state = getState();
  if (state === null) {
    return;
  }

  // Top row: stock, waste, an empty space, then the four foundations.
  const topRow = makeElement("div", "top-row");
  topRow.append(
    makeStock(state.stock_count),
    makeWaste(state.waste, state.draw_count),
    makeElement("div", "pile-space"),
  );
  state.foundations.forEach((cards, number) => {
    topRow.append(makeFoundation(cards, number));
  });

  // Bottom row: the seven columns.
  const tableauRow = makeElement("div", "tableau-row");
  const columns = [];
  state.tableau.forEach((cards, number) => {
    const column = makeSlot(`tableau_${number}`, "column");
    addCards(column, cards, `tableau_${number}`);
    tableauRow.append(column);
    columns.push({ element: column, cards: cards });
  });

  table.replaceChildren(topRow, tableauRow); // swap the old table for the new one

  // Now that the table is on the page we can measure a card. Small cards
  // switch to the compact style (see "Compact cards" in style.css).
  const compact = topRow.firstElementChild.offsetWidth < COMPACT_CARD_WIDTH;
  table.classList.toggle("compact", compact);

  // Card positions in a column depend on how tall the column is on this
  // screen, so they are set after the table is on the page.
  const faceUpGap = compact ? FACE_UP_GAP_COMPACT : FACE_UP_GAP;
  for (const column of columns) {
    positionColumnCards(column.element, column.cards, faceUpGap);
  }

  undoButton.disabled = !state.can_undo;
  redoButton.disabled = !state.can_redo;
  movesValue.textContent = String(state.moves);
  scoreValue.textContent = String(state.score);
  const otherMode = state.draw_count === 1 ? 3 : 1;
  drawButtonWide.textContent = `Draw ${state.draw_count}`;
  drawButtonNarrow.textContent = `Switch to Draw ${otherMode}`;
  autoButton.hidden = !state.can_auto_complete || autoRunning;

  // The table was drawn again, so any hint glow is gone. The position may
  // have changed too, so the next Hint press asks the engine again.
  hintList = null;
  hintIndex = 0;

  // The timer starts with the first action of a deal (a move or a draw).
  // That is also the moment the game counts as "played" in the stats.
  if (!timerStarted && state.moves > 0 && !state.is_won) {
    timerStarted = true;
    resumeTimer();
    recordGamePlayed(state.draw_count);
  }

  if (state.is_won && gameInProgress) {
    finishWonGame(state);
  }
}

function makeStock(stockCount) {
  const slot = makeSlot("stock", "stock");
  if (stockCount > 0) {
    slot.append(makeCard({ face_up: false }, "stock"));
    slot.append(makeElement("span", "badge", String(stockCount)));
  } else {
    slot.append(makeElement("span", "stock-ring")); // "click to turn the waste over"
  }
  return slot;
}

function makeWaste(wasteCards, drawCount) {
  const slot = makeSlot("waste", "waste");
  // Only the last drawn cards are shown, fanned out to the right.
  const visible = wasteCards.slice(-drawCount);
  visible.forEach((card, index) => {
    const element = makeCard(card, "waste");
    element.style.left = `calc(var(--card-w) * ${index * WASTE_FAN_GAP})`;
    markIfSelected(element, card.id === selectedCardId());
    slot.append(element);
  });
  return slot;
}

function makeFoundation(cards, number) {
  const pileName = `foundation_${number}`;
  const slot = makeSlot(pileName, "foundation");
  if (cards.length === 0) {
    slot.append(makeElement("span", "slot-mark", "A"));
  } else {
    const top = cards[cards.length - 1]; // only the top card is visible
    const element = makeCard(top, pileName);
    markIfSelected(element, top.id === selectedCardId());
    slot.append(element);
  }
  return slot;
}

// Add a column's cards. Once the selected card is reached, it and every
// card on top of it are outlined: that is the run that would move.
function addCards(column, cards, pileName) {
  let highlighting = false;
  for (const card of cards) {
    if (card.face_up && card.id === selectedCardId()) {
      highlighting = true;
    }
    const element = makeCard(card, pileName);
    markIfSelected(element, highlighting);
    column.append(element);
  }
}

// Each card's distance from the top of its column, in card heights.
// Tall columns are squeezed to fit, like card_positions() in table_view.py.
function positionColumnCards(column, cards, faceUpGap) {
  const gaps = [];
  for (const card of cards.slice(0, -1)) {
    gaps.push(card.face_up ? faceUpGap : FACE_DOWN_GAP);
  }
  const total = gaps.reduce((sum, gap) => sum + gap, 0);

  const cardHeight = column.offsetWidth * 1.4;
  const available = (column.clientHeight - cardHeight) / cardHeight;
  let scale = 1;
  if (total > available && available > 0) {
    scale = available / total;
  }

  const cardElements = column.querySelectorAll(".card");
  let y = 0;
  cardElements.forEach((element, index) => {
    element.style.top = `calc(var(--card-h) * ${y})`;
    if (index < gaps.length) {
      y += gaps[index] * scale;
    }
  });
}

// An empty place on the table. data-pile tells the click handler which pile it is.
function makeSlot(pileName, extraClass) {
  const slot = makeElement("div", `pile ${extraClass}`);
  slot.dataset.pile = pileName;
  return slot;
}

// One card, drawn like draw_card_face() in table_view.py. Face-down cards
// come from the bridge without an id, so they can only be a card back.
function makeCard(card, pileName) {
  const element = makeElement("div", "card");
  element.dataset.pile = pileName;
  if (!card.face_up) {
    element.classList.add("back"); // the pattern is drawn by style.css
    return element;
  }

  element.dataset.cardId = card.id;
  element.classList.add(card.colour); // "red" or "black" sets the colour of everything on it
  const symbol = SUIT_SYMBOLS[card.suit];
  element.append(makeCorner(card.label, symbol, "top"));
  element.append(makeCorner(card.label, symbol, "bottom")); // turned upside down by CSS

  if (card.rank > 10) {
    element.append(makeFaceFrame(card.label, symbol));     // J, Q, K
  } else if (card.rank === 1) {
    element.append(makeElement("span", "ace-pip", symbol)); // one large symbol
  } else {
    addPips(element, card.rank, symbol);                     // 2 - 10
  }
  return element;
}

// Rank and suit in a corner, e.g. "10" + "♥".
function makeCorner(label, symbol, position) {
  const corner = makeElement("span", `corner ${position}`);
  corner.append(makeElement("span", "rank", label), makeElement("span", "suit", symbol));
  return corner;
}

// Number cards: one symbol per position in PIP_LAYOUTS.
function addPips(element, rank, symbol) {
  for (const [x, y] of PIP_LAYOUTS[rank]) {
    // left/top are percentages of the card; style.css centres the symbol
    // on that point. Pips in the bottom half (y > 0.5) are upside down.
    const pip = makeElement("span", y > 0.5 ? "pip flipped" : "pip", symbol);
    pip.style.left = `${x * 100}%`;
    pip.style.top = `${y * 100}%`;
    element.append(pip);
  }
  // Compact cards hide the pips and show this one big symbol instead.
  element.append(makeElement("span", "compact-pip", symbol));
}

// J, Q, K: a gold frame with diamonds on its corners, the letter and the suit
// (draw_face_frame() in table_view.py).
function makeFaceFrame(letter, symbol) {
  const frame = makeElement("span", "face-frame");
  for (const position of ["top-left", "top-right", "bottom-left", "bottom-right"]) {
    frame.append(makeElement("span", `frame-diamond ${position}`));
  }
  frame.append(makeElement("span", "face-letter", letter));
  frame.append(makeElement("span", "face-suit", symbol));
  return frame;
}

function markIfSelected(element, isSelected) {
  if (isSelected) {
    element.classList.add("selected");
  }
}

function selectedCardId() {
  return selected === null ? null : selected.cardId;
}

// document.createElement with a class and (optional) text in one line.
function makeElement(tag, className, text) {
  const element = document.createElement(tag);
  element.className = className;
  if (text !== undefined) {
    element.textContent = text;
  }
  return element;
}

// =====================================================================
// 3. Pointer input: one press is either a TAP or a DRAG
// =====================================================================
//
// Pointer Events work the same for a mouse, a finger and a pen.
// Every press goes through these steps (a small "state machine"):
//
//   pointerdown  -> remember the press (nothing changes on screen yet)
//   pointermove  -> moved further than the threshold?  start a DRAG
//                   already dragging?                   cards follow the pointer
//   pointerup    -> no drag happened?  it was a TAP  (click logic below)
//                   dragging?          DROP the cards (overlap logic below)
//   pointercancel / lostpointercapture -> give up: redraw the real state

function handlePointerDown(event) {
  // Only the first finger, and only the left mouse button. Nothing while
  // auto-complete is moving the cards.
  if (press !== null || !event.isPrimary || event.button !== 0 || autoRunning) {
    return;
  }
  press = {
    pointerId: event.pointerId,
    startX: event.clientX,
    startY: event.clientY,
    threshold: event.pointerType === "mouse" ? DRAG_THRESHOLD_MOUSE : DRAG_THRESHOLD_TOUCH,
    target: event.target.closest("[data-pile]"), // card or pile pressed (null = felt)
    moved: false,
  };
  // "Capture" the pointer: we keep getting its events even if it leaves
  // the table or the window, so we always see where it is released.
  table.setPointerCapture(event.pointerId);
}

function handlePointerMove(event) {
  if (press === null || event.pointerId !== press.pointerId) {
    return;
  }
  const dx = event.clientX - press.startX;
  const dy = event.clientY - press.startY;

  if (!press.moved) {
    if (Math.hypot(dx, dy) < press.threshold) {
      return; // a small wobble: this can still be a tap
    }
    press.moved = true; // from now on this press is not a tap
    drag = startDrag(press.target);
  }

  if (drag !== null) {
    // Move the dragged cards by the same distance as the pointer.
    // This only changes where they are DRAWN; the game is not touched.
    for (const element of drag.cards) {
      element.style.transform = `translate(${dx}px, ${dy}px)`;
    }
  }
}

function handlePointerUp(event) {
  if (press === null || event.pointerId !== press.pointerId) {
    return;
  }
  const finished = press;
  const finishedDrag = drag;
  press = null;
  drag = null;

  if (finishedDrag !== null) {
    dropCards(finishedDrag);
  } else if (!finished.moved) {
    handleTap(finished.target);
  }
  // A press that moved but could not drag (felt, face-down card) does nothing.
}

// The browser took the pointer away (phone notification, system gesture,
// window resized ...). Drop nothing; redraw so the cards are back in place.
function cancelPress() {
  const wasDragging = drag !== null;
  press = null;
  drag = null;
  if (wasDragging) {
    table.classList.remove("is-dragging");
    render();
  }
}

// =====================================================================
// 4. Dragging
// =====================================================================

// Start dragging the pressed card and every card on top of it.
// Returns { cardId, pile, lead, cards }, or null if this card can't be dragged.
function startDrag(target) {
  if (target === null || !target.classList.contains("card") || target.dataset.pile === "stock") {
    return null; // felt, an empty slot or the stock: nothing to drag
  }
  const cardId = target.dataset.cardId || null; // null for face-down cards
  if (cardId === null || callBridge(() => bridge.can_pick_up(cardId)) !== true) {
    showMessage("That card can't be picked up", true);
    return null;
  }

  // In a pile, card elements are in order from bottom to top, so the
  // pressed card and every element after it are exactly the run that moves.
  const pileCards = Array.from(target.parentElement.querySelectorAll(".card"));
  const cards = pileCards.slice(pileCards.indexOf(target));

  // A drag replaces any click selection.
  selected = null;
  for (const element of table.querySelectorAll(".card.selected")) {
    element.classList.remove("selected");
  }
  for (const element of cards) {
    element.classList.add("dragging");
  }
  table.classList.add("is-dragging");
  return { cardId: cardId, pile: target.dataset.pile, lead: target, cards: cards };
}

// The cards were released: ask the game to move them to the best pile.
function dropCards(finishedDrag) {
  table.classList.remove("is-dragging");
  const destination = findDropPile(finishedDrag.lead, finishedDrag.pile);
  if (destination !== null) {
    moveCard(finishedDrag.cardId, destination);
  }
  // Always redraw from the game's state. After a refused move (or no
  // destination) the cards simply appear back where they were.
  render();
}

// Which pile is the dragged card over? The pile whose rectangle overlaps
// the dragged LEAD card's rectangle the most. This is only a guess about
// what the player meant; the engine still decides whether the move is legal.
// Returns a pile name, or null (no overlap, or back over its own pile).
function findDropPile(leadCard, sourcePile) {
  const cardBox = leadCard.getBoundingClientRect(); // where it is drawn now, after the drag
  let bestPile = null;
  let bestArea = 0;
  for (const pile of table.querySelectorAll(".pile")) {
    const area = overlapArea(cardBox, pile.getBoundingClientRect());
    if (area > bestArea) {
      bestArea = area;
      bestPile = pile.dataset.pile;
    }
  }
  if (bestPile === sourcePile) {
    return null; // dropped back where it came from: cancel quietly
  }
  return bestPile;
}

// Area (in square pixels) shared by two rectangles, or 0 if they don't touch.
// The shared part is itself a rectangle: from the larger of the two left
// edges to the smaller of the two right edges, and the same for top/bottom.
function overlapArea(a, b) {
  const width = Math.min(a.right, b.right) - Math.max(a.left, b.left);
  const height = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
  if (width <= 0 || height <= 0) {
    return 0;
  }
  return width * height;
}

// =====================================================================
// 5. Taps (the same logic as handle_click() in table_view.py)
// =====================================================================

// 'target' is the card or pile that was tapped (closest element with
// data-pile), or null for bare felt.
function handleTap(target) {
  if (target === null) {
    selected = null; // bare felt: deselect
  } else {
    const pile = target.dataset.pile;
    const isCard = target.classList.contains("card");
    const cardId = target.dataset.cardId || null; // null for slots and face-down cards

    if (pile === "stock") {
      selected = null;
      if (callBridge(() => bridge.draw()) === true) { // draws, or turns the waste over
        recordAction({ type: "draw" });
      }
    } else if (selected === null) {
      trySelect(isCard, cardId, pile);
    } else {
      tryMove(isCard, cardId, pile);
    }
  }
  render();
}

// Nothing selected yet: the game decides whether this card may be picked up.
function trySelect(isCard, cardId, pile) {
  if (!isCard) {
    return; // an empty slot: nothing to pick up
  }
  if (cardId !== null && callBridge(() => bridge.can_pick_up(cardId)) === true) {
    selected = { cardId: cardId, pile: pile, time: performance.now() };
  } else {
    showMessage("That card can't be picked up", true);
  }
}

// A card is selected: ask the game to move it to the clicked pile.
function tryMove(isCard, cardId, pile) {
  if (isCard && cardId !== null && cardId === selected.cardId) {
    // The selected card was tapped again.
    //   quickly (a double-click / double-tap): send it to a foundation
    //   slowly: just deselect, as before
    const isDouble = performance.now() - selected.time <= DOUBLE_TAP_MS;
    selected = null;
    if (isDouble) {
      sendToFoundation(cardId);
    }
    return;
  }
  if (pile === selected.pile) {
    // Another card in the same pile: select that one instead.
    selected = null;
    trySelect(isCard, cardId, pile);
    return;
  }

  const cardToMove = selected.cardId;
  selected = null;
  moveCard(cardToMove, pile);
}

// Ask the engine to move a card (dragged or clicked). A refused move shows
// the engine's reason; a successful one is added to the save.
function moveCard(cardId, destination) {
  const result = callBridge(() => JSON.parse(bridge.try_move(cardId, destination)));
  if (result === null) {
    return;
  }
  if (result.ok) {
    recordAction({ type: "move", card: cardId, to: destination });
  } else {
    showMessage(result.message, true);
  }
}

// Double-click / double-tap: the ENGINE chooses the foundation and checks the rules.
function sendToFoundation(cardId) {
  const result = callBridge(() => JSON.parse(bridge.move_to_foundation(cardId)));
  if (result === null) {
    return;
  }
  if (result.ok) {
    recordAction({ type: "foundation", card: cardId });
  } else {
    showMessage(result.message, true);
  }
}

// =====================================================================
// 6. Screens, the menu and the toast
// =====================================================================

function showScreen(name) {
  closeDropdown();
  for (const screen of document.querySelectorAll(".screen")) {
    screen.hidden = screen.id !== `${name}-screen`;
  }
  if (name === "game") {
    render();
    resumeTimer(); // only runs again if this deal's timer had started
  } else {
    pauseTimer(); // menu, instructions, win: the clock waits
  }
  if (name === "menu") {
    updateMenu();
  }
}

// Resume appears only while a game is in progress. New Game is the gold
// main button when there is nothing to resume, and a green one otherwise.
function updateMenu() {
  resumeButton.hidden = !gameInProgress;
  newGameButton.classList.toggle("primary", !gameInProgress);
}

function resumeGame() {
  selected = null;
  showScreen("game");
}

// ---- The shared confirmation dialog ----------------------------------

// Run 'action' straight away, or ask first if it would throw away a game
// in progress (one with at least one move that is not won yet).
function confirmIfPlaying(message, yesLabel, action) {
  closeDropdown();
  const state = getState();
  if (gameInProgress && state !== null && state.moves > 0 && !state.is_won) {
    askConfirm(message, yesLabel, action);
  } else {
    action();
  }
}

// Always ask first (used directly by Reset Stats).
function askConfirm(message, yesLabel, action) {
  dialogMessage.textContent = message;
  dialogYesButton.textContent = yesLabel;
  dialogAction = action;
  dialog.hidden = false;
  dialogYesButton.focus();
}

function closeDialog() {
  dialog.hidden = true;
  dialogAction = null;
}

function confirmDialog() {
  const action = dialogAction;
  closeDialog();
  if (action !== null) {
    action();
  }
}

// ---- New Game, Restart Deal and the draw mode -----------------------

// Everything that starts a deal from the beginning ends here (after the
// bridge has dealt the cards).
function beginDeal(message) {
  // The game that was on the table is gone; if it had been played and not
  // won, it counts as a loss now.
  settleUnfinishedGames(null);
  selected = null;
  gameInProgress = true;
  resetTimer();
  startSave();
  showScreen("game");
  showMessage(message, false, HELP_DURATION_MS);
}

function startNewGame() {
  callBridge(() => bridge.new_game());
  beginDeal(HELP_MESSAGE);
}

// New Game from the menu or the top bar.
function askForNewGame() {
  confirmIfPlaying("Start a new game? Your current game will be lost.", "New Game", startNewGame);
}

// The bridge remembers the seed of the current deal, so this deals the
// very same cards again.
function restartDeal() {
  callBridge(() => bridge.restart_deal());
  beginDeal("Same cards again, from the beginning.");
}

function switchDrawMode(count) {
  if (callBridge(() => bridge.set_draw_count(count)) === true) {
    saveDrawMode(count);
    beginDeal(`Draw ${count}: a new deal.`);
  }
}

function askForDrawSwitch() {
  const state = getState();
  if (state === null) {
    return;
  }
  const other = state.draw_count === 1 ? 3 : 1;
  confirmIfPlaying(`Switch to Draw ${other}? This starts a new deal.`,
                   `Draw ${other}`, () => switchDrawMode(other));
}

// localStorage can be blocked (for example in some private windows), so
// every use is wrapped in try/catch: then the mode just isn't remembered.
function loadDrawMode() {
  try {
    return Number(localStorage.getItem(DRAW_MODE_KEY)) === 3 ? 3 : 1;
  } catch (error) {
    return 1;
  }
}

function saveDrawMode(count) {
  try {
    localStorage.setItem(DRAW_MODE_KEY, String(count));
  } catch (error) {
    // Not saved; the game still works.
  }
}

// ---- The timer (display only) ----------------------------------------

// Start or continue counting, but only if this deal's timer has started,
// the game screen is showing and the browser tab is visible.
function resumeTimer() {
  const canRun = timerStarted && !gameScreen.hidden && document.visibilityState === "visible";
  if (canRun && runningSince === null) {
    runningSince = performance.now();
  }
  updateClock();
}

function pauseTimer() {
  if (runningSince !== null) {
    timeBefore += performance.now() - runningSince;
    runningSince = null;
  }
  updateClock();
  writeSave(); // the save keeps the time, too
}

// A new deal: back to 00:00, waiting for the first action.
function resetTimer() {
  timerStarted = false;
  timeBefore = 0;
  runningSince = null;
  updateClock();
}

function elapsedMs() {
  let total = timeBefore;
  if (runningSince !== null) {
    total += performance.now() - runningSince;
  }
  return total;
}

function elapsedSeconds() {
  return Math.floor(elapsedMs() / 1000);
}

// 75 seconds -> "01:15"; an hour or more -> "1:02:03".
function formatTime(seconds) {
  const hours = Math.floor(seconds / 3600);
  const minutes = String(Math.floor((seconds % 3600) / 60)).padStart(2, "0");
  const secs = String(seconds % 60).padStart(2, "0");
  return hours > 0 ? `${hours}:${minutes}:${secs}` : `${minutes}:${secs}`;
}

function updateClock() {
  timeValue.textContent = formatTime(elapsedSeconds());
}

function openInstructions(returnTo) {
  instructionsReturnTo = returnTo;
  showScreen("instructions");
}

// Show a short message that floats above the table, then fades away.
// Errors are shown in warm red.
function showMessage(text, isError, duration = MESSAGE_DURATION_MS) {
  toast.textContent = text;
  toast.classList.toggle("error", isError);
  toast.classList.add("visible");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove("visible"), duration);
}

// kind is "undo" or "redo"; both are added to the save when they worked.
function undoOrRedo(kind) {
  selected = null;
  const done = callBridge(() => (kind === "undo" ? bridge.undo() : bridge.redo()));
  if (done === true) {
    recordAction({ type: kind });
  }
  render();
}

// ---- The top bar's menu button and the phone drop-down ----------------

// Wide screens: the menu button opens the start menu.
// Phones: it opens a drop-down list with the game actions.
function handleMenuButton() {
  if (narrowScreen.matches) {
    const open = !gameActions.classList.contains("open");
    gameActions.classList.toggle("open", open);
    menuButton.setAttribute("aria-expanded", String(open));
  } else {
    showScreen("menu");
  }
}

function closeDropdown() {
  gameActions.classList.remove("open");
  menuButton.setAttribute("aria-expanded", "false");
}

// A press outside the open drop-down only closes it. It is caught before
// it reaches the table, so it can't accidentally move a card as well.
function closeDropdownOnOutsidePress(event) {
  if (!gameActions.classList.contains("open")) {
    return;
  }
  if (gameActions.contains(event.target) || menuButton.contains(event.target)) {
    return;
  }
  closeDropdown();
  event.stopPropagation();
}

// Six gold diamonds on every panel (corners and the middle of top and bottom).
function addPanelDiamonds() {
  const positions = ["top-left", "top-middle", "top-right",
                     "bottom-left", "bottom-middle", "bottom-right"];
  for (const panel of document.querySelectorAll(".panel")) {
    for (const position of positions) {
      panel.append(makeElement("span", `panel-diamond ${position}`));
    }
  }
}

// =====================================================================
// 7. Hints (the ENGINE finds them; the page only makes them glow)
// =====================================================================

const HINT_TEXTS = {
  foundation: "this card can go to a foundation.",
  uncover: "move this card to turn over the card under it.",
  waste: "play the waste card onto a column.",
  draw: "draw a card from the stock.",
  recycle: "turn the waste back over.",
};

// Each press shows the next hint in the engine's list, then starts again
// at the first one. render() forgets the list after every action.
function showHint() {
  closeDropdown();
  if (hintList === null) {
    hintList = callBridge(() => JSON.parse(bridge.get_hints()));
    hintIndex = 0;
    if (hintList === null) {
      return;
    }
  }
  if (hintList.length === 0) {
    showMessage("No moves available — try Restart Deal or New Game", false);
    return;
  }
  const position = hintIndex % hintList.length;
  const hint = hintList[position];
  hintIndex += 1;

  clearHintGlow();
  void table.offsetWidth; // let the browser notice the removal, so the pulse starts again

  const glowing = [];
  if (hint.card === null) {
    glowing.push(pileGlowTarget("stock")); // draw or recycle: the stock glows
  } else {
    const card = table.querySelector(`.card[data-card-id="${hint.card}"]`);
    if (card !== null) {
      // The card and every card on top of it: the run that would move.
      const pileCards = Array.from(card.parentElement.querySelectorAll(".card"));
      glowing.push(...pileCards.slice(pileCards.indexOf(card)));
    }
    glowing.push(pileGlowTarget(hint.to));
  }
  for (const element of glowing) {
    if (element !== null) {
      element.classList.add("hint-glow");
    }
  }
  hintTimer = setTimeout(clearHintGlow, HINT_GLOW_MS);

  const counter = hintList.length > 1 ? ` (${position + 1} of ${hintList.length})` : "";
  showMessage(`Hint: ${HINT_TEXTS[hint.kind]}${counter}`, false);
}

// What glows for a pile: its top card, or the empty pile itself.
function pileGlowTarget(pileName) {
  const pile = table.querySelector(`.pile[data-pile="${pileName}"]`);
  if (pile === null) {
    return null;
  }
  const cards = pile.querySelectorAll(".card");
  return cards.length > 0 ? cards[cards.length - 1] : pile;
}

function clearHintGlow() {
  clearTimeout(hintTimer);
  for (const element of table.querySelectorAll(".hint-glow")) {
    element.classList.remove("hint-glow");
  }
}

// =====================================================================
// 8. Auto-complete
// =====================================================================

// One card at a time: the ENGINE moves it to a foundation, the page shows
// it flying there, then the table is drawn again. Meanwhile the table and
// the top bar ignore all input ("inert" makes them unclickable).
async function runAutoComplete() {
  if (autoRunning) {
    return;
  }
  autoRunning = true;
  selected = null;
  clearHintGlow();
  autoButton.hidden = true;
  topBar.inert = true;
  table.inert = true;
  try {
    while (gameInProgress) {
      const step = callBridge(() => JSON.parse(bridge.auto_complete_step()));
      if (step === null || !step.ok) {
        break;
      }
      recordAction({ type: "move", card: step.card, to: step.to });
      await flyCard(step.card, step.to);
      render(); // after the last card, render() sees the win
    }
  } finally {
    autoRunning = false;
    topBar.inert = false;
    table.inert = false;
  }
  if (gameInProgress) {
    render(); // stopped before the end: show the real table again
  }
}

// Slide a card's element from where it is drawn to the foundation.
// Returns a Promise that is fulfilled when the slide is over.
function flyCard(cardId, destination) {
  const card = table.querySelector(`.card[data-card-id="${cardId}"]`);
  const target = table.querySelector(`.pile[data-pile="${destination}"]`);
  if (card === null || target === null || reducedMotion.matches) {
    return wait(reducedMotion.matches ? 60 : 0);
  }
  const from = card.getBoundingClientRect();
  const to = target.getBoundingClientRect();
  card.classList.add("flying");
  const flight = card.animate(
    [
      { transform: "translate(0, 0)" },
      { transform: `translate(${to.left - from.left}px, ${to.top - from.top}px)` },
    ],
    { duration: AUTO_STEP_MS, easing: "ease-in-out", fill: "forwards" },
  );
  return flight.finished.catch(() => {}); // a cancelled slide is fine too
}

function wait(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// =====================================================================
// 9. Winning: the bouncing cards, then the win panel
// =====================================================================

function finishWonGame(state) {
  gameInProgress = false;
  selected = null;
  pauseTimer(); // the clock stops on a win
  const seconds = elapsedSeconds();
  const best = recordWin(state.draw_count, seconds, state.score);
  clearSave(); // a won game is not resumed

  winMoves.textContent = String(state.moves);
  winTime.textContent = formatTime(seconds);
  winScore.textContent = String(state.score);
  winBadges.replaceChildren();
  if (best.time) {
    winBadges.append(makeElement("span", "badge-new-best", "★ New best time!"));
  }
  if (best.score) {
    winBadges.append(makeElement("span", "badge-new-best", "★ New best score!"));
  }
  playWinAnimation(state, () => showScreen("win"));
}

// The classic bouncing-card cascade, drawn on a <canvas> over the page.
// The canvas is never cleared, so every card leaves a trail behind it.
// A click, a tap or any key skips it; it also stops after WIN_MAX_MS.
// 'done' is called once at the end.
function playWinAnimation(state, done) {
  if (reducedMotion.matches) {
    done(); // no animation for people who asked for less motion
    return;
  }
  const width = window.innerWidth;
  const height = window.innerHeight;
  const ratio = window.devicePixelRatio || 1;
  const canvas = makeElement("canvas", "win-canvas");
  canvas.width = Math.round(width * ratio);   // real pixels, so it is sharp on
  canvas.height = Math.round(height * ratio); // high-resolution screens
  document.body.append(canvas);
  const context = canvas.getContext("2d");
  context.scale(ratio, ratio); // from now on we draw in normal page pixels

  // Where the four foundations are on screen; the cards start there.
  const slots = [];
  for (let number = 0; number < 4; number++) {
    slots.push(table.querySelector(`.pile[data-pile="foundation_${number}"]`).getBoundingClientRect());
  }
  const cardW = slots[0].width;
  const cardH = slots[0].height;

  // Launch order: the four Kings, then the four Queens, ... down to the Aces.
  // Each foundation holds Ace (index 0) to King (index 12).
  const queue = [];
  for (let rank = 13; rank >= 1; rank--) {
    for (let number = 0; number < 4; number++) {
      const cards = state.foundations[number];
      queue.push({ card: cards[rank - 1], below: rank > 1 ? cards[rank - 2] : null, slot: slots[number] });
    }
  }

  const gravity = height * 2.5; // pixels per second, per second
  let flying = [];
  let launched = 0;
  let start = null;
  let last = null;
  let frameId = 0;
  let finished = false;

  function launch(item) {
    // The next card down now shows on the foundation (or an empty place).
    if (item.below !== null) {
      drawCanvasCard(context, item.below, item.slot.left, item.slot.top, cardW, cardH);
    } else {
      drawEmptyPlace(context, item.slot.left, item.slot.top, cardW, cardH);
    }
    const direction = Math.random() < 0.5 ? -1 : 1;
    flying.push({
      card: item.card,
      x: item.slot.left,
      y: item.slot.top,
      vx: direction * width * (0.12 + Math.random() * 0.18), // sideways speed (pixels per second)
      vy: -height * Math.random() * 0.6,                      // a small push upwards
    });
  }

  function frame(now) {
    if (finished) {
      return;
    }
    if (start === null) {
      start = now;
      last = now;
    }
    const seconds = Math.min((now - last) / 1000, 0.05); // time since the last frame
    last = now;
    const time = now - start;
    if (time > WIN_MAX_MS) {
      finish();
      return;
    }
    while (launched < queue.length && time >= launched * WIN_LAUNCH_GAP_MS) {
      launch(queue[launched]);
      launched += 1;
    }
    for (const card of flying) {
      // Simple physics: gravity changes the speed, the speed changes the place.
      card.vy += gravity * seconds;
      card.x += card.vx * seconds;
      card.y += card.vy * seconds;
      if (card.y + cardH > height) {
        // Hit the bottom: bounce back up, a little slower each time.
        card.y = height - cardH;
        card.vy = -card.vy * WIN_BOUNCE;
      }
      drawCanvasCard(context, card.card, card.x, card.y, cardW, cardH);
    }
    // A card that has left the screen at the side is finished.
    flying = flying.filter((card) => card.x + cardW > 0 && card.x < width);
    if (launched === queue.length && flying.length === 0) {
      finish();
      return;
    }
    frameId = requestAnimationFrame(frame);
  }

  function skipByKey(event) {
    event.preventDefault();  // the key must not also press a button
    event.stopPropagation();
    finish();
  }

  function finish() {
    if (finished) {
      return;
    }
    finished = true;
    cancelAnimationFrame(frameId);
    canvas.removeEventListener("click", finish);
    window.removeEventListener("keydown", skipByKey, true);
    canvas.remove();
    done();
  }

  canvas.addEventListener("click", finish);              // a click or a tap
  window.addEventListener("keydown", skipByKey, true);   // any key
  frameId = requestAnimationFrame(frame);
}

// A simple card face for the canvas: cream card, rank and suit in the
// corner, one big suit symbol in the middle.
function drawCanvasCard(context, card, x, y, w, h) {
  roundedRectangle(context, x, y, w, h, w * 0.08);
  context.fillStyle = CANVAS_COLOURS.cream;
  context.fill();
  context.lineWidth = 1;
  context.strokeStyle = CANVAS_COLOURS.edge;
  context.stroke();

  const symbol = SUIT_SYMBOLS[card.suit];
  context.fillStyle = card.colour === "red" ? CANVAS_COLOURS.red : CANVAS_COLOURS.black;
  context.textAlign = "left";
  context.textBaseline = "top";
  context.font = `600 ${Math.max(9, w * 0.17)}px "Segoe UI", system-ui, sans-serif`;
  context.fillText(card.label + symbol, x + w * 0.07, y + h * 0.03);
  context.textAlign = "center";
  context.textBaseline = "middle";
  context.font = `${w * 0.5}px "Segoe UI", system-ui, sans-serif`;
  context.fillText(symbol, x + w / 2, y + h * 0.56);
}

// An empty foundation place (after its Ace has left).
function drawEmptyPlace(context, x, y, w, h) {
  roundedRectangle(context, x, y, w, h, w * 0.08);
  context.fillStyle = "#14512f";
  context.fill();
  context.strokeStyle = "rgba(255, 255, 255, 0.27)";
  context.stroke();
}

// The outline of a rectangle with rounded corners of radius r.
function roundedRectangle(context, x, y, w, h, r) {
  context.beginPath();
  context.moveTo(x + r, y);
  context.arcTo(x + w, y, x + w, y + h, r);
  context.arcTo(x + w, y + h, x, y + h, r);
  context.arcTo(x, y + h, x, y, r);
  context.arcTo(x, y, x + w, y, r);
  context.closePath();
}

// =====================================================================
// 10. Stats (kept in localStorage, one set for each draw mode)
// =====================================================================
//
// Rules:
//   - A game counts as PLAYED at its first action (when the timer starts);
//     from then on it is "unfinished" until it is won.
//   - A WIN adds to won and to the current streak, and can set a new best
//     time, best score and best streak.
//   - An unfinished game that is thrown away (New Game, Restart Deal, a
//     draw-mode switch, or a reload without resuming it) is a LOSS:
//     the current streak goes back to 0. A resumed game is not a loss.

function emptyModeStats() {
  return { played: 0, won: 0, bestTime: null, bestScore: null,
           currentStreak: 0, bestStreak: 0, unfinished: false };
}

function modeKey(drawCount) {
  return drawCount === 3 ? "draw3" : "draw1";
}

function loadStats() {
  const loaded = { draw1: emptyModeStats(), draw3: emptyModeStats() };
  try {
    const saved = JSON.parse(localStorage.getItem(STATS_KEY));
    for (const key of ["draw1", "draw3"]) {
      if (saved !== null && typeof saved[key] === "object") {
        Object.assign(loaded[key], saved[key]);
      }
    }
  } catch (error) {
    // Blocked storage or damaged data: start from zero.
  }
  return loaded;
}

function saveStats() {
  try {
    localStorage.setItem(STATS_KEY, JSON.stringify(stats));
    statsCanBeSaved = true;
  } catch (error) {
    statsCanBeSaved = false; // the stats still work until the page is closed
  }
}

function recordGamePlayed(drawCount) {
  const mode = stats[modeKey(drawCount)];
  mode.played += 1;
  mode.unfinished = true;
  saveStats();
}

// Every unfinished game is now a loss, except in the mode 'keepKey'
// (a resumed game that is still being played), or null for none.
function settleUnfinishedGames(keepKey) {
  let changed = false;
  for (const key of ["draw1", "draw3"]) {
    if (key !== keepKey && stats[key].unfinished) {
      stats[key].unfinished = false;
      stats[key].currentStreak = 0;
      changed = true;
    }
  }
  if (changed) {
    saveStats();
  }
}

// Returns which records were beaten: { time: true/false, score: true/false }.
function recordWin(drawCount, seconds, score) {
  const mode = stats[modeKey(drawCount)];
  if (!mode.unfinished) {
    mode.played += 1; // not counted yet (for example, stats were reset mid-game)
  }
  mode.unfinished = false;
  mode.won += 1;
  mode.currentStreak += 1;
  mode.bestStreak = Math.max(mode.bestStreak, mode.currentStreak);
  const best = {
    time: mode.bestTime === null || seconds < mode.bestTime,
    score: mode.bestScore === null || score > mode.bestScore,
  };
  if (best.time) {
    mode.bestTime = seconds;
  }
  if (best.score) {
    mode.bestScore = score;
  }
  saveStats();
  return best;
}

function showStats(returnTo) {
  statsReturnTo = returnTo;
  saveStats(); // also finds out whether this browser can save them
  renderStats();
  showScreen("stats");
}

// One table row per statistic, with the Draw 1 and Draw 3 values.
function renderStats() {
  const dash = "–";
  const rows = [
    ["Games played", (mode) => String(mode.played)],
    ["Games won", (mode) => String(mode.won)],
    ["Win rate", (mode) => (mode.played > 0 ? `${Math.round((mode.won / mode.played) * 100)}%` : dash)],
    ["Best time", (mode) => (mode.bestTime === null ? dash : formatTime(mode.bestTime))],
    ["Best score", (mode) => (mode.bestScore === null ? dash : String(mode.bestScore))],
    ["Current streak", (mode) => String(mode.currentStreak)],
    ["Best streak", (mode) => String(mode.bestStreak)],
  ];
  statsBody.replaceChildren();
  for (const [label, valueOf] of rows) {
    const row = document.createElement("tr");
    row.append(makeElement("td", "", label),
               makeElement("td", "", valueOf(stats.draw1)),
               makeElement("td", "", valueOf(stats.draw3)));
    statsBody.append(row);
  }
  statsNote.hidden = statsCanBeSaved;
}

function askToResetStats() {
  askConfirm("Reset all statistics for Draw 1 and Draw 3? This can't be undone.", "Reset", () => {
    stats = { draw1: emptyModeStats(), draw3: emptyModeStats() };
    saveStats();
    renderStats();
  });
}

// =====================================================================
// 11. Saving and resuming the game (localStorage)
// =====================================================================
//
// The save is { seed, draw_count, actions, elapsed_ms }. Every action that
// WORKED is added to 'actions', e.g. { type: "move", card: "7H", to: "tableau_2" }.
// After a reload, bridge.load_game() deals the same seed and replays the
// actions through the engine, so the rules are checked again and the score
// and undo/redo history come back exactly.

// A new deal: its seed and draw mode, no actions yet.
function startSave() {
  const state = getState();
  const seed = callBridge(() => JSON.parse(bridge.get_seed()));
  if (state === null || seed === null) {
    savedGame = null;
    return;
  }
  savedGame = { seed: seed, draw_count: state.draw_count, actions: [], elapsed_ms: 0 };
  writeSave();
}

function recordAction(action) {
  if (savedGame === null) {
    return;
  }
  savedGame.actions.push(action);
  writeSave();
}

function writeSave() {
  if (savedGame === null) {
    return;
  }
  savedGame.elapsed_ms = Math.round(elapsedMs());
  try {
    localStorage.setItem(SAVE_KEY, JSON.stringify(savedGame));
  } catch (error) {
    // Not saved; the game itself still works.
  }
}

function clearSave() {
  savedGame = null;
  try {
    localStorage.removeItem(SAVE_KEY);
  } catch (error) {
    // Nothing to do.
  }
}

// At start-up: replay a saved game. Returns true if that worked. A save
// that is damaged, or that the engine refuses (for example after an update
// changed the rules), is quietly thrown away.
function resumeSavedGame() {
  let save = null;
  try {
    save = JSON.parse(localStorage.getItem(SAVE_KEY));
  } catch (error) {
    save = null;
  }
  if (save === null || typeof save !== "object" || !Array.isArray(save.actions)) {
    clearSave();
    return false;
  }
  const loaded = callBridge(() => bridge.load_game(save.seed, save.draw_count, JSON.stringify(save.actions)));
  const state = loaded === true ? getState() : null;
  if (state === null || state.is_won) {
    clearSave();
    return false;
  }

  savedGame = {
    seed: save.seed,
    draw_count: state.draw_count,
    actions: save.actions,
    elapsed_ms: Math.max(0, Number(save.elapsed_ms) || 0),
  };
  gameInProgress = true;
  // The timer goes on from the saved time (it had started if there were actions).
  timerStarted = savedGame.actions.length > 0;
  timeBefore = savedGame.elapsed_ms;
  runningSince = null;
  updateClock();
  saveDrawMode(state.draw_count);
  return true;
}

// =====================================================================
// Start-up: connect the listeners
// =====================================================================

// One set of listeners for the whole table ("event delegation").
table.addEventListener("pointerdown", handlePointerDown);
table.addEventListener("pointermove", handlePointerMove);
table.addEventListener("pointerup", handlePointerUp);
table.addEventListener("pointercancel", cancelPress);
table.addEventListener("lostpointercapture", cancelPress); // after pointerup, press is already null

// Menu screen
resumeButton.addEventListener("click", resumeGame);
newGameButton.addEventListener("click", askForNewGame);
document.getElementById("instructions-button").addEventListener("click", () => openInstructions("menu"));
document.getElementById("back-button").addEventListener("click", () => showScreen(instructionsReturnTo));
document.getElementById("stats-button").addEventListener("click", () => showStats("menu"));

// Stats screen
document.getElementById("stats-back-button").addEventListener("click", () => showScreen(statsReturnTo));
document.getElementById("reset-stats-button").addEventListener("click", askToResetStats);

// Game screen top bar and drop-down
menuButton.addEventListener("click", handleMenuButton);
document.getElementById("bar-new-game-button").addEventListener("click", askForNewGame);
document.getElementById("restart-button").addEventListener("click", () =>
  confirmIfPlaying("Restart this deal from the beginning? Your moves will be lost.",
                   "Restart", restartDeal));
document.getElementById("draw-button").addEventListener("click", askForDrawSwitch);
document.getElementById("dropdown-stats-button").addEventListener("click", () => showStats("game"));
document.getElementById("dropdown-instructions-button").addEventListener("click", () => openInstructions("game"));
document.getElementById("dropdown-menu-button").addEventListener("click", () => showScreen("menu"));
undoButton.addEventListener("click", () => undoOrRedo("undo"));
redoButton.addEventListener("click", () => undoOrRedo("redo"));
hintButton.addEventListener("click", showHint);
autoButton.addEventListener("click", runAutoComplete);
window.addEventListener("pointerdown", closeDropdownOnOutsidePress, true); // true: before the table sees it
window.addEventListener("keydown", (event) => {
  if (event.key === "Escape") {
    closeDropdown();
    closeDialog();
  }
});

// Shared dialog: the yes-button runs the action; Cancel or a click on the
// dark background just closes it.
dialogYesButton.addEventListener("click", confirmDialog);
document.getElementById("dialog-no-button").addEventListener("click", closeDialog);
dialog.addEventListener("click", (event) => {
  if (event.target === dialog) {
    closeDialog();
  }
});

// The timer pauses while the browser tab is hidden, and the clock on
// screen is refreshed twice a second.
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible") {
    resumeTimer();
  } else {
    pauseTimer();
  }
});
setInterval(updateClock, 500);

// Closing or reloading the page: keep the time in the save.
window.addEventListener("pagehide", writeSave);

// Win screen
document.getElementById("play-again-button").addEventListener("click", startNewGame);
document.getElementById("win-menu-button").addEventListener("click", () => showScreen("menu"));

// When the window changes size (or a phone is rotated), lay the table out again.
// A drag in progress is cancelled first: render() replaces the dragged elements.
window.addEventListener("resize", () => {
  cancelPress();
  if (!narrowScreen.matches) {
    closeDropdown();
  }
  if (!document.getElementById("game-screen").hidden) {
    render();
  }
});

addPanelDiamonds();
startPython();
