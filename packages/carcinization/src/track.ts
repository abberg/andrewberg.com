// When things happen in a change, as shares of the whole change.
export const ease = (t: number) => { t = Math.min(1, Math.max(0, t)); return t * t * (3 - 2 * t); };
// For a head that's carried another way, the chest opens, the head goes along the track, the chest shuts.
export const opened = (t: number) => ease((t - 0.005) / 0.11) * (1 - ease((t - 0.8) / 0.17));
export const travel = (t: number) => ease((t - 0.1) / 0.72);

/** How wide the wave is that melts one mech into the next: a point starts to flow this long before its turn, and is done this long after. */
export const BAND = 0.3;
/** The workings of something added on can't flow, so they go before the shell over them has drawn in far, and come once it has grown most of the way back: this much of the wave early or late. */
export const LATE = 0.2;
/** A point's joint and how far out it is, in one number. Past a half, it's one of those workings. meshes.ts reads it back. */
export const jointed = (joint: number, reach: number) => joint + (reach >= 2 ? 0.5 + (reach - 2) * 0.49 : reach * 0.49);
const FROM = -BAND - 0.02, TO = 0.94 + BAND;
/** Where the wave is, at a share of the seconds a change takes. */
// Both run steadily: one change follows straight on from the last, and anything that slowed to a stop at each end would read as a mech standing between them.
export const front = (change: number) => FROM + (TO - FROM) * Math.min(1, Math.max(0, change / 0.86));
/** How far the mech's proportions have come, at a share of the seconds a change takes. */
export const pace = (change: number) => { const c = Math.min(1, Math.max(0, change)); return 0.75 * c + 0.25 * ease(c); };
/** How far the mech's proportions have come when the wave gets to points this far out. */
export const arrival = (reach: number) => { let a = 0, b = 1; for (let i = 0; i < 30; i++) { const m = (a + b) / 2; if (front(m) < reach) a = m; else b = m; } return pace(a); };
