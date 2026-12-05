export function pySum(xs: Iterable<number>): number {
    let f = 0;
    let c = 0;
    for (const x of xs) {
        const t = f + x;
        if (Math.abs(f) >= Math.abs(x)) c += f - t + x;
        else c += x - t + f;
        f = t;
    }
    if (c && Number.isFinite(c)) f += c;
    return f;
}

export function pyRound(x: number, ndigits?: number): number {
    const r = roundDigits(x, ndigits ?? 0);
    return ndigits === undefined && r === 0 ? 0 : r;
}

function roundNegative(x: number, k: number): number {
    const ax = Math.abs(x);
    const [intPart, frac = ""] = Number.isInteger(ax) ? [BigInt(ax).toString()] : ax.toFixed(100).split(".");
    const scale = BigInt(10) ** BigInt(k);
    const whole = BigInt(intPart);
    let q = whole / scale;
    const twice = (whole % scale) * BigInt(2);
    const fracNonZero = /[1-9]/.test(frac);
    if (twice > scale || (twice === scale && (fracNonZero || q % BigInt(2) === BigInt(1)))) q += BigInt(1);
    const r = Number(q * scale);
    return x < 0 ? -r : r;
}

function roundDigits(x: number, ndigits: number): number {
    if (!Number.isFinite(x) || x === 0) return x;
    if (ndigits < 0) return roundNegative(x, -ndigits);
    const ax = Math.abs(x);
    if (ax >= 1e21 || ndigits > 99) return x;
    const exact = ax.toFixed(100);
    const dot = exact.indexOf(".");
    const tail = exact.slice(dot + 1 + ndigits);
    let s = ax.toFixed(ndigits);
    if (tail[0] === "5" && /^0*$/.test(tail.slice(1))) {
        const down = exact.slice(0, dot + 1 + ndigits).replace(/\.$/, "");
        const lastDigit = Number(down[down.length - 1]);
        if (lastDigit % 2 === 0) s = down;
    }
    const r = Number(s);
    return x < 0 ? -r : r;
}
