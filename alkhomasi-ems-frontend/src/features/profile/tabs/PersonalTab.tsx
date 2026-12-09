import { formatDate } from '../../../lib/utils';
import React, { useState } from 'react';
import {
  User,
  Mail,
  Phone,
  Calendar,
  MapPin,
  Shield,
  Edit2,
  Save,
  X,
  Globe2,
  HeartHandshake,
  CreditCard,
} from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '../../../components/ui/Card';
import { Button } from '../../../components/ui/Button';
import { Input } from '../../../components/ui/Input';
import { PersonalInfo } from '../../../types/profile';
import { useToast } from '../../../context/ToastContext';
import { errorMessage } from '../../../lib/errorHandler';

interface PersonalTabProps {
  personalData: PersonalInfo;
  onSave: (updated: PersonalInfo) => Promise<void>;
}

export const PersonalTab: React.FC<PersonalTabProps> = ({ personalData, onSave }) => {
  const { addToast } = useToast();
  const [isEditing, setIsEditing] = useState(false);
  const [formData, setFormData] = useState<PersonalInfo>(personalData);
  const [isSaving, setIsSaving] = useState(false);

  const handleInputChange = <K extends keyof PersonalInfo>(field: K, value: PersonalInfo[K]) => {
    setFormData((prev) => ({ ...prev, [field]: value }));
  };

  const handleAddressChange = (field: keyof PersonalInfo['address'], value: string) => {
    setFormData((prev) => ({
      ...prev,
      address: {
        ...prev.address,
        [field]: value,
      },
    }));
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      setIsSaving(true);
      await onSave(formData);
      setIsEditing(false);
      addToast({
        title: 'Personal Info Updated',
        message: 'Your personal information has been saved successfully.',
        type: 'success',
      });
    } catch (err) {
      addToast({
        title: 'Update Failed',
        message: errorMessage(err, 'Could not update personal information.'),
        type: 'error',
      });
    } finally {
      setIsSaving(false);
    }
  };

  const handleCancel = () => {
    setFormData(personalData);
    setIsEditing(false);
  };

  return (
    <form onSubmit={handleSave} className="space-y-6">
      <Card className="border-border shadow-sm">
        <CardHeader className="flex flex-row items-center justify-between pb-4">
          <div>
            <CardTitle className="text-base font-extrabold flex items-center gap-2">
              <User className="h-4 w-4 text-primary" />
              Personal Profile & Contact Information
            </CardTitle>
            <CardDescription>
              Manage your verified personal records, contact numbers, and home address
            </CardDescription>
          </div>

          {!isEditing ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setIsEditing(true)}
              className="gap-1.5 font-bold rounded-xl"
            >
              <Edit2 className="h-4 w-4" /> Edit Personal Details
            </Button>
          ) : (
            <div className="flex items-center gap-2">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={handleCancel}
                className="gap-1 rounded-xl text-xs font-semibold"
              >
                <X className="h-4 w-4" /> Cancel
              </Button>
              <Button
                type="submit"
                size="sm"
                disabled={isSaving}
                className="gap-1.5 font-bold rounded-xl"
              >
                <Save className="h-4 w-4" /> {isSaving ? 'Saving...' : 'Save Changes'}
              </Button>
            </div>
          )}
        </CardHeader>

        <CardContent className="space-y-6">
          {/* Section 1: Basic Identifiers */}
          <div>
            <h3 className="text-xs font-bold uppercase tracking-wider text-muted-foreground mb-3 flex items-center gap-1.5">
              <Shield className="h-3.5 w-3.5 text-primary" /> Core Information
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 text-xs">
              {/* Full Name */}
              <div className="space-y-1.5 p-3.5 border rounded-2xl bg-muted/20">
                <label className="text-muted-foreground font-semibold flex items-center gap-1.5">
                  <User className="h-3.5 w-3.5 text-primary" /> Full Name
                </label>
                {isEditing ? (
                  <Input
                    value={formData.fullName}
                    onChange={(e) => handleInputChange('fullName', e.target.value)}
                    className="h-8 text-xs bg-background"
                    required
                  />
                ) : (
                  <p className="font-extrabold text-foreground text-sm">{formData.fullName}</p>
                )}
              </div>

              {/* Email */}
              <div className="space-y-1.5 p-3.5 border rounded-2xl bg-muted/20">
                <label className="text-muted-foreground font-semibold flex items-center gap-1.5">
                  <Mail className="h-3.5 w-3.5 text-primary" /> Corporate Email
                </label>
                {isEditing ? (
                  <Input
                    type="email"
                    value={formData.email}
                    onChange={(e) => handleInputChange('email', e.target.value)}
                    className="h-8 text-xs bg-background"
                    required
                  />
                ) : (
                  <p className="font-mono font-extrabold text-foreground text-sm">{formData.email}</p>
                )}
              </div>

              {/* Phone */}
              <div className="space-y-1.5 p-3.5 border rounded-2xl bg-muted/20">
                <label className="text-muted-foreground font-semibold flex items-center gap-1.5">
                  <Phone className="h-3.5 w-3.5 text-primary" /> Primary Phone
                </label>
                {isEditing ? (
                  <Input
                    value={formData.phone}
                    onChange={(e) => handleInputChange('phone', e.target.value)}
                    className="h-8 text-xs bg-background"
                    required
                  />
                ) : (
                  <p className="font-extrabold text-foreground text-sm">{formData.phone}</p>
                )}
              </div>

              {/* Date of Birth */}
              <div className="space-y-1.5 p-3.5 border rounded-2xl bg-muted/20">
                <label className="text-muted-foreground font-semibold flex items-center gap-1.5">
                  <Calendar className="h-3.5 w-3.5 text-primary" /> Date of Birth
                </label>
                {isEditing ? (
                  <Input
                    type="date"
                    value={formData.dateOfBirth}
                    onChange={(e) => handleInputChange('dateOfBirth', e.target.value)}
                    className="h-8 text-xs bg-background"
                  />
                ) : (
                  <p className="font-bold text-foreground text-sm">{formData.dateOfBirth ? formatDate(formData.dateOfBirth) : 'Not specified'}</p>
                )}
              </div>

              {/* Gender */}
              <div className="space-y-1.5 p-3.5 border rounded-2xl bg-muted/20">
                <label className="text-muted-foreground font-semibold flex items-center gap-1.5">
                  <User className="h-3.5 w-3.5 text-primary" /> Gender
                </label>
                {isEditing ? (
                  <select
                    value={formData.gender ?? ''}
                    onChange={(e) => handleInputChange('gender', e.target.value as PersonalInfo['gender'])}
                    className="w-full h-8 bg-background border border-input rounded-md px-2 text-xs font-semibold focus:outline-none focus:ring-1 focus:ring-primary"
                  >
                    {/*
                      A placeholder for "unset", plus the stored value when it is
                      not one of the options.

                      The record held gender "Other", which appears in no option
                      below, so the browser fell back to displaying the first —
                      "Male". The form state was correct and saving did not
                      corrupt anything, but the control showed the user a value
                      that was not theirs, and a blind save would have looked
                      like confirmation of it.
                    */}
                    <option value="">Not specified</option>
                    <option value="Male">Male</option>
                    <option value="Female">Female</option>
                    <option value="Other">Other</option>
                    {/*
                      The options match the API enum (Male | Female | Other).
                      "Non-Binary" and "Prefer not to say" were offered here but
                      rejected by the server, so choosing either failed the save
                      with a 422.
                    */}
                    {formData.gender
                      && !['', 'Male', 'Female', 'Other'].includes(formData.gender)
                      && <option value={formData.gender}>{formData.gender}</option>}
                  </select>
                ) : (
                  <p className="font-bold text-foreground text-sm">{formData.gender || 'Not specified'}</p>
                )}
              </div>

              {/* Marital Status */}
              <div className="space-y-1.5 p-3.5 border rounded-2xl bg-muted/20">
                <label className="text-muted-foreground font-semibold flex items-center gap-1.5">
                  <HeartHandshake className="h-3.5 w-3.5 text-primary" /> Marital Status
                </label>
                {isEditing ? (
                  <select
                    value={formData.maritalStatus ?? ''}
                    onChange={(e) => handleInputChange('maritalStatus', e.target.value as PersonalInfo['maritalStatus'])}
                    className="w-full h-8 bg-background border border-input rounded-md px-2 text-xs font-semibold focus:outline-none focus:ring-1 focus:ring-primary"
                  >
                    {/* Blank is a real state: an unset marital status showed as
                        "Single", asserting something nobody recorded. */}
                    <option value="">Not specified</option>
                    <option value="Single">Single</option>
                    <option value="Married">Married</option>
                    <option value="Divorced">Divorced</option>
                    <option value="Widowed">Widowed</option>
                    {formData.maritalStatus
                      && !['', 'Single', 'Married', 'Divorced', 'Widowed'].includes(formData.maritalStatus)
                      && <option value={formData.maritalStatus}>{formData.maritalStatus}</option>}
                  </select>
                ) : (
                  <p className="font-bold text-foreground text-sm">{formData.maritalStatus || 'Not specified'}</p>
                )}
              </div>

              {/* Nationality */}
              <div className="space-y-1.5 p-3.5 border rounded-2xl bg-muted/20">
                <label className="text-muted-foreground font-semibold flex items-center gap-1.5">
                  <Globe2 className="h-3.5 w-3.5 text-primary" /> Nationality
                </label>
                {isEditing ? (
                  <Input
                    value={formData.nationality}
                    onChange={(e) => handleInputChange('nationality', e.target.value)}
                    className="h-8 text-xs bg-background"
                  />
                ) : (
                  <p className="font-bold text-foreground text-sm">{formData.nationality || 'Not specified'}</p>
                )}
              </div>

              {/* Masked PAN */}
              <div className="space-y-1.5 p-3.5 border rounded-2xl bg-muted/20">
                <label className="text-muted-foreground font-semibold flex items-center gap-1.5">
                  <CreditCard className="h-3.5 w-3.5 text-primary" /> PAN (masked)
                </label>
                <div className="flex items-center justify-between">
                  <p className="font-mono font-extrabold text-foreground text-sm">
                    {formData.taxIdMasked || 'Held by HR; not shown here'}
                  </p>
                </div>
              </div>
            </div>
          </div>

          {/* Section 2: Residential Address */}
          <div>
            <h3 className="text-xs font-bold uppercase tracking-wider text-muted-foreground mb-3 flex items-center gap-1.5">
              <MapPin className="h-3.5 w-3.5 text-primary" /> Permanent Residential Address
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 text-xs">
              <div className="sm:col-span-2 space-y-1.5 p-3.5 border rounded-2xl bg-muted/20">
                <label className="text-muted-foreground font-semibold">Street Address</label>
                {isEditing ? (
                  <Input
                    value={formData.address.street}
                    onChange={(e) => handleAddressChange('street', e.target.value)}
                    className="h-8 text-xs bg-background"
                  />
                ) : (
                  <p className="font-bold text-foreground text-sm">{formData.address.street || 'Not specified'}</p>
                )}
              </div>

              <div className="space-y-1.5 p-3.5 border rounded-2xl bg-muted/20">
                <label className="text-muted-foreground font-semibold">City</label>
                {isEditing ? (
                  <Input
                    value={formData.address.city}
                    onChange={(e) => handleAddressChange('city', e.target.value)}
                    className="h-8 text-xs bg-background"
                  />
                ) : (
                  <p className="font-bold text-foreground text-sm">{formData.address.city || 'Not specified'}</p>
                )}
              </div>

              <div className="space-y-1.5 p-3.5 border rounded-2xl bg-muted/20">
                <label className="text-muted-foreground font-semibold">State / Province</label>
                {isEditing ? (
                  <Input
                    value={formData.address.state}
                    onChange={(e) => handleAddressChange('state', e.target.value)}
                    className="h-8 text-xs bg-background"
                  />
                ) : (
                  <p className="font-bold text-foreground text-sm">{formData.address.state || 'Not specified'}</p>
                )}
              </div>

              <div className="space-y-1.5 p-3.5 border rounded-2xl bg-muted/20">
                <label className="text-muted-foreground font-semibold">Postal / PIN Code</label>
                {isEditing ? (
                  <Input
                    value={formData.address.pinCode}
                    onChange={(e) => handleAddressChange('pinCode', e.target.value)}
                    className="h-8 text-xs bg-background"
                  />
                ) : (
                  <p className="font-mono font-bold text-foreground text-sm">{formData.address.pinCode || 'Not specified'}</p>
                )}
              </div>

              <div className="space-y-1.5 p-3.5 border rounded-2xl bg-muted/20">
                <label className="text-muted-foreground font-semibold">Country</label>
                {isEditing ? (
                  <Input
                    value={formData.address.country}
                    onChange={(e) => handleAddressChange('country', e.target.value)}
                    className="h-8 text-xs bg-background"
                  />
                ) : (
                  <p className="font-bold text-foreground text-sm">{formData.address.country || 'Not specified'}</p>
                )}
              </div>
            </div>
          </div>
        </CardContent>
      </Card>
    </form>
  );
};
