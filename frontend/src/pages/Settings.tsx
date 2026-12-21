import clsx from 'clsx'
import {
  CheckCircle2,
  Copy,
  Film,
  Footprints,
  Globe,
  HeartPulse,
  House,
  KeyRound,
  Loader2,
  LogOut,
  PlugZap,
  Save,
  ShieldCheck,
  UserRound,
  XCircle,
} from 'lucide-react'
import { useEffect, useState, type ReactNode } from 'react'
import { useLogout } from '../components/Layout'
import { api } from '../auth/api'
import { useAuth, useSetup } from '../auth/store'
import { useProfile, type Profile } from '../store/profile'
import { useVideos } from '../store/videos'
import { useFeatures } from '../store/features'
import { Card, SectionTitle } from '../components/ui'
import { inputClass } from './Login'
import { DevicesSection, HeartRateSection } from './SettingsDevices'

interface SettingsData {
  public_base_url: string
  redirect_uri: string
  local_login_lan_only: boolean
  oidc: {
    enabled: boolean
    discovery_url: string
    client_id: string
    client_secret_set: boolean
    provider_label: string
    admin_role: string
    user_role: string
  }
}

type TestResult = { ok: true; issuer: string } | { ok: false; error: string }

function Field({ label, hint, children }: { label: string; hint?: ReactNode; children: ReactNode }) {
  return (
    <div>
      <label className="mb-1.5 block text-xs font-medium text-slate-400">{label}</label>
      {children}
      {hint && <p className="mt-1.5 text-xs leading-relaxed text-slate-500">{hint}</p>}
    </div>
  )
}

function Switch({ on, onChange }: { on: boolean; onChange: (v: boolean) => void }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      onClick={() => onChange(!on)}
      className={clsx('relative h-7 w-12 shrink-0 rounded-full transition', on ? 'bg-row' : 'bg-white/15')}
    >
      <span
        className={clsx(
          'absolute top-1 h-5 w-5 rounded-full bg-white shadow transition-all',
          on ? 'left-6' : 'left-1',
        )}
      />
    </button>
  )
}

function CopyValue({ label, value }: { label: string; value: string }) {
  const [copied, setCopied] = useState(false)
  return (
    <div className="flex items-center justify-between gap-3 rounded-lg bg-ink/60 px-3 py-2">
      <div className="min-w-0">
        <div className="text-[11px] text-slate-500">{label}</div>
        <div className="truncate font-mono text-sm text-slate-200">{value || '–'}</div>
      </div>
      {value && (
        <button
          type="button"
          onClick={() => {
            navigator.clipboard?.writeText(value).then(() => {
              setCopied(true)
              setTimeout(() => setCopied(false), 1500)
            })
          }}
          className="shrink-0 rounded-md p-1.5 text-slate-400 hover:bg-white/5 hover:text-white"
          title="Kopieren"
        >
          {copied ? <CheckCircle2 className="h-4 w-4 text-good" /> : <Copy className="h-4 w-4" />}
        </button>
      )}
    </div>
  )
}

export default function Settings() {
  const user = useAuth((s) => s.user)
  const logout = useLogout()
  const isAdmin = user?.role === 'admin'

  return (
    <div className="space-y-8">
      <header>
        <h1 className="text-3xl font-bold tracking-tight text-white md:text-4xl">Einstellungen</h1>
      </header>

      <section>
        <SectionTitle>
          <span className="inline-flex items-center gap-2">
            <UserRound className="h-4 w-4" /> Konto
          </span>
        </SectionTitle>
        <Card className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <div className="font-semibold text-white">{user?.full_name || user?.username}</div>
            <div className="mt-0.5 text-sm text-slate-400">
              {user?.username} · {user?.role === 'admin' ? 'Administrator' : 'Nutzer'} ·{' '}
              {user?.auth_method === 'oidc' ? 'über Keycloak' : 'lokales Konto'}
            </div>
          </div>
          <button
            onClick={logout}
            className="inline-flex items-center gap-2 rounded-xl border border-line bg-panel-2 px-4 py-2.5 text-sm font-semibold text-rose-300 hover:bg-white/5"
          >
            <LogOut className="h-4 w-4" /> Abmelden
          </button>
        </Card>
      </section>

      <ProfileSection />
      <HeartRateSection />
      <DevicesSection isAdmin={isAdmin} />

      {isAdmin && <TrainingFeatures />}
      {isAdmin && <AdminSettings />}
      {isAdmin && <VideoSourceSettings />}
    </div>
  )
}

/** Admin: Laufbandsteuerung für alle freigeben oder abschalten. */
function TrainingFeatures() {
  const { treadmillControl, loaded, load, setTreadmillControl } = useFeatures()
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    if (!loaded) load()
  }, [loaded, load])
  return (
    <section>
      <SectionTitle>
        <span className="inline-flex items-center gap-2">
          <Footprints className="h-4 w-4" /> Training
        </span>
      </SectionTitle>
      <Card className="flex items-center justify-between gap-4">
        <div>
          <div className="font-semibold text-white">Laufband aus der App steuern</div>
          <div className="text-sm text-slate-400">
            {treadmillControl ? 'An: Manuell, im Trainingsplan Automatik.' : 'Aus: Tempo und Steigung nur am Gerät.'}
          </div>
          {error && <div className="mt-1 text-sm text-rose-300">{error}</div>}
        </div>
        <Switch
          on={treadmillControl}
          onChange={(v) => {
            setError(null)
            setTreadmillControl(v).catch((e: Error) => setError(e.message))
          }}
        />
      </Card>
    </section>
  )
}

function ProfileSection() {
  const profile = useProfile((s) => s.profile)
  const save = useProfile((s) => s.save)
  const [form, setForm] = useState({ birth_year: '', resting_hr: '', max_hr: '', weight_kg: '', sex: '', max_speed_kmh: '16' })
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null)

  useEffect(() => {
    if (!profile) return
    setForm({
      birth_year: profile.birth_year?.toString() ?? '',
      resting_hr: profile.resting_hr?.toString() ?? '',
      max_hr: profile.max_hr?.toString() ?? '',
      weight_kg: profile.weight_kg?.toString().replace('.', ',') ?? '',
      sex: profile.sex ?? '',
      max_speed_kmh: profile.max_speed_kmh.toString().replace('.', ','),
    })
  }, [profile])

  const num = (v: string) => (v.trim() ? Number(v.replace(',', '.')) : null)
  const submit = async () => {
    setBusy(true)
    setMessage(null)
    try {
      await save({
        birth_year: num(form.birth_year),
        resting_hr: num(form.resting_hr),
        max_hr: num(form.max_hr),
        weight_kg: num(form.weight_kg),
        sex: (form.sex || null) as Profile['sex'],
        max_speed_kmh: num(form.max_speed_kmh) ?? 16,
      })
      setMessage({ ok: true, text: 'Gespeichert.' })
    } catch (e) {
      setMessage({ ok: false, text: (e as Error).message })
    } finally {
      setBusy(false)
    }
  }

  const input = (key: keyof typeof form, placeholder: string, mode: 'numeric' | 'decimal' = 'numeric') => (
    <input
      value={form[key]}
      onChange={(e) => setForm({ ...form, [key]: e.target.value })}
      inputMode={mode}
      placeholder={placeholder}
      className={inputClass}
    />
  )

  return (
    <section>
      <SectionTitle>
        <span className="inline-flex items-center gap-2">
          <HeartPulse className="h-4 w-4" /> Profil
        </span>
      </SectionTitle>
      <Card className="space-y-4">
        <p className="text-sm text-slate-400">
          Für Pulszonen, Fitnesslevel und Kalorien. Den Ruhepuls misst du am besten morgens im Liegen – oder nimm den
          Wert aus der Apple-Health-App.
        </p>
        <div className="grid gap-4 sm:grid-cols-3">
          <Field label="Geburtsjahr">{input('birth_year', '1980')}</Field>
          <Field label="Ruhepuls">{input('resting_hr', '60')}</Field>
          <Field
            label="Maximalpuls (optional)"
            hint={
              profile?.max_hr
                ? 'Eigener Wert, z. B. aus einem Belastungstest.'
                : `Leer lassen = aus dem Alter geschätzt (${profile?.max_hr_effective ?? '–'} bpm).`
            }
          >
            {input('max_hr', profile ? String(profile.max_hr_effective) : '')}
          </Field>
          <Field label="Gewicht (kg)" hint="Für die Kalorienschätzung.">
            {input('weight_kg', '80', 'decimal')}
          </Field>
          <Field label="Geschlecht" hint="Nur für die Kalorienformel.">
            <select value={form.sex} onChange={(e) => setForm({ ...form, sex: e.target.value })} className={inputClass}>
              <option value="">keine Angabe</option>
              <option value="m">männlich</option>
              <option value="w">weiblich</option>
            </select>
          </Field>
          <Field label="Höchsttempo Laufband (km/h)" hint="Schneller stellt die App das Laufband nie.">
            {input('max_speed_kmh', '16', 'decimal')}
          </Field>
        </div>
        <div className="flex flex-wrap items-center gap-4">
          <button
            onClick={submit}
            disabled={busy}
            className="inline-flex items-center gap-2 rounded-xl bg-row px-4 py-2.5 text-sm font-semibold text-ink hover:bg-cyan-300 disabled:opacity-50"
          >
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />} Profil speichern
          </button>
          {message && <span className={clsx('text-sm', message.ok ? 'text-good' : 'text-bad')}>{message.text}</span>}
        </div>
      </Card>
    </section>
  )
}

interface VideoSourceForm {
  server: string
  share: string
  folder: string
  folder_row: string
  username: string
  password: string
  password_set: boolean
  port: number
}

function VideoSourceSettings() {
  const [form, setForm] = useState<VideoSourceForm | null>(null)
  const [busy, setBusy] = useState<'save' | 'test' | null>(null)
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null)
  const reloadVideos = useVideos((s) => s.load)

  useEffect(() => {
    api<Omit<VideoSourceForm, 'password'>>('/api/settings/videos')
      .then((v) => setForm({ ...v, password: '' }))
      .catch((e: Error) => setMessage({ ok: false, text: e.message }))
  }, [])

  if (!form) return null
  const body = { ...form, password: form.password ? form.password : null }

  const test = async () => {
    setBusy('test')
    setMessage(null)
    try {
      const r = await api<{
        ok: boolean
        error?: string
        counts?: { myrun: number; pm5: number }
        errors?: { myrun?: string; pm5?: string }
      }>('/api/settings/videos/test', { body })
      const part = (label: string, k: 'myrun' | 'pm5') => `${label}: ${r.errors?.[k] ?? `${r.counts?.[k] ?? 0} Videos`}`
      setMessage(
        r.counts
          ? { ok: r.ok, text: `Mit der NAS verbunden.\n${part('Laufen', 'myrun')}\n${part('Rudern', 'pm5')}` }
          : { ok: false, text: r.error ?? 'Fehler' },
      )
    } catch (e) {
      setMessage({ ok: false, text: (e as Error).message })
    } finally {
      setBusy(null)
    }
  }

  const saveSource = async () => {
    setBusy('save')
    setMessage(null)
    try {
      const v = await api<Omit<VideoSourceForm, 'password'>>('/api/settings/videos', { method: 'PUT', body })
      setForm({ ...v, password: '' })
      setMessage({ ok: true, text: 'Gespeichert.' })
      reloadVideos()
    } catch (e) {
      setMessage({ ok: false, text: (e as Error).message })
    } finally {
      setBusy(null)
    }
  }

  const set = (patch: Partial<VideoSourceForm>) => setForm({ ...form, ...patch })

  return (
    <section>
      <SectionTitle>
        <span className="inline-flex items-center gap-2">
          <Film className="h-4 w-4" /> Trainingsvideos (NAS)
        </span>
      </SectionTitle>
      <Card className="space-y-4">
        <p className="text-sm text-slate-400">
          Videos aus einer Freigabe auf der NAS (SMB). Die App zeigt alle mp4-, m4v-, mov- und webm-Dateien im Ordner und in
          Unterordnern, beim Laufen die Laufvideos, beim Rudern die Ruder-Videos. Steht das Tempo im Dateinamen (z. B. „Rheinufer_10,5kmh.mp4“), wird es übernommen.
        </p>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="NAS (Name oder IP)" hint="Auch „smb://nas/freigabe/ordner“ zum Einfügen.">
            <input value={form.server} onChange={(e) => set({ server: e.target.value })} placeholder="nas.local" className={inputClass} />
          </Field>
          <Field label="Freigabe" hint="Nur der Name der Freigabe, z. B. „Public“. Ordner kommen in die Felder darunter.">
            <input value={form.share} onChange={(e) => set({ share: e.target.value })} placeholder="Public" className={inputClass} />
          </Field>
          <Field label="Ordner für Laufvideos" hint="Pfad ab der Freigabe, z. B. „Videos/Laufen“ (/ oder \ geht beides). Leer = ganze Freigabe.">
            <input value={form.folder} onChange={(e) => set({ folder: e.target.value })} placeholder="Laufen" className={inputClass} />
          </Field>
          <Field label="Ordner für Ruder-Videos" hint="Pfad ab derselben Freigabe, z. B. „Videos/Rudern“.">
            <input value={form.folder_row} onChange={(e) => set({ folder_row: e.target.value })} placeholder="Rudern" className={inputClass} />
          </Field>
          <Field label="Port">
            <input
              value={form.port}
              onChange={(e) => set({ port: Number(e.target.value) || 445 })}
              inputMode="numeric"
              className={inputClass}
            />
          </Field>
          <Field label="Benutzer" hint="Am besten ein eigener NAS-Benutzer mit Nur-Lese-Rechten.">
            <input value={form.username} onChange={(e) => set({ username: e.target.value })} autoComplete="off" className={inputClass} />
          </Field>
          <Field label="Passwort" hint={form.password_set ? 'Gespeichert. Leer lassen, um es zu behalten.' : undefined}>
            <input
              type="password"
              value={form.password}
              onChange={(e) => set({ password: e.target.value })}
              placeholder={form.password_set ? '••••••••' : ''}
              autoComplete="new-password"
              className={inputClass}
            />
          </Field>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <button
            onClick={saveSource}
            disabled={busy !== null}
            className="inline-flex items-center gap-2 rounded-xl bg-row px-4 py-2.5 text-sm font-semibold text-ink hover:bg-cyan-300 disabled:opacity-50"
          >
            {busy === 'save' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />} Speichern
          </button>
          <button
            onClick={test}
            disabled={busy !== null || !form.server}
            className="inline-flex items-center gap-2 rounded-xl border border-line bg-panel-2 px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-50"
          >
            {busy === 'test' && <Loader2 className="h-4 w-4 animate-spin" />} Verbindung testen
          </button>
          {message && <span className={clsx('whitespace-pre-line text-sm', message.ok ? 'text-good' : 'text-bad')}>{message.text}</span>}
        </div>
      </Card>
    </section>
  )
}

function AdminSettings() {
  const reloadStatus = useSetup((s) => s.load)
  const network = useSetup((s) => s.status?.network)
  const [data, setData] = useState<SettingsData | null>(null)
  const [secret, setSecret] = useState('')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null)
  const [testing, setTesting] = useState(false)
  const [test, setTest] = useState<TestResult | null>(null)

  useEffect(() => {
    api<SettingsData>('/api/settings')
      .then(setData)
      .catch((e: Error) => setMessage({ ok: false, text: e.message }))
  }, [])

  if (!data) {
    return (
      <div className="flex justify-center py-10">
        <Loader2 className="h-6 w-6 animate-spin text-slate-500" />
      </div>
    )
  }

  const oidc = data.oidc
  const setOidc = (p: Partial<SettingsData['oidc']>) => setData({ ...data, oidc: { ...oidc, ...p } })
  const base = data.public_base_url.trim().replace(/\/+$/, '')
  const redirect = base ? `${base}/login` : ''

  const save = async () => {
    setBusy(true)
    setMessage(null)
    try {
      const saved = await api<SettingsData>('/api/settings', {
        method: 'PUT',
        body: {
          public_base_url: data.public_base_url,
          local_login_lan_only: data.local_login_lan_only,
          oidc: {
            enabled: oidc.enabled,
            discovery_url: oidc.discovery_url,
            client_id: oidc.client_id,
            client_secret: secret ? secret : null, // leer = unverändert
            provider_label: oidc.provider_label,
            admin_role: oidc.admin_role,
            user_role: oidc.user_role,
          },
        },
      })
      setData(saved)
      setSecret('')
      await reloadStatus()
      setMessage({ ok: true, text: 'Gespeichert.' })
    } catch (e) {
      setMessage({ ok: false, text: (e as Error).message })
    } finally {
      setBusy(false)
    }
  }

  const runTest = async () => {
    setTesting(true)
    setTest(null)
    try {
      setTest(await api<TestResult>('/api/settings/oidc/test', { body: { discovery_url: oidc.discovery_url } }))
    } catch (e) {
      setTest({ ok: false, error: (e as Error).message })
    } finally {
      setTesting(false)
    }
  }

  return (
    <>
      <section>
        <SectionTitle>
          <span className="inline-flex items-center gap-2">
            <Globe className="h-4 w-4" /> Öffentliche Adresse
          </span>
        </SectionTitle>
        <Card className="space-y-4">
          <Field
            label="Adresse, unter der RowRun erreichbar ist"
            hint="Die Adresse, die du über deinen Reverse-Proxy vergibst. Keycloak leitet nach der Anmeldung hierhin zurück."
          >
            <input
              value={data.public_base_url}
              onChange={(e) => setData({ ...data, public_base_url: e.target.value })}
              placeholder="https://rowrun.example.org"
              inputMode="url"
              autoCapitalize="none"
              className={inputClass}
            />
          </Field>
          {!base && (
            <button
              type="button"
              onClick={() => setData({ ...data, public_base_url: window.location.origin })}
              className="text-xs text-row hover:underline"
            >
              Aktuelle Adresse übernehmen ({window.location.origin})
            </button>
          )}
        </Card>
      </section>

      <section>
        <SectionTitle>
          <span className="inline-flex items-center gap-2">
            <ShieldCheck className="h-4 w-4" /> Zugriff
          </span>
        </SectionTitle>
        <Card className="space-y-4">
          <label className="flex cursor-pointer items-center justify-between gap-4">
            <div>
              <div className="font-medium text-white">Lokale Konten nur im Heimnetz</div>
              <div className="text-sm text-slate-400">
                Anmeldung mit Benutzername und Passwort nur aus dem lokalen Netz. Von unterwegs geht es nur über
                Keycloak.
              </div>
            </div>
            <Switch
              on={data.local_login_lan_only}
              onChange={(v) => setData({ ...data, local_login_lan_only: v })}
            />
          </label>
          {network && (
            <div
              className={clsx(
                'flex items-start gap-2.5 rounded-lg px-3 py-2.5 text-sm',
                network.lan ? 'bg-emerald-500/10 text-emerald-200' : 'bg-amber-500/10 text-amber-200',
              )}
            >
              {network.lan ? (
                <House className="mt-0.5 h-4 w-4 shrink-0" />
              ) : (
                <Globe className="mt-0.5 h-4 w-4 shrink-0" />
              )}
              <div>
                <div className="font-medium">
                  Diese Verbindung gilt als {network.lan ? 'Heimnetz' : 'extern'}
                </div>
                <div className="text-xs opacity-80">
                  {network.reason} · Absender {network.client_ip}
                </div>
              </div>
            </div>
          )}
          <p className="text-xs leading-relaxed text-slate-500">
            Prüfe das einmal vom iPhone über Mobilfunk mit der öffentlichen Adresse: Dort muss „extern“ stehen.
            Die Ersteinrichtung ist immer nur aus dem Heimnetz möglich.
          </p>
        </Card>
      </section>

      <section>
        <SectionTitle>
          <span className="inline-flex items-center gap-2">
            <KeyRound className="h-4 w-4" /> Anmeldung über Keycloak
          </span>
        </SectionTitle>
        <Card className="space-y-5">
          <label className="flex cursor-pointer items-center justify-between gap-4">
            <div>
              <div className="font-medium text-white">Keycloak-Anmeldung aktivieren</div>
              <div className="text-sm text-slate-400">Der lokale Login bleibt als Notzugang erhalten.</div>
            </div>
            <Switch on={oidc.enabled} onChange={(v) => setOidc({ enabled: v })} />
          </label>

          <div className="grid gap-4 md:grid-cols-2">
            <div className="md:col-span-2">
              <Field label="Realm-URL" hint="z. B. https://sso.example.org/realms/home">
                <div className="flex gap-2">
                  <input
                    value={oidc.discovery_url}
                    onChange={(e) => setOidc({ discovery_url: e.target.value })}
                    placeholder="https://sso.example.org/realms/home"
                    inputMode="url"
                    autoCapitalize="none"
                    className={inputClass}
                  />
                  <button
                    type="button"
                    onClick={runTest}
                    disabled={!oidc.discovery_url || testing}
                    className="inline-flex shrink-0 items-center gap-2 rounded-xl border border-line bg-panel-2 px-4 text-sm font-semibold text-white hover:bg-white/5 disabled:opacity-40"
                  >
                    {testing ? <Loader2 className="h-4 w-4 animate-spin" /> : <PlugZap className="h-4 w-4" />}
                    Testen
                  </button>
                </div>
              </Field>
              {test && (
                <div
                  className={clsx(
                    'mt-2 flex items-start gap-2 rounded-lg px-3 py-2 text-sm',
                    test.ok ? 'bg-emerald-500/10 text-emerald-200' : 'bg-rose-500/10 text-rose-200',
                  )}
                >
                  {test.ok ? <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" /> : <XCircle className="mt-0.5 h-4 w-4 shrink-0" />}
                  <span className="break-all">{test.ok ? `Erreichbar – Issuer: ${test.issuer}` : test.error}</span>
                </div>
              )}
            </div>
            <Field label="Client-ID">
              <input
                value={oidc.client_id}
                onChange={(e) => setOidc({ client_id: e.target.value })}
                placeholder="rowrun-trainer"
                autoCapitalize="none"
                className={inputClass}
              />
            </Field>
            <Field
              label="Client-Secret"
              hint={oidc.client_secret_set ? 'Ist gespeichert. Leer lassen, um es zu behalten.' : 'Aus Keycloak: Client → Credentials.'}
            >
              <input
                type="password"
                value={secret}
                onChange={(e) => setSecret(e.target.value)}
                placeholder={oidc.client_secret_set ? '•••••••• (gespeichert)' : ''}
                autoComplete="off"
                className={inputClass}
              />
            </Field>
            <Field label="Rolle oder Gruppe für Admins" hint="Realm-Rolle, Client-Rolle oder Gruppe.">
              <input
                value={oidc.admin_role}
                onChange={(e) => setOidc({ admin_role: e.target.value })}
                placeholder="rowrun-admin"
                autoCapitalize="none"
                className={inputClass}
              />
            </Field>
            <Field label="Rolle oder Gruppe für Nutzer" hint="Leer lassen, damit sich jedes Konto des Realms anmelden darf.">
              <input
                value={oidc.user_role}
                onChange={(e) => setOidc({ user_role: e.target.value })}
                placeholder="rowrun-user"
                autoCapitalize="none"
                className={inputClass}
              />
            </Field>
            <Field label="Beschriftung des Anmelde-Knopfs">
              <input
                value={oidc.provider_label}
                onChange={(e) => setOidc({ provider_label: e.target.value })}
                className={inputClass}
              />
            </Field>
          </div>

          <div className="rounded-xl border border-line bg-panel-2/60 p-4">
            <div className="mb-3 text-sm font-semibold text-white">So legst du den Client in Keycloak an</div>
            <ol className="mb-4 list-decimal space-y-1 pl-5 text-sm text-slate-400">
              <li>Clients → Create client, Typ „OpenID Connect“, Client-ID wie oben.</li>
              <li>„Client authentication“ einschalten, „Standard flow“ aktiviert lassen.</li>
              <li>Die folgenden Werte eintragen und das Secret unter „Credentials“ kopieren.</li>
              <li>
                Rollen oder Gruppen anlegen und zuweisen. Für Gruppen in Keycloak einen Mapper
                „Group Membership“ zum Client hinzufügen.
              </li>
            </ol>
            <div className="space-y-2">
              <CopyValue label="Valid redirect URIs" value={redirect} />
              <CopyValue label="Web origins" value={base} />
              <CopyValue label="Valid post logout redirect URIs" value={base ? `${base}/*` : ''} />
            </div>
            {!base && <p className="mt-2 text-xs text-amber-300">Bitte zuerst die öffentliche Adresse eintragen.</p>}
          </div>
        </Card>
      </section>

      <div className="flex flex-wrap items-center gap-4">
        <button
          onClick={save}
          disabled={busy}
          className="inline-flex items-center gap-2 rounded-xl bg-row px-5 py-3 font-semibold text-ink transition hover:bg-cyan-300 disabled:opacity-50"
        >
          {busy ? <Loader2 className="h-5 w-5 animate-spin" /> : <Save className="h-5 w-5" />}
          Speichern
        </button>
        {message && (
          <span className={clsx('text-sm', message.ok ? 'text-good' : 'text-bad')}>{message.text}</span>
        )}
      </div>
    </>
  )
}
