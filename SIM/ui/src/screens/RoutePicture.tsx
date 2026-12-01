/**
 * Маршрут слева направо: станок — узел, деталь — метка на связи,
 * очередь — стопка, садка — группа внутри узла. Метки не едут.
 */
import { stackThickness, type RoutePicture } from '../lib/route-picture.ts';

const COLUMN = 150;
const TOP = 36;
const NODE = 28;

export function RoutePictureView(props: { readonly picture: RoutePicture }): JSX.Element {
  const { areas, marks } = props.picture;
  const width = Math.max(areas.length, 1) * COLUMN + 24;
  const height = 168;

  return (
    <section className="route-picture" data-picture="route">
      <h2>Схема</h2>
      <svg viewBox={`0 0 ${width} ${height}`} width="100%" role="img" aria-label="маршрут участков">
        {areas.map((area, index) => {
          const x = 24 + index * COLUMN;
          const next = areas[index + 1];
          const here = marks.filter((mark) => mark.fromAreaId === area.id);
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
              {here.map((mark, markIndex) => (
                <circle
                  key={mark.partId}
                  className="route-mark"
                  data-from={mark.fromAreaId}
                  data-to={mark.toAreaId}
                  cx={x + NODE + 28 + (markIndex % 4) * 10}
                  cy={TOP + NODE / 2 - 10 - Math.floor(markIndex / 4) * 10}
                  r={4}
                >
                  <title>{mark.partId}</title>
                </circle>
              ))}
              <g data-queue={area.queue} data-thickness={stackThickness(area.queue)}>
                {Array.from({ length: Math.min(area.queue, 6) }, (_, layer) => (
                  <rect
                    key={layer}
                    className="route-stack"
                    x={x - 16}
                    y={TOP + 18 - layer * 4}
                    width={10}
                    height={stackThickness(1) + 2}
                  />
                ))}
              </g>
              {area.machines.length === 0 ? (
                <g>
                  <rect className="route-node" x={x} y={TOP} width={NODE * 2} height={NODE} rx={4} />
                  <text className="route-label" x={x + 4} y={TOP + 18}>{area.name}</text>
                </g>
              ) : area.machines.map((machine, machineIndex) => (
                <g key={machine.id} data-machine={machine.id} transform={`translate(0 ${machineIndex * 46})`}>
                  <rect className="route-node" x={x} y={TOP} width={NODE * 2.2} height={NODE} rx={4} />
                  <text className="route-label" x={x + 4} y={TOP + 18}>{machine.name}</text>
                  {machine.chargePartIds.length > 0 ? (
                    <g data-charge={machine.chargePartIds.length}>
                      {machine.chargePartIds.map((partId, partIndex) => (
                        <circle
                          key={partId}
                          className="route-charge"
                          cx={x + 8 + (partIndex % 4) * 8}
                          cy={TOP + NODE + 10 + Math.floor(partIndex / 4) * 8}
                          r={3}
                        >
                          <title>{partId}</title>
                        </circle>
                      ))}
                    </g>
                  ) : null}
                </g>
              ))}
              <text className="route-area" x={x} y={16}>{area.name}</text>
            </g>
          );
        })}
      </svg>
    </section>
  );
}