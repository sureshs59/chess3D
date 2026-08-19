/**
 * chess-engine.js
 * Pure chess logic: board state, move generation, validation,
 * check / checkmate / stalemate detection, castling, en-passant,
 * pawn promotion, and move history.
 */

export const PIECES = {
  EMPTY: 0,
  // White
  W_PAWN: 1, W_KNIGHT: 2, W_BISHOP: 3, W_ROOK: 4, W_QUEEN: 5, W_KING: 6,
  // Black
  B_PAWN: 7, B_KNIGHT: 8, B_BISHOP: 9, B_ROOK: 10, B_QUEEN: 11, B_KING: 12,
};

export const COLOR = { WHITE: 'white', BLACK: 'black' };

const WHITE_PIECES = new Set([1, 2, 3, 4, 5, 6]);
const BLACK_PIECES = new Set([7, 8, 9, 10, 11, 12]);

export function pieceColor(piece) {
  if (WHITE_PIECES.has(piece)) return COLOR.WHITE;
  if (BLACK_PIECES.has(piece)) return COLOR.BLACK;
  return null;
}

export function pieceType(piece) {
  // Normalise to white-equivalent for logic
  if (piece === 0) return null;
  return piece > 6 ? piece - 6 : piece;
}

// piece symbols for move history
const PIECE_SYMBOLS = {
  [PIECES.W_KING]: '♔', [PIECES.W_QUEEN]: '♕', [PIECES.W_ROOK]: '♖',
  [PIECES.W_BISHOP]: '♗', [PIECES.W_KNIGHT]: '♘', [PIECES.W_PAWN]: '♙',
  [PIECES.B_KING]: '♚', [PIECES.B_QUEEN]: '♛', [PIECES.B_ROOK]: '♜',
  [PIECES.B_BISHOP]: '♝', [PIECES.B_KNIGHT]: '♞', [PIECES.B_PAWN]: '♟',
};
export function pieceSymbol(piece) { return PIECE_SYMBOLS[piece] ?? ''; }

// Human-readable piece names for move notation
const PIECE_NAMES = {
  [PIECES.W_PAWN]: '', [PIECES.W_KNIGHT]: 'N', [PIECES.W_BISHOP]: 'B',
  [PIECES.W_ROOK]: 'R', [PIECES.W_QUEEN]: 'Q', [PIECES.W_KING]: 'K',
  [PIECES.B_PAWN]: '', [PIECES.B_KNIGHT]: 'N', [PIECES.B_BISHOP]: 'B',
  [PIECES.B_ROOK]: 'R', [PIECES.B_QUEEN]: 'Q', [PIECES.B_KING]: 'K',
};

export const FILE_NAMES = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'];

export function squareName(col, row) {
  return `${FILE_NAMES[col]}${row + 1}`;
}

// ──────────────────────────────────────────────
// Initial board layout  (row 0 = rank 1 = White's back rank)
// ──────────────────────────────────────────────
function buildInitialBoard() {
  const b = Array.from({ length: 8 }, () => new Array(8).fill(0));
  // White back rank
  b[0][0] = PIECES.W_ROOK;   b[0][1] = PIECES.W_KNIGHT; b[0][2] = PIECES.W_BISHOP;
  b[0][3] = PIECES.W_QUEEN;  b[0][4] = PIECES.W_KING;   b[0][5] = PIECES.W_BISHOP;
  b[0][6] = PIECES.W_KNIGHT; b[0][7] = PIECES.W_ROOK;
  // White pawns
  for (let c = 0; c < 8; c++) b[1][c] = PIECES.W_PAWN;
  // Black pawns
  for (let c = 0; c < 8; c++) b[6][c] = PIECES.B_PAWN;
  // Black back rank
  b[7][0] = PIECES.B_ROOK;   b[7][1] = PIECES.B_KNIGHT; b[7][2] = PIECES.B_BISHOP;
  b[7][3] = PIECES.B_QUEEN;  b[7][4] = PIECES.B_KING;   b[7][5] = PIECES.B_BISHOP;
  b[7][6] = PIECES.B_KNIGHT; b[7][7] = PIECES.B_ROOK;
  return b;
}

// Deep-copy a board array
function cloneBoard(board) {
  return board.map(row => row.slice());
}

// ──────────────────────────────────────────────
// ChessEngine class
// ──────────────────────────────────────────────
export class ChessEngine {
  constructor() {
    this.reset();
  }

  reset() {
    this.board = buildInitialBoard();
    this.currentTurn = COLOR.WHITE;
    this.history = [];          // array of move records
    this.capturedByWhite = [];  // pieces captured by white
    this.capturedByBlack = [];  // pieces captured by black

    // Castling rights: king/rook haven't moved
    this.castlingRights = {
      white: { kingSide: true, queenSide: true },
      black: { kingSide: true, queenSide: true },
    };

    this.enPassantTarget = null; // { row, col } or null
    this.halfMoveClock = 0;      // for fifty-move rule
    this.fullMoveNumber = 1;

    this.gameOver = false;
    this.gameResult = null;      // 'white' | 'black' | 'draw'
    this.gameResultReason = '';

    this.pendingPromotion = null; // { from, to } while waiting for player choice
  }

  // ── Low-level helpers ──────────────────────

  inBounds(row, col) {
    return row >= 0 && row < 8 && col >= 0 && col < 8;
  }

  isEmpty(board, row, col) {
    return board[row][col] === PIECES.EMPTY;
  }

  isEnemy(board, row, col, color) {
    const c = pieceColor(board[row][col]);
    return c !== null && c !== color;
  }

  isFriendly(board, row, col, color) {
    return pieceColor(board[row][col]) === color;
  }

  // ── Raw move generation (ignores check) ──────

  /**
   * Returns all squares piece at (fromRow, fromCol) can move to,
   * WITHOUT filtering for leaving king in check.
   */
  rawMoves(board, fromRow, fromCol, castlingRights, enPassantTarget) {
    const piece = board[fromRow][fromCol];
    const color = pieceColor(piece);
    const type  = pieceType(piece);
    const moves = [];

    const add = (r, c, extra = {}) => {
      if (this.inBounds(r, c) && !this.isFriendly(board, r, c, color)) {
        moves.push({ fromRow, fromCol, toRow: r, toCol: c, ...extra });
      }
    };

    const slide = (dr, dc) => {
      let r = fromRow + dr, c = fromCol + dc;
      while (this.inBounds(r, c)) {
        if (!this.isEmpty(board, r, c)) {
          if (this.isEnemy(board, r, c, color)) add(r, c);
          break;
        }
        add(r, c);
        r += dr; c += dc;
      }
    };

    switch (type) {
      case pieceType(PIECES.W_PAWN): {
        const dir   = color === COLOR.WHITE ? 1 : -1;
        const start = color === COLOR.WHITE ? 1 : 6;
        const promoRow = color === COLOR.WHITE ? 7 : 0;

        // Forward one
        if (this.inBounds(fromRow + dir, fromCol) &&
            this.isEmpty(board, fromRow + dir, fromCol)) {
          const toRow = fromRow + dir;
          if (toRow === promoRow) {
            for (const p of this._promoOptions(color)) {
              moves.push({ fromRow, fromCol, toRow, toCol: fromCol, promotion: p });
            }
          } else {
            moves.push({ fromRow, fromCol, toRow, toCol: fromCol });
            // Forward two from start
            if (fromRow === start && this.isEmpty(board, fromRow + 2 * dir, fromCol)) {
              moves.push({ fromRow, fromCol, toRow: fromRow + 2 * dir, toCol: fromCol, doublePush: true });
            }
          }
        }

        // Diagonal captures
        for (const dc of [-1, 1]) {
          const tr = fromRow + dir, tc = fromCol + dc;
          if (!this.inBounds(tr, tc)) continue;
          if (this.isEnemy(board, tr, tc, color)) {
            if (tr === promoRow) {
              for (const p of this._promoOptions(color)) {
                moves.push({ fromRow, fromCol, toRow: tr, toCol: tc, promotion: p });
              }
            } else {
              moves.push({ fromRow, fromCol, toRow: tr, toCol: tc });
            }
          }
          // En-passant
          if (enPassantTarget && tr === enPassantTarget.row && tc === enPassantTarget.col) {
            moves.push({ fromRow, fromCol, toRow: tr, toCol: tc, enPassant: true });
          }
        }
        break;
      }

      case pieceType(PIECES.W_KNIGHT):
        for (const [dr, dc] of [[-2,-1],[-2,1],[-1,-2],[-1,2],[1,-2],[1,2],[2,-1],[2,1]]) {
          add(fromRow + dr, fromCol + dc);
        }
        break;

      case pieceType(PIECES.W_BISHOP):
        for (const [dr, dc] of [[-1,-1],[-1,1],[1,-1],[1,1]]) slide(dr, dc);
        break;

      case pieceType(PIECES.W_ROOK):
        for (const [dr, dc] of [[-1,0],[1,0],[0,-1],[0,1]]) slide(dr, dc);
        break;

      case pieceType(PIECES.W_QUEEN):
        for (const [dr, dc] of [[-1,-1],[-1,0],[-1,1],[0,-1],[0,1],[1,-1],[1,0],[1,1]]) slide(dr, dc);
        break;

      case pieceType(PIECES.W_KING): {
        for (const [dr, dc] of [[-1,-1],[-1,0],[-1,1],[0,-1],[0,1],[1,-1],[1,0],[1,1]]) {
          add(fromRow + dr, fromCol + dc);
        }
        // Castling
        const rights = castlingRights[color];
        const backRow = color === COLOR.WHITE ? 0 : 7;
        if (fromRow === backRow && fromCol === 4) {
          // King-side
          if (rights.kingSide &&
              this.isEmpty(board, backRow, 5) &&
              this.isEmpty(board, backRow, 6) &&
              board[backRow][7] === (color === COLOR.WHITE ? PIECES.W_ROOK : PIECES.B_ROOK)) {
            moves.push({ fromRow, fromCol, toRow: backRow, toCol: 6, castling: 'kingSide' });
          }
          // Queen-side
          if (rights.queenSide &&
              this.isEmpty(board, backRow, 3) &&
              this.isEmpty(board, backRow, 2) &&
              this.isEmpty(board, backRow, 1) &&
              board[backRow][0] === (color === COLOR.WHITE ? PIECES.W_ROOK : PIECES.B_ROOK)) {
            moves.push({ fromRow, fromCol, toRow: backRow, toCol: 2, castling: 'queenSide' });
          }
        }
        break;
      }
    }

    return moves;
  }

  _promoOptions(color) {
    return color === COLOR.WHITE
      ? [PIECES.W_QUEEN, PIECES.W_ROOK, PIECES.W_BISHOP, PIECES.W_KNIGHT]
      : [PIECES.B_QUEEN, PIECES.B_ROOK, PIECES.B_BISHOP, PIECES.B_KNIGHT];
  }

  // ── Check detection ──────────────────────────

  findKing(board, color) {
    const king = color === COLOR.WHITE ? PIECES.W_KING : PIECES.B_KING;
    for (let r = 0; r < 8; r++) {
      for (let c = 0; c < 8; c++) {
        if (board[r][c] === king) return { row: r, col: c };
      }
    }
    return null; // shouldn't happen
  }

  isSquareAttacked(board, row, col, byColor, castlingRights, enPassant) {
    for (let r = 0; r < 8; r++) {
      for (let c = 0; c < 8; c++) {
        if (pieceColor(board[r][c]) !== byColor) continue;
        const moves = this.rawMoves(board, r, c, castlingRights, enPassant);
        if (moves.some(m => m.toRow === row && m.toCol === col)) return true;
      }
    }
    return false;
  }

  isInCheck(board, color, castlingRights, enPassant) {
    const king = this.findKing(board, color);
    if (!king) return false;
    const opponent = color === COLOR.WHITE ? COLOR.BLACK : COLOR.WHITE;
    return this.isSquareAttacked(board, king.row, king.col, opponent, castlingRights, enPassant);
  }

  // ── Apply a move to a board (returns new board, doesn't mutate state) ──

  applyMoveToBoard(board, move, castlingRights) {
    const nb = cloneBoard(board);
    const piece = nb[move.fromRow][move.fromCol];
    const color = pieceColor(piece);

    // En-passant capture
    if (move.enPassant) {
      const dir = color === COLOR.WHITE ? -1 : 1;
      nb[move.toRow + dir][move.toCol] = PIECES.EMPTY;
    }

    // Castling: move rook
    if (move.castling) {
      const backRow = color === COLOR.WHITE ? 0 : 7;
      if (move.castling === 'kingSide') {
        nb[backRow][5] = nb[backRow][7];
        nb[backRow][7] = PIECES.EMPTY;
      } else {
        nb[backRow][3] = nb[backRow][0];
        nb[backRow][0] = PIECES.EMPTY;
      }
    }

    // Move piece
    nb[move.toRow][move.toCol] = move.promotion ?? piece;
    nb[move.fromRow][move.fromCol] = PIECES.EMPTY;

    return nb;
  }

  // ── Legal moves (filtered for check) ─────────

  legalMovesFrom(fromRow, fromCol) {
    const piece = this.board[fromRow][fromCol];
    if (!piece || pieceColor(piece) !== this.currentTurn) return [];

    const raw = this.rawMoves(this.board, fromRow, fromCol, this.castlingRights, this.enPassantTarget);
    return raw.filter(move => {
      // For castling, king must not pass through check
      if (move.castling) {
        const color = pieceColor(piece);
        const opponent = color === COLOR.WHITE ? COLOR.BLACK : COLOR.WHITE;
        const backRow = color === COLOR.WHITE ? 0 : 7;
        const passCol = move.castling === 'kingSide' ? 5 : 3;
        if (this.isSquareAttacked(this.board, backRow, 4, opponent, this.castlingRights, this.enPassantTarget)) return false;
        if (this.isSquareAttacked(this.board, backRow, passCol, opponent, this.castlingRights, this.enPassantTarget)) return false;
      }

      const newBoard = this.applyMoveToBoard(this.board, move, this.castlingRights);
      return !this.isInCheck(newBoard, this.currentTurn, this.castlingRights, null);
    });
  }

  allLegalMoves(color) {
    const moves = [];
    for (let r = 0; r < 8; r++) {
      for (let c = 0; c < 8; c++) {
        if (pieceColor(this.board[r][c]) === color) {
          const piece = this.board[r][c];
          const raw = this.rawMoves(this.board, r, c, this.castlingRights, this.enPassantTarget);
          for (const move of raw) {
            if (move.castling) {
              const opponent = color === COLOR.WHITE ? COLOR.BLACK : COLOR.WHITE;
              const backRow = color === COLOR.WHITE ? 0 : 7;
              const passCol = move.castling === 'kingSide' ? 5 : 3;
              if (this.isSquareAttacked(this.board, backRow, 4, opponent, this.castlingRights, this.enPassantTarget)) continue;
              if (this.isSquareAttacked(this.board, backRow, passCol, opponent, this.castlingRights, this.enPassantTarget)) continue;
            }
            const newBoard = this.applyMoveToBoard(this.board, move, this.castlingRights);
            if (!this.isInCheck(newBoard, color, this.castlingRights, null)) {
              moves.push(move);
            }
          }
        }
      }
    }
    return moves;
  }

  // ── Execute a move ────────────────────────────

  /**
   * Attempt to make a move. Returns:
   *  { ok: true, needsPromotion: false, ... }   on success
   *  { ok: true, needsPromotion: true, move }   pawn reached last rank (no promotion chosen yet)
   *  { ok: false, reason }                      illegal move
   */
  makeMove(fromRow, fromCol, toRow, toCol, promotionPiece = null) {
    if (this.gameOver) return { ok: false, reason: 'Game is over' };

    const legalMoves = this.legalMovesFrom(fromRow, fromCol);

    // Find matching legal move(s) – may have multiple if promotion
    let candidates = legalMoves.filter(m => m.toRow === toRow && m.toCol === toCol);
    if (candidates.length === 0) return { ok: false, reason: 'Illegal move' };

    // Handle promotion
    const isPromotion = candidates.some(m => m.promotion !== undefined);
    if (isPromotion) {
      if (promotionPiece === null) {
        // Caller must re-call with promotionPiece
        this.pendingPromotion = { fromRow, fromCol, toRow, toCol };
        return { ok: true, needsPromotion: true };
      }
      const move = candidates.find(m => m.promotion === promotionPiece);
      if (!move) return { ok: false, reason: 'Invalid promotion piece' };
      this.pendingPromotion = null;
      return this._executeMove(move);
    }

    return this._executeMove(candidates[0]);
  }

  _executeMove(move) {
    const piece    = this.board[move.fromRow][move.fromCol];
    const color    = pieceColor(piece);
    const type     = pieceType(piece);
    const captured = move.enPassant
      ? (color === COLOR.WHITE ? PIECES.B_PAWN : PIECES.W_PAWN)
      : this.board[move.toRow][move.toCol];

    // Apply to board
    this.board = this.applyMoveToBoard(this.board, move, this.castlingRights);

    // Update castling rights
    if (type === pieceType(PIECES.W_KING)) {
      this.castlingRights[color].kingSide  = false;
      this.castlingRights[color].queenSide = false;
    }
    if (type === pieceType(PIECES.W_ROOK)) {
      const backRow = color === COLOR.WHITE ? 0 : 7;
      if (move.fromRow === backRow) {
        if (move.fromCol === 0) this.castlingRights[color].queenSide = false;
        if (move.fromCol === 7) this.castlingRights[color].kingSide  = false;
      }
    }
    // Rook captured: revoke opponent's castling on that side
    if (captured) {
      const capturedColor = color === COLOR.WHITE ? COLOR.BLACK : COLOR.WHITE;
      const oppBack = capturedColor === COLOR.WHITE ? 0 : 7;
      if (move.toRow === oppBack && move.toCol === 0) this.castlingRights[capturedColor].queenSide = false;
      if (move.toRow === oppBack && move.toCol === 7) this.castlingRights[capturedColor].kingSide  = false;
    }

    // En-passant target for next move
    this.enPassantTarget = move.doublePush
      ? { row: (move.fromRow + move.toRow) / 2, col: move.fromCol }
      : null;

    // Track captures
    if (captured) {
      if (color === COLOR.WHITE) this.capturedByWhite.push(captured);
      else this.capturedByBlack.push(captured);
    }

    // Half-move clock (fifty-move rule)
    if (captured || type === pieceType(PIECES.W_PAWN)) {
      this.halfMoveClock = 0;
    } else {
      this.halfMoveClock++;
    }

    if (color === COLOR.BLACK) this.fullMoveNumber++;

    // Build notation
    const notation = this._buildNotation(move, piece, captured);

    // Flip turn
    this.currentTurn = color === COLOR.WHITE ? COLOR.BLACK : COLOR.WHITE;

    // Check game-end conditions
    const opponentColor = this.currentTurn;
    const opponentMoves = this.allLegalMoves(opponentColor);
    const inCheck = this.isInCheck(this.board, opponentColor, this.castlingRights, this.enPassantTarget);

    let check = false, checkmate = false, stalemate = false;

    if (opponentMoves.length === 0) {
      if (inCheck) {
        checkmate = true;
        this.gameOver   = true;
        this.gameResult = color; // mover wins
        this.gameResultReason = 'Checkmate';
      } else {
        stalemate = true;
        this.gameOver   = true;
        this.gameResult = 'draw';
        this.gameResultReason = 'Stalemate';
      }
    } else if (inCheck) {
      check = true;
    }

    // Fifty-move rule
    if (this.halfMoveClock >= 100) {
      this.gameOver   = true;
      this.gameResult = 'draw';
      this.gameResultReason = '50-move rule';
    }

    // Insufficient material
    if (this._insufficientMaterial()) {
      this.gameOver   = true;
      this.gameResult = 'draw';
      this.gameResultReason = 'Insufficient material';
    }

    // Save history record
    this.history.push({
      move,
      piece,
      captured,
      notation: notation + (checkmate ? '#' : check ? '+' : ''),
      boardSnapshot: cloneBoard(this.board),
      castlingRights: JSON.parse(JSON.stringify(this.castlingRights)),
      enPassantTarget: this.enPassantTarget ? { ...this.enPassantTarget } : null,
    });

    return {
      ok: true,
      needsPromotion: false,
      move,
      piece,
      captured,
      notation: this.history[this.history.length - 1].notation,
      check,
      checkmate,
      stalemate,
      gameOver: this.gameOver,
      gameResult: this.gameResult,
      gameResultReason: this.gameResultReason,
    };
  }

  // ── Undo last move ──────────────────────────

  undo() {
    if (this.history.length === 0) return false;

    this.history.pop();

    if (this.history.length === 0) {
      // Reset to initial state
      this.reset();
      return true;
    }

    const prev = this.history[this.history.length - 1];
    this.board = cloneBoard(prev.boardSnapshot);
    this.castlingRights = JSON.parse(JSON.stringify(prev.castlingRights));
    this.enPassantTarget = prev.enPassantTarget ? { ...prev.enPassantTarget } : null;
    this.currentTurn = this.history.length % 2 === 0 ? COLOR.WHITE : COLOR.BLACK;

    // Rebuild captured arrays from history
    this.capturedByWhite = [];
    this.capturedByBlack = [];
    for (const h of this.history) {
      if (h.captured) {
        const moverColor = pieceColor(h.piece);
        if (moverColor === COLOR.WHITE) this.capturedByWhite.push(h.captured);
        else this.capturedByBlack.push(h.captured);
      }
    }

    this.gameOver = false;
    this.gameResult = null;
    this.gameResultReason = '';
    return true;
  }

  // ── Notation builder ─────────────────────────

  _buildNotation(move, piece, captured) {
    if (move.castling === 'kingSide')  return 'O-O';
    if (move.castling === 'queenSide') return 'O-O-O';

    const pieceLetter = PIECE_NAMES[piece];
    const capSymbol   = captured ? 'x' : '';
    const toSq        = squareName(move.toCol, move.toRow);
    const fromFile    = FILE_NAMES[move.fromCol];
    const promoSuffix = move.promotion ? '=' + PIECE_NAMES[move.promotion] : '';

    // Pawn: include file on capture
    if (pieceLetter === '') {
      return captured || move.enPassant
        ? `${fromFile}x${toSq}${promoSuffix}`
        : `${toSq}${promoSuffix}`;
    }
    return `${pieceLetter}${capSymbol}${toSq}${promoSuffix}`;
  }

  // ── Draw conditions ──────────────────────────

  _insufficientMaterial() {
    const pieces = [];
    for (let r = 0; r < 8; r++) {
      for (let c = 0; c < 8; c++) {
        if (this.board[r][c] !== PIECES.EMPTY) pieces.push(this.board[r][c]);
      }
    }
    if (pieces.length === 2) return true; // K vs K
    if (pieces.length === 3) {
      const nonKing = pieces.filter(p =>
        p !== PIECES.W_KING && p !== PIECES.B_KING)[0];
      const type = pieceType(nonKing);
      // K+B vs K  or  K+N vs K
      if (type === pieceType(PIECES.W_BISHOP) || type === pieceType(PIECES.W_KNIGHT)) return true;
    }
    return false;
  }

  // ── Utility: board evaluation snapshot for AI ──

  getBoardState() {
    return {
      board: cloneBoard(this.board),
      currentTurn: this.currentTurn,
      castlingRights: JSON.parse(JSON.stringify(this.castlingRights)),
      enPassantTarget: this.enPassantTarget ? { ...this.enPassantTarget } : null,
    };
  }
}
