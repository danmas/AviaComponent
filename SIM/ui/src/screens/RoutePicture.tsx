/**
 * Маршрут слева направо: станок — узел, очередь — стопка, садка — группа.
 * Метка переезжает по связи за 300 мс только когда меняется участок.
 */
import { useEffect, useState } from 'react';

import { stackThickness, type RoutePicture } from '../lib/route-picture.ts';
import { TRAVEL_MS, type Travel } from '../lib/scrub.ts';

const COLUMN = 150;
const TOP = 36;
const NODE = 28;

function columnX(index: number): number {
  return 24 + index * COLUMN;
}

function TravelMark(props: {
  readonly travel: Travel;
  readonly areas: RoutePicture['areas'];
}): JSX.Element | null {
  const from = props.areas.findIndex((area) => area.id === props.travel.fromAreaId);
  const to = props.areas.findIndex((area) => area.id === props.travel.toAreaId);
  const [atEnd, setAtEnd] = useState(false);
  useEffect(() => {
    setAtEnd(false);
    const frame = globalThis.requestAnimationFrame(() => setAtEnd(true));
    return () => globalThis.cancelAnimationFrame(frame);
  }, [props.travel.partId, props.travel.fromAreaId, props.travel.toAreaId]);
  if (from < 0 || to < 0) {
    return null;
  }
  const x = atEnd ? columnX(to) + NODE : columnX(from) + NODE;
  return (
    <circle
      className="route-mark is-travel"
      data-travel-ms={TRAVEL_MS}
      data-part={props.travel.partId}
      cx={x}
      cy={TOP + NODE / 2}
      r={4}
    >
      <title>{props.travel.partId}</title>
    </circle>
  );
}

export function RoutePictureView(props: {
  readonly picture: RoutePicture;
  readonly travel?: readonly Travel[];
}): JSX.Element {
  const { areas, marks } = props.picture;
  const travel = props.travel ?? [];
  const width = Math.max(areas.length, 1) * COLUMN + 24;
  const tallest = areas.reduce((max, area) => Math.max(max, area.machines.length), 1);
  const height = 72 + tallest * 46;

  return (
    <section className="route-picture" data-picture="route">
      <h2>Схема</h2>
      <svg viewBox={`0 0 ${width} ${height}`} width="100%" role="img" aria-label="маршрут участков">
        {areas.map((area, index) => {
          const x = 24 + index * COLUMN;
          const next = areas[index + 1];
          // Метки ожидания приходят из picture.areaMarks: с цветом и подписью.
          return (
            <g key={area.id} data-area={area.id}>
              {next !== undefined ? (
                <line
                  x1={x + NODE}
                  y1={TOP + NODE / 2}
                  x2={x + COLUMN}
                  y2={TOP + NODE / 2}
                  className="route-link"
                  data-link={`${area.id}:${next.id}`}
                />
              ) : null}

              {/* Слева от узла: очередь, ещё не взяты. Белые. */}
              <g data-queue={area.queue} data-thickness={stackThickness(area.queue)}>
                {Array.from({ length: Math.min(area.queue, 6) }, (_, layer) => (
                  <rect
                    key={`stack-${layer}`}
                    className="route-stack"
                    x={x - 22}
                    y={TOP + 18 - layer * 4}
                    width={10}
                    height={stackThickness(1) + 2}
                  />
                ))}
                {area.waitingMarks.map((mark, markIndex) => (
                  <circle
                    key={mark.partId}
                    className="route-mark route-mark-waiting"
                    data-from={mark.fromAreaId}
                    data-to={mark.toAreaId}
                    data-part={mark.partId}
                    data-part-color={mark.color}
                    cx={x - 34 - (markIndex % 3) * 9}
                    cy={TOP + NODE / 2 - 8 - Math.floor(markIndex / 3) * 9}
                    r={4}
                    fill={mark.color}
                  >
                    <title>{mark.label}</title>
                  </circle>
                ))}
              </g>

              {area.machines.length === 0 ? (
                <g>
                  <rect className="route-node" x={x} y={TOP} width={NODE * 2} height={NODE} rx={4} />
                  <text className="route-label" x={x + 4} y={TOP + 18}>{area.name}</text>
                </g>
              ) : area.machines.map((machine, machineIndex) => (
                <g key={machine.id} data-machine={machine.id} data-free={machine.chargePartIds.length === 0 ? 'true' : 'false'} transform={`translate(0 ${machineIndex * 46})`}>
                  <rect className="route-node" x={x} y={TOP} width={NODE * 2.2} height={NODE} rx={4} />
                  <text className="route-label" x={x + 4} y={TOP + 18}>{machine.name}</text>
                  {machine.chargePartIds.length > 0 ? (
                    <g data-charge={machine.chargePartIds.length}>
                      {machine.chargePartIds.map((partId, partIndex) => {
                        const cx = x + 8 + (partIndex % 4) * 8;
                        const cy = TOP + NODE + 10 + Math.floor(partIndex / 4) * 8;
                        // Прогресс детали: кольцо вокруг точки закрашивается по мере операции.
                        const progress = machine.partProgress?.[partIndex] ?? 0;
                        const color = machine.partColors?.[partIndex] ?? '#38bdf8';
                        const label = machine.partLabels?.[partIndex] ?? partId;
                        const circumference = 2 * Math.PI * 5;
                        return (
                          <g
                            key={partId}
                            data-part-progress={progress.toFixed(2)}
                            data-part={partId}
                            data-part-color={color}
                          >
                            <title>{`${label} · ${Math.round(progress * 100)}% операции`}</title>
                            <circle
                              className="route-progress-track"
                              cx={cx}
                              cy={cy}
                              r={5}
                            />
                            {progress > 0 ? (
                              <circle
                                className="route-progress"
                                cx={cx}
                                cy={cy}
                                r={5}
                                stroke={color}
                                strokeDasharray={`${circumference * progress} ${circumference}`}
                                transform={`rotate(-90 ${cx} ${cy})`}
                              />
                            ) : null}
                            <circle
                              className="route-part"
                              cx={cx}
                              cy={cy}
                              r={3}
                              fill={color}
                            />
                          </g>
                        );
                      })}
                    </g>
                  ) : null}
                </g>
              ))}

              {/* Справа от узла: сколько деталей участок уже обработал.
                  Это факт из событий, а не заглушка «сколько-то прошло». */}
              {area.done > 0 ? (
                <text
                  className="route-done"
                  data-done={area.done}
                  x={x + NODE * 2.2 + 10}
                  y={TOP + NODE / 2 + 4}
                >
                  {area.done}
                </text>
              ) : null}

              <text className="route-area" x={x} y={16}>{area.name}</text>
            </g>
          );
        })}
        {marks.map((mark) => {
          const from = areas.findIndex((area) => area.id === mark.fromAreaId);
          const to = areas.findIndex((area) => area.id === mark.toAreaId);
          if (from < 0 || to < 0) {
            return null;
          }
          const moving = travel.some((item) => item.partId === mark.partId
            && item.fromAreaId === mark.fromAreaId
            && item.toAreaId === mark.toAreaId);
          if (moving) {
            return null;
          }
          const x = (columnX(from) + NODE + columnX(to) + NODE) / 2;
          return (
            <circle
              key={`${mark.partId}:${mark.fromAreaId}:${mark.toAreaId}`}
              className="route-mark"
              data-mark="link"
              data-part={mark.partId}
              data-from={mark.fromAreaId}
              data-to={mark.toAreaId}
              cx={x}
              cy={TOP + NODE / 2}
              r={4}
            >
              <title>{mark.partId}</title>
            </circle>
          );
        })}
        {travel.map((item) => (
          <TravelMark key={`${item.partId}:${item.fromAreaId}:${item.toAreaId}`} travel={item} areas={areas} />
        ))}
      </svg>
    </section>
  );
}