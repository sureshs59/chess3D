/**
 * renderer.js
 * Three.js 3D chess board & piece renderer.
 * Handles: scene setup, board geometry, procedural piece meshes,
 * lighting, orbit camera, raycasting for click-picking,
 * highlight overlays, and animations.
 */

import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { PIECES, pieceColor, pieceType, COLOR } from './chess-engine.js';

// ── Colours ──────────────────────────────────────────────────────────────────
const C = {
  lightSquare:   0xf0d9b5,
  darkSquare:    0xb58863,
  whitePiece:    0xfaf0e6,
  blackPiece:    0x1a1a2e,
  whiteShine:    0xffffff,
  blackShine:    0x334466,
  highlight:     0x44cc44,   // valid move dot
  selected:      0xffdd00,   // selected square
  lastMoveFrom:  0x7eceff,
  lastMoveTo:    0x7eceff,
  check:         0xff3333,
  boardBase:     0x5c3a1e,
  boardRim:      0x3d2009,
  envLight:      0xfff4e0,
};

const SQUARE_SIZE = 1;
const BOARD_Y     = 0;
const PIECE_BASE_Y = BOARD_Y + 0.01;

// ─────────────────────────────────────────────────────────────────────────────
// Procedural piece geometry builders
// ─────────────────────────────────────────────────────────────────────────────

function lathe(points, segs = 24) {
  const v2 = points.map(([x, y]) => new THREE.Vector2(x, y));
  return new THREE.LatheGeometry(v2, segs);
}

function pawn() {
  return lathe([
    [0, 0], [0.18, 0], [0.18, 0.04], [0.13, 0.08],
    [0.09, 0.22], [0.14, 0.28], [0.16, 0.32],
    [0.16, 0.38], [0.11, 0.42], [0.08, 0.46],
    [0.13, 0.52], [0.13, 0.56], [0.09, 0.60], [0, 0.60],
  ]);
}

function knight() {
  // Knight is a box + sphere head (unique shape handled separately)
  return null;
}

function bishop() {
  return lathe([
    [0, 0], [0.18, 0], [0.18, 0.04], [0.14, 0.08],
    [0.08, 0.20], [0.10, 0.26], [0.12, 0.30],
    [0.12, 0.38], [0.07, 0.44], [0.04, 0.52],
    [0.07, 0.58], [0.06, 0.64], [0.04, 0.68],
    [0.05, 0.72], [0.03, 0.76], [0, 0.78],
  ]);
}

function rook() {
  return lathe([
    [0, 0], [0.19, 0], [0.19, 0.04], [0.15, 0.08],
    [0.10, 0.16], [0.12, 0.22], [0.13, 0.26],
    [0.13, 0.44], [0.15, 0.48], [0.18, 0.50],
    [0.18, 0.54], [0.16, 0.56], [0.16, 0.60],
  ]);
}

function queen() {
  return lathe([
    [0, 0], [0.20, 0], [0.20, 0.04], [0.15, 0.08],
    [0.09, 0.20], [0.12, 0.28], [0.13, 0.34],
    [0.13, 0.42], [0.10, 0.48], [0.06, 0.54],
    [0.10, 0.60], [0.10, 0.64], [0.08, 0.68],
    [0.10, 0.72], [0.09, 0.76], [0.07, 0.80],
    [0.09, 0.84], [0.06, 0.88], [0, 0.90],
  ]);
}

function king() {
  return lathe([
    [0, 0], [0.20, 0], [0.20, 0.04], [0.15, 0.08],
    [0.09, 0.20], [0.12, 0.28], [0.13, 0.34],
    [0.13, 0.44], [0.10, 0.50], [0.06, 0.56],
    [0.10, 0.62], [0.10, 0.66], [0.07, 0.70],
    [0.10, 0.74], [0.10, 0.78], [0.07, 0.82],
    [0.04, 0.86], [0.04, 0.94], [0, 0.94],
  ]);
}

// Knight: assembled from primitives
function buildKnightMesh(material) {
  const group = new THREE.Group();

  // Base
  const baseGeo  = lathe([[0,0],[0.18,0],[0.18,0.04],[0.13,0.08],[0.08,0.18],[0.10,0.22],[0.11,0.26],[0.11,0.30]]);
  const baseMesh = new THREE.Mesh(baseGeo, material);
  group.add(baseMesh);

  // Neck cylinder
  const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.09, 0.16, 16), material);
  neck.position.set(0, 0.38, 0);
  group.add(neck);

  // Head (elongated box)
  const head = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.22, 0.20), material);
  head.position.set(0.04, 0.56, 0);
  head.rotation.z = -0.25;
  group.add(head);

  // Snout
  const snout = new THREE.Mesh(new THREE.BoxGeometry(0.10, 0.10, 0.18), material);
  snout.position.set(0.13, 0.50, 0);
  group.add(snout);

  // Ears
  const earGeo = new THREE.ConeGeometry(0.03, 0.08, 8);
  for (const side of [-1, 1]) {
    const ear = new THREE.Mesh(earGeo, material);
    ear.position.set(0.04, 0.70, side * 0.06);
    group.add(ear);
  }

  return group;
}

// ─────────────────────────────────────────────────────────────────────────────
// ChessRenderer class
// ─────────────────────────────────────────────────────────────────────────────
export class ChessRenderer {
  constructor(canvas) {
    this.canvas = canvas;
    this._onClickCallbacks = [];
    this._animQueue = [];
    this._isAnimating = false;

    this._initRenderer();
    this._initScene();
    this._initCamera();
    this._initLights();
    this._buildBoard();
    this._initRaycaster();

    this.pieceMeshes = {};  // key: "row_col" → mesh/group
    this.overlayMeshes = []; // highlight squares

    this._bindEvents();
    this._loop();
  }

  // ── Renderer & Scene ──────────────────────────

  _initRenderer() {
    this.renderer = new THREE.WebGLRenderer({
      canvas: this.canvas,
      antialias: true,
      alpha: false,
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.1;
    this._resize();
  }

  _initScene() {
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x1a1a2e);
    this.scene.fog = new THREE.Fog(0x1a1a2e, 20, 50);
  }

  _initCamera() {
    const aspect = this.canvas.clientWidth / this.canvas.clientHeight || 1;
    this.camera = new THREE.PerspectiveCamera(45, aspect, 0.1, 100);
    this.camera.position.set(3.5, 9, 10);
    this.camera.lookAt(3.5, 0, 3.5);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.target.set(3.5, 0, 3.5);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.07;
    this.controls.minDistance = 4;
    this.controls.maxDistance = 22;
    this.controls.maxPolarAngle = Math.PI / 2 - 0.05;
    this.controls.update();
  }

  _initLights() {
    // Ambient
    const ambient = new THREE.AmbientLight(C.envLight, 0.55);
    this.scene.add(ambient);

    // Main directional (sun)
    const sun = new THREE.DirectionalLight(0xfff8e7, 1.4);
    sun.position.set(8, 14, 10);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    sun.shadow.camera.near = 0.5;
    sun.shadow.camera.far  = 50;
    sun.shadow.camera.left   = -10;
    sun.shadow.camera.right  =  10;
    sun.shadow.camera.top    =  10;
    sun.shadow.camera.bottom = -10;
    sun.shadow.bias = -0.001;
    this.scene.add(sun);

    // Fill light (opposite side)
    const fill = new THREE.DirectionalLight(0xc8d8ff, 0.45);
    fill.position.set(-6, 8, -6);
    this.scene.add(fill);

    // Rim light
    const rim = new THREE.PointLight(0x8888ff, 0.5, 30);
    rim.position.set(3.5, 6, -4);
    this.scene.add(rim);
  }

  // ── Board geometry ────────────────────────────

  _buildBoard() {
    // Board base box
    const baseGeo = new THREE.BoxGeometry(10, 0.3, 10);
    const baseMat = new THREE.MeshStandardMaterial({
      color: C.boardBase,
      roughness: 0.8,
      metalness: 0.1,
    });
    const base = new THREE.Mesh(baseGeo, baseMat);
    base.position.set(3.5, -0.15, 3.5);
    base.receiveShadow = true;
    this.scene.add(base);

    // Rim border
    const rimGeo = new THREE.BoxGeometry(10.4, 0.35, 10.4);
    const rimMat = new THREE.MeshStandardMaterial({ color: C.boardRim, roughness: 0.9 });
    const rim = new THREE.Mesh(rimGeo, rimMat);
    rim.position.set(3.5, -0.18, 3.5);
    rim.receiveShadow = true;
    this.scene.add(rim);

    // Squares
    this.squareMeshes = [];
    const lightMat = new THREE.MeshStandardMaterial({ color: C.lightSquare, roughness: 0.55, metalness: 0.05 });
    const darkMat  = new THREE.MeshStandardMaterial({ color: C.darkSquare,  roughness: 0.65, metalness: 0.05 });
    const sqGeo = new THREE.BoxGeometry(SQUARE_SIZE, 0.05, SQUARE_SIZE);

    for (let row = 0; row < 8; row++) {
      this.squareMeshes[row] = [];
      for (let col = 0; col < 8; col++) {
        const isLight = (row + col) % 2 === 0;
        const mesh = new THREE.Mesh(sqGeo, isLight ? lightMat : darkMat);
        mesh.position.set(col + 0.5, BOARD_Y, row + 0.5);
        mesh.receiveShadow = true;
        mesh.userData = { type: 'square', row, col };
        this.scene.add(mesh);
        this.squareMeshes[row][col] = mesh;
      }
    }

    // Coordinate labels (simple sprites)
    this._addBoardLabels();

    // Subtle grid lines
    const lineMat = new THREE.LineBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.08 });
    for (let i = 0; i <= 8; i++) {
      const hGeo = new THREE.BufferGeometry().setFromPoints([
        new THREE.Vector3(0, 0.03, i), new THREE.Vector3(8, 0.03, i)
      ]);
      const vGeo = new THREE.BufferGeometry().setFromPoints([
        new THREE.Vector3(i, 0.03, 0), new THREE.Vector3(i, 0.03, 8)
      ]);
      this.scene.add(new THREE.Line(hGeo, lineMat));
      this.scene.add(new THREE.Line(vGeo, lineMat));
    }
  }

  _addBoardLabels() {
    const files = ['a','b','c','d','e','f','g','h'];
    const ranks = ['1','2','3','4','5','6','7','8'];
    // Labels are rendered as canvas sprites for crisp text
    const makeSprite = (text, x, z) => {
      const canvas = document.createElement('canvas');
      canvas.width = 64; canvas.height = 64;
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = 'rgba(0,0,0,0)';
      ctx.fillRect(0, 0, 64, 64);
      ctx.font = 'bold 36px Arial';
      ctx.fillStyle = '#c8a97e';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(text, 32, 32);
      const tex = new THREE.CanvasTexture(canvas);
      const mat = new THREE.SpriteMaterial({ map: tex, transparent: true });
      const sprite = new THREE.Sprite(mat);
      sprite.scale.set(0.45, 0.45, 1);
      sprite.position.set(x, 0.04, z);
      this.scene.add(sprite);
    };
    for (let i = 0; i < 8; i++) {
      makeSprite(files[i], i + 0.5, -0.45);
      makeSprite(ranks[i], -0.45, i + 0.5);
    }
  }

  // ── Materials ──────────────────────────────────

  _pieceMaterial(color, forShadow = false) {
    if (color === COLOR.WHITE) {
      return new THREE.MeshStandardMaterial({
        color: C.whitePiece,
        roughness: 0.3,
        metalness: 0.05,
        envMapIntensity: 0.8,
      });
    }
    return new THREE.MeshStandardMaterial({
      color: C.blackPiece,
      roughness: 0.35,
      metalness: 0.15,
      envMapIntensity: 0.6,
    });
  }

  // ── Piece mesh builder ────────────────────────

  _buildPieceMesh(piece) {
    const color = pieceColor(piece);
    const type  = pieceType(piece);
    const mat   = this._pieceMaterial(color);

    let mesh;

    const PIECE_TYPES = { PAWN:1, KNIGHT:2, BISHOP:3, ROOK:4, QUEEN:5, KING:6 };

    switch (type) {
      case PIECE_TYPES.PAWN: {
        const geo = pawn();
        mesh = new THREE.Mesh(geo, mat);
        break;
      }
      case PIECE_TYPES.KNIGHT: {
        mesh = buildKnightMesh(mat);
        break;
      }
      case PIECE_TYPES.BISHOP: {
        const geo = bishop();
        mesh = new THREE.Mesh(geo, mat);
        break;
      }
      case PIECE_TYPES.ROOK: {
        const geo = rook();
        mesh = new THREE.Mesh(geo, mat);
        // Add battlements
        const battleGeo = new THREE.BoxGeometry(0.06, 0.06, 0.06);
        const battleMat = mat.clone();
        for (let i = 0; i < 4; i++) {
          const angle = (i / 4) * Math.PI * 2;
          const b = new THREE.Mesh(battleGeo, battleMat);
          b.position.set(Math.cos(angle) * 0.12, 0.66, Math.sin(angle) * 0.12);
          mesh.add(b);
        }
        break;
      }
      case PIECE_TYPES.QUEEN: {
        const geo = queen();
        mesh = new THREE.Mesh(geo, mat);
        // Crown spheres
        const crownGeo = new THREE.SphereGeometry(0.04, 8, 8);
        for (let i = 0; i < 5; i++) {
          const angle = (i / 5) * Math.PI * 2;
          const c = new THREE.Mesh(crownGeo, mat.clone());
          c.position.set(Math.cos(angle) * 0.08, 0.95, Math.sin(angle) * 0.08);
          mesh.add(c);
        }
        break;
      }
      case PIECE_TYPES.KING: {
        const geo = king();
        mesh = new THREE.Mesh(geo, mat);
        // Cross on top
        const vBar = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.14, 0.05), mat.clone());
        vBar.position.set(0, 1.02, 0);
        const hBar = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.05, 0.05), mat.clone());
        hBar.position.set(0, 1.07, 0);
        mesh.add(vBar, hBar);
        break;
      }
      default: {
        // Fallback sphere
        mesh = new THREE.Mesh(new THREE.SphereGeometry(0.2, 12, 12), mat);
      }
    }

    // Enable shadows on all children
    mesh.traverse(child => {
      if (child.isMesh) {
        child.castShadow    = true;
        child.receiveShadow = true;
      }
    });

    return mesh;
  }

  // ── Place all pieces ──────────────────────────

  placePieces(board) {
    // Remove existing piece meshes
    Object.values(this.pieceMeshes).forEach(m => this.scene.remove(m));
    this.pieceMeshes = {};

    for (let row = 0; row < 8; row++) {
      for (let col = 0; col < 8; col++) {
        const piece = board[row][col];
        if (piece === 0) continue;
        this._addPieceMesh(piece, row, col);
      }
    }
  }

  _addPieceMesh(piece, row, col) {
    const mesh = this._buildPieceMesh(piece);
    mesh.position.set(col + 0.5, PIECE_BASE_Y, row + 0.5);
    mesh.userData = { type: 'piece', row, col, piece };
    this.scene.add(mesh);
    this.pieceMeshes[`${row}_${col}`] = mesh;
    return mesh;
  }

  removePieceAt(row, col) {
    const key = `${row}_${col}`;
    if (this.pieceMeshes[key]) {
      this.scene.remove(this.pieceMeshes[key]);
      delete this.pieceMeshes[key];
    }
  }

  // ── Animated move ─────────────────────────────

  animateMove(fromRow, fromCol, toRow, toCol, onComplete) {
    const key = `${fromRow}_${fromCol}`;
    const mesh = this.pieceMeshes[key];
    if (!mesh) { onComplete?.(); return; }

    // Remove captured piece immediately (with a little scale-down)
    const capturedKey = `${toRow}_${toCol}`;
    if (this.pieceMeshes[capturedKey]) {
      const cap = this.pieceMeshes[capturedKey];
      this.scene.remove(cap);
      delete this.pieceMeshes[capturedKey];
    }

    const startX = mesh.position.x;
    const startZ = mesh.position.z;
    const endX   = toCol + 0.5;
    const endZ   = toRow + 0.5;
    const arcH   = 1.2;
    const duration = 380; // ms
    const startTime = performance.now();

    const animate = (now) => {
      const t = Math.min((now - startTime) / duration, 1);
      const ease = t < 0.5 ? 2 * t * t : -1 + (4 - 2 * t) * t; // ease-in-out

      mesh.position.x = startX + (endX - startX) * ease;
      mesh.position.z = startZ + (endZ - startZ) * ease;
      // Arc
      mesh.position.y = PIECE_BASE_Y + Math.sin(t * Math.PI) * arcH;

      if (t < 1) {
        requestAnimationFrame(animate);
      } else {
        mesh.position.set(endX, PIECE_BASE_Y, endZ);
        // Update registry
        delete this.pieceMeshes[key];
        mesh.userData.row = toRow;
        mesh.userData.col = toCol;
        this.pieceMeshes[`${toRow}_${toCol}`] = mesh;
        onComplete?.();
      }
    };
    requestAnimationFrame(animate);
  }

  // Instantly move (for undo / reset)
  teleportPiece(fromRow, fromCol, toRow, toCol) {
    const key = `${fromRow}_${fromCol}`;
    const mesh = this.pieceMeshes[key];
    if (!mesh) return;
    mesh.position.set(toCol + 0.5, PIECE_BASE_Y, toRow + 0.5);
    mesh.userData.row = toRow;
    mesh.userData.col = toCol;
    delete this.pieceMeshes[key];
    this.pieceMeshes[`${toRow}_${toCol}`] = mesh;
  }

  // ── Highlight overlays ────────────────────────

  clearHighlights() {
    this.overlayMeshes.forEach(m => this.scene.remove(m));
    this.overlayMeshes = [];
    // Reset square emissive
    for (let r = 0; r < 8; r++) {
      for (let c = 0; c < 8; c++) {
        this.squareMeshes[r][c].material.emissive?.setHex(0x000000);
      }
    }
  }

  highlightSelected(row, col) {
    this._tintSquare(row, col, C.selected, 0.45);
  }

  highlightMoves(moves) {
    moves.forEach(({ toRow, toCol, isCapture }) => {
      if (isCapture) {
        this._tintSquare(toRow, toCol, C.check, 0.35);
      } else {
        this._addDot(toRow, toCol);
      }
    });
  }

  highlightLastMove(fromRow, fromCol, toRow, toCol) {
    this._tintSquare(fromRow, fromCol, C.lastMoveFrom, 0.30);
    this._tintSquare(toRow,   toCol,   C.lastMoveTo,   0.30);
  }

  highlightCheck(row, col) {
    this._tintSquare(row, col, C.check, 0.55);
  }

  _tintSquare(row, col, color, intensity) {
    const sq = this.squareMeshes[row][col];
    const overlay = new THREE.Mesh(
      new THREE.PlaneGeometry(SQUARE_SIZE * 0.98, SQUARE_SIZE * 0.98),
      new THREE.MeshBasicMaterial({
        color, transparent: true, opacity: intensity,
        depthWrite: false, side: THREE.DoubleSide,
      })
    );
    overlay.rotation.x = -Math.PI / 2;
    overlay.position.set(col + 0.5, BOARD_Y + 0.04, row + 0.5);
    overlay.userData.type = 'overlay';
    this.scene.add(overlay);
    this.overlayMeshes.push(overlay);
  }

  _addDot(row, col) {
    const dot = new THREE.Mesh(
      new THREE.CircleGeometry(0.18, 20),
      new THREE.MeshBasicMaterial({
        color: C.highlight, transparent: true, opacity: 0.75,
        depthWrite: false, side: THREE.DoubleSide,
      })
    );
    dot.rotation.x = -Math.PI / 2;
    dot.position.set(col + 0.5, BOARD_Y + 0.04, row + 0.5);
    dot.userData.type = 'overlay';
    this.scene.add(dot);
    this.overlayMeshes.push(dot);
  }

  // ── Raycasting ────────────────────────────────

  _initRaycaster() {
    this.raycaster = new THREE.Raycaster();
    this.pointer   = new THREE.Vector2();
    this._pointerDown = null; // track mouse down position to avoid drag-clicks
  }

  _bindEvents() {
    window.addEventListener('resize', () => this._resize());

    this.renderer.domElement.addEventListener('pointerdown', (e) => {
      this._pointerDown = { x: e.clientX, y: e.clientY };
    });

    this.renderer.domElement.addEventListener('pointerup', (e) => {
      if (!this._pointerDown) return;
      const dx = e.clientX - this._pointerDown.x;
      const dy = e.clientY - this._pointerDown.y;
      this._pointerDown = null;
      // Only fire click if not a drag
      if (Math.sqrt(dx * dx + dy * dy) > 5) return;
      this._handleClick(e);
    });
  }

  _handleClick(event) {
    const rect = this.renderer.domElement.getBoundingClientRect();
    this.pointer.x = ((event.clientX - rect.left) / rect.width)  *  2 - 1;
    this.pointer.y = ((event.clientY - rect.top)  / rect.height) * -2 + 1;

    this.raycaster.setFromCamera(this.pointer, this.camera);

    // Test squares first (larger targets), excluding overlay planes
    const squareTargets = [];
    for (let r = 0; r < 8; r++) {
      for (let c = 0; c < 8; c++) squareTargets.push(this.squareMeshes[r][c]);
    }

    const sqIntersects = this.raycaster.intersectObjects(squareTargets);
    if (sqIntersects.length > 0) {
      const ud = sqIntersects[0].object.userData;
      if (ud.type === 'square') {
        this._onClickCallbacks.forEach(cb => cb({ row: ud.row, col: ud.col }));
        return;
      }
    }

    // Test piece meshes (may have children from groups)
    const pieceTargets = [];
    Object.values(this.pieceMeshes).forEach(m => {
      if (m.isMesh) pieceTargets.push(m);
      else m.traverse(c => { if (c.isMesh) pieceTargets.push(c); });
    });

    const pIntersects = this.raycaster.intersectObjects(pieceTargets);
    if (pIntersects.length > 0) {
      const hitId = pIntersects[0].object.id;
      // Find which registered mesh owns this hit child
      for (const [key, mesh] of Object.entries(this.pieceMeshes)) {
        const owns = mesh.isMesh
          ? mesh.id === hitId
          : !!mesh.getObjectById(hitId);
        if (owns) {
          const [row, col] = key.split('_').map(Number);
          this._onClickCallbacks.forEach(cb => cb({ row, col }));
          return;
        }
      }
    }
  }

  onClick(callback) {
    this._onClickCallbacks.push(callback);
  }

  // ── Camera helpers ────────────────────────────

  /**
   * Flip camera perspective for black player.
   */
  setCameraForColor(color) {
    const target = new THREE.Vector3(3.5, 0, 3.5);
    if (color === COLOR.WHITE) {
      this.camera.position.set(3.5, 9, 10);
    } else {
      this.camera.position.set(3.5, 9, -3);
    }
    this.camera.lookAt(target);
    this.controls.target.copy(target);
    this.controls.update();
  }

  // ── Resize ────────────────────────────────────

  _resize() {
    const w = this.canvas.clientWidth;
    const h = this.canvas.clientHeight;
    this.renderer.setSize(w, h, false);
    if (this.camera) {
      this.camera.aspect = w / h;
      this.camera.updateProjectionMatrix();
    }
  }

  // ── Render loop ───────────────────────────────

  _loop() {
    const tick = () => {
      requestAnimationFrame(tick);
      this.controls?.update();
      this._animateOverlays();
      this.renderer.render(this.scene, this.camera);
    };
    tick();
  }

  _animateOverlays() {
    const t = performance.now() * 0.002;
    this.overlayMeshes.forEach((m, i) => {
      if (m.material && m.geometry.type === 'CircleGeometry') {
        m.material.opacity = 0.55 + 0.2 * Math.sin(t + i);
      }
    });
  }

  // ── Particle burst for capture ────────────────

  spawnCaptureParticles(row, col) {
    const count  = 18;
    const geo    = new THREE.BufferGeometry();
    const pos    = new Float32Array(count * 3);
    const cx = col + 0.5, cy = PIECE_BASE_Y + 0.3, cz = row + 0.5;
    for (let i = 0; i < count; i++) {
      pos[i * 3]     = cx + (Math.random() - 0.5) * 0.3;
      pos[i * 3 + 1] = cy;
      pos[i * 3 + 2] = cz + (Math.random() - 0.5) * 0.3;
    }
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    const mat = new THREE.PointsMaterial({ color: 0xffcc33, size: 0.08, transparent: true });
    const points = new THREE.Points(geo, mat);
    this.scene.add(points);

    const velocities = Array.from({ length: count }, () => ({
      x: (Math.random() - 0.5) * 0.06,
      y: Math.random() * 0.08 + 0.02,
      z: (Math.random() - 0.5) * 0.06,
    }));

    let frame = 0;
    const update = () => {
      frame++;
      const positions = points.geometry.attributes.position.array;
      for (let i = 0; i < count; i++) {
        positions[i * 3]     += velocities[i].x;
        positions[i * 3 + 1] += velocities[i].y;
        positions[i * 3 + 2] += velocities[i].z;
        velocities[i].y -= 0.003;
      }
      points.geometry.attributes.position.needsUpdate = true;
      mat.opacity = Math.max(0, 1 - frame / 40);
      if (frame < 40) requestAnimationFrame(update);
      else this.scene.remove(points);
    };
    requestAnimationFrame(update);
  }

  // ── Utility ───────────────────────────────────

  dispose() {
    this.renderer.dispose();
    this.controls.dispose();
  }
}
