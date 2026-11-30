import { AccessNotice, DataState, KeyValue, NoticeBanner, StatusPill, StudioPageHeader, StudioSection } from '@/components/ai-studio/primitives'
import { setSystemSettingAction, upsertBudgetAction } from '@/app/(frontend)/ai-studio/actions'
import { formatUsd, numericAmount } from '@/lib/ai-studio/budget'
import { loadAccounts, loadBudgets, loadSystemSettings } from '@/lib/ai-studio/data'
import { formatEasternDateTime } from '@/lib/ai-studio/time'
import { requireStudioAccess } from '@/lib/ai-studio/server'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

type SearchParams = Promise<Record<string, string | string[] | undefined>>
const first = (value: string | string[] | undefined) => Array.isArray(value) ? value[0] : value

export default async function SettingsPage({ searchParams }: { searchParams: SearchParams }) {
  const access = await requireStudioAccess('read')
  if (!access.ok) return <AccessNotice access={access} />
  const params = await searchParams
  const [settings, budgets, accounts] = await Promise.all([loadSystemSettings(), loadBudgets(), loadAccounts()])
  const globalSettings = settings.status === 'ok' ? settings.data[0] : null
  const canConfigure = access.user.capabilities.includes('configure')
  const canProduction = access.user.capabilities.includes('production')

  return (
    <main>
      <StudioPageHeader eyebrow="Network controls" title="Settings" description="Global publication gates, emergency stop and spend ceilings. Budget writes are audited. Missing schema is shown explicitly." />
      <NoticeBanner notice={first(params.notice)} error={first(params.error)} />

      <div className="aistudio-grid">
        <div className="aistudio-span-5">
          <StudioSection title="Global stop and publication gates" description="These controls require the production capability. The current migration snapshot does not include editorial_system_settings, so local installs may correctly show unavailable.">
            <DataState result={settings} emptyTitle="No global settings row" emptyBody="The settings table exists but the global row has not been created.">
              {(rows) => {
                const row = rows[0]
                return (
                  <div className="aistudio-list">
                    <dl className="aistudio-kv-list">
                      <KeyValue label="Emergency stop" value={<StatusPill value={row.emergency_stop ? 'on' : 'off'} />} />
                      <KeyValue label="Production publishing" value={<StatusPill value={row.production_publishing_enabled ? 'on' : 'off'} />} />
                      <KeyValue label="Paid generation" value={<StatusPill value={row.paid_generation_enabled ? 'on' : 'off'} />} />
                      <KeyValue label="Updated" value={formatEasternDateTime(row.updated_at)} />
                    </dl>
                    {(['emergency_stop', 'production_publishing_enabled', 'paid_generation_enabled'] as const).map((key) => {
                      const enabled = Boolean(row[key])
                      return (
                        <form key={key} action={setSystemSettingAction} className="aistudio-inline-form">
                          <input type="hidden" name="key" value={key} />
                          <input type="hidden" name="enabled" value={enabled ? 'false' : 'true'} />
                          <input type="hidden" name="returnTo" value="/ai-studio/settings" />
                          <span>{key.replaceAll('_', ' ')}</span>
                          <StatusPill value={enabled ? 'on' : 'off'} />
                          {canProduction ? <button className={enabled ? 'aistudio-button aistudio-button-danger' : 'aistudio-button aistudio-button-good'} type="submit">{enabled ? 'Turn off' : 'Turn on'}</button> : <span className="aistudio-muted aistudio-small">Super-Admin required</span>}
                        </form>
                      )
                    })}
                  </div>
                )
              }}
            </DataState>
            {!globalSettings && settings.status !== 'ok' ? null : null}
          </StudioSection>
        </div>

        <div className="aistudio-span-7">
          <StudioSection title="Create or replace a budget" description="The mutation updates the active row for the same scope and period, or inserts one when none exists.">
            <form action={upsertBudgetAction} className="aistudio-form">
              <input type="hidden" name="returnTo" value="/ai-studio/settings" />
              <div className="aistudio-form-grid">
                <label className="aistudio-field"><span>Scope</span>
                  <select name="scope" disabled={!canConfigure}><option value="network">network</option><option value="account">account</option></select>
                </label>
                <label className="aistudio-field"><span>Account for account scope</span>
                  <select name="accountId" disabled={!canConfigure || accounts.status !== 'ok'}>
                    <option value="">Network budget</option>
                    {accounts.status === 'ok' ? accounts.data.map((account) => <option key={account.id} value={account.id}>{account.display_name}</option>) : null}
                  </select>
                </label>
                <label className="aistudio-field"><span>Period</span>
                  <select name="period" disabled={!canConfigure}><option value="monthly">monthly</option><option value="daily">daily</option></select>
                </label>
                <label className="aistudio-field"><span>Limit in USD</span>
                  <input name="limitAmount" type="number" min="0.01" max="10000" step="0.01" required disabled={!canConfigure} />
                </label>
              </div>
              <label className="aistudio-check"><input type="checkbox" name="hardStop" defaultChecked disabled={!canConfigure} /><span>Hard stop generation when this budget is exceeded</span></label>
              {canConfigure ? <button className="aistudio-button aistudio-button-primary" type="submit">Save budget</button> : <p className="aistudio-muted">Your role cannot edit budgets.</p>}
            </form>
          </StudioSection>
        </div>
      </div>

      <StudioSection title="Active budgets" description="Current active spend ceilings by scope and period.">
        <DataState result={budgets} emptyTitle="No active budgets" emptyBody="The budget table exists but no active rows were returned.">
          {(rows) => (
            <div className="aistudio-table-wrap"><table className="aistudio-table"><thead><tr><th>Scope</th><th>Account</th><th>Period</th><th>Limit</th><th>Soft alert</th><th>Hard stop</th></tr></thead><tbody>
              {rows.map((row) => <tr key={row.id}><td>{row.scope}</td><td>{row.account_name ?? 'Network wide'}</td><td>{row.period}</td><td>{formatUsd(numericAmount(row.limit_amount))}</td><td>{Math.round(numericAmount(row.soft_alert_fraction) * 100)}%</td><td><StatusPill value={row.hard_stop ? 'on' : 'off'} /></td></tr>)}
            </tbody></table></div>
          )}
        </DataState>
      </StudioSection>
    </main>
  )
}
