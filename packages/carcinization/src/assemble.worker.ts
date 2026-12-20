import { assemble, type Order } from './assemble';
import { generate } from './rules';

/** Either a finished mech, or how far along it is. */
onmessage = ({ data }: MessageEvent<Order>) => {
  // Never the same kind of mech twice running.
  const before = data.after === undefined ? undefined : generate(data.after).theme;
  while (before && generate(data.seed).theme === before) data.seed++;
  const built = assemble(data, (share) => postMessage(share)), moved: Transferable[] = built.meshes.flatMap((m) => [m.position.buffer, m.normal.buffer, m.joint.buffer, ...(m.index ? [m.index.buffer] : [])] as ArrayBuffer[]);
  moved.push(built.walk.moves.buffer as ArrayBuffer);
  if (built.morph) moved.push(built.morph.from.buffer as ArrayBuffer, built.morph.to.buffer as ArrayBuffer, ...(built.morph.melt ?? []).flatMap((m) => [...m.meshes, ...(m.strokes ? [m.strokes] : [])].map((a) => a.buffer as ArrayBuffer)));
  if (built.strokes) moved.push(built.strokes.buffer as ArrayBuffer);
  (postMessage as (message: unknown, transfer: Transferable[]) => void)(built, moved);
};
