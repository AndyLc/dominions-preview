// Seeded PRNG (Mulberry32) & Authentic Dominions 6 Open-Ended DRN Dice

export class SeededRNG {
  constructor(seed = Date.now()) {
    this.seed = (seed >>> 0) || 1;
    this.state = this.seed;
  }

  next() {
    let t = (this.state += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  int(min, max) {
    return min + Math.floor(this.next() * (max - min + 1));
  }

  d6() {
    return 1 + Math.floor(this.next() * 6);
  }

  /**
   * Single Dominions open-ended die (drn):
   * Roll 1d6. If 1-5, keep value. If 6, count as 5 and roll again, adding result.
   * Repeat as long as 6s keep coming (capped at 12 explosions).
   */
  drnSingle() {
    let total = 0;
    let explosions = 0;
    while (explosions < 12) {
      const r = this.d6();
      if (r === 6) {
        total += 5;
        explosions++;
      } else {
        total += r;
        break;
      }
    }
    return total;
  }

  /**
   * Dominions Random Number (DRN): sum of two open-ended dice (2d6 exploding on 6 -> 5+reroll).
   * Returns { total, d1, d2 } when detailed=true, or numeric total by default.
   */
  drn(detailed = false) {
    const d1 = this.drnSingle();
    const d2 = this.drnSingle();
    if (detailed) return { total: d1 + d2, d1, d2 };
    return d1 + d2;
  }

  chance(prob) {
    return this.next() < prob;
  }

  pick(arr) {
    if (!arr || arr.length === 0) return null;
    return arr[Math.floor(this.next() * arr.length)];
  }

  shuffle(arr) {
    const copy = arr.slice();
    for (let i = copy.length - 1; i > 0; i--) {
      const j = Math.floor(this.next() * (i + 1));
      [copy[i], copy[j]] = [copy[j], copy[i]];
    }
    return copy;
  }

  range(min, max) {
    return min + this.next() * (max - min);
  }
}

export const defaultRng = new SeededRNG(0xA54E7091);
