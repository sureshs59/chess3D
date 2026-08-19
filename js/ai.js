/**
 * ai.js
 * Chess AI using iterative-deepening minimax with alpha-beta pruning.
 * Piece-square tables give the AI positional awareness.
 */

import { PIECES, COLOR, pieceColor, pieceType } from './chess-engine.js';

// ── Piece values (centipawns) ─────────────────────────────────────────────────
const PIECE_VALUE = {
  1: 100,   // Pawn
  2: 320,   // Knight
  3: 330,   // Bishop
  4: 500,   // Rook
  5: 900,   // Queen
  6: 20000, // King
};

// ── Piece-square tables (from White's perspective, row 0 = rank 1) ──────────
// Values add positional bonuses / penalties to raw piece value.

const PST_PAWN = [
  [  0,  0,  0,  0,  0,  0,  0,  0],
  [ 50, 50, 50, 50, 50, 50, 50, 50],
  [ 10, 10, 20, 30, 30, 20, 10, 10],
  [  5,  5, 10, 25, 25, 10,  5,  5],
  [  0,  0,  0, 20, 20,  0,  0,  0],
  [  5, -5,-10,  0,  0,-10, -5,  5],
  [  5, 10, 10,-20,-20, 10, 10,  5],
  [  0,  0,  0,  0,  0,  0,  0,  0],
];

const PST_KNIGHT = [
  [-50,-40,-30,-30,-30,-30,-40,-50],
  [-40,-20,  0,  0,  0,  0,-20,-40],
  [-30,  0, 10, 15, 15, 10,  0,-30],
  [-30,  5, 15, 20, 20, 15,  5,-30],
  [-30,  0, 15, 20, 20, 15,  0,-30],
  [-30,  5, 10, 15, 15, 10,  5,-30],
  [-40,-20,  0,  5,  5,  0,-20,-40],
  [-50,-40,-30,-30,-30,-30,-40,-50],
];

const PST_BISHOP = [
  [-20,-10,-10,-10,-10,-10,-10,-20],
  [-10,  0,  0,  0,  0,  0,  0,-10],
  [-10,  0,  5, 10, 10,  5,  0,-10],
  [-10,  5,  5, 10, 10,  5,  5,-10],
  [-10,  0, 10, 10, 10, 10,  0,-10],
  [-10, 10, 10, 10, 10, 10, 10,-10],
  [-10,  5,  0,  0,  0,  0,  5,-10],
  [-20,-10,-10,-10,-10,-10,-10,-20],
];

const PST_ROOK = [
  [  0,  0,  0,  0,  0,  0,  0,  0],
  [  5, 10, 10, 10, 10, 10, 10,  5],
  [ -5,  0,  0,  0,  0,  0,  0, -5],
  [ -5,  0,  0,  0,  0,  0,  0, -5],
  [ -5,  0,  0,  0,  0,  0,  0, -5],
  [ -5,  0,  0,  0,  0,  0,  0, -5],
  [ -5,  0,  0,  0,  0,  0,  0, -5],
  [  0,  0,  0,  5,  5,  0,  0,  0],
];

const PST_QUEEN = [
  [-20,-10,-10, -5, -5,-10,-10,-20],
  [-10,  0,  0,  0,  0,  0,  0,-10],
  [-10,  0,  5,  5,  5,  5,  0,-10],
  [ -5,  0,  5,  5,  5,  5,  0, -5],
  [  0,  0,  5,  5,  5,  5,  0, -5],
  [-10,  5,  5,  5,  5,  5,  0,-10],
  [-10,  0,  5,  0,  0,  0,  0,-10],
  [-20,-10,-10, -5, -5,-10,-10,-20],
];

const PST_KING_MID = [
  [-30,-40,-40,-50,-50,-40,-40,-30],
  [-30,-40,-40,-50,-50,-40,-40,-30],
  [-30,-40,-40,-50,-50,-40,-40,-30],
  [-30,-40,-40,-50,-50,-40,-40,-30],
  [-20,-30,-30,-40,-40,-30,-30,-20],
  [-10,-20,-20,-20,-20,-20,-20,-10],
  [ 20, 20,  0,  0,  0,  0, 20, 20],
  [ 20, 30, 10,  0,  0, 10, 30, 20],
];

const PST_KING_END = [
  [-50,-40,-30,-20,-20,-30,-40,-50],
  [-30,-20,-10,  0,  0,-10,-20,-30],
  [-30,-10, 20, 30, 30, 20,-10,-30],
  [-30,-10, 30, 40, 40, 30,-10,-30],
  [-30,-10, 30, 40, 40, 30,-10,-30],
  [-30,-10, 20, 30, 30, 20,-10,-30],
  [-30,-30,  0,  0,  0,  0,-30,-30],
  [-50,-30,-30,-30,-30,-30,-30,-50],
];

const PST_MAP = [null, PST_PAWN, PST_KNIGHT, PST_BISHOP, PST_ROOK, PST_QUEEN, PST_KING_MID];

// ── Evaluate board from White's POV ──────────────────────────────────────────

function isEndgame(board) {
  let queens = 0, minors = 0;
  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      const p = board[r][c];
      if (p === PIECES.W_QUEEN || p === PIECES.B_QUEEN) queens++;
      if ([PIECES.W_KNIGHT, PIECES.W_BISHOP, PIECES.B_KNIGHT, PIECES.B_BISHOP].includes(p)) minors++;
    }
  }
  return queens === 0 || (queens === 1 && minors <= 1);
}

function evaluateBoard(board) {
  const endgame = isEndgame(board);
  let score = 0;

  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      const piece = board[r][c];
      if (piece === PIECES.EMPTY) continue;

      const color = pieceColor(piece);
      const type  = pieceType(piece);
      const value = PIECE_VALUE[type] ?? 0;

      // Piece-square bonus
      let pst = 0;
      if (type === 6) {
        // King: use endgame table if appropriate
        const pstTable = endgame ? PST_KING_END : PST_KING_MID;
        pst = color === COLOR.WHITE
          ? pstTable[r][c]
          : pstTable[7 - r][c];
      } else {
        const pstTable = PST_MAP[type];
        if (pstTable) {
          pst = color === COLOR.WHITE
            ? pstTable[r][c]
            : pstTable[7 - r][c];
        }
      }

      const total = value + pst;
      score += color === COLOR.WHITE ? total : -total;
    }
  }

  return score;
}

// ── Move ordering heuristic ───────────────────────────────────────────────────

function scoreMove(board, move) {
  let score = 0;
  const victim = board[move.toRow][move.toCol];
  const attacker = board[move.fromRow][move.fromCol];

  if (victim !== PIECES.EMPTY) {
    // MVV-LVA: Most Valuable Victim – Least Valuable Attacker
    score += 10 * (PIECE_VALUE[pieceType(victim)] ?? 0)
                - (PIECE_VALUE[pieceType(attacker)] ?? 0);
  }
  if (move.promotion) score += PIECE_VALUE[pieceType(move.promotion)] ?? 0;
  if (move.castling)  score += 60;
  if (move.enPassant) score += 105;
  return score;
}

function sortMoves(board, moves) {
  return moves
    .map(m => ({ m, s: scoreMove(board, m) }))
    .sort((a, b) => b.s - a.s)
    .map(({ m }) => m);
}

// ── Minimax with Alpha-Beta ───────────────────────────────────────────────────

export class ChessAI {
  constructor(depth = 2) {
    this.depth = depth;
    this.nodes = 0;
  }

  /**
   * Get the best move for the current position.
   * Runs synchronously (blocks), intended to be called from a setTimeout
   * to yield to the UI first.
   *
   * @param {ChessEngine} engine
   * @returns {object|null} move object
   */
  getBestMove(engine) {
    this.nodes = 0;
    const state = engine.getBoardState();
    const color = state.currentTurn;
    const moves = engine.allLegalMoves(color);

    if (moves.length === 0) return null;

    // Shuffle for variety at same score
    moves.sort(() => Math.random() - 0.5);

    const sorted = sortMoves(state.board, moves);

    let bestMove  = sorted[0];
    let bestScore = color === COLOR.WHITE ? -Infinity : Infinity;

    for (const move of sorted) {
      const newBoard = engine.applyMoveToBoard(state.board, move, state.castlingRights);
      // Determine new en-passant target
      const newEP = move.doublePush
        ? { row: (move.fromRow + move.toRow) / 2, col: move.fromCol }
        : null;

      const score = this._minimax(
        newBoard,
        this.depth - 1,
        -Infinity,
        Infinity,
        color === COLOR.WHITE ? false : true, // next player maximises?
        state.castlingRights,
        newEP,
        engine,
      );

      if (color === COLOR.WHITE) {
        if (score > bestScore) { bestScore = score; bestMove = move; }
      } else {
        if (score < bestScore) { bestScore = score; bestMove = move; }
      }
    }

    return bestMove;
  }

  _minimax(board, depth, alpha, beta, maximising, castlingRights, enPassant, engine) {
    this.nodes++;

    if (depth === 0) return evaluateBoard(board);

    const color = maximising ? COLOR.WHITE : COLOR.BLACK;
    const moves = this._generateMovesForBoard(board, color, castlingRights, enPassant, engine);

    if (moves.length === 0) {
      // Checkmate or stalemate
      if (engine.isInCheck(board, color, castlingRights, enPassant)) {
        return maximising ? -90000 + (this.depth - depth) : 90000 - (this.depth - depth);
      }
      return 0; // stalemate
    }

    const sorted = sortMoves(board, moves);

    if (maximising) {
      let best = -Infinity;
      for (const move of sorted) {
        const nb = engine.applyMoveToBoard(board, move, castlingRights);
        const newEP = move.doublePush
          ? { row: (move.fromRow + move.toRow) / 2, col: move.fromCol }
          : null;
        const score = this._minimax(nb, depth - 1, alpha, beta, false, castlingRights, newEP, engine);
        best  = Math.max(best, score);
        alpha = Math.max(alpha, best);
        if (beta <= alpha) break; // β cut-off
      }
      return best;
    } else {
      let best = Infinity;
      for (const move of sorted) {
        const nb = engine.applyMoveToBoard(board, move, castlingRights);
        const newEP = move.doublePush
          ? { row: (move.fromRow + move.toRow) / 2, col: move.fromCol }
          : null;
        const score = this._minimax(nb, depth - 1, alpha, beta, true, castlingRights, newEP, engine);
        best = Math.min(best, score);
        beta = Math.min(beta, best);
        if (beta <= alpha) break; // α cut-off
      }
      return best;
    }
  }

  /**
   * Generate legal moves without using the engine's state
   * (operates on arbitrary board snapshot).
   */
  _generateMovesForBoard(board, color, castlingRights, enPassant, engine) {
    const moves = [];
    for (let r = 0; r < 8; r++) {
      for (let c = 0; c < 8; c++) {
        if (pieceColor(board[r][c]) !== color) continue;
        const raw = engine.rawMoves(board, r, c, castlingRights, enPassant);
        for (const move of raw) {
          const nb = engine.applyMoveToBoard(board, move, castlingRights);
          if (!engine.isInCheck(nb, color, castlingRights, null)) {
            moves.push(move);
          }
        }
      }
    }
    return moves;
  }
}
