// Contour lines behind the app. Drawn once on a 560×980 canvas, never redrawn.
const W = 560, H = 980, STEP = 6;
const height = (x: number, y: number) =>
  Math.sin(x * .012 + 1) * 1.1 + Math.cos(y * .011 - x * .005) * 1.2 + Math.sin((x + y) * .016) * .5 + Math.cos(x * .02 - y * .012) * .35;

export function drawTopo(canvas: HTMLCanvasElement) {
  const g = canvas.getContext('2d');
  if (!g) return;
  for (let n = 0; n < 17; n++) {
    const level = -2.4 + n * .3;
    g.beginPath();
    for (let x = 0; x < W; x += STEP) for (let y = 0; y < H; y += STEP) {
      // marching squares: join the two points where this level crosses the cell's edges
      const p: [number, number][] = [[x, y], [x + STEP, y], [x + STEP, y + STEP], [x, y + STEP]];
      const v = p.map(([a, b]) => height(a, b) - level);
      const hits: [number, number][] = [];
      for (let i = 0; i < 4; i++) {
        const j = (i + 1) % 4, a = v[i]!, b = v[j]!;
        if ((a > 0) === (b > 0)) continue;
        const t = a / (a - b);
        hits.push([p[i]![0] + (p[j]![0] - p[i]![0]) * t, p[i]![1] + (p[j]![1] - p[i]![1]) * t]);
      }
      if (hits.length > 1) { g.moveTo(...hits[0]!); g.lineTo(...hits[1]!); }
    }
    g.strokeStyle = n % 4 ? 'rgba(233,231,223,.08)' : 'rgba(233,231,223,.18)';
    g.stroke();
  }
}
