import { useState, type FormEvent } from 'react';
import { AlertCircle, LogIn, LogOut, ShieldCheck, User, UserPlus } from 'lucide-react';
import { useAuth } from '../hooks/useAuth';

type AuthMode = 'login' | 'register';

export function AuthPanel() {
  const { user, loading, error, login, register, logout, clearError } = useAuth();
  const [mode, setMode] = useState<AuthMode>('login');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [sarInviteCode, setSarInviteCode] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const handleModeChange = (nextMode: AuthMode) => {
    setMode(nextMode);
    clearError();
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setSubmitting(true);
    try {
      if (mode === 'login') {
        await login({ email, password });
      } else {
        await register({
          name,
          email,
          password,
          sarInviteCode: sarInviteCode.trim() || undefined,
        });
      }
    } finally {
      setSubmitting(false);
    }
  };

  if (loading) {
    return (
      <section
        aria-label="Status akun"
        className="rounded-lg border border-cmd-steel bg-cmd-well p-4 text-[16px] text-ink-muted"
      >
        Memeriksa sesi pengguna...
      </section>
    );
  }

  if (user) {
    return (
      <section
        aria-label="Profil pengguna aktif"
        className="rounded-lg border border-cmd-steel bg-cmd-well p-4 text-ink-primary"
      >
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            {user.role === 'SAR' || user.role === 'ADMIN' ? (
              <ShieldCheck className="h-5 w-5 shrink-0 text-safe-emerald" aria-hidden="true" />
            ) : (
              <User className="h-5 w-5 shrink-0 text-cmd-navy" aria-hidden="true" />
            )}
            <div>
              <p className="text-[16px] font-bold text-ink-primary">{user.name}</p>
              <p className="text-[14px] text-ink-muted">
                {user.email} (
                {user.role === 'ADMIN'
                  ? 'Admin'
                  : user.role === 'SAR'
                    ? 'Petugas SAR'
                    : 'Publik'}
                )
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => void logout()}
            className="inline-flex min-h-[48px] items-center gap-2 rounded-md border border-cmd-steel bg-cmd-ivory px-4 text-[16px] font-bold text-ink-primary transition-opacity duration-150 hover:opacity-90 focus-visible:outline focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-cmd-navy"
          >
            <LogOut className="h-4 w-4" aria-hidden="true" />
            Keluar
          </button>
        </div>
      </section>
    );
  }

  return (
    <section
      aria-label="Autentikasi Pandu"
      className="rounded-lg border border-cmd-steel bg-cmd-well p-4 text-ink-primary"
    >
      <div className="mb-4 flex items-center justify-between gap-2 border-b border-cmd-steel pb-3">
        <h2 className="text-[20px] font-bold text-ink-primary">
          {mode === 'login' ? 'Masuk Akun' : 'Daftar Akun'}
        </h2>
        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => handleModeChange('login')}
            className={`min-h-[48px] rounded-md px-3 text-[14px] font-bold transition-opacity duration-150 focus-visible:outline focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-cmd-navy ${
              mode === 'login'
                ? 'bg-cmd-navy text-cmd-ivory'
                : 'border border-cmd-steel bg-cmd-ivory text-ink-primary'
            }`}
          >
            Masuk
          </button>
          <button
            type="button"
            onClick={() => handleModeChange('register')}
            className={`min-h-[48px] rounded-md px-3 text-[14px] font-bold transition-opacity duration-150 focus-visible:outline focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-cmd-navy ${
              mode === 'register'
                ? 'bg-cmd-navy text-cmd-ivory'
                : 'border border-cmd-steel bg-cmd-ivory text-ink-primary'
            }`}
          >
            Daftar
          </button>
        </div>
      </div>

      {error ? (
        <div
          role="alert"
          className="mb-4 flex items-start gap-2 rounded-md border border-hazard-red bg-cmd-ivory p-3 text-[14px] text-hazard-red"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{error}</span>
        </div>
      ) : null}

      <form onSubmit={(e) => void handleSubmit(e)} className="space-y-3">
        {mode === 'register' ? (
          <div>
            <label htmlFor="auth-name" className="mb-1 block text-[14px] text-ink-primary">
              Nama Lengkap
            </label>
            <input
              id="auth-name"
              type="text"
              required
              maxLength={80}
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Nama petugas atau warga"
              className="min-h-[48px] w-full rounded-md border border-cmd-steel bg-cmd-ivory px-3 text-[16px] text-ink-primary focus-visible:outline focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-cmd-navy"
            />
          </div>
        ) : null}

        <div>
          <label htmlFor="auth-email" className="mb-1 block text-[14px] text-ink-primary">
            Email
          </label>
          <input
            id="auth-email"
            type="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="nama@instansi.go.id"
            className="min-h-[48px] w-full rounded-md border border-cmd-steel bg-cmd-ivory px-3 text-[16px] text-ink-primary focus-visible:outline focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-cmd-navy"
          />
        </div>

        <div>
          <label htmlFor="auth-password" className="mb-1 block text-[14px] text-ink-primary">
            Kata Sandi
          </label>
          <input
            id="auth-password"
            type="password"
            required
            minLength={8}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="Minimal 8 karakter"
            className="min-h-[48px] w-full rounded-md border border-cmd-steel bg-cmd-ivory px-3 text-[16px] text-ink-primary focus-visible:outline focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-cmd-navy"
          />
        </div>

        {mode === 'register' ? (
          <div>
            <label htmlFor="auth-invite" className="mb-1 block text-[14px] text-ink-muted">
              Kode Undangan SAR / Admin (opsional)
            </label>
            <input
              id="auth-invite"
              type="text"
              value={sarInviteCode}
              onChange={(e) => setSarInviteCode(e.target.value)}
              placeholder="Kosongkan untuk akun publik"
              className="min-h-[48px] w-full rounded-md border border-cmd-steel bg-cmd-ivory px-3 text-[16px] text-ink-primary focus-visible:outline focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-cmd-navy"
            />
          </div>
        ) : null}

        <button
          type="submit"
          disabled={submitting}
          className="inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-md bg-cmd-navy px-4 text-[16px] font-bold text-cmd-ivory transition-opacity duration-150 hover:opacity-90 disabled:opacity-60 focus-visible:outline focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-cmd-navy"
        >
          {mode === 'login' ? (
            <>
              <LogIn className="h-4 w-4" aria-hidden="true" />
              {submitting ? 'Memproses...' : 'Masuk'}
            </>
          ) : (
            <>
              <UserPlus className="h-4 w-4" aria-hidden="true" />
              {submitting ? 'Memproses...' : 'Buat Akun'}
            </>
          )}
        </button>
      </form>
    </section>
  );
}
