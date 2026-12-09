import React, { useState } from 'react';
import { Drawer } from '../../components/ui/Drawer';
import { Button } from '../../components/ui/Button';
import { Input } from '../../components/ui/Input';
import { Select } from '../../components/ui/Select';
import {
  COUNTRIES, EXPORT_CURRENCIES, GSTIN_PATTERN, INDIAN_STATES, PIN_PATTERN, gstCodeOfState, gstinCheckCharacter,
} from '../../config/billingReference';
import { projectsService } from '../../services/projects.service';
import type { Client, ClientInput, ClientType } from '../../types/projects';
import { useProjectMutation } from './useProjectsData';

interface FormState {
  name: string; legalName: string; type: ClientType | ''; gstin: string; pan: string;
  line1: string; line2: string; city: string; state: string; postalCode: string;
  country: string; currency: string; contactName: string; contactEmail: string; contactPhone: string; paymentTermsDays: string;
  reminders: '' | 'on' | 'off'; remindersReason: string;
}

function initial(client: Client | null): FormState {
  if (!client) {
    return {
      name: '', legalName: '', type: '', gstin: '', pan: '', line1: '', line2: '', city: '', state: '', postalCode: '',
      country: '', currency: '', contactName: '', contactEmail: '', contactPhone: '', paymentTermsDays: '', reminders: '', remindersReason: '',
    };
  }
  return {
    name: client.name, legalName: client.legalName, type: client.type, gstin: client.gstin ?? '', pan: client.pan ?? '',
    line1: client.billingAddress.line1, line2: client.billingAddress.line2, city: client.billingAddress.city,
    state: client.billingAddress.state ?? '', postalCode: client.billingAddress.postalCode, country: client.country,
    currency: client.currency, contactName: client.contactName, contactEmail: client.contactEmail,
    contactPhone: client.contactPhone, paymentTermsDays: String(client.paymentTermsDays),
    reminders: client.remindersEnabled === true ? 'on' : client.remindersEnabled === false ? 'off' : '', remindersReason: client.remindersReason ?? '',
  };
}

/** What is wrong with a GSTIN as typed, before the server's own check. */
function gstinHint(gstin: string, state: string): string | undefined {
  const value = gstin.trim().toUpperCase();
  if (!value) return undefined;
  if (!GSTIN_PATTERN.test(value)) return 'GSTIN is 15 characters: state code, PAN, entity number, Z, check character.';
  const expected = gstCodeOfState(state);
  if (expected && value.slice(0, 2) !== expected) return `A ${state} GSTIN starts with ${expected}.`;
  if (gstinCheckCharacter(value.slice(0, 14)) !== value[14]) return 'The check character does not match; re-check the number.';
  return undefined;
}

interface Props { isOpen: boolean; client: Client | null; onClose: () => void }

/** Create or edit a client. Domestic: Indian state with its GST code, PIN and INR. Export: country and currency. */
export const ClientFormDrawer: React.FC<Props> = ({ isOpen, client, onClose }) => {
  const [form, setForm] = useState<FormState>(() => initial(client));
  const set = <K extends keyof FormState>(key: K, value: FormState[K]) => setForm((f) => ({ ...f, [key]: value }));
  const save = useProjectMutation(
    (input: ClientInput) => (client ? projectsService.updateClient(client.id, input) : projectsService.createClient(input)),
    { success: client ? 'Client updated' : 'Client created', failure: client ? 'Could not update the client' : 'Could not create the client' },
  );
  const domestic = form.type === 'Domestic';
  const exportClient = form.type === 'Export';
  const gstHint = domestic ? gstinHint(form.gstin, form.state) : undefined;
  const pinHint = domestic && form.postalCode && !PIN_PATTERN.test(form.postalCode.trim()) ? 'PIN code is 6 digits.' : undefined;
  const terms = Number(form.paymentTermsDays);
  const missing = [
    !form.name.trim() && 'name', !form.legalName.trim() && 'legal name', !form.type && 'client type',
    !form.line1.trim() && 'address', !form.city.trim() && 'city', domestic && !form.state && 'state',
    !form.postalCode.trim() && (domestic ? 'PIN code' : 'postal code'), exportClient && !form.country && 'country',
    exportClient && !form.currency && 'currency', !form.contactName.trim() && 'contact name', !form.contactEmail.trim() && 'contact email',
    (form.paymentTermsDays === '' || !Number.isInteger(terms) || terms < 0) && 'payment terms',
    !form.reminders && 'payment reminders choice',
    form.reminders === 'off' && client?.remindersEnabled !== false && form.remindersReason.trim().length < 3 && 'reason for no reminders',
  ].filter(Boolean) as string[];

  const submit = async () => {
    await save.mutateAsync({
      name: form.name.trim(), legalName: form.legalName.trim(), type: form.type as ClientType,
      gstin: domestic && form.gstin.trim() ? form.gstin.trim().toUpperCase() : null,
      pan: form.pan.trim() ? form.pan.trim().toUpperCase() : null,
      billingAddress: { line1: form.line1.trim(), line2: form.line2.trim(), city: form.city.trim(), state: form.state.trim() || null, postalCode: form.postalCode.trim() },
      country: domestic ? 'IN' : form.country, currency: domestic ? 'INR' : form.currency,
      contactName: form.contactName.trim(), contactEmail: form.contactEmail.trim(), contactPhone: form.contactPhone.trim(),
      paymentTermsDays: terms,
      remindersEnabled: form.reminders === 'on', remindersReason: form.remindersReason.trim(),
    });
    onClose();
  };

  return (
    <Drawer isOpen={isOpen} onClose={onClose} width="xl" title={client ? `Edit ${client.name}` : 'New Client'}
      description="Billing details used on invoices. Payment terms have no default; enter the agreed number of days."
      footer={(
        <div className="flex items-center justify-between gap-2 w-full">
          <p className="text-[11px] text-muted-foreground">{missing.length ? `Still needed: ${missing.join(', ')}.` : 'Ready to save.'}</p>
          <div className="flex gap-2">
            <Button variant="outline" size="sm" onClick={onClose}>Cancel</Button>
            <Button size="sm" disabled={missing.length > 0 || Boolean(gstHint) || Boolean(pinHint)} isLoading={save.isPending}
              onClick={() => { submit().catch(() => {}); }}>{client ? 'Save changes' : 'Create client'}</Button>
          </div>
        </div>
      )}>
      <div className="space-y-4">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <Input label="Client name" value={form.name} maxLength={160} onChange={(e) => set('name', e.target.value)} />
          <Input label="Legal name" value={form.legalName} maxLength={200} onChange={(e) => set('legalName', e.target.value)} />
        </div>
        <Select label="Client type" value={form.type} placeholder="Domestic or export" disabled={Boolean(client && client.projectCount > 0)}
          options={[{ value: 'Domestic', label: 'Domestic (India, billed in INR)' }, { value: 'Export', label: 'Export (outside India)' }]}
          onChange={(e) => { set('type', e.target.value as ClientType); set('state', ''); set('country', ''); set('currency', ''); set('gstin', ''); }} />
        {client && client.projectCount > 0 && <p className="text-[11px] text-muted-foreground">Type and currency are fixed once the client has projects.</p>}

        {form.type && (
          <>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <Input label="Address line 1" value={form.line1} maxLength={200} onChange={(e) => set('line1', e.target.value)} />
              <Input label="Address line 2 (optional)" value={form.line2} maxLength={200} onChange={(e) => set('line2', e.target.value)} />
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <Input label="City" value={form.city} maxLength={120} onChange={(e) => set('city', e.target.value)} />
              {domestic ? (
                <Select label="State" value={form.state} placeholder="Choose a state"
                  options={INDIAN_STATES.map((s) => ({ value: s.name, label: `${s.name} (${s.gstCode})` }))}
                  onChange={(e) => set('state', e.target.value)} />
              ) : (
                <Input label="State / region (optional)" value={form.state} maxLength={120} onChange={(e) => set('state', e.target.value)} />
              )}
              <Input label={domestic ? 'PIN code' : 'Postal code'} value={form.postalCode} maxLength={12} error={pinHint} onChange={(e) => set('postalCode', e.target.value)} />
            </div>
            {domestic ? (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <Input label="GSTIN (leave empty if unregistered)" value={form.gstin} maxLength={15} error={gstHint}
                  helperText={form.gstin ? undefined : 'Without a GSTIN the client is recorded as Unregistered.'}
                  onChange={(e) => set('gstin', e.target.value.toUpperCase())} />
                <Input label="PAN (optional)" value={form.pan} maxLength={10} onChange={(e) => set('pan', e.target.value.toUpperCase())} />
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <Select label="Country" value={form.country} placeholder="Choose a country"
                  options={COUNTRIES.filter((c) => c.code !== 'IN').map((c) => ({ value: c.code, label: `${c.name} (${c.code})` }))}
                  onChange={(e) => set('country', e.target.value)} />
                <Select label="Billing currency" value={form.currency} placeholder="Choose a currency" disabled={Boolean(client && client.projectCount > 0)}
                  options={EXPORT_CURRENCIES.map((c) => ({ value: c, label: c }))} onChange={(e) => set('currency', e.target.value)} />
              </div>
            )}
          </>
        )}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <Input label="Contact name" value={form.contactName} maxLength={120} onChange={(e) => set('contactName', e.target.value)} />
          <Input label="Contact email" type="email" value={form.contactEmail} onChange={(e) => set('contactEmail', e.target.value)} />
          <Input label="Contact phone (optional)" value={form.contactPhone} maxLength={40} onChange={(e) => set('contactPhone', e.target.value)} />
        </div>
        <Input label="Payment terms (days)" type="number" min={0} max={365} value={form.paymentTermsDays}
          helperText="Days from the invoice date to the due date, as agreed with the client." onChange={(e) => set('paymentTermsDays', e.target.value)} />
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <Select label="Payment reminders" value={form.reminders} placeholder="Choose"
            options={[{ value: 'on', label: 'Send payment reminders' }, { value: 'off', label: 'Do not send reminders (opt out)' }]}
            onChange={(e) => set('reminders', e.target.value as FormState['reminders'])} />
          {form.reminders === 'off' && (
            <Input label="Reason for no reminders" value={form.remindersReason} maxLength={500} placeholder="e.g. pays on a fixed monthly cycle"
              onChange={(e) => set('remindersReason', e.target.value)} />
          )}
        </div>
        <p className="text-[11px] text-muted-foreground">Payment reminders email the contact before and after the due date, on the schedule in Settings › Invoicing.</p>
        {client?.remindersChangedBy && (
          <p className="text-[11px] text-muted-foreground">Reminders {client.remindersEnabled ? 'on' : 'off'} — set by {client.remindersChangedBy}{client.remindersReason ? `: ${client.remindersReason}` : ''}.</p>
        )}
      </div>
    </Drawer>
  );
};

export default ClientFormDrawer;
