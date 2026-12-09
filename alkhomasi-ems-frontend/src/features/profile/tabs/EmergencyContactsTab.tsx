import React, { useState } from 'react';
import { ModalLayer } from '../../../components/ui/ModalLayer';
import {
  PhoneCall,
  Plus,
  Mail,
  MapPin,
  Heart,
  Trash2,
  Edit2,
  X,
  ShieldAlert,
  User,
} from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '../../../components/ui/Card';
import { Button } from '../../../components/ui/Button';
import { Badge } from '../../../components/ui/Badge';
import { Input } from '../../../components/ui/Input';
import { EmergencyContact } from '../../../types/profile';
import { useToast } from '../../../context/ToastContext';
import { errorMessage } from '../../../lib/errorHandler';

interface EmergencyContactsTabProps {
  contacts: EmergencyContact[];
  onAdd: (contact: Omit<EmergencyContact, 'id'>) => Promise<void>;
  onUpdate: (id: string, updated: Partial<EmergencyContact>) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
}

export const EmergencyContactsTab: React.FC<EmergencyContactsTabProps> = ({
  contacts,
  onAdd,
  onUpdate,
  onDelete,
}) => {
  const { addToast } = useToast();
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);

  // Form state
  const [name, setName] = useState('');
  const [relationship, setRelationship] = useState('Spouse');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [address, setAddress] = useState('');
  const [isPrimary, setIsPrimary] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const openAddModal = () => {
    setEditingId(null);
    setName('');
    setRelationship('Spouse');
    setPhone('');
    setEmail('');
    setAddress('');
    setIsPrimary(contacts.length === 0);
    setIsModalOpen(true);
  };

  const openEditModal = (contact: EmergencyContact) => {
    setEditingId(contact.id);
    setName(contact.name);
    setRelationship(contact.relationship);
    setPhone(contact.phone);
    setEmail(contact.email || '');
    setAddress(contact.address || '');
    setIsPrimary(contact.isPrimary);
    setIsModalOpen(true);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    if (!name.trim() || !phone.trim()) {
      addToast({
        title: 'Validation Error',
        message: 'Name and Phone Number are required fields.',
        type: 'error',
      });
      return;
    }

    try {
      setIsSubmitting(true);
      if (editingId) {
        await onUpdate(editingId, {
          name,
          relationship,
          phone,
          email,
          address,
          isPrimary,
        });
        addToast({
          title: 'Contact Updated',
          message: `Emergency contact "${name}" was updated successfully.`,
          type: 'success',
        });
      } else {
        await onAdd({
          name,
          relationship,
          phone,
          email,
          address,
          isPrimary,
        });
        addToast({
          title: 'Contact Added',
          message: `Emergency contact "${name}" was added to your profile.`,
          type: 'success',
        });
      }
      setIsModalOpen(false);
    } catch (err) {
      addToast({
        title: 'Error',
        message: errorMessage(err, 'Could not save emergency contact.'),
        type: 'error',
      });
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleDelete = async (id: string, contactName: string) => {
    if (confirm(`Are you sure you want to remove "${contactName}" as an emergency contact?`)) {
      try {
        await onDelete(id);
        addToast({
          title: 'Contact Deleted',
          message: `"${contactName}" was removed from emergency contacts.`,
          type: 'info',
        });
      } catch {
        addToast({ title: 'Error', message: 'Failed to delete contact.', type: 'error' });
      }
    }
  };

  const handleSetPrimary = async (contact: EmergencyContact) => {
    if (contact.isPrimary) return;
    try {
      await onUpdate(contact.id, { isPrimary: true });
      addToast({
        title: 'Primary Contact Set',
        message: `"${contact.name}" is now set as your primary emergency contact.`,
        type: 'success',
      });
    } catch {
      addToast({ title: 'Error', message: 'Failed to set primary contact.', type: 'error' });
    }
  };

  return (
    <div className="space-y-6">
      <Card className="border-border shadow-sm">
        <CardHeader className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <CardTitle className="text-base font-extrabold flex items-center gap-2">
              <ShieldAlert className="h-4 w-4 text-rose-500" />
              Emergency Contacts Directory
            </CardTitle>
            <CardDescription>
              Designated family or personnel notified in case of medical or workplace emergencies
            </CardDescription>
          </div>

          <Button
            onClick={openAddModal}
            size="sm"
            className="font-bold rounded-xl gap-1.5 cursor-pointer bg-rose-600 hover:bg-rose-700 text-white"
          >
            <Plus className="h-4 w-4" /> Add Emergency Contact
          </Button>
        </CardHeader>

        <CardContent>
          {contacts.length === 0 ? (
            <div className="text-center py-12 border-2 border-dashed border-border rounded-2xl bg-muted/10 space-y-2">
              <Heart className="h-8 w-8 text-rose-500 mx-auto" />
              <p className="text-xs font-bold text-foreground">No emergency contacts registered</p>
              <p className="text-[11px] text-muted-foreground">
                Please add at least one primary contact for corporate safety compliance.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {contacts.map((contact) => (
                <div
                  key={contact.id}
                  className={`p-4 rounded-2xl border transition-all space-y-4 ${
                    contact.isPrimary
                      ? 'bg-rose-500/5 border-rose-500/30 shadow-xs'
                      : 'bg-card border-border hover:bg-muted/20'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-3">
                      <div
                        className={`p-3 rounded-2xl shrink-0 ${
                          contact.isPrimary
                            ? 'bg-rose-500 text-white shadow-xs'
                            : 'bg-muted text-muted-foreground'
                        }`}
                      >
                        <User className="h-5 w-5" />
                      </div>
                      <div>
                        <div className="flex items-center gap-2">
                          <h4 className="font-extrabold text-foreground text-sm">{contact.name}</h4>
                          {contact.isPrimary ? (
                            <Badge className="bg-rose-600 text-white text-[10px] font-bold px-1.5 py-0">
                              Primary
                            </Badge>
                          ) : (
                            <Badge variant="outline" className="text-[10px] font-semibold">
                              Secondary
                            </Badge>
                          )}
                        </div>
                        <p className="text-xs font-semibold text-rose-600 dark:text-rose-400 mt-0.5">
                          {contact.relationship}
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center gap-1">
                      {!contact.isPrimary && (
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          onClick={() => handleSetPrimary(contact)}
                          className="h-7 px-2 text-[10px] font-bold text-primary hover:bg-primary/10 rounded-lg cursor-pointer"
                        >
                          Make Primary
                        </Button>
                      )}
                      <Button aria-label="Edit contact"
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={() => openEditModal(contact)}
                        className="h-7 w-7 p-0 rounded-lg hover:bg-muted cursor-pointer"
                      >
                        <Edit2 className="h-3.5 w-3.5 text-foreground" />
                      </Button>
                      <Button aria-label="Delete contact"
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={() => handleDelete(contact.id, contact.name)}
                        className="h-7 w-7 p-0 rounded-lg text-rose-500 hover:bg-rose-500/10 cursor-pointer"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    </div>
                  </div>

                  <div className="space-y-2 pt-2 border-t border-border/60 text-xs">
                    <div className="flex items-center gap-2 text-foreground font-semibold">
                      <PhoneCall className="h-3.5 w-3.5 text-rose-500 shrink-0" />
                      <a href={`tel:${contact.phone}`} className="hover:underline font-mono">
                        {contact.phone}
                      </a>
                    </div>

                    {contact.email && (
                      <div className="flex items-center gap-2 text-muted-foreground font-medium">
                        <Mail className="h-3.5 w-3.5 text-rose-500 shrink-0" />
                        <span className="font-mono text-foreground">{contact.email}</span>
                      </div>
                    )}

                    {contact.address && (
                      <div className="flex items-start gap-2 text-muted-foreground font-medium">
                        <MapPin className="h-3.5 w-3.5 text-rose-500 shrink-0 mt-0.5" />
                        <span className="text-foreground">{contact.address}</span>
                      </div>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      {/* Add/Edit Modal */}
      {isModalOpen && (
        <ModalLayer onClose={() => setIsModalOpen(false)} label="Emergency contact" className="w-full max-w-md rounded-3xl border border-border bg-card p-6 shadow-2xl space-y-5 relative">
            <button aria-label="Close"
              onClick={() => setIsModalOpen(false)}
              className="absolute top-5 right-5 text-muted-foreground hover:text-foreground p-1.5 rounded-xl hover:bg-muted transition-colors cursor-pointer"
            >
              <X className="h-5 w-5" />
            </button>

            <div className="flex items-center gap-3">
              <div className="p-3 rounded-2xl bg-rose-500/10 text-rose-600 dark:text-rose-400 border border-rose-500/20">
                <Heart className="h-6 w-6" />
              </div>
              <div>
                <h2 className="text-lg font-black text-foreground">
                  {editingId ? 'Edit Emergency Contact' : 'Add Emergency Contact'}
                </h2>
                <p className="text-xs text-muted-foreground">Provide full contact details & relationship</p>
              </div>
            </div>

            <form onSubmit={handleSubmit} className="space-y-4 text-xs">
              <div className="space-y-1.5">
                <label className="font-bold text-foreground block">Full Contact Name *</label>
                <Input
                  placeholder="e.g. John Doe"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className="bg-background text-xs"
                  required
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <label className="font-bold text-foreground block">Relationship *</label>
                  <select
                    value={relationship}
                    onChange={(e) => setRelationship(e.target.value)}
                    className="w-full h-9 bg-background border border-input rounded-xl px-2.5 text-xs font-semibold focus:outline-none focus:ring-2 focus:ring-primary"
                  >
                    <option value="Spouse">Spouse</option>
                    <option value="Parent">Parent</option>
                    <option value="Sibling">Sibling</option>
                    <option value="Child">Child</option>
                    <option value="Friend">Friend</option>
                    <option value="Other">Other</option>
                  </select>
                </div>

                <div className="space-y-1.5">
                  <label className="font-bold text-foreground block">Phone Number *</label>
                  <Input
                    placeholder="+1 (555) 000-0000"
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    className="bg-background text-xs"
                    required
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="font-bold text-foreground block">Email Address (Optional)</label>
                <Input
                  type="email"
                  placeholder="contact@example.com"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="bg-background text-xs"
                />
              </div>

              <div className="space-y-1.5">
                <label className="font-bold text-foreground block">Home Address (Optional)</label>
                <Input
                  placeholder="Street, City, State, PIN code"
                  value={address}
                  onChange={(e) => setAddress(e.target.value)}
                  className="bg-background text-xs"
                />
              </div>

              <label className="flex items-center gap-2 p-3 rounded-2xl border bg-muted/20 cursor-pointer">
                <input
                  type="checkbox"
                  checked={isPrimary}
                  onChange={(e) => setIsPrimary(e.target.checked)}
                  className="rounded border-input text-rose-600 dark:text-rose-400 focus:ring-rose-500 h-4 w-4"
                />
                <div>
                  <p className="font-bold text-foreground text-xs">Set as Primary Emergency Contact</p>
                  <p className="text-[10px] text-muted-foreground">
                    This person will be called first in case of critical incident
                  </p>
                </div>
              </label>

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-border">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setIsModalOpen(false)}
                  className="rounded-xl"
                >
                  Cancel
                </Button>
                <Button
                  type="submit"
                  size="sm"
                  disabled={isSubmitting}
                  className="rounded-xl font-bold bg-rose-600 hover:bg-rose-700 text-white"
                >
                  {isSubmitting ? 'Saving...' : editingId ? 'Save Contact' : 'Add Contact'}
                </Button>
              </div>
            </form>
        </ModalLayer>
      )}
    </div>
  );
};
