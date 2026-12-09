import React from 'react';
import { ModalLayer } from '../../components/ui/ModalLayer';
import { useForm, Controller } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import {
  X,
  Megaphone,
  IndianRupee,
  Calendar,
  Clock,
  Award,
  Tag,
} from 'lucide-react';
import { useNotifications } from '../../context/NotificationContext';
import { NotificationCategory, NotificationPriority } from '../../types/notification';
import { Button } from '../../components/ui/Button';
import { Form, FormInput, FormTextarea, FormSelect, FormSubmitButton, commonValidations } from '../../components/ui/form';

const announcementSchema = z.object({
  title: commonValidations.requiredString('Title'),
  message: commonValidations.requiredString('Message Body'),
  category: z.enum(['announcement', 'payroll', 'leave', 'attendance', 'performance']),
  priority: z.enum(['low', 'medium', 'high', 'urgent']),
  senderName: commonValidations.requiredString('Sender Name'),
  actionUrl: z.string().optional(),
  actionLabel: z.string().optional(),
});

type AnnouncementFormData = z.infer<typeof announcementSchema>;

interface CreateAnnouncementModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export const CreateAnnouncementModal: React.FC<CreateAnnouncementModalProps> = ({ isOpen, onClose }) => {
  const { createNotification } = useNotifications();

  const form = useForm<AnnouncementFormData>({
    resolver: zodResolver(announcementSchema),
    defaultValues: {
      title: '',
      message: '',
      category: 'announcement',
      priority: 'medium',
      senderName: 'HR & Management Desk',
      actionUrl: '',
      actionLabel: '',
    },
  });

  if (!isOpen) return null;

  const handleSubmit = async (data: AnnouncementFormData) => {
    try {
      await createNotification({
        title: data.title,
        message: data.message,
        category: data.category as NotificationCategory,
        priority: data.priority as NotificationPriority,
        actionUrl: data.actionUrl?.trim() || undefined,
        actionLabel: data.actionLabel?.trim() || (data.actionUrl ? 'View Details' : undefined),
        sender: {
          name: data.senderName,
          role: 'People Operations',
        },
      });

      form.reset();
      onClose();
    } catch (err) {
      console.error('Failed to create notification:', err);
    }
  };

  return (
    <ModalLayer onClose={onClose} label="Create announcement" className="w-full max-w-lg rounded-3xl border border-border bg-card p-6 shadow-2xl space-y-5 relative">
        {/* Close Button */}
        <button aria-label="Close"
          onClick={onClose}
          className="absolute top-5 right-5 text-muted-foreground hover:text-foreground p-1.5 rounded-xl hover:bg-muted transition-colors cursor-pointer"
        >
          <X className="h-5 w-5" />
        </button>

        {/* Modal Header */}
        <div className="flex items-center gap-3">
          <div className="p-3 rounded-2xl bg-primary/10 text-primary border border-primary/20">
            <Megaphone className="h-6 w-6" />
          </div>
          <div>
            <h2 className="text-lg font-black text-foreground">Broadcast Notification</h2>
            <p className="text-xs text-muted-foreground">
              Send a system announcement or operational update to employees
            </p>
          </div>
        </div>

        <Form form={form} onSubmit={handleSubmit} showErrorSummary className="space-y-4">
          {/* Category Selector */}
          <div>
            <label className="text-xs font-bold text-foreground mb-1.5 flex items-center gap-1.5">
              <Tag className="h-3.5 w-3.5 text-primary" />
              <span>Notification Category</span>
            </label>
            <Controller
              name="category"
              control={form.control}
              render={({ field }) => (
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                  {[
                    { id: 'announcement', label: 'Announcement', icon: Megaphone },
                    { id: 'payroll', label: 'Payroll', icon: IndianRupee },
                    { id: 'leave', label: 'Leave', icon: Calendar },
                    { id: 'attendance', label: 'Attendance', icon: Clock },
                    { id: 'performance', label: 'Performance', icon: Award },
                  ].map((cat) => {
                    const Icon = cat.icon;
                    const isSelected = field.value === cat.id;
                    return (
                      <button
                        key={cat.id}
                        type="button"
                        onClick={() => field.onChange(cat.id)}
                        className={`flex items-center gap-2 p-2.5 rounded-2xl border text-xs font-bold transition-all cursor-pointer ${
                          isSelected
                            ? 'bg-primary/10 text-primary border-primary/30 shadow-2xs'
                            : 'bg-muted/30 border-border text-muted-foreground hover:bg-muted'
                        }`}
                      >
                        <Icon className="h-4 w-4 shrink-0" />
                        <span>{cat.label}</span>
                      </button>
                    );
                  })}
                </div>
              )}
            />
          </div>

          <FormInput
            name="title"
            label="Title"
            placeholder="e.g., Annual Company Retreat Announced"
            required
          />

          <FormTextarea
            name="message"
            label="Message Body"
            placeholder="Provide clear details regarding this notification..."
            rows={3}
            required
          />

          {/* Priority & Sender Info */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <FormSelect
              name="priority"
              label="Priority Level"
              options={[
                { value: 'low', label: 'Low Priority' },
                { value: 'medium', label: 'Medium Priority' },
                { value: 'high', label: 'High Priority' },
                { value: 'urgent', label: 'Urgent Priority' },
              ]}
              required
            />

            <div>
              <FormInput
                name="senderName"
                label="Sender Name"
                placeholder="Sender Name"
                required
              />
            </div>
          </div>

          {/* Action Link (Optional) */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1 border-t border-border">
            <FormInput
              name="actionUrl"
              label="Action Link (Optional)"
              placeholder="e.g. /leave, /payroll"
            />

            <FormInput
              name="actionLabel"
              label="Button Label"
              placeholder="e.g. View Pay Slip"
            />
          </div>

          {/* Buttons */}
          <div className="flex items-center justify-end gap-2 pt-3">
            <Button type="button" variant="outline" onClick={onClose} size="sm" className="rounded-xl">
              Cancel
            </Button>
            <FormSubmitButton loadingText="Broadcasting..." size="sm" className="rounded-xl font-bold">
              Broadcast Notification
            </FormSubmitButton>
          </div>
        </Form>
    </ModalLayer>
  );
};
