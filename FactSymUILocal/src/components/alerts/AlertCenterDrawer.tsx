import React from 'react';
import { Bell, BellRing, Check, Clock, Flame, Package, SlidersHorizontal, X } from 'lucide-react';
import type { AlertItem, AlertThresholds } from '../../types/sim';

interface AlertCenterDrawerProps {
  open: boolean;
  alerts: AlertItem[];
  thresholds: AlertThresholds;
  notificationPermission: NotificationPermission | 'unsupported';
  onClose: () => void;
  onUpdateThresholds: (next: AlertThresholds) => void;
  onRequestBrowserPush: () => void;
  onSendTestNotification: () => void;
  onSelectAlert: (alert: AlertItem) => void;
}

export const AlertCenterDrawer: React.FC<AlertCenterDrawerProps> = ({
  open,
  alerts,
  thresholds,
  notificationPermission,
  onClose,
  onUpdateThresholds,
  onRequestBrowserPush,
  onSendTestNotification,
  onSelectAlert,
}) => {
  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/65">
      <div className="w-full max-w-md h-full border-l border-slate-800 bg-[#0A0E17] flex flex-col">
        {/* Header */}
        <div className="flex items-center justify-between px-4 py-3.5 border-b border-slate-800 bg-[#0F1524]">
          <div className="flex items-center gap-2">
            <BellRing className="w-4 h-4 text-amber-400" />
            <h2 className="text-sm font-semibold text-slate-100">
              Оперативные уведомления ({alerts.length})
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 text-slate-400 hover:text-white hover:bg-slate-800 transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Browser Notification API Controls */}
        <div className="p-4 border-b border-slate-800 bg-[#0D1322] space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <div>
              <div className="text-xs font-semibold text-slate-100">
                Push-уведомления браузера (клиентские)
              </div>
              <div className="text-[11px] text-slate-400">
                Срабатывают при открытой вкладке по фактам задержек и сроков в ленте событий.
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {notificationPermission === 'unsupported' ? (
              <span className="text-[11px] font-mono text-slate-500">
                Browser Notification API недоступен в этом окружении
              </span>
            ) : notificationPermission === 'granted' ? (
              <>
                <button
                  type="button"
                  onClick={() =>
                    onUpdateThresholds({
                      ...thresholds,
                      browserPushEnabled: !thresholds.browserPushEnabled,
                    })
                  }
                  className={`px-3 py-1.5 text-xs font-mono border flex items-center gap-1.5 transition-colors ${
                    thresholds.browserPushEnabled
                      ? 'border-cyan-400 bg-cyan-500/20 text-cyan-200'
                      : 'border-slate-700 bg-[#07090F] text-slate-400'
                  }`}
                >
                  <Check className="w-3.5 h-3.5" />
                  {thresholds.browserPushEnabled ? 'Push активны' : 'Push на паузе'}
                </button>
                <button
                  type="button"
                  onClick={onSendTestNotification}
                  className="px-3 py-1.5 text-xs font-mono border border-slate-700 bg-[#07090F] text-slate-300 hover:border-cyan-400 hover:text-cyan-200 transition-colors"
                >
                  Проверить уведомление
                </button>
              </>
            ) : (
              <button
                type="button"
                onClick={onRequestBrowserPush}
                className="px-3 py-1.5 text-xs font-mono border border-cyan-500/70 bg-cyan-500/15 text-cyan-200 hover:bg-cyan-500/25 flex items-center gap-1.5 transition-colors"
              >
                <Bell className="w-3.5 h-3.5" /> Разрешить Push в браузере
              </button>
            )}
          </div>
        </div>

        {/* Threshold Sliders */}
        <div className="p-4 border-b border-slate-800 space-y-3">
          <div className="flex items-center gap-1.5 text-[11px] font-mono uppercase tracking-wider text-slate-400">
            <SlidersHorizontal className="w-3.5 h-3.5" /> Пороги срабатывания
          </div>

          <div className="space-y-2.5 text-xs font-mono">
            <label className="block">
              <div className="flex justify-between text-slate-300 mb-1">
                <span>Порог пролеживания детали</span>
                <span className="text-amber-300 tabular-nums">{thresholds.waitMinutes} мин</span>
              </div>
              <input
                type="range"
                min={30}
                max={480}
                step={30}
                value={thresholds.waitMinutes}
                onChange={(e) =>
                  onUpdateThresholds({ ...thresholds, waitMinutes: Number(e.target.value) })
                }
                className="w-full accent-amber-400"
              />
            </label>

            <label className="block">
              <div className="flex justify-between text-slate-300 mb-1">
                <span>Порог очереди на участке</span>
                <span className="text-orange-300 tabular-nums">{thresholds.queueLength} дет.</span>
              </div>
              <input
                type="range"
                min={2}
                max={12}
                step={1}
                value={thresholds.queueLength}
                onChange={(e) =>
                  onUpdateThresholds({ ...thresholds, queueLength: Number(e.target.value) })
                }
                className="w-full accent-orange-400"
              />
            </label>

            <label className="block">
              <div className="flex justify-between text-slate-300 mb-1">
                <span>Предупреждение о сроке (запас менее)</span>
                <span className="text-purple-300 tabular-nums">
                  {thresholds.deadlineRiskMinutes} мин
                </span>
              </div>
              <input
                type="range"
                min={60}
                max={1440}
                step={60}
                value={thresholds.deadlineRiskMinutes}
                onChange={(e) =>
                  onUpdateThresholds({
                    ...thresholds,
                    deadlineRiskMinutes: Number(e.target.value),
                  })
                }
                className="w-full accent-purple-400"
              />
            </label>
          </div>
        </div>

        {/* Active Alerts List */}
        <div className="flex-1 overflow-y-auto p-4 space-y-2">
          {alerts.length === 0 ? (
            <div className="border border-dashed border-slate-800 p-6 text-center text-xs font-mono text-slate-500">
              На текущей минуте критических задержек выше порогов не зафиксировано.
            </div>
          ) : (
            alerts.map((al) => {
              const Icon =
                al.category === 'queue'
                  ? Flame
                  : al.category === 'wait'
                    ? Clock
                    : al.category === 'pickup'
                      ? Package
                      : BellRing;
              const borderClass =
                al.severity === 'critical'
                  ? 'border-orange-500/70 bg-orange-500/10'
                  : al.severity === 'warning'
                    ? 'border-amber-500/50 bg-amber-500/8'
                    : 'border-sky-500/45 bg-sky-500/8';
              const titleColor =
                al.severity === 'critical'
                  ? 'text-orange-200'
                  : al.severity === 'warning'
                    ? 'text-amber-200'
                    : 'text-sky-200';

              return (
                <button
                  key={al.id}
                  type="button"
                  onClick={() => onSelectAlert(al)}
                  className={`w-full text-left border p-3 transition-colors hover:brightness-110 ${borderClass}`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-1.5">
                      <Icon className={`w-3.5 h-3.5 shrink-0 ${titleColor}`} />
                      <span className={`text-xs font-semibold ${titleColor}`}>{al.title}</span>
                    </div>
                    <span className="text-[10px] font-mono tabular-nums text-slate-400 shrink-0">
                      мин. {al.at}
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-300 mt-1">{al.detail}</p>
                </button>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
};
