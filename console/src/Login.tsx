import { useEffect, useState } from 'react'
import qrcode from 'qrcode-generator'
import { auth, setToken, type Stage } from './api'
import { Button, CopyText, ErrorLine, Field } from './ui'

function Qr({ text }: { text: string }) {
  const qr = qrcode(0, 'M')
  qr.addData(text)
  qr.make()
  const n = qr.getModuleCount()
  const cells: string[] = []
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (qr.isDark(r, c)) cells.push(`M${c + 4},${r + 4}h1v1h-1z`)
  return (
    <svg className="qr" viewBox={`0 0 ${n + 8} ${n + 8}`} width={200} height={200} role="img" aria-label="QR code de configuration de la double authentification">
      <rect width={n + 8} height={n + 8} fill="#fff" />
      <path d={cells.join('')} fill="#000" />
    </svg>
  )
}

export function Login({ onDone, notice }: { onDone: () => void; notice: string | null }) {
  const [stage, setStage] = useState<Stage | 'credentials'>('credentials')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [code, setCode] = useState('')
  const [enroll, setEnroll] = useState<{ secret: string; otpauth: string } | null>(null)
  const [error, setError] = useState<unknown>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (stage === 'enroll' && !enroll) auth.enroll().then(setEnroll).catch(fail)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stage])

  function fail(e: unknown) {
    setError(e)
    const code = (e as { code?: string }).code
    if (code === 'session_expired' || code === 'session_invalid' || code === 'wrong_stage') {
      setToken(null)
      setStage('credentials')
      setEnroll(null)
    }
  }

  async function run(fn: () => Promise<void>) {
    setBusy(true)
    setError(null)
    try {
      await fn()
    } catch (e) {
      fail(e)
    } finally {
      setBusy(false)
    }
  }

  const next = (s: Stage) => {
    setCode('')
    if (s === 'active') onDone()
    else setStage(s)
  }

  return (
    <div className="login">
      <div className="login__card">
        <div className="brand brand--login">
          <img src="./symbol.png" alt="" width={32} height={32} />
          <div>
            <strong>Gaming Hub</strong>
            <span>Developer Console · accès réservé</span>
          </div>
        </div>
        {notice && stage === 'credentials' && <div className="notice">{notice}</div>}

        {stage === 'credentials' && (
          <form onSubmit={(e) => { e.preventDefault(); void run(async () => {
            const r = await auth.login(email, password)
            setToken(r.token)
            setPassword('')
            next(r.stage)
          }) }}>
            <Field label="Adresse e-mail">
              <input type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} required />
            </Field>
            <Field label="Mot de passe">
              <input type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required />
            </Field>
            <ErrorLine error={error} />
            <Button type="submit" kind="primary" disabled={busy}>{busy ? 'Vérification…' : 'Continuer'}</Button>
            <p className="muted small">Comptes administrateurs uniquement : un compte joueur Gaming Hub ne donne aucun accès.</p>
          </form>
        )}

        {stage === 'password' && (
          <form onSubmit={(e) => { e.preventDefault(); if (newPassword !== confirm) { setError({ code: 'mismatch' }); return } void run(async () => next((await auth.setPassword(newPassword)).stage)) }}>
            <h1>Choisir votre mot de passe</h1>
            <p className="muted">Le mot de passe temporaire doit être remplacé : 12 caractères au moins, 3 types parmi minuscules, majuscules, chiffres et symboles.</p>
            <Field label="Nouveau mot de passe">
              <input type="password" autoComplete="new-password" value={newPassword} onChange={(e) => setNewPassword(e.target.value)} required minLength={12} />
            </Field>
            <Field label="Confirmer">
              <input type="password" autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} required />
            </Field>
            {(error as { code?: string })?.code === 'mismatch' ? <div className="error-line">Les deux saisies diffèrent.</div> : <ErrorLine error={error} />}
            <Button type="submit" kind="primary" disabled={busy}>Enregistrer</Button>
          </form>
        )}

        {(stage === 'enroll' || stage === 'mfa') && (
          <form onSubmit={(e) => { e.preventDefault(); void run(async () => next((await auth.verify(code)).stage)) }}>
            {stage === 'enroll' ? (
              <>
                <h1>Activer la double authentification</h1>
                <p className="muted">Obligatoire pour tous les administrateurs. Scannez ce code avec une application d’authentification (Google Authenticator, Microsoft Authenticator, 1Password, Aegis…), puis saisissez le code à 6 chiffres.</p>
                {enroll ? (
                  <div className="enroll">
                    <Qr text={enroll.otpauth} />
                    <div>
                      <span className="field__label">Ou saisissez la clé :</span>
                      <CopyText value={enroll.secret.replace(/(.{4})/g, '$1 ').trim()} />
                    </div>
                  </div>
                ) : <p className="muted">Préparation…</p>}
              </>
            ) : (
              <>
                <h1>Code de vérification</h1>
                <p className="muted">Saisissez le code à 6 chiffres de votre application d’authentification.</p>
              </>
            )}
            <Field label="Code">
              <input className="code-input" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9 ]{6,7}" maxLength={7} value={code} onChange={(e) => setCode(e.target.value)} required autoFocus />
            </Field>
            <ErrorLine error={error} />
            <Button type="submit" kind="primary" disabled={busy || code.replace(/\s/g, '').length !== 6}>Vérifier</Button>
            <button type="button" className="link-btn" onClick={() => { void auth.logout(); setToken(null); setStage('credentials'); setEnroll(null) }}>Annuler</button>
          </form>
        )}
      </div>
    </div>
  )
}
