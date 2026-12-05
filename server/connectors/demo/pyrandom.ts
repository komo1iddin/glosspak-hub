import "server-only";

import { createHash } from "node:crypto";

const N = 624;
const M = 397;
const MATRIX_A = 0x9908b0df;
const UPPER_MASK = 0x80000000;
const LOWER_MASK = 0x7fffffff;

export class PyRandom {
    private mt = new Uint32Array(N);
    private mti = N + 1;

    constructor(seed: string) {
        this.seedString(seed);
    }

    private seedString(s: string): void {
        const bytes = Buffer.from(s, "utf8");
        const all = Buffer.concat([bytes, createHash("sha512").update(bytes).digest()]);
        let n = BigInt("0x" + all.toString("hex"));
        const key: number[] = [];
        while (n > BigInt(0)) {
            key.push(Number(n & BigInt(0xffffffff)));
            n >>= BigInt(32);
        }
        if (!key.length) key.push(0);
        this.initByArray(key);
    }

    private initGenrand(s: number): void {
        const mt = this.mt;
        mt[0] = s >>> 0;
        for (let i = 1; i < N; i++) {
            const prev = mt[i - 1] ^ (mt[i - 1] >>> 30);
            mt[i] = (Math.imul(1812433253, prev) + i) >>> 0;
        }
        this.mti = N;
    }

    private initByArray(key: number[]): void {
        const mt = this.mt;
        this.initGenrand(19650218);
        let i = 1;
        let j = 0;
        for (let k = Math.max(N, key.length); k; k--) {
            const prev = mt[i - 1] ^ (mt[i - 1] >>> 30);
            mt[i] = ((mt[i] ^ Math.imul(prev, 1664525)) + key[j] + j) >>> 0;
            i++;
            j++;
            if (i >= N) {
                mt[0] = mt[N - 1];
                i = 1;
            }
            if (j >= key.length) j = 0;
        }
        for (let k = N - 1; k; k--) {
            const prev = mt[i - 1] ^ (mt[i - 1] >>> 30);
            mt[i] = ((mt[i] ^ Math.imul(prev, 1566083941)) - i) >>> 0;
            i++;
            if (i >= N) {
                mt[0] = mt[N - 1];
                i = 1;
            }
        }
        mt[0] = 0x80000000;
    }

    private genrandUint32(): number {
        const mt = this.mt;
        let y: number;
        if (this.mti >= N) {
            let kk = 0;
            for (; kk < N - M; kk++) {
                y = (mt[kk] & UPPER_MASK) | (mt[kk + 1] & LOWER_MASK);
                mt[kk] = mt[kk + M] ^ (y >>> 1) ^ (y & 1 ? MATRIX_A : 0);
            }
            for (; kk < N - 1; kk++) {
                y = (mt[kk] & UPPER_MASK) | (mt[kk + 1] & LOWER_MASK);
                mt[kk] = mt[kk + (M - N)] ^ (y >>> 1) ^ (y & 1 ? MATRIX_A : 0);
            }
            y = (mt[N - 1] & UPPER_MASK) | (mt[0] & LOWER_MASK);
            mt[N - 1] = mt[M - 1] ^ (y >>> 1) ^ (y & 1 ? MATRIX_A : 0);
            this.mti = 0;
        }
        y = mt[this.mti++];
        y ^= y >>> 11;
        y ^= (y << 7) & 0x9d2c5680;
        y ^= (y << 15) & 0xefc60000;
        y ^= y >>> 18;
        return y >>> 0;
    }

    random(): number {
        const a = this.genrandUint32() >>> 5;
        const b = this.genrandUint32() >>> 6;
        return (a * 67108864.0 + b) * (1.0 / 9007199254740992.0);
    }

    uniform(a: number, b: number): number {
        return a + (b - a) * this.random();
    }
}
