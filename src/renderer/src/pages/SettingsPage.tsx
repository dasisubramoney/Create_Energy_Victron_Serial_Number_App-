import { zodResolver } from '@hookform/resolvers/zod'
import { useEffect, useState, type ReactNode } from 'react'
import { useForm, useWatch, type UseFormRegister } from 'react-hook-form'
import type { z } from 'zod'
import { pcSettingsUpdateSchema } from '@shared/schemas/settings'
import { scannerSettingsSchema, type ScannerSettings } from '@shared/schemas/screens'
import { companySettingsSchema } from '@shared/schemas/documents'
import { usePc } from '../state/pc'
import { BackupPanel } from '../components/BackupPanel'
import { Notice } from '../components/Status'
import { errorText } from '../lib/load'
import type { DatabaseCheck } from '@shared/ipc'

function Panel({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="border border-rule bg-surface">
      <h2 className="border-b border-rule px-4 py-2 text-base font-bold">{title}</h2>
      <div className="px-4 py-3">{children}</div>
    </section>
  )
}

function Detail({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[160px_1fr] gap-3 border-b border-rule-inner py-1.5 last:border-b-0">
      <dt className="text-muted">{label}</dt>
      <dd className="min-w-0 break-all">{children}</dd>
    </div>
  )
}

type PcForm = z.input<typeof pcSettingsUpdateSchema>
type PcFormOutput = z.output<typeof pcSettingsUpdateSchema>

function TextField({
  name,
  label,
  help,
  error,
  width,
  mono,
  register
}: {
  name: keyof PcForm
  label: string
  help: string
  error: string | undefined
  width: string
  mono?: boolean
  register: UseFormRegister<PcForm>
}) {
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={name} className="font-semibold">
        {label}
      </label>
      <input
        id={name}
        className={`field ${width} ${mono ? 'font-mono uppercase' : ''}`}
        autoComplete="off"
        aria-invalid={error ? 'true' : 'false'}
        aria-describedby={`${name}-help${error ? ` ${name}-error` : ''}`}
        {...register(name)}
      />
      <span id={`${name}-help`} className="text-sm text-muted">
        {help}
      </span>
      {error && (
        <span id={`${name}-error`} className="text-sm font-semibold text-problem">
          {error}
        </span>
      )}
    </div>
  )
}

function ThisPcForm() {
  const { settings, saveSettings } = usePc()
  const [status, setStatus] = useState<{ kind: 'saved' | 'error'; text: string } | null>(null)
  const { register, handleSubmit, reset, formState } = useForm<PcForm, unknown, PcFormOutput>({
    resolver: zodResolver(pcSettingsUpdateSchema),
    defaultValues: { userName: '', pcName: '', pcCode: '' }
  })

  useEffect(() => {
    if (settings) reset({ userName: settings.userName, pcName: settings.pcName, pcCode: settings.pcCode })
  }, [settings, reset])

  const onSubmit = handleSubmit(async (values) => {
    setStatus(null)
    try {
      await saveSettings(values)
      setStatus({ kind: 'saved', text: 'Saved.' })
    } catch (error) {
      setStatus({ kind: 'error', text: error instanceof Error ? error.message : String(error) })
    }
  })

  const errors = formState.errors

  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-3">
      <TextField
        name="userName"
        label="Your name"
        help="Printed as Captured by on every batch and certificate made on this PC."
        error={errors.userName?.message}
        width="w-[320px]"
        register={register}
      />
      <TextField
        name="pcName"
        label="PC name"
        help="Tells you which PC a batch came from, for example Stores PC or Dispatch PC."
        error={errors.pcName?.message}
        width="w-[320px]"
        register={register}
      />
      <TextField
        name="pcCode"
        label="PC code"
        help="2 to 6 letters or digits, different on every PC. Part of each certificate number, for example SC-ST1-2026-0001. Changing it starts a new number sequence."
        error={errors.pcCode?.message}
        width="w-[120px]"
        mono
        register={register}
      />

      <div className="flex items-center gap-3">
        <button type="submit" className="btn btn-primary" disabled={!settings || formState.isSubmitting}>
          Save
        </button>
        {status && (
          <span role="status" className={status.kind === 'saved' ? 'text-complete' : 'font-semibold text-problem'}>
            {status.text}
          </span>
        )}
      </div>
    </form>
  )
}

function ScannerForm() {
  const [status, setStatus] = useState<{ kind: 'saved' | 'error'; text: string } | null>(null)
  const { register, handleSubmit, reset, formState } = useForm<ScannerSettings>({
    resolver: zodResolver(scannerSettingsSchema),
    defaultValues: { stripPrefix: '', stripSuffix: '' }
  })

  useEffect(() => {
    let live = true
    window.ce.scanner.get().then(
      (s) => {
        if (live) reset(s)
      },
      (e: unknown) => {
        if (live) setStatus({ kind: 'error', text: e instanceof Error ? e.message : String(e) })
      }
    )
    return () => {
      live = false
    }
  }, [reset])

  const onSubmit = handleSubmit(async (values) => {
    setStatus(null)
    try {
      reset(await window.ce.scanner.update(values))
      setStatus({ kind: 'saved', text: 'Saved.' })
    } catch (error) {
      setStatus({ kind: 'error', text: error instanceof Error ? error.message : String(error) })
    }
  })

  const errors = formState.errors
  const field = (name: keyof ScannerSettings, label: string, help: string) => (
    <div className="flex flex-col gap-1">
      <label htmlFor={name} className="font-semibold">
        {label}
      </label>
      <input
        id={name}
        className="field w-[120px] font-mono"
        autoComplete="off"
        aria-invalid={errors[name] ? 'true' : 'false'}
        {...register(name)}
      />
      <span className="text-sm text-muted">{help}</span>
      {errors[name] && <span className="text-sm font-semibold text-problem">{errors[name].message}</span>}
    </div>
  )

  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-3">
      <p className="max-w-[70ch]">
        Most scanners send only the serial and then Enter. If yours adds characters before or after the serial, enter
        them here and the app removes them from every scan.
      </p>
      <div className="flex gap-6">
        {field('stripPrefix', 'Remove before the serial', 'For example ]C1. Leave empty if not needed.')}
        {field('stripSuffix', 'Remove after the serial', 'Leave empty if not needed.')}
      </div>
      <div className="flex items-center gap-3">
        <button type="submit" className="btn btn-primary" disabled={formState.isSubmitting}>
          Save scanner settings
        </button>
        {status && (
          <span role="status" className={status.kind === 'saved' ? 'text-complete' : 'font-semibold text-problem'}>
            {status.text}
          </span>
        )}
      </div>
    </form>
  )
}

type CompanyForm = z.input<typeof companySettingsSchema>
type CompanyFormOutput = z.output<typeof companySettingsSchema>

const COMPANY_FIELDS: {
  name: Exclude<keyof CompanyForm, 'printContactName' | 'exportFolder'>
  label: string
  wide?: boolean
  mono?: boolean
}[] = [
  { name: 'name', label: 'Company name' },
  { name: 'registrationNo', label: 'Registration number', mono: true },
  { name: 'vatNumber', label: 'VAT number', mono: true },
  { name: 'phone', label: 'Phone' },
  { name: 'email', label: 'Email' },
  { name: 'website', label: 'Website' },
  { name: 'address', label: 'Address', wide: true }
]

function CompanyFormPanel() {
  const [status, setStatus] = useState<{ kind: 'saved' | 'error'; text: string } | null>(null)
  const [defaultFolder, setDefaultFolder] = useState('')
  const { register, handleSubmit, reset, setValue, control, formState } = useForm<
    CompanyForm,
    unknown,
    CompanyFormOutput
  >({
    resolver: zodResolver(companySettingsSchema),
    defaultValues: {
      name: '',
      registrationNo: '',
      vatNumber: '',
      address: '',
      phone: '',
      email: '',
      website: '',
      printContactName: false,
      exportFolder: ''
    }
  })

  useEffect(() => {
    let live = true
    window.ce.company.get().then(
      ({ defaultExportFolder, ...company }) => {
        if (!live) return
        setDefaultFolder(defaultExportFolder)
        reset(company)
      },
      (e: unknown) => {
        if (live) setStatus({ kind: 'error', text: e instanceof Error ? e.message : String(e) })
      }
    )
    return () => {
      live = false
    }
  }, [reset])

  const onSubmit = handleSubmit(async (values) => {
    setStatus(null)
    try {
      const { defaultExportFolder, ...saved } = await window.ce.company.update(values)
      setDefaultFolder(defaultExportFolder)
      reset(saved)
      setStatus({ kind: 'saved', text: 'Saved.' })
    } catch (error) {
      setStatus({ kind: 'error', text: error instanceof Error ? error.message : String(error) })
    }
  })

  const chooseFolder = async () => {
    const folder = await window.ce.company.chooseFolder()
    if (folder) setValue('exportFolder', folder, { shouldDirty: true })
  }

  const errors = formState.errors
  const folder = useWatch({ control, name: 'exportFolder' })

  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-3">
      <p className="max-w-[70ch]">
        Printed on the letterhead of every certificate. Empty fields are left off. The registration number, VAT number,
        address and phone are still to come from Create Energy.
      </p>
      <div className="grid grid-cols-[repeat(3,minmax(0,1fr))] gap-3">
        {COMPANY_FIELDS.map((f) => (
          <div key={f.name} className={`flex flex-col gap-1 ${f.wide ? 'col-span-3' : ''}`}>
            <label htmlFor={`company-${f.name}`} className="font-semibold">
              {f.label}
            </label>
            <input
              id={`company-${f.name}`}
              className={`field ${f.mono ? 'font-mono' : ''}`}
              autoComplete="off"
              aria-invalid={errors[f.name] ? 'true' : 'false'}
              {...register(f.name)}
            />
            {errors[f.name] && <span className="text-sm font-semibold text-problem">{errors[f.name]?.message}</span>}
          </div>
        ))}
      </div>
      <label className="flex items-center gap-2">
        <input type="checkbox" {...register('printContactName')} />
        Print the customer&apos;s contact name on certificates
      </label>
      <div className="flex flex-col gap-1">
        <span className="font-semibold">Export folder</span>
        <div className="flex items-center gap-2">
          <span className="field flex min-w-0 flex-1 items-center font-mono break-all">{folder || defaultFolder}</span>
          <button type="button" className="btn btn-secondary" onClick={() => void chooseFolder()}>
            Choose folder
          </button>
          {folder && (
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => setValue('exportFolder', '', { shouldDirty: true })}
            >
              Use the default
            </button>
          )}
        </div>
        <span className="text-sm text-muted">
          Certificates and serial lists are saved here. A OneDrive folder keeps them backed up.
        </span>
      </div>
      <div className="flex items-center gap-3">
        <button type="submit" className="btn btn-primary" disabled={formState.isSubmitting}>
          Save company details
        </button>
        {status && (
          <span role="status" className={status.kind === 'saved' ? 'text-complete' : 'font-semibold text-problem'}>
            {status.text}
          </span>
        )}
      </div>
    </form>
  )
}

/** The check run when the app opened, and a button to run it again now. */
function DatabaseCheckNow({ opened }: { opened: DatabaseCheck | null }) {
  const [result, setResult] = useState<{ check: DatabaseCheck; at: string } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [running, setRunning] = useState(false)
  if (!opened) return null
  const check = result?.check ?? opened
  return (
    <span className="flex flex-col items-start gap-1">
      <span className={check.ok ? undefined : 'font-semibold text-problem'}>
        {check.ok ? 'Passed' : `Failed: ${check.detail}`}
        {result ? `, checked at ${result.at}` : ' when the app opened'}
      </span>
      <button
        type="button"
        className="btn btn-secondary"
        disabled={running}
        onClick={() => {
          setRunning(true)
          setError(null)
          window.ce.app
            .checkDatabase()
            .then((c) =>
              setResult({
                check: c,
                at: new Date().toLocaleTimeString('en-GB', { timeZone: 'Africa/Johannesburg', hour12: false })
              })
            )
            .catch((e: unknown) => setError(errorText(e)))
            .finally(() => setRunning(false))
        }}
      >
        {running ? 'Checking' : 'Check the database now'}
      </button>
      {error && <Notice tone="problem">{error}</Notice>}
    </span>
  )
}

export function SettingsPage() {
  const { info, settings } = usePc()

  return (
    <div className="flex max-w-[880px] flex-col gap-4">
      <h1 className="text-lg font-bold">Settings</h1>

      <Panel title="This PC">
        <ThisPcForm />
      </Panel>

      <Panel title="Company and documents">
        <CompanyFormPanel />
      </Panel>

      <Panel title="Scanner">
        <ScannerForm />
      </Panel>

      <BackupPanel />

      <Panel title="Data on this PC">
        <p className="mb-3 max-w-[70ch]">
          Each PC keeps its own orders, batches and serials. PCs do not share data. A serial is checked for duplicates
          only against this PC, so the same unit could be captured on two PCs without a warning. Serialise each order on
          one PC.
        </p>
        <dl>
          <Detail label="Database file">
            <span className="font-mono">{info?.databasePath ?? ''}</span>
          </Detail>
          <Detail label="Database check">
            <DatabaseCheckNow opened={info?.databaseCheck ?? null} />
          </Detail>
          <Detail label="Schema version">{info?.schemaVersion ?? ''}</Detail>
          <Detail label="PC id">
            <span className="font-mono">{settings?.pcId ?? ''}</span>
          </Detail>
          <Detail label="App version">{info?.version ?? ''}</Detail>
        </dl>
      </Panel>

      <Panel title="Privacy">
        <div className="flex max-w-[70ch] flex-col gap-2">
          <p>
            Imported PrestaShop orders contain personal information protected by POPIA. This app keeps only what the
            serial certificate needs: the customer company, VAT number and, where printed, the contact name. Email
            addresses and phone numbers are not stored.
          </p>
          <p>
            The order PDF itself is not kept. Only a fingerprint of the file (SHA-256) is stored, so the same PDF is
            recognised if it is imported again.
          </p>
          <p>
            If a customer asks for their personal details to be removed, ask the app's maintainer. Their serial records
            stay, linked to an anonymised customer.
          </p>
        </div>
      </Panel>
    </div>
  )
}
