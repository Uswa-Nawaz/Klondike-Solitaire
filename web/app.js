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

const HINT = "Drag a card, or click it and then click where it should go. Double-click sends a card to a foundation.";
const MESSAGE_DURATION_MS = 3000;
const HINT_DURATION_MS = 6000;

// A press becomes a drag only after the pointer moves this far (pixels).
// Fingers wobble more than mice, so touch gets a bigger allowance.
const DRAG_THRESHOLD_MOUSE = 6;
const DRAG_THRESHOLD_TOUCH = 10;

// Tapping the selected card again within this time sends it to a foundation.
const DOUBLE_TAP_MS = 350;

// ---------------------------------------------------------------------
// Page elements and the small amount of page state
// ---------------------------------------------------------------------

const table = document.getElementById("table");
const toast = document.getElementById("toast");
const resumeButton = document.getElementById("resume-button");
const newGameButton = document.getElementById("new-game-button");
const menuButtons = document.getElementById("menu-buttons");
const confirmNewGame = document.getElementById("confirm-new-game");
const loadStatus = document.getElementById("load-status");
const menuButton = document.getElementById("menu-button");
const gameActions = document.getElementById("game-actions");
const undoButton = document.getElementById("undo-button");
const redoButton = document.getElementById("redo-button");
const winSummary = document.getElementById("win-summary");

// The same width as "max-width: 700px" in style.css: the phone layout.
const narrowScreen = window.matchMedia("(max-width: 700px)");

let bridge = null;      // the Python bridge module, once Pyodide has loaded it
let selected = null;    // the selected card: { cardId: "7H", pile: "tableau_2", time: ... }, or null
let press = null;       // the mouse button / finger that is down right now, or null
let drag = null;        // the cards being dragged right now, or null
let gameInProgress = false;           // true from New Game until the game is won
let instructionsReturnTo = "menu";    // where Back on the Instructions screen goes
let toastTimer = null;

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

  if (state.is_won) {
    selected = null;
    gameInProgress = false;
    winSummary.textContent = `Moves: ${state.moves}`;
    showScreen("win");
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
  // Only the first finger, and only the left mouse button.
  if (press !== null || !event.isPrimary || event.button !== 0) {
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
    const result = callBridge(() => JSON.parse(bridge.try_move(finishedDrag.cardId, destination)));
    if (result !== null && !result.ok) {
      showMessage(result.message, true);
    }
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
      callBridge(() => bridge.draw()); // draws, or turns the waste over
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
  const result = callBridge(() => JSON.parse(bridge.try_move(cardToMove, pile)));
  if (result !== null && !result.ok) {
    showMessage(result.message, true);
  }
}

// Double-click / double-tap: the ENGINE chooses the foundation and checks the rules.
function sendToFoundation(cardId) {
  const result = callBridge(() => JSON.parse(bridge.move_to_foundation(cardId)));
  if (result !== null && !result.ok) {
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
  if (name === "menu") {
    updateMenu();
  } else if (name === "game") {
    render();
  }
}

// Resume appears only while a game is in progress. New Game is the gold
// main button when there is nothing to resume, and a green one otherwise.
function updateMenu() {
  resumeButton.hidden = !gameInProgress;
  newGameButton.classList.toggle("primary", !gameInProgress);
  menuButtons.hidden = false;
  confirmNewGame.hidden = true;
}

function resumeGame() {
  selected = null;
  showScreen("game");
}

// Menu -> New Game. If a game with moves is in progress, ask first
// (inside the panel, instead of the browser's plain confirm() box).
function askForNewGame() {
  const state = getState();
  if (gameInProgress && state !== null && state.moves > 0) {
    menuButtons.hidden = true;
    confirmNewGame.hidden = false;
  } else {
    startNewGame();
  }
}

function startNewGame() {
  callBridge(() => bridge.new_game());
  selected = null;
  gameInProgress = true;
  showScreen("game");
  showMessage(HINT, false, HINT_DURATION_MS);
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

function undoOrRedo(action) {
  selected = null;
  callBridge(action);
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
document.getElementById("confirm-yes-button").addEventListener("click", startNewGame);
document.getElementById("confirm-no-button").addEventListener("click", updateMenu);
document.getElementById("instructions-button").addEventListener("click", () => openInstructions("menu"));
document.getElementById("back-button").addEventListener("click", () => showScreen(instructionsReturnTo));

// Game screen top bar and drop-down
menuButton.addEventListener("click", handleMenuButton);
document.getElementById("dropdown-instructions-button").addEventListener("click", () => openInstructions("game"));
document.getElementById("dropdown-menu-button").addEventListener("click", () => showScreen("menu"));
undoButton.addEventListener("click", () => undoOrRedo(() => bridge.undo()));
redoButton.addEventListener("click", () => undoOrRedo(() => bridge.redo()));
window.addEventListener("pointerdown", closeDropdownOnOutsidePress, true); // true: before the table sees it
window.addEventListener("keydown", (event) => {
  if (event.key === "Escape") {
    closeDropdown();
  }
});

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
