import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState, type ReactNode } from 'react';
import { PageHeader } from '@/components/PageHeader';
import { Alert } from '@/components/ui/Alert';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { ErrorState, LoadingState } from '@/components/ui/States';
import { TextAreaField } from '@/components/ui/TextAreaField';
import { TextField } from '@/components/ui/TextField';
import { settingsService } from '@/services/finance.service';
import type { AttendancePolicy, BusinessProfile, PackagePolicy, SettingKey } from '@/types/finance';
import { getErrorMessage } from '@/utils/errors';

/** Generic editor: loads a setting, edits a local copy and saves it with a mandatory reason (audited). */
function SettingCard<T extends object>({ settingKey, title, description, children }: { settingKey: SettingKey; title: string; description: string; children: (value: T, set: (patch: Partial<T>) => void) => ReactNode }) {
  const qc = useQueryClient();
  const query = useQuery({ queryKey: ['settings', settingKey], queryFn: () => settingsService.get<T>(settingKey) });
  const [value, setValue] = useState<T | null>(null);
  const [reason, setReason] = useState('');
  const [saved, setSaved] = useState(false);
  useEffect(() => { if (query.data) setValue(query.data); }, [query.data]);
  const save = useMutation({
    mutationFn: () => settingsService.update<T>(settingKey, value!, reason.trim()),
    onSuccess: (data) => { qc.setQueryData(['settings', settingKey], data); setReason(''); setSaved(true); },
  });
  return (
    <Card title={title} description={description}>
      {query.isPending || !value ? (
        <LoadingState />
      ) : query.isError ? (
        <ErrorState message={getErrorMessage(query.error)} onRetry={() => query.refetch()} />
      ) : (
        <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
          {save.isError && <Alert tone="error">{getErrorMessage(save.error)}</Alert>}
          {saved && <Alert tone="success">Saved. Existing packages and finalized attendance keep the values snapshotted earlier.</Alert>}
          {children(value, (patch) => { setSaved(false); setValue({ ...value, ...patch }); })}
          <TextField label="Reason for the change (audited)" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} />
          <div className="flex justify-end"><Button type="submit" loading={save.isPending} disabled={reason.trim().length < 3}>Save</Button></div>
        </form>
      )}
    </Card>
  );
}

const Check = ({ label, checked, onChange }: { label: string; checked: boolean; onChange: (v: boolean) => void }) => (
  <label className="flex items-center gap-2 text-sm text-slate-700">
    <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} className="size-4 rounded border-slate-300" /> {label}
  </label>
);
const num = (v: string) => (v === '' ? 0 : Number(v));

export function SettingsPage() {
  return (
    <>
      <PageHeader title="Settings" description="Business rules for packages, attendance charging and receipts. Every change is audited." />
      <div className="grid gap-6 xl:grid-cols-2">
        <SettingCard<PackagePolicy> settingKey="package-policy" title="Package policy" description="Defaults for new packages (snapshotted onto each package when it is created).">
          {(v, set) => (
            <>
              <div className="grid grid-cols-2 gap-3">
                <TextField label="Default units" type="number" min={1} value={v.defaultUnits} onChange={(e) => set({ defaultUnits: num(e.target.value) })} />
                <TextField label="Default validity (days)" type="number" min={1} value={v.defaultValidityDays} onChange={(e) => set({ defaultValidityDays: num(e.target.value) })} />
                <TextField label="Units per 60-min class" type="number" min={1} value={v.unitsByDuration['60']} onChange={(e) => set({ unitsByDuration: { ...v.unitsByDuration, '60': num(e.target.value) } })} />
                <TextField label="Units per 120-min class" type="number" min={1} value={v.unitsByDuration['120']} onChange={(e) => set({ unitsByDuration: { ...v.unitsByDuration, '120': num(e.target.value) } })} />
              </div>
              <Check label="Allow custom unit counts" checked={v.allowCustomUnits} onChange={(c) => set({ allowCustomUnits: c })} />
              <Check label="Allow custom validity" checked={v.allowCustomValidity} onChange={(c) => set({ allowCustomValidity: c })} />
            </>
          )}
        </SettingCard>
        <SettingCard<AttendancePolicy> settingKey="attendance-policy" title="Attendance & cancellation policy" description="Applied at finalization and snapshotted onto each attendance record. Teacher cancellations never use units.">
          {(v, set) => (
            <>
              <TextField label="On-time cancellation notice (hours before class)" type="number" min={0} value={v.cancellationNoticeHours} onChange={(e) => set({ cancellationNoticeHours: num(e.target.value) })} />
              <Check label="Charge on-time student cancellations" checked={v.chargeOnTimeCancellation} onChange={(c) => set({ chargeOnTimeCancellation: c })} />
              <Check label="Charge late student cancellations" checked={v.chargeLateCancellation} onChange={(c) => set({ chargeLateCancellation: c })} />
              <Check label="Charge no-shows" checked={v.chargeNoShow} onChange={(c) => set({ chargeNoShow: c })} />
            </>
          )}
        </SettingCard>
        <SettingCard<BusinessProfile> settingKey="business-profile" title="Business profile" description="Printed on new receipts (issued receipts keep their own snapshot).">
          {(v, set) => (
            <>
              <TextField label="Business name" value={v.name} onChange={(e) => set({ name: e.target.value })} maxLength={120} />
              <TextAreaField label="Address" value={v.address ?? ''} onChange={(e) => set({ address: e.target.value || null })} maxLength={300} />
              <div className="grid grid-cols-2 gap-3">
                <TextField label="Phone" value={v.phone ?? ''} onChange={(e) => set({ phone: e.target.value || null })} />
                <TextField label="Email" value={v.email ?? ''} onChange={(e) => set({ email: e.target.value || null })} />
              </div>
              <TextField label="Tax ID (optional)" value={v.taxId ?? ''} onChange={(e) => set({ taxId: e.target.value || null })} />
              <TextField label="Receipt footer" value={v.receiptFooter ?? ''} onChange={(e) => set({ receiptFooter: e.target.value || null })} maxLength={300} />
            </>
          )}
        </SettingCard>
      </div>
    </>
  );
}
