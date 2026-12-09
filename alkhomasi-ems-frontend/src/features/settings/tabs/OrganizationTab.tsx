import React, { useState } from 'react';
import { Building2, Save, MapPin, IndianRupee, Calendar, Image as ImageIcon } from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '../../../components/ui/Card';
import { Button } from '../../../components/ui/Button';
import { Input } from '../../../components/ui/Input';
import { OrganizationSettings } from '../../../types/settings';
import { useToast } from '../../../context/ToastContext';
import { errorMessage } from '../../../lib/errorHandler';

interface OrganizationTabProps {
  data: OrganizationSettings;
  onSave: (data: OrganizationSettings) => Promise<void>;
}

export const OrganizationTab: React.FC<OrganizationTabProps> = ({ data, onSave }) => {
  const { addToast } = useToast();
  const [form, setForm] = useState<OrganizationSettings>(data);
  const [isSaving, setIsSaving] = useState(false);

  const handleChange = (field: keyof OrganizationSettings, value: string) => {
    setForm((prev) => ({ ...prev, [field]: value }));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      setIsSaving(true);
      await onSave(form);
      addToast({
        title: 'Organization Updated',
        message: 'Company branding and profile details saved successfully.',
        type: 'success',
      });
    } catch (err) {
      addToast({
        title: 'Error',
        message: errorMessage(err, 'Failed to update organization settings.'),
        type: 'error',
      });
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-6">
      <Card className="border-border shadow-xs">
        <CardHeader className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <CardTitle className="text-base font-extrabold flex items-center gap-2">
              <Building2 className="h-4 w-4 text-primary" />
              Company Organization Profile
            </CardTitle>
            <CardDescription>
              Primary corporate identity used on pay slips, tax filings, and system headers
            </CardDescription>
          </div>

          <Button type="submit" size="sm" disabled={isSaving} className="font-bold rounded-xl gap-1.5 cursor-pointer">
            <Save className="h-4 w-4" /> {isSaving ? 'Saving...' : 'Save Organization'}
          </Button>
        </CardHeader>

        <CardContent className="space-y-6 text-xs">
          {/* Logo & Legal Entity */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-6 p-4 rounded-2xl border bg-muted/20">
            <div className="flex flex-col items-center justify-center space-y-3 p-3 bg-card rounded-2xl border">
              <div className="h-20 w-20 rounded-2xl border-2 border-dashed border-border flex items-center justify-center overflow-hidden bg-muted/40">
                {form.logoUrl ? (
                  <img src={form.logoUrl} alt="Logo" className="h-full w-full object-contain p-1" />
                ) : (
                  <ImageIcon className="h-8 w-8 text-muted-foreground" />
                )}
              </div>
              <div className="text-center">
                <p className="font-bold text-foreground">Company Branding Logo</p>
                <p className="text-[10px] text-muted-foreground">PNG/SVG transparent logo</p>
              </div>
            </div>

            <div className="md:col-span-2 space-y-3">
              <Input
                label="Company Display Name *"
                value={form.companyName}
                onChange={(e) => handleChange('companyName', e.target.value)}
                required
              />
              <Input
                label="Legal Registered Business Entity Name *"
                value={form.legalName}
                onChange={(e) => handleChange('legalName', e.target.value)}
                required
              />
              <Input
                label="Company Logo Image URL"
                value={form.logoUrl || ''}
                placeholder="https://example.com/logo.png"
                onChange={(e) => handleChange('logoUrl', e.target.value)}
              />
            </div>
          </div>

          {/* Tax & Registration */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <Input
              label="PAN (Permanent Account Number)"
              value={form.taxId}
              onChange={(e) => handleChange('taxId', e.target.value)}
            />
            <Input
              label="CIN (Corporate Identity Number)"
              value={form.registrationNumber}
              onChange={(e) => handleChange('registrationNumber', e.target.value)}
            />
            <div className="space-y-1.5">
              <label className="font-bold text-foreground flex items-center gap-1.5">
                <Calendar className="h-3.5 w-3.5 text-primary" /> Fiscal Year Start Month
              </label>
              <select
                value={form.fiscalYearStartMonth}
                onChange={(e) => handleChange('fiscalYearStartMonth', e.target.value)}
                className="w-full h-9 bg-background border border-input rounded-xl px-3 font-semibold focus:outline-none focus:ring-1 focus:ring-primary"
              >
                {[
                  'January', 'February', 'March', 'April', 'May', 'June',
                  'July', 'August', 'September', 'October', 'November', 'December'
                ].map((m) => (
                  <option key={m} value={m}>{m}</option>
                ))}
              </select>
            </div>

            <div className="space-y-1.5">
              <label className="font-bold text-foreground flex items-center gap-1.5">
                <IndianRupee className="h-3.5 w-3.5 text-primary" /> Base Currency
              </label>
              {/*
                 India-only deployment: the base currency is fixed.
                 The picker offered seven currencies, but the ₹ symbol, the
                 en-IN lakh grouping and the payroll figures are all rupees —
                 selecting USD here relabelled every amount in the application
                 with a unit it was never calculated in.
               */}
              <div className="w-full h-9 flex items-center rounded-xl border border-input bg-muted/40 px-3 font-semibold text-muted-foreground">
                INR (₹ - Indian Rupee)
              </div>
            </div>
          </div>

          {/* Contact Details */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-4 border-t border-border">
            <Input
              label="Primary Contact Email"
              type="email"
              value={form.primaryEmail}
              onChange={(e) => handleChange('primaryEmail', e.target.value)}
            />
            <Input
              label="Primary Telephone Number"
              value={form.primaryPhone}
              onChange={(e) => handleChange('primaryPhone', e.target.value)}
            />
            <Input
              label="Corporate Website URL"
              value={form.website}
              onChange={(e) => handleChange('website', e.target.value)}
            />
          </div>

          {/* Headquarters Address */}
          <div className="space-y-3 pt-4 border-t border-border">
            <h3 className="font-bold text-foreground uppercase tracking-wider text-[11px] flex items-center gap-1.5">
              <MapPin className="h-3.5 w-3.5 text-primary" /> Headquarters Physical Address
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="sm:col-span-2">
                <Input
                  label="Street Address / Suite"
                  value={form.address}
                  onChange={(e) => handleChange('address', e.target.value)}
                />
              </div>
              <Input
                label="City"
                value={form.city}
                onChange={(e) => handleChange('city', e.target.value)}
              />
              <Input
                label="State / Province"
                value={form.state}
                onChange={(e) => handleChange('state', e.target.value)}
              />
              <Input
                label="Postal / PIN Code"
                value={form.pinCode}
                onChange={(e) => handleChange('pinCode', e.target.value)}
              />
              <Input
                label="Country"
                value={form.country}
                onChange={(e) => handleChange('country', e.target.value)}
              />
            </div>
          </div>
        </CardContent>
      </Card>
    </form>
  );
};
