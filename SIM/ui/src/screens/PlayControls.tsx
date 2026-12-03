/**
 * Пуск и пауза. Сами время не двигают: минуту ведёт каркас.
 */
export function PlayControls(props: {
  readonly playing: boolean;
  readonly onPlay: () => void;
  readonly onPause: () => void;
}): JSX.Element {
  return (
    <div className="play-controls" data-play="controls">
      <button type="button" data-play="start" onClick={props.onPlay} disabled={props.playing}>
        пуск
      </button>
      <button type="button" data-play="pause" onClick={props.onPause} disabled={!props.playing}>
        пауза
      </button>
    </div>
  );
}
