import { useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle, Clock, Minus, Plus, RefreshCw, X } from 'lucide-react';
import { Button } from '../../../components/ui/Button';
import { patchFieldReport } from '../api';
import type { FieldReport, RoadStatus, ValidHours } from '../types';
import { MOCK_IDS } from '../mock-data';

interface ReportsPanelProps {
  reports: FieldReport[];
  loading: boolean;
  error: string | null;
  lastUpdated: Date | null;
  isMock: boolean;
  isSar: boolean;
  onRefresh: () => void;
  onCreateClick: () => void;
  onSelectReport?: (report: FieldReport) => void;
  onClose?: () => void;
}

const STATUS_META: Record<RoadStatus, { label: string; icon: React.ReactNode; color: string }> = {
  BLOCKED: { label: 'Terblokir', icon: <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />, color: 'text-hazard-red border-hazard-red bg-hazard-red/10' },
  LIMITED: { label: 'Terbatas',  icon: <Minus         className="h-4 w-4 shrink-0" aria-hidden="true" />, color: 'text-hazard-yellow border-hazard-yellow bg-hazard-yellow/10' },
  CLEAR:   { label: 'Lancar',    icon: <CheckCircle   className="h-4 w-4 shrink-0" aria-hidden="true" />, color: 'text-safe-emerald border-safe-emerald bg-safe-emerald/10' },
};

const EXTEND_OPTIONS: ValidHours[] = [1, 3, 6];

function fmtTime(iso: string) {
  return new Date(iso).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'Asia/Jakarta' });
}

function formatRemaining(validUntil: string, nowMs: number): { label: string; soon: boolean } {
  const diffMs = new Date(validUntil).getTime() - nowMs;
  if (diffMs <= 0) {
    return { label: 'Kedaluwarsa', soon: true };
  }
  const totalMinutes = Math.ceil(diffMs / 60_000);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  const label =
    hours > 0
      ? minutes > 0
        ? `Sisa ${hours}j ${minutes}m`
        : `Sisa ${hours}j`
      : `Sisa ${minutes}m`;
  return { label, soon: diffMs < 60 * 60 * 1000 };
}

export function ReportsPanel({ reports, loading, error, lastUpdated, isMock, isSar, onRefresh, onCreateClick, onSelectReport, onClose }: ReportsPanelProps) {
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const [busyId, setBusyId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  useEffect(() => {
    const timer = window.setInterval(() => setNowMs(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, []);

  const active = reports.filter(
    (r) => !r.resolvedAt && new Date(r.validUntil).getTime() > nowMs
  );
  const resolved = reports.filter((r) => Boolean(r.resolvedAt));

  async function handleResolve(id: string) {
    setActionError(null);
    setBusyId(id);
    try {
      await patchFieldReport(id, { action: 'RESOLVE' }, { isSar });
      onRefresh();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Gagal menyelesaikan laporan.');
    } finally {
      setBusyId(null);
    }
  }

  async function handleExtend(id: string, h: ValidHours) {
    setActionError(null);
    setBusyId(id);
    try {
      await patchFieldReport(id, { action: 'EXTEND', validHours: h }, { isSar });
      onRefresh();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Gagal memperpanjang durasi laporan.');
    } finally {
      setBusyId(null);
    }
  }

  return (
    <aside
      aria-label="Laporan Lapangan PANDU"
      className="pointer-events-auto flex flex-col w-full lg:w-[316px] h-full rounded-t-2xl lg:rounded-xl bg-cmd-ivory/95 border border-cmd-steel/70 backdrop-blur-md shadow-tactical overflow-hidden"
    >
      {/* Header */}
      <div className="px-4 py-3 border-b border-cmd-steel/45 bg-cmd-cyan/35 flex items-start justify-between gap-2 shrink-0">
        <div>
          <h2 className="text-xs font-extrabold uppercase tracking-[0.09em] text-ink-primary leading-snug">
            LAPORAN LAPANGAN
          </h2>
          <p className="text-[11px] text-ink-muted mt-0.5">
            {isMock
              ? 'Data simulasi - API server belum tersedia'
              : lastUpdated
                ? `Diperbarui ${fmtTime(lastUpdated.toISOString())} WIB - Sumber: Pandu`
                : 'Memuat...'}
          </p>
        </div>
        {onClose && (
          <button type="button" onClick={onClose} aria-label="Tutup panel"
            className="flex h-9 w-9 items-center justify-center rounded-lg text-ink-muted hover:text-ink-primary hover:bg-cmd-cyan/40 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-cmd-navy">
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        )}
      </div>

      {/* Toolbar */}
      <div className="flex items-center justify-between px-4 py-2 border-b border-cmd-steel/30 shrink-0">
        <span className="text-xs font-bold text-ink-muted uppercase tracking-wide">
          {active.length} aktif{resolved.length > 0 ? ` / ${resolved.length} selesai` : ''}
        </span>
        <button type="button" onClick={onRefresh} disabled={loading} aria-label="Muat ulang"
          className="p-1.5 rounded-lg text-ink-muted hover:text-ink-primary hover:bg-cmd-cyan/30 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-cmd-navy disabled:opacity-40">
          <RefreshCw className={['h-4 w-4', loading ? 'animate-spin' : ''].join(' ')} aria-hidden="true" />
        </button>
      </div>

      {/* List */}
      <div className="flex-1 overflow-y-auto tactical-scroll p-3 space-y-2.5">
        {actionError && (
          <div role="alert" className="flex items-start gap-2 p-2.5 rounded-lg bg-hazard-red/10 border border-hazard-red/40 text-xs text-hazard-red font-medium">
            <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
            <span>{actionError}</span>
          </div>
        )}
        {loading && active.length === 0 && (
          <div className="flex flex-col items-center justify-center gap-2 py-10 text-ink-muted">
            <RefreshCw className="h-5 w-5 animate-spin" aria-hidden="true" />
            <p className="text-sm">Memuat laporan...</p>
          </div>
        )}
        {error && (
          <div className="flex flex-col items-center gap-2 py-6 px-3 rounded-xl bg-hazard-red/10 border border-hazard-red/30 text-hazard-red text-sm font-medium">
            <p>{error}</p>
            <Button variant="danger" size="sm" onClick={onRefresh}>Coba lagi</Button>
          </div>
        )}
        {!loading && !error && active.length === 0 && (
          <div className="flex flex-col items-center justify-center gap-2 py-8 text-ink-muted text-sm">
            <CheckCircle className="h-6 w-6 text-safe-emerald" aria-hidden="true" />
            <p>Tidak ada laporan aktif</p>
          </div>
        )}
        <ul className="flex flex-col gap-2.5">
          {active.map((r) => {
            const meta = STATUS_META[r.status];
            const remaining = formatRemaining(r.validUntil, nowMs);
            const isMockItem = MOCK_IDS.has(r.id);
            const isBusy = busyId === r.id;
            return (
              <li key={r.id} className={['flex flex-col gap-2 p-3 rounded-xl border text-sm', meta.color].join(' ')}>
                <div className="flex items-start gap-2">
                  {meta.icon}
                  <div className="flex-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-bold">{meta.label}</span>
                      <span className="text-[10px] font-bold uppercase px-1.5 py-0.5 rounded bg-cmd-ivory border border-cmd-steel text-ink-primary">
                        Aktif
                      </span>
                      {isMockItem && (
                        <span className="text-[10px] font-mono bg-cmd-cyan/40 text-ink-muted px-1.5 py-0.5 rounded">
                          SIMULASI
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-ink-muted mt-0.5 leading-snug break-words">{r.note}</p>
                    {onSelectReport && (
                      <button
                        type="button"
                        onClick={() => onSelectReport(r)}
                        className="mt-1 text-[11px] font-mono font-bold text-cmd-navy hover:underline"
                      >
                        Lihat di peta ({r.lat.toFixed(4)}, {r.lng.toFixed(4)})
                      </button>
                    )}
                  </div>
                </div>
                <div className="text-xs text-ink-muted flex flex-wrap gap-x-3 gap-y-1">
                  <span>Radius: <strong>{r.radiusM} m</strong></span>
                  <span>Dibuat: <strong>{fmtTime(r.createdAt)} WIB</strong></span>
                  <span className={remaining.soon ? 'text-hazard-red font-bold inline-flex items-center gap-1' : 'inline-flex items-center gap-1'}>
                    <Clock className="h-3 w-3 shrink-0" aria-hidden="true" />
                    <span>
                      {remaining.label} (s.d. {fmtTime(r.validUntil)} WIB)
                      {remaining.soon ? ' - Segera berakhir' : ''}
                    </span>
                  </span>
                </div>
                {isSar && !isMockItem && (
                  <div className="flex flex-col gap-1.5 pt-1 border-t border-cmd-steel/25">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-[11px] font-bold text-ink-muted">Perpanjang:</span>
                      {EXTEND_OPTIONS.map((h) => (
                        <Button
                          key={h}
                          variant="secondary"
                          size="sm"
                          disabled={isBusy}
                          onClick={() => void handleExtend(r.id, h)}
                          className="text-xs px-2 py-1"
                        >
                          <Plus className="h-3 w-3" aria-hidden="true" />
                          <span>{h}j</span>
                        </Button>
                      ))}
                    </div>
                    <Button
                      variant="ghost"
                      size="sm"
                      loading={isBusy}
                      onClick={() => void handleResolve(r.id)}
                      className="text-xs w-full border border-cmd-steel/60 bg-cmd-ivory/80"
                    >
                      <CheckCircle className="h-3.5 w-3.5 text-safe-emerald" aria-hidden="true" />
                      <span>Selesaikan Laporan</span>
                    </Button>
                  </div>
                )}
              </li>
            );
          })}
        </ul>

        {resolved.length > 0 && (
          <div className="pt-2 border-t border-cmd-steel/35 space-y-2">
            <div className="text-xs font-bold uppercase tracking-wide text-ink-muted">
              Laporan Selesai ({resolved.length})
            </div>
            <ul className="flex flex-col gap-2">
              {resolved.map((r) => (
                <li
                  key={r.id}
                  className="flex flex-col gap-1 p-2.5 rounded-xl border border-dashed border-cmd-steel bg-cmd-well/80 text-xs text-ink-muted"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-bold text-ink-primary">{STATUS_META[r.status].label}</span>
                    <span className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 bg-safe-emerald/15 border border-safe-emerald text-ink-primary font-bold text-[10px] uppercase">
                      <CheckCircle className="h-3 w-3 text-safe-emerald" aria-hidden="true" />
                      Selesai
                    </span>
                  </div>
                  <p className="leading-snug break-words">{r.note}</p>
                  <div className="flex flex-wrap gap-x-3">
                    <span>Dibuat: {fmtTime(r.createdAt)} WIB</span>
                    {r.resolvedAt && <span>Selesai: {fmtTime(r.resolvedAt)} WIB</span>}
                  </div>
                </li>
              ))}
            </ul>
          </div>
        )}

        {/* Disclaimer wajib TDD 0.1 */}
        <p className="mt-2 text-[11px] text-ink-muted leading-snug border-t border-cmd-steel/30 pt-3">
          Pandu bukan kanal peringatan resmi. Ikuti arahan BPBD, PVMBG, dan petugas setempat.
        </p>
      </div>

      {/* Footer - hanya SAR */}
      {isSar && (
        <div className="p-3 border-t border-cmd-steel/45 bg-cmd-cyan/20 shrink-0">
          <Button variant="primary" size="md" className="w-full" onClick={onCreateClick}>
            + Buat Laporan
          </Button>
        </div>
      )}
    </aside>
  );
}
