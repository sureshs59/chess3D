/**
 * main.js
 * Game controller — wires together ChessEngine, ChessRenderer, and ChessAI.
 * Handles: mode selection, turn management, piece selection, move execution,
 * promotion dialog, undo, reset, move history panel, HUD updates.
 */

import { ChessEngine, PIECES, COLOR, pieceColor, pieceType, pieceSymbol, squareName } from './chess-engine.js';
import { ChessRenderer } from './renderer.js';
import { ChessAI } from './ai.js';

// ── DOM refs ──────────────────────────────────────────────────────────────────
const menuScreen      = document.getElementById('menu-screen');
const gameScreen      = document.getElementById('game-screen');
const canvas          = document.getElementById('chess-canvas');
const btnTwoPlayer    = document.getElementById('btn-two-player');
const btnVsRobot      = document.getElementById('btn-vs-robot');
const difficultyPanel = document.getElementById('difficulty-panel');
const btnStartRobot   = document.getElementById('btn-start-robot');
const btnStartTwo     = document.getElementById('btn-start-two');
const diffBtns        = document.querySelectorAll('.diff-btn');
const colorBtns       = document.querySelectorAll('.color-btn');
const btnMenu         = document.getElementById('btn-menu');
const btnReset        = document.getElementById('btn-reset');
const btnUndo         = document.getElementById('btn-undo');
const turnText        = document.getElementById('turn-text');
const turnDot         = document.getElementById('turn-color-dot');
const statusText      = document.getElementById('status-text');
const capturedWhite   = document.getElementById('captured-white');
const capturedBlack   = document.getElementById('captured-black');
const historyList     = document.getElementById('history-list');
const gameoverOverlay = document.getElementById('gameover-overlay');
const gameoverTitle   = document.getElementById('gameover-title');
const gameoverMsg     = document.getElementById('gameover-msg');
const gameoverIcon    = document.getElementById('gameover-icon');
const btnPlayAgain    = document.getElementById('btn-play-again');
const btnGotoMenu     = document.getElementById('btn-goto-menu');
const promoDialog     = document.getElementById('promotion-dialog');
const promoPieces     = document.getElementById('promo-pieces');

// ── State ─────────────────────────────────────────────────────────────────────
let engine   = null;
let renderer = null;
let ai       = null;

let gameMode       = 'two-player';  // 'two-player' | 'vs-robot'
let playerColor    = COLOR.WHITE;   // human's color in vs-robot mode
let aiDepth        = 2;
let selectedSquare = null;          // { row, col } of currently selected piece
let legalMovesCache = [];           // legal moves for selected piece
let aiThinking     = false;
let pendingPromoMove = null;        // { fromRow, fromCol, toRow, toCol }

// ── Menu logic ────────────────────────────────────────────────────────────────

btnTwoPlayer.addEventListener('click', () => {
  btnTwoPlayer.classList.add('selected');
  btnVsRobot.classList.remove('selected');
  difficultyPanel.classList.add('hidden');
  btnStartTwo.classList.remove('hidden');
  gameMode = 'two-player';
});

btnVsRobot.addEventListener('click', () => {
  btnVsRobot.classList.add('selected');
  btnTwoPlayer.classList.remove('selected');
  difficultyPanel.classList.remove('hidden');
  btnStartTwo.classList.add('hidden');
  gameMode = 'vs-robot';
});

diffBtns.forEach(btn => {
  btn.addEventListener('click', () => {
    diffBtns.forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
    aiDepth = parseInt(btn.dataset.depth, 10);
  });
});

colorBtns.forEach(btn => {
  btn.addEventListener('click', () => {
    colorBtns.forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
    playerColor = btn.dataset.color;
  });
});

btnStartTwo.addEventListener('click', () => startGame('two-player'));
btnStartRobot.addEventListener('click', () => startGame('vs-robot'));

// ── Game lifecycle ────────────────────────────────────────────────────────────

function startGame(mode) {
  gameMode = mode;

  // Show game screen
  menuScreen.classList.remove('active');
  gameScreen.classList.add('active');
  gameoverOverlay.classList.add('hidden');

  // Init engine
  engine = new ChessEngine();

  // Init AI if needed
  ai = mode === 'vs-robot' ? new ChessAI(aiDepth) : null;

  // Init or reuse renderer
  if (!renderer) {
    renderer = new ChessRenderer(canvas);
    renderer.onClick(handleSquareClick);
  }

  // Place pieces
  renderer.placePieces(engine.board);
  renderer.clearHighlights();
  historyList.innerHTML = '';

  // Camera orientation
  if (mode === 'vs-robot') {
    renderer.setCameraForColor(playerColor);
  } else {
    renderer.setCameraForColor(COLOR.WHITE);
  }

  selectedSquare   = null;
  legalMovesCache  = [];
  aiThinking       = false;
  pendingPromoMove = null;

  updateHUD();

  // If robot plays White, let it go first
  if (mode === 'vs-robot' && playerColor === COLOR.BLACK) {
    scheduleAiMove();
  }
}

function resetGame() {
  if (!engine) return;
  startGame(gameMode);
}

btnMenu.addEventListener('click', () => {
  menuScreen.classList.add('active');
  gameScreen.classList.remove('active');
});

btnReset.addEventListener('click', () => {
  if (confirm('Reset the game?')) resetGame();
});

btnUndo.addEventListener('click', () => {
  if (!engine || aiThinking) return;
  // In vs-robot mode undo twice (player + AI move)
  const undoCount = gameMode === 'vs-robot' ? 2 : 1;
  for (let i = 0; i < undoCount; i++) engine.undo();
  selectedSquare   = null;
  legalMovesCache  = [];
  renderer.placePieces(engine.board);
  renderer.clearHighlights();
  if (engine.history.length > 0) {
    const last = engine.history[engine.history.length - 1];
    renderer.highlightLastMove(
      last.move.fromRow, last.move.fromCol,
      last.move.toRow,   last.move.toCol
    );
  }
  // Rebuild move history panel
  rebuildHistoryPanel();
  updateHUD();
});

btnPlayAgain.addEventListener('click', () => {
  gameoverOverlay.classList.add('hidden');
  resetGame();
});

btnGotoMenu.addEventListener('click', () => {
  gameoverOverlay.classList.add('hidden');
  menuScreen.classList.add('active');
  gameScreen.classList.remove('active');
});

// ── Click handler ─────────────────────────────────────────────────────────────

function handleSquareClick({ row, col }) {
  if (!engine || engine.gameOver || aiThinking) return;

  // Block human input when it's AI's turn
  if (gameMode === 'vs-robot' && engine.currentTurn !== playerColor) return;

  const piece = engine.board[row][col];

  if (selectedSquare) {
    // ── Try to move to clicked square ──
    const move = legalMovesCache.find(m => m.toRow === row && m.toCol === col);

    if (move) {
      // Check if this is a promotion (multiple legal moves to same square with different promotions)
      const isPromo = legalMovesCache.filter(m => m.toRow === row && m.toCol === col)
                                     .some(m => m.promotion !== undefined);
      if (isPromo) {
        pendingPromoMove = { fromRow: selectedSquare.row, fromCol: selectedSquare.col, toRow: row, toCol: col };
        showPromotionDialog(engine.currentTurn);
        renderer.clearHighlights();
        selectedSquare  = null;
        legalMovesCache = [];
        return;
      }

      executeMove(selectedSquare.row, selectedSquare.col, row, col);
      return;
    }

    // Clicked own piece — re-select
    if (piece && pieceColor(piece) === engine.currentTurn) {
      selectPiece(row, col);
      return;
    }

    // Clicked empty/enemy with no valid move — deselect
    deselect();
    return;
  }

  // ── Select a piece ──
  if (piece && pieceColor(piece) === engine.currentTurn) {
    selectPiece(row, col);
  }
}

function selectPiece(row, col) {
  selectedSquare  = { row, col };
  legalMovesCache = engine.legalMovesFrom(row, col);

  renderer.clearHighlights();

  // Show last move faint underlay first
  if (engine.history.length > 0) {
    const last = engine.history[engine.history.length - 1];
    renderer.highlightLastMove(
      last.move.fromRow, last.move.fromCol,
      last.move.toRow,   last.move.toCol
    );
  }

  renderer.highlightSelected(row, col);

  // Annotate moves with isCapture for renderer
  const annotated = legalMovesCache.map(m => ({
    ...m,
    isCapture: engine.board[m.toRow][m.toCol] !== 0 || m.enPassant,
  }));
  renderer.highlightMoves(annotated);
}

function deselect() {
  selectedSquare  = null;
  legalMovesCache = [];
  renderer.clearHighlights();
  if (engine.history.length > 0) {
    const last = engine.history[engine.history.length - 1];
    renderer.highlightLastMove(
      last.move.fromRow, last.move.fromCol,
      last.move.toRow,   last.move.toCol
    );
  }
}

// ── Execute move ──────────────────────────────────────────────────────────────

function executeMove(fromRow, fromCol, toRow, toCol, promotion = null) {
  const result = engine.makeMove(fromRow, fromCol, toRow, toCol, promotion);
  if (!result.ok) return;

  selectedSquare  = null;
  legalMovesCache = [];

  // Handle castling rook visual
  if (result.move?.castling) {
    const color   = pieceColor(result.piece);
    const backRow = color === COLOR.WHITE ? 0 : 7;
    if (result.move.castling === 'kingSide') {
      renderer.teleportPiece(backRow, 7, backRow, 5);
    } else {
      renderer.teleportPiece(backRow, 0, backRow, 3);
    }
  }

  // Handle en-passant captured pawn removal
  if (result.move?.enPassant) {
    // The captured pawn sits on the same row as the moving pawn's origin,
    // not on the destination row. For White (moving up), captured pawn is
    // one row below toRow; for Black (moving down), one row above toRow.
    const capturedPawnRow = pieceColor(result.piece) === COLOR.WHITE ? toRow - 1 : toRow + 1;
    renderer.removePieceAt(capturedPawnRow, toCol);
  }

  // Animate main piece
  renderer.animateMove(fromRow, fromCol, toRow, toCol, () => {
    // After animation completes, handle promotion visual
    if (promotion) {
      renderer.removePieceAt(toRow, toCol);
      renderer._addPieceMesh(promotion, toRow, toCol);
    }

    renderer.clearHighlights();
    renderer.highlightLastMove(fromRow, fromCol, toRow, toCol);

    if (result.captured) {
      renderer.spawnCaptureParticles(toRow, toCol);
    }

    // Check highlight
    if (result.check || result.checkmate) {
      const kingColor = engine.currentTurn;
      const king = engine.findKing(engine.board, kingColor);
      if (king) renderer.highlightCheck(king.row, king.col);
    }

    updateHUD(result);
    appendMoveHistory(result.notation, engine.history.length);

    if (result.gameOver) {
      setTimeout(() => showGameOver(result), 900);
      return;
    }

    // AI turn
    if (gameMode === 'vs-robot' && engine.currentTurn !== playerColor && !engine.gameOver) {
      scheduleAiMove();
    }
  });
}

// ── AI move ───────────────────────────────────────────────────────────────────

function scheduleAiMove() {
  aiThinking = true;
  setStatus('🤖 Robot is thinking…', true);

  // Yield to paint the frame first, then compute
  setTimeout(() => {
    const move = ai.getBestMove(engine);
    aiThinking = false;

    if (!move) return;

    // AI promotion: always pick queen
    let promotion = null;
    if (move.promotion !== undefined) {
      promotion = move.promotion; // AI already picks best promotion in move gen
    }

    executeMove(move.fromRow, move.fromCol, move.toRow, move.toCol, promotion);
  }, 150);
}

// ── Promotion dialog ──────────────────────────────────────────────────────────

function showPromotionDialog(color) {
  const options = color === COLOR.WHITE
    ? [PIECES.W_QUEEN, PIECES.W_ROOK, PIECES.W_BISHOP, PIECES.W_KNIGHT]
    : [PIECES.B_QUEEN, PIECES.B_ROOK, PIECES.B_BISHOP, PIECES.B_KNIGHT];

  const names = ['Queen', 'Rook', 'Bishop', 'Knight'];

  promoPieces.innerHTML = '';
  options.forEach((piece, i) => {
    const btn = document.createElement('button');
    btn.className = 'promo-btn';
    btn.innerHTML = `<span class="promo-icon">${pieceSymbol(piece)}</span><span class="promo-name">${names[i]}</span>`;
    btn.addEventListener('click', () => {
      promoDialog.classList.add('hidden');
      if (pendingPromoMove) {
        const { fromRow, fromCol, toRow, toCol } = pendingPromoMove;
        pendingPromoMove = null;
        executeMove(fromRow, fromCol, toRow, toCol, piece);
      }
    });
    promoPieces.appendChild(btn);
  });

  promoDialog.classList.remove('hidden');
}

// ── Game over overlay ─────────────────────────────────────────────────────────

function showGameOver(result) {
  if (result.gameResult === 'draw') {
    gameoverIcon.textContent  = '🤝';
    gameoverTitle.textContent = 'Draw!';
    gameoverMsg.textContent   = result.gameResultReason ?? 'The game is a draw.';
  } else {
    const winner = result.gameResult === COLOR.WHITE ? 'White' : 'Black';
    gameoverIcon.textContent  = result.gameResult === COLOR.WHITE ? '♔' : '♚';
    gameoverTitle.textContent = `${winner} wins!`;

    if (gameMode === 'vs-robot') {
      const humanWon = result.gameResult === playerColor;
      gameoverMsg.textContent = humanWon
        ? `Congratulations! You defeated the robot by ${result.gameResultReason}.`
        : `The robot wins by ${result.gameResultReason}. Better luck next time!`;
    } else {
      gameoverMsg.textContent = `${result.gameResultReason}`;
    }
  }

  gameoverOverlay.classList.remove('hidden');
}

// ── HUD updates ───────────────────────────────────────────────────────────────

function updateHUD(result = null) {
  const turn = engine.currentTurn;

  if (engine.gameOver) {
    turnText.textContent = 'Game Over';
    turnDot.className    = 'dot';
  } else {
    turnText.textContent = turn === COLOR.WHITE ? "White's Turn" : "Black's Turn";
    turnDot.className    = `dot ${turn === COLOR.WHITE ? 'white-dot' : 'black-dot'}`;
    if (gameMode === 'vs-robot' && turn !== playerColor) {
      turnText.textContent = "Robot's Turn";
    }
  }

  if (result) {
    if      (result.checkmate) setStatus('Checkmate!', false, 'danger');
    else if (result.stalemate) setStatus('Stalemate – Draw!', false, 'warning');
    else if (result.check)     setStatus('Check!', false, 'warning');
    else                       setStatus('');
  }

  // Captured pieces
  capturedWhite.innerHTML = engine.capturedByWhite.map(p => `<span>${pieceSymbol(p)}</span>`).join('');
  capturedBlack.innerHTML = engine.capturedByBlack.map(p => `<span>${pieceSymbol(p)}</span>`).join('');

  // Undo button availability
  btnUndo.disabled = engine.history.length === 0;
}

function setStatus(msg, italic = false, type = '') {
  statusText.textContent = msg;
  statusText.className   = type ? `status-${type}` : '';
  statusText.style.fontStyle = italic ? 'italic' : 'normal';
}

// ── Move history ──────────────────────────────────────────────────────────────

function rebuildHistoryPanel() {
  historyList.innerHTML = '';
  engine.history.forEach((entry, idx) => {
    appendMoveHistory(entry.notation, idx + 1);
  });
}

function appendMoveHistory(notation, moveNumber) {
  const isWhiteMove = (moveNumber % 2 === 1);

  if (isWhiteMove) {
    // New row
    const row = document.createElement('div');
    row.className = 'history-row';
    row.innerHTML = `<span class="move-num">${Math.ceil(moveNumber / 2)}.</span>
                     <span class="move-white">${notation}</span>
                     <span class="move-black" id="hrow-${moveNumber}"></span>`;
    historyList.appendChild(row);
  } else {
    const target = document.getElementById(`hrow-${moveNumber - 1}`);
    if (target) target.textContent = notation;
  }

  historyList.scrollTop = historyList.scrollHeight;
}

// ── Keyboard shortcuts ────────────────────────────────────────────────────────

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    if (!promoDialog.classList.contains('hidden')) return; // don't close promo
    deselect();
  }
  if ((e.ctrlKey || e.metaKey) && e.key === 'z') {
    btnUndo.click();
  }
});

// ── Initial state: show menu ──────────────────────────────────────────────────
menuScreen.classList.add('active');
gameScreen.classList.remove('active');
