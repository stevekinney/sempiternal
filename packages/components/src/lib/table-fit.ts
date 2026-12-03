/**
 * A measure that follows the container: at a container width of `[0]` pixels it is `[1]` pixels, it
 * changes in a straight line between one pair and the next, and it holds beyond the first and the
 * last. A loaded table's column is as wide as its content and its neighbours allow, and a loaded row
 * is as tall as its wrapped lines, so each moves with the width of the column the table sits in.
 * Measured from the loaded table every 2px of container and cut to the pairs where the line bends.
 */
export type Knots = [number, number][];

/**
 * Where the loaded table puts its columns and rows while it is a table (640px of container and
 * wider), which a placeholder follows at every width, not at the few that were measured. `columns`
 * is one entry for each label the table draws, in order; the column left `undefined` takes what the
 * others leave. `rows` is one entry for each placeholder row.
 */
export type TableFit = { columns: (Knots | undefined)[]; rows?: Knots[] };

const round = (value: number) => Math.round(value * 1e6) / 1e6;

/**
 * The CSS length a `Knots` measure has at the width of the nearest container (`cqw` units): the
 * first value plus each stretch's rise as the container passes through it. A container of 700px with
 * the knots `[[640, 100], [740, 200]]` is 160px. No media query and no script, so the first paint
 * has it.
 */
export function lengthOf(knots: Knots): string {
  const first = knots[0];
  if (first === undefined) return 'auto';
  let out = `${round(first[1])}px`;
  for (let index = 0; index < knots.length - 1; index += 1) {
    const [from, start] = knots[index]!;
    const [to, end] = knots[index + 1]!;
    const slope = (end - start) / (to - from);
    if (slope === 0) continue;
    out += ` ${slope < 0 ? '-' : '+'} ${round(Math.abs(slope))} * clamp(0px, 100cqw - ${from}px, ${to - from}px)`;
  }
  return `calc(${out})`;
}
