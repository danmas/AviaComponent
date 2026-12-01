/**
 * Шкала как в плеере. Сама не движется: минуту задаёт игрок.
 */
import { SCRUB_STEP_MINUTES, scrubLabel, scrubSteps, tickCount, type DensityCell } from '../lib/scrub.ts';

export function ScrubBar(props: {
  readonly minute: number;
  readonly horizonMinutes: number;
  readonly shiftMinutes: number;
  readonly shiftCount: number;
  readonly density: readonly DensityCell[];
  readonly onMinute: (minute: number) => void;
}): JSX.Element {
  const steps = scrubSteps(props.horizonMinutes, SCRUB_STEP_MINUTES);
  const ticks = tickCount(props.shiftCount);
  return (
    <section className="scrub-bar" data-scrub="bar" data-steps={steps} data-ticks={ticks}>
      <p data-scrub-label="true">{scrubLabel(props.minute, props.shiftMinutes)}</p>
      <div className="scrub-density" data-density="strip">
        {props.density.map((cell) => (
          <span
            key={cell.shift}
            data-shift={cell.shift}
            data-events={cell.count}
            data-empty={cell.empty ? 'true' : 'false'}
            className={cell.empty ? 'scrub-empty' : 'scrub-busy'}
          />
        ))}
      </div>
      <input
        type="range"
        min={0}
        max={props.horizonMinutes}
        step={SCRUB_STEP_MINUTES}
        value={props.minute}
        aria-label="минута прогона"
        onChange={(event) => props.onMinute(Number(event.currentTarget.value))}
      />
      <div className="scrub-ticks">
        {Array.from({ length: ticks }, (_, index) => (
          <span key={index} data-tick={index * props.shiftMinutes} />
        ))}
      </div>
    </section>
  );
}
