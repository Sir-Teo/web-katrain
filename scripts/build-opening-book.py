#!/usr/bin/env python3
"""Cuts a slice of a KataGo 9x9 opening book down to one small file.

    curl -L https://katagobooks.org/downloads/book9x9jp-20260226.tar.gz \\
      | python3 -I scripts/build-opening-book.py --komi 6 public/books/9x9-territory.bin
    curl -L https://katagobooks.org/downloads/book9x9tt-20260226.tar.gz \\
      | python3 -I scripts/build-opening-book.py --komi 7 public/books/9x9-area.bin

The books (Copyright 2026 David J Wu, licence in public/books/LICENSE.txt) hold
over five million positions each, one small web page per position. This keeps
the positions with the most search behind them. src/utils/openingBook.ts reads
the result; the format is described there.
"""
import argparse, heapq, json, re, struct, sys, zlib

SIZE = 9
AREA = SIZE * SIZE
PASS = AREA
MAX_MOVES = 8
# Moves worse than this are left out: the book lists them only as refuted.
MAX_LOSS = 6.0

VISITS = re.compile(rb"'v':(\d+)")
MOVE = re.compile(
    r"\{'(?:xy':\[\[(\d),(\d)\]|move':'(\w+)').*?'wl':(-?[\d.eE+-]+),'ssM':(-?[\d.eE+-]+).*?'av':(\d+)")

SYMMETRIES = [
    [(x, y), (SIZE - 1 - x, y), (x, SIZE - 1 - y), (SIZE - 1 - x, SIZE - 1 - y),
     (y, x), (SIZE - 1 - y, x), (y, SIZE - 1 - x), (SIZE - 1 - y, SIZE - 1 - x)]
    for y in range(SIZE) for x in range(SIZE)
]
# MAPS[s][p]: where point p goes under symmetry s.
MAPS = [[SYMMETRIES[p][s][1] * SIZE + SYMMETRIES[p][s][0] for p in range(AREA)] for s in range(8)]
NEIGHBOURS = [[(y + dy) * SIZE + x + dx for dx, dy in ((1, 0), (-1, 0), (0, 1), (0, -1))
               if 0 <= x + dx < SIZE and 0 <= y + dy < SIZE] for y in range(SIZE) for x in range(SIZE)]


def tar_files(stream):
    inflate = zlib.decompressobj(31)
    data, at = b'', 0

    def fill(need):
        nonlocal data, at
        while len(data) - at < need:
            chunk = stream.read(1 << 22)
            if not chunk:
                return False
            data, at = data[at:] + inflate.decompress(chunk), 0
        return True

    while fill(512):
        header = data[at:at + 512]
        name = header[:100].rstrip(b'\0')
        if not name:
            return
        size = int(header[124:136].strip(b'\0 ') or b'0', 8)
        total = 512 + (size + 511) // 512 * 512
        if not fill(total):
            sys.exit('The archive is cut short')
        yield name, data[at + 512:at + 512 + size]
        at += total
    sys.exit('The archive is cut short')


def position_hash(text):
    """cyrb53's two halves, as src/utils/openingBook.ts computes them; 40 bits."""
    h1, h2 = 0xdeadbeef, 0x41c6ce57
    for c in text.encode():
        h1 = ((h1 ^ c) * 2654435761) & 0xffffffff
        h2 = ((h2 ^ c) * 1597334677) & 0xffffffff
    h1 = ((h1 ^ (h1 >> 16)) * 2246822507) & 0xffffffff
    h1 ^= ((h2 ^ (h2 >> 13)) * 3266489909) & 0xffffffff
    h2 = ((h2 ^ (h2 >> 16)) * 2246822507) & 0xffffffff
    h2 ^= ((h1 ^ (h1 >> 13)) * 3266489909) & 0xffffffff
    return ((h2 & 0xff) << 32) | h1


def canonical(board):
    """The smallest of the eight orientations, and the symmetry that gives it."""
    best = None
    for s in range(8):
        out = [''] * AREA
        for p in range(AREA):
            out[MAPS[s][p]] = board[p]
        text = ''.join(out)
        if best is None or text < best[0]:
            best = (text, s)
    return best


def may_be_ko(board, player):
    """
    True when `player` could be barred from a point by a ko: the page does not
    say, and the same stones without the ko are another position.
    """
    other = '2' if player == '1' else '1'
    for p in range(AREA):
        if board[p] != '0' or any(board[n] != other for n in NEIGHBOURS[p]):
            continue
        single = [n for n in NEIGHBOURS[p]
                  if all(board[m] == player or m == p for m in NEIGHBOURS[n])]
        if len(single) == 1:
            return True
    return False


def field(text, name):
    start = text.index(f'const {name} = ') + len(name) + 9
    return text[start:text.index(';', start)]


def parse(text):
    player = field(text, 'nextPla')
    board = field(text, 'board').strip('[],').replace(',', '')
    if len(board) != AREA or may_be_ko(board, player):
        return None
    sign = -1 if player == '1' else 1  # the pages hold White's figures
    moves = []
    for x, y, other, wl, lead, visits in MOVE.findall(text[text.index('const moves'):]):
        if other == 'other':
            continue
        point = PASS if other == 'pass' else int(y) * SIZE + int(x)
        moves.append((point, sign * float(wl), sign * float(lead), int(visits)))
    if not moves:
        return None
    best = moves[0]
    canon, s = canonical(board)
    kept = [m for m in moves if m is best or best[2] - m[2] <= MAX_LOSS][:MAX_MOVES]
    body = bytes([len(kept)]) + struct.pack('<h', round(best[2] * 100))
    for point, wl, lead, _ in kept:
        loss = max(0, min(255, round((best[2] - lead) * 40)))
        body += bytes([PASS if point == PASS else MAPS[s][point], round((1 + wl) * 100), loss])
    return position_hash(player + canon), body


def varint(value):
    out = bytearray()
    while value > 127:
        out.append(value & 127 | 128)
        value >>= 7
    return bytes(out + bytes([value]))


def main():
    args = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    args.add_argument('out')
    args.add_argument('--komi', type=float, required=True)
    args.add_argument('--positions', type=int, default=80000)
    args = args.parse_args()

    # A min-heap of the most searched pages seen so far, a little over what is
    # asked for since some are dropped below.
    room = args.positions * 5 // 4
    heap, seen = [], 0
    for name, page in tar_files(sys.stdin.buffer):
        if not name.endswith(b'.html') or b'const nextPla' not in page:
            continue
        seen += 1
        entry = (sum(map(int, VISITS.findall(page))), page)
        if len(heap) < room:
            heapq.heappush(heap, entry)
        elif entry[0] > heap[0][0]:
            heapq.heapreplace(heap, entry)
        if seen % 1000000 == 0:
            print(f'{seen:,} positions read', file=sys.stderr, flush=True)

    records, fewest = {}, 0
    for visits, page in sorted(heap, reverse=True):
        if len(records) == args.positions:
            break
        parsed = parse(page.decode())
        if parsed and parsed[0] not in records:
            records[parsed[0]] = parsed[1]
            fewest = visits
    keys = sorted(records)
    deltas = b''.join(varint(key - previous) for previous, key in zip([0] + keys, keys))
    data = b'KGB1' + struct.pack('<fII', args.komi, len(keys), len(deltas)) + deltas + b''.join(records[k] for k in keys)
    with open(args.out, 'wb') as file:
        file.write(data)
    print(json.dumps(dict(read=seen, kept=len(keys), fewest_visits=fewest, bytes=len(data), gzip=len(zlib.compress(data, 9)))))


if __name__ == '__main__':
    main()
