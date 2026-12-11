// Risk management advice for an open alert, from where price is now in R:
// 1R = the distance from entry to stop. +1R means the trade has made as much as it risked.
import { price } from "@/lib/format";

export type RiskTone = "danger" | "hold" | "protect" | "profit";
export type RiskAdvice = { r: number; tone: RiskTone; action: string; detail: string };

export function riskAdvice(side: number, entry: number, stop: number, target: number, px: number): RiskAdvice | null {
  const risk = Math.abs(entry - stop);
  if (!risk || !px) return null;
  // Rounded to the 0.1R the page shows, so "+0.5R" never sits next to advice meant for under 0.5R.
  const r = Math.round(((side * (px - entry)) / risk) * 10) / 10;
  const toTarget = (side * (px - entry)) / (side * (target - entry)); // 1 = at target
  const plus1R = entry + side * risk;

  if (toTarget >= 0.8) {
    return { r, tone: "profit", action: "Take most profit",
      detail: `Price is ${Math.round(toTarget * 100)}% of the way to target ${price(target)}. Take most of the position off and let the rest run with a tight stop.` };
  }
  if (r >= 2) {
    return { r, tone: "profit", action: "Take ½ · SL → +1R",
      detail: `Up 2R. Take half the position and trail the stop to +1R (${price(plus1R)}), so the rest can't turn into a loss.` };
  }
  if (r >= 1) {
    return { r, tone: "profit", action: "Take ⅓ · SL → BE",
      detail: `Up 1R: the trade has made what it risked. Take a third off and move the stop to break-even (${price(entry)}).` };
  }
  if (r >= 0.5) {
    return { r, tone: "protect", action: "SL → BE",
      detail: `Up half the risk. Move the stop to your entry (${price(entry)}): worst case you get out flat.` };
  }
  if (r <= -0.75) {
    return { r, tone: "danger", action: "Near stop · don't add",
      detail: `Price is close to the stop ${price(stop)}. Keep the stop where it is: don't widen it and don't average down.` };
  }
  return { r, tone: "hold", action: "Hold",
    detail: `Still inside the plan. Keep the stop at ${price(stop)} and the target at ${price(target)}.` };
}

/**
 * A crypto ladder trade (fresh:crypto): the worker moves the stop itself from the best price reached
 * (+1R → stop +0.5R, then up 0.5R for every 0.5R), so show the stop it holds now, not generic advice.
 * R is measured from the first stop (stop0); stop is the one in force.
 */
export function ladderAdvice(side: number, entry: number, stop0: number, stop: number, px: number): RiskAdvice | null {
  const risk = Math.abs(entry - stop0);
  if (!risk || !px) return null;
  const r = Math.round(((side * (px - entry)) / risk) * 10) / 10;
  const stopR = Math.round(((side * (stop - entry)) / risk) * 10) / 10;
  const sl = `${stopR >= 0 ? "+" : ""}${stopR.toFixed(1)}R`;
  if (stopR > 0) {
    return { r, tone: "profit", action: `SL ${sl} · ladder`,
      detail: `The stop has moved up to ${sl} (${price(stop)}): this trade can no longer lose. It moves up another 0.5R for every 0.5R the price gains; there is no fixed target.` };
  }
  if (stopR === 0) {
    return { r, tone: "protect", action: "SL BE · ladder",
      detail: `The stop is at entry (${price(stop)}). It moves up 0.5R for every 0.5R the price gains.` };
  }
  if (r <= -0.75) {
    return { r, tone: "danger", action: "Near stop · don't add",
      detail: `Price is close to the stop ${price(stop)}. Keep the stop where it is: don't widen it and don't average down.` };
  }
  return { r, tone: "hold", action: "Hold",
    detail: `Stop at ${price(stop)} (−1R). At +1R it moves to +0.5R and locks profit from there; there is no fixed target.` };
}
