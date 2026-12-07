import { BOARD_AREA, BOARD_SIZE } from './fastBoard';

/** The eight symmetries of a square board: four rotations, each optionally mirrored. */
export const NUM_SYMMETRIES = 8;

let symPosMapBoardArea = 0;
let SYM_POS_MAP: Int16Array<ArrayBufferLike> = new Int16Array(0);

const buildSymPosMap = (): Int16Array<ArrayBufferLike> => {
  const n = BOARD_SIZE;
  const map = new Int16Array(NUM_SYMMETRIES * BOARD_AREA);
  for (let sym = 0; sym < NUM_SYMMETRIES; sym++) {
    const symOff = sym * BOARD_AREA;
    const mirror = sym >= 4;
    const rot = sym & 3;
    for (let y = 0; y < n; y++) {
      for (let x = 0; x < n; x++) {
        const sx = mirror ? n - 1 - x : x;
        const sy = y;
        let tx: number;
        let ty: number;
        if (rot === 0) {
          tx = sx;
          ty = sy;
        } else if (rot === 1) {
          tx = sy;
          ty = n - 1 - sx;
        } else if (rot === 2) {
          tx = n - 1 - sx;
          ty = n - 1 - sy;
        } else {
          tx = n - 1 - sy;
          ty = sx;
        }
        map[symOff + y * n + x] = ty * n + tx;
      }
    }
  }
  return map;
};

/**
 * Where each point goes under each symmetry: `map[sym * BOARD_AREA + p]` for the
 * current board size, rebuilt when the size changes.
 */
export const getSymPosMap = (): Int16Array<ArrayBufferLike> => {
  const expectedSize = NUM_SYMMETRIES * BOARD_AREA;
  if (symPosMapBoardArea !== BOARD_AREA || SYM_POS_MAP.length !== expectedSize) {
    SYM_POS_MAP = buildSymPosMap();
    symPosMapBoardArea = BOARD_AREA;
  }
  return SYM_POS_MAP;
};
