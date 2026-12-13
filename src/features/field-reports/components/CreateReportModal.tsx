import { useCallback, useEffect, useRef, useState } from 'react';
import { AlertTriangle, Crosshair, MapPin, RefreshCw, ShieldAlert } from 'lucide-react';
import { Modal } from '../../../components/ui/Modal';
import { Button } from '../../../components/ui/Button';
import { Input } from '../../../components/ui/Input';
import { useAuth } from '../../auth';
import { createFieldReport } from '../api';
import { validateCreateReport, VALID_HOURS } from '../schemas';
import type { CreateReportPayload, FieldReport, RoadStatus, ValidHours } from '../types';

interface CreateReportModalProps {
  open: boolean;
  onClose: () => void;
  onCreated: (created?: FieldReport) => void;
  pickedLocation?: { lat: number; lng: number } | null;
}

const STATUS_OPTIONS: { value: RoadStatus; label: string }[] = [
  { value: 'BLOCKED',  label: 'Terblokir' },
  { value: 'LIMITED',  label: 'Terbatas'  },
  { value: 'CLEAR',    label: 'Lancar'    },
];

export function CreateReportModal({ open, onClose, onCreated, pickedLocation }: CreateReportModalProps) {
  const { user } = useAuth();
  const isSar = user?.role === 'SAR';

  const [status, setStatus]             = useState<RoadStatus>('BLOCKED');
  const [lat, setLat]                   = useState(pickedLocation?.lat.toFixed(6) ?? '');
  const [lng, setLng]                   = useState(pickedLocation?.lng.toFixed(6) ?? '');
  const [accuracyM, setAccuracyM]       = useState<number | null>(null);
  const [locating, setLocating]         = useState(false);
  const [gpsError, setGpsError]         = useState<string | null>(null);
  const [manualMode, setManualMode]     = useState(false);
  const [radiusM, setRadiusM]           = useState('100');
  const [note, setNote]                 = useState('');
  const [validHours, setValidHours]     = useState<ValidHours>(3);
  const [submitting, setSubmitting]     = useState(false);
  const [submitError, setSubmitError]   = useState<string | null>(null);
  const activeRequestRef                = useRef(0);

  const detectCurrentLocation = useCallback(() => {
    if (typeof navigator === 'undefined' || !('geolocation' in navigator)) {
      setLocating(false);
      setGpsError('Perangkat tidak mendukung GPS. Masukkan koordinat secara manual.');
      setManualMode(true);
      return;
    }

    const reqId = activeRequestRef.current + 1;
    activeRequestRef.current = reqId;
    setLocating(true);
    setGpsError(null);

    navigator.geolocation.getCurrentPosition(
      (pos) => {
        if (activeRequestRef.current !== reqId) return;
        setLat(pos.coords.latitude.toFixed(6));
        setLng(pos.coords.longitude.toFixed(6));
        setAccuracyM(Math.round(pos.coords.accuracy));
        setLocating(false);
        setGpsError(null);
        setManualMode(false);
      },
      (err) => {
        if (activeRequestRef.current !== reqId) return;
        setLocating(false);
        setAccuracyM(null);
        if (err.code === err.PERMISSION_DENIED) {
          setGpsError('Izin lokasi ditolak. Aktifkan izin lokasi atau isi koordinat manual.');
        } else {
          setGpsError('Gagal mendeteksi lokasi GPS saat ini. Coba lagi atau isi manual.');
        }
        setManualMode(true);
      },
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 0 }
    );
  }, []);

  useEffect(() => {
    if (!open || !isSar) {
      activeRequestRef.current += 1;
      setLocating(false);
      return;
    }

    setSubmitError(null);
    if (pickedLocation) {
      setLat(pickedLocation.lat.toFixed(6));
      setLng(pickedLocation.lng.toFixed(6));
      setAccuracyM(null);
      setGpsError(null);
      setManualMode(false);
    } else {
      detectCurrentLocation();
    }

    return () => {
      activeRequestRef.current += 1;
    };
  }, [open, isSar, pickedLocation, detectCurrentLocation]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setSubmitError(null);

    if (!isSar) {
      setSubmitError('Hanya petugas SAR terautentikasi yang dapat membuat laporan.');
      return;
    }

    if (locating) {
      setSubmitError('Tunggu hingga deteksi lokasi GPS selesai.');
      return;
    }

    const payload: CreateReportPayload = {
      status,
      lat: parseFloat(lat),
      lng: parseFloat(lng),
      radiusM: parseInt(radiusM, 10),
      note: note.trim(),
      validHours,
    };
    const err = validateCreateReport(payload);
    if (err) { setSubmitError(err); return; }

    setSubmitting(true);
    try {
      const created = await createFieldReport(payload, { isSar });
      setNote('');
      onCreated(created);
      onClose();
    } catch (e) {
      setSubmitError(e instanceof Error ? e.message : 'Gagal mengirim laporan');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Buat Laporan Lapangan"
      size="md"
      footer={
        <>
          <Button variant="ghost" size="md" onClick={onClose} disabled={submitting}>Batal</Button>
          {isSar && (
            <Button
              variant={status === 'BLOCKED' ? 'danger' : 'primary'}
              size="md"
              type="submit"
              form="create-report-form"
              loading={submitting}
              disabled={locating || !lat || !lng}
            >
              Kirim Laporan
            </Button>
          )}
        </>
      }
    >
      {!isSar ? (
        <div
          role="alert"
          className="flex items-start gap-2.5 rounded-lg border border-hazard-red bg-cmd-well p-4 text-[14px] text-ink-primary"
        >
          <ShieldAlert className="h-5 w-5 shrink-0 text-hazard-red mt-0.5" aria-hidden="true" />
          <p>
            Hanya petugas SAR yang sedang masuk ke aplikasi yang dapat membuat laporan lapangan.
          </p>
        </div>
      ) : (
      <form id="create-report-form" onSubmit={handleSubmit} className="flex flex-col gap-4">

        {/* Status */}
        <fieldset>
          <legend className="text-xs font-bold text-ink-primary uppercase tracking-wide mb-2">Status Jalan</legend>
          <div className="flex gap-2">
            {STATUS_OPTIONS.map((opt) => (
              <label
                key={opt.value}
                className={[
                  'flex-1 flex items-center justify-center min-h-[48px] px-2 rounded-lg border cursor-pointer text-sm font-bold transition-colors duration-150',
                  status === opt.value
                    ? 'bg-cmd-navy text-cmd-ivory border-cmd-navy'
                    : 'bg-cmd-well border-cmd-steel hover:border-cmd-navy text-ink-primary',
                ].join(' ')}
              >
                <input type="radio" name="status" value={opt.value} checked={status === opt.value}
                  onChange={() => setStatus(opt.value)} className="sr-only" />
                {opt.label}
              </label>
            ))}
          </div>
        </fieldset>

        {/* Lokasi Petugas SAR (otomatis dari GPS saat membuka form) */}
        <div className="rounded-lg border border-cmd-steel bg-cmd-well p-3 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-bold text-ink-primary uppercase tracking-wide flex items-center gap-1.5">
              <Crosshair className="h-4 w-4 text-cmd-navy shrink-0" aria-hidden="true" />
              Lokasi Pelaporan (GPS)
            </span>
            <button
              type="button"
              onClick={detectCurrentLocation}
              disabled={locating}
              className="inline-flex min-h-[36px] items-center gap-1.5 rounded-md border border-cmd-steel bg-cmd-ivory px-2.5 py-1 text-xs font-bold text-ink-primary hover:border-cmd-navy disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${locating ? 'animate-spin' : ''}`} aria-hidden="true" />
              <span>{locating ? 'Mendeteksi...' : 'Perbarui GPS'}</span>
            </button>
          </div>

          {locating ? (
            <p className="text-xs text-ink-muted">
              Mendeteksi lokasi perangkat Anda saat ini...
            </p>
          ) : lat && lng && !manualMode ? (
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="font-mono font-bold text-ink-primary">
                {lat}, {lng}
                {accuracyM !== null && (
                  <span className="ml-2 font-sans font-normal text-ink-muted">
                    (akurasi ~{accuracyM} m)
                  </span>
                )}
              </div>
              <button
                type="button"
                onClick={() => setManualMode(true)}
                className="text-xs font-bold text-cmd-navy underline"
              >
                Ubah manual
              </button>
            </div>
          ) : null}

          {gpsError && (
            <p role="alert" className="text-xs text-hazard-red font-medium flex items-start gap-1.5">
              <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
              <span>{gpsError}</span>
            </p>
          )}

          {pickedLocation && !manualMode && (
            <p className="text-xs text-ink-muted flex items-center gap-1">
              <MapPin className="h-3 w-3 shrink-0" aria-hidden="true" />
              Koordinat dari titik yang dipilih di peta
            </p>
          )}

          {manualMode && (
            <div className="flex gap-3 pt-1">
              <Input label="Latitude" type="number" step="any" value={lat}
                onChange={(e) => setLat(e.target.value)} placeholder="-7.5921" required />
              <Input label="Longitude" type="number" step="any" value={lng}
                onChange={(e) => setLng(e.target.value)} placeholder="110.4312" required />
            </div>
          )}
        </div>

        {/* Radius */}
        <Input label="Radius (meter)" type="number" min={20} max={2000} value={radiusM}
          onChange={(e) => setRadiusM(e.target.value)} hint="20-2000 meter, default 100 m" required />

        {/* Catatan */}
        <div className="flex flex-col gap-1">
          <label className="text-xs font-bold text-ink-primary uppercase tracking-wide">
            Catatan <span className="text-ink-muted font-normal normal-case">({note.length}/280)</span>
          </label>
          <textarea value={note} onChange={(e) => setNote(e.target.value)}
            maxLength={280} minLength={1} rows={3} required
            placeholder="Deskripsi kondisi jalan..."
            className="w-full rounded-lg px-3 py-2 bg-cmd-well border border-cmd-steel text-sm text-ink-primary placeholder:text-ink-muted/60 hover:border-cmd-navy focus:outline-none focus-visible:ring-2 focus-visible:ring-cmd-navy focus-visible:ring-offset-1 focus-visible:ring-offset-cmd-ivory transition-colors tactical-scroll resize-none"
          />
        </div>

        {/* Durasi */}
        <fieldset>
          <legend className="text-xs font-bold text-ink-primary uppercase tracking-wide mb-2">Berlaku selama</legend>
          <div className="flex gap-2">
            {VALID_HOURS.map((h) => (
              <label
                key={h}
                className={[
                  'flex-1 flex items-center justify-center min-h-[48px] rounded-lg border cursor-pointer text-sm font-bold transition-colors duration-150',
                  validHours === h
                    ? 'bg-cmd-navy text-cmd-ivory border-cmd-navy'
                    : 'bg-cmd-well border-cmd-steel hover:border-cmd-navy text-ink-primary',
                ].join(' ')}
              >
                <input type="radio" name="validHours" value={h} checked={validHours === h}
                  onChange={() => setValidHours(h as ValidHours)} className="sr-only" />
                {h}j
              </label>
            ))}
          </div>
        </fieldset>

        {submitError && (
          <p role="alert" className="text-sm text-hazard-red font-medium flex items-center gap-1.5 p-3 rounded-lg bg-hazard-red/10 border border-hazard-red/30">
            <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{submitError}</span>
          </p>
        )}
      </form>
      )}
    </Modal>
  );
}
