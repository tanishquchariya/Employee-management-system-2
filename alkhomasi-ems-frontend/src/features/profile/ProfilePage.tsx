import React, { useState } from 'react';
import { Avatar } from '../../components/ui/Avatar';
import { forgetPhotoUrl } from '../../services/photoUrl';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import {
  User,
  Briefcase,
  Lock,
  FileText,
  PhoneCall,
  Camera,
  Building2,
} from 'lucide-react';
import { Card, CardContent } from '../../components/ui/Card';
import { Button } from '../../components/ui/Button';
import { Badge } from '../../components/ui/Badge';
import { Breadcrumbs } from '../../components/ui/Breadcrumbs';
import { PageSkeleton } from '../../components/common/PageSkeleton';
import { useAuth } from '../../context/AuthContext';
import { getRoleMetaData } from '../../config/permissions';
import { profileApi } from '../../services/profileApi';
import type { PersonalInfo, EmergencyContact } from '../../types/profile';
import { queryKeys } from '../../lib/queryKeys';

// Subcomponents
import { PersonalTab } from './tabs/PersonalTab';
import { ProfessionalTab } from './tabs/ProfessionalTab';
import { PasswordTab } from './tabs/PasswordTab';
import { DocumentsTab } from './tabs/DocumentsTab';
import type { DocumentUploadMeta } from '../../services/employeeDocuments';
import { EmergencyContactsTab } from './tabs/EmergencyContactsTab';
import { AvatarUploadModal } from './components/AvatarUploadModal';
import { DataLoadError } from '../../components/common/StateView';

/*
 * ─────────────────────────────────────────────────────────────────────────
 * THE 'settings' TAB IS GONE.
 *
 * It offered email and push notification switches, a language, a timezone
 * and a 2FA toggle. Nothing read any of them: there is no notifier, no mail
 * transport and no 2FA in either tree, and `PATCH /profile` declares no
 * `settings` field for them to be stored in — the validate middleware
 * stripped the body to `{}` and the route's own "supply at least one field"
 * refinement answered 422. The tab also threw on open, because the profile
 * mapper cast a missing `settings` object to a populated one.
 *
 * Removed rather than made honest-but-inert, on the argument that removed
 * `general.auditLogLevel`, `requireGeofencing` and the 2FA card: a control
 * that does nothing is worse than an absent one. It comes back when there
 * is something to consume it. Theme is unaffected — it is a browser
 * setting, lives in ThemeContext, and has its own control in the header.
 * ─────────────────────────────────────────────────────────────────────────
 */
type ActiveTab = 'personal' | 'professional' | 'contacts' | 'documents' | 'password';

export const ProfilePage: React.FC = () => {
  const queryClient = useQueryClient();
  const { currentUser } = useAuth();
  const [activeTab, setActiveTab] = useState<ActiveTab>('personal');
  const [isAvatarModalOpen, setIsAvatarModalOpen] = useState(false);

  const roleMeta = currentUser ? getRoleMetaData(currentUser.role) : null;

  const { data: profileData, isLoading: loading, isError: profileFailed, error: profileError, refetch: refetchProfile } = useQuery({
    queryKey: queryKeys.profile.me(),
    queryFn: () => profileApi.getProfile(),
  });

  const invalidateProfile = () => queryClient.invalidateQueries({ queryKey: queryKeys.profile.me() });

  const updatePersonalMutation = useMutation({
    mutationFn: (updated: PersonalInfo) => profileApi.updatePersonal(updated),
    onSuccess: invalidateProfile,
  });

  const updateAvatarMutation = useMutation({
    mutationFn: (file: File) => profileApi.updateAvatar(file),
    onSuccess: () => {
      /* The cached presigned URL is for the OLD object; without this the page
       * keeps showing the previous photograph until the cache entry expires. */
      if (currentUser?.employeeId) forgetPhotoUrl(currentUser.employeeId);
      invalidateProfile();
    },
  });

  const addEmergencyContactMutation = useMutation({
    mutationFn: (contact: Omit<EmergencyContact, 'id'>) => profileApi.addEmergencyContact(contact),
    onSuccess: invalidateProfile,
  });

  const updateEmergencyContactMutation = useMutation({
    mutationFn: ({ id, updated }: { id: string; updated: Partial<EmergencyContact> }) => profileApi.updateEmergencyContact(id, updated),
    onSuccess: invalidateProfile,
  });

  const deleteEmergencyContactMutation = useMutation({
    mutationFn: (id: string) => profileApi.deleteEmergencyContact(id),
    onSuccess: invalidateProfile,
  });

  const uploadDocumentMutation = useMutation({
    mutationFn: ({ file, meta }: { file: File; meta: DocumentUploadMeta }) => profileApi.uploadDocument(file, meta),
    onSuccess: invalidateProfile,
  });

  const deleteDocumentMutation = useMutation({
    mutationFn: (id: string) => profileApi.deleteDocument(id),
    onSuccess: invalidateProfile,
  });

  // Handlers
  const handleUpdatePersonal = async (updated: PersonalInfo) => {
    await updatePersonalMutation.mutateAsync(updated);
  };

  const handleUpdateAvatar = async (file: File) => {
    await updateAvatarMutation.mutateAsync(file);
  };

  const handleAddEmergencyContact = async (contact: Omit<EmergencyContact, 'id'>) => {
    await addEmergencyContactMutation.mutateAsync(contact);
  };

  const handleUpdateEmergencyContact = async (id: string, updated: Partial<EmergencyContact>) => {
    await updateEmergencyContactMutation.mutateAsync({ id, updated });
  };

  const handleDeleteEmergencyContact = async (id: string) => {
    await deleteEmergencyContactMutation.mutateAsync(id);
  };

  const handleUploadDocument = async (file: File, meta: DocumentUploadMeta) => {
    await uploadDocumentMutation.mutateAsync({ file, meta });
  };

  const handleDeleteDocument = async (id: string) => {
    await deleteDocumentMutation.mutateAsync(id);
  };

  // A failed load used to leave the skeleton on screen for ever; it now says so and offers a retry.
  // An account with no employee record (the first administrator, a service
  // account) has no profile to show. That is a state to explain, not a failure.
  const profileStatus = (profileError as { status?: number } | null)?.status;
  if (profileFailed && !profileData && profileStatus === 400) {
    return (
      <div className="space-y-6">
        <Breadcrumbs items={[{ label: 'My Corporate Profile' }]} />
        <div role="status" className="rounded-2xl border border-border bg-card p-6 space-y-2">
          <h1 className="text-lg font-bold text-foreground">No employee record linked</h1>
          <p className="text-sm text-muted-foreground">
            {currentUser?.name ? `${currentUser.name}, your` : 'Your'} sign-in account is not linked to an employee record, so there is no
            personal, professional or document information to show here. HR can create your employee record
            (Employees → Add Employee) and link it to this account (Administration → Users).
          </p>
        </div>
      </div>
    );
  }
  if (profileFailed && !profileData) {
    return (
      <div className="space-y-6">
        <Breadcrumbs items={[{ label: 'My Corporate Profile' }]} />
        <DataLoadError show what="Your profile" onRetry={() => { void refetchProfile(); }} />
      </div>
    );
  }
  if (loading || !profileData) {
    return <PageSkeleton type="profile" />;
  }

  return (
    <div className="space-y-6">
      <DataLoadError show={profileFailed} what="Your profile" onRetry={() => { void refetchProfile(); }} />
      <Breadcrumbs items={[{ label: 'My Corporate Profile' }]} />

      {/* Profile Header Banner */}
      <Card className="overflow-hidden border-primary/20 shadow-md">
        {/* The "Security Level 3 Cleared" badge was removed: no clearance level exists anywhere. */}
        <div className="h-32 bg-gradient-to-r from-primary/30 via-primary/10 to-transparent relative" />

        <CardContent className="relative px-6 pb-6 pt-0">
          <div className="flex flex-col md:flex-row items-start md:items-end justify-between -mt-14 gap-4">
            {/* Avatar & Name */}
            <div className="flex flex-col sm:flex-row items-start sm:items-end gap-4">
              <div className="relative group shrink-0">
                <Avatar
                  employeeId={currentUser?.employeeId}
                  hasPhoto={profileData.hasPhoto}
                  name={profileData.personal.fullName}
                  size="xl"
                  className="h-28 w-28 border-4 border-background shadow-xl"
                />
                <button
                  type="button"
                  onClick={() => setIsAvatarModalOpen(true)}
                  className="absolute inset-0 rounded-full bg-black/50 text-white flex flex-col items-center justify-center opacity-0 group-hover:opacity-100 transition-all cursor-pointer backdrop-blur-2xs"
                  title="Change profile avatar"
                >
                  <Camera className="h-6 w-6" />
                  <span className="text-[10px] font-bold mt-1">Change Avatar</span>
                </button>
              </div>

              <div className="space-y-1 mb-1">
                <div className="flex flex-wrap items-center gap-2">
                  <h1 className="text-2xl font-black text-foreground">
                    {profileData.personal.fullName}
                  </h1>
                  {roleMeta && <Badge variant={roleMeta.badgeVariant}>{roleMeta.label}</Badge>}
                </div>

                <div className="flex flex-wrap items-center gap-3 text-xs text-muted-foreground font-semibold">
                  <span className="flex items-center gap-1">
                    <Briefcase className="h-3.5 w-3.5 text-primary" /> {profileData.professional.title}
                  </span>
                  <span>&bull;</span>
                  <span className="flex items-center gap-1">
                    <Building2 className="h-3.5 w-3.5 text-primary" /> {profileData.professional.department}
                  </span>
                  <span>&bull;</span>
                  <span className="font-mono text-primary font-bold">
                    {profileData.professional.employeeId}
                  </span>
                </div>
              </div>
            </div>

            {/* Quick Actions / Avatar Change button */}
            <div className="flex items-center gap-2">
              <Button
                variant="outline"
                size="sm"
                onClick={() => setIsAvatarModalOpen(true)}
                className="gap-1.5 font-bold rounded-xl text-xs cursor-pointer"
              >
                <Camera className="h-3.5 w-3.5 text-primary" /> Edit Photo
              </Button>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Navigation Tab Bar */}
      <div className="flex items-center gap-1.5 border-b border-border overflow-x-auto pb-1">
        <button
          type="button"
          onClick={() => setActiveTab('personal')}
          className={`flex items-center gap-2 px-4 py-2.5 rounded-2xl font-bold text-xs transition-all cursor-pointer whitespace-nowrap ${
            activeTab === 'personal'
              ? 'bg-primary text-primary-foreground shadow-sm'
              : 'text-muted-foreground hover:bg-muted hover:text-foreground'
          }`}
        >
          <User className="h-4 w-4" /> Personal Details
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('professional')}
          className={`flex items-center gap-2 px-4 py-2.5 rounded-2xl font-bold text-xs transition-all cursor-pointer whitespace-nowrap ${
            activeTab === 'professional'
              ? 'bg-primary text-primary-foreground shadow-sm'
              : 'text-muted-foreground hover:bg-muted hover:text-foreground'
          }`}
        >
          <Briefcase className="h-4 w-4" /> Professional & Job
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('contacts')}
          className={`flex items-center gap-2 px-4 py-2.5 rounded-2xl font-bold text-xs transition-all cursor-pointer whitespace-nowrap ${
            activeTab === 'contacts'
              ? 'bg-primary text-primary-foreground shadow-sm'
              : 'text-muted-foreground hover:bg-muted hover:text-foreground'
          }`}
        >
          <PhoneCall className="h-4 w-4" /> Emergency Contacts
          <Badge
            variant="outline"
            className={`text-[9px] px-1.5 py-0 font-bold ml-1 ${
              activeTab === 'contacts' ? 'bg-primary-foreground/20 text-primary-foreground border-transparent' : ''
            }`}
          >
            {profileData.emergencyContacts.length}
          </Badge>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('documents')}
          className={`flex items-center gap-2 px-4 py-2.5 rounded-2xl font-bold text-xs transition-all cursor-pointer whitespace-nowrap ${
            activeTab === 'documents'
              ? 'bg-primary text-primary-foreground shadow-sm'
              : 'text-muted-foreground hover:bg-muted hover:text-foreground'
          }`}
        >
          <FileText className="h-4 w-4" /> Personnel Documents
          <Badge
            variant="outline"
            className={`text-[9px] px-1.5 py-0 font-bold ml-1 ${
              activeTab === 'documents' ? 'bg-primary-foreground/20 text-primary-foreground border-transparent' : ''
            }`}
          >
            {profileData.documents.length}
          </Badge>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('password')}
          className={`flex items-center gap-2 px-4 py-2.5 rounded-2xl font-bold text-xs transition-all cursor-pointer whitespace-nowrap ${
            activeTab === 'password'
              ? 'bg-primary text-primary-foreground shadow-sm'
              : 'text-muted-foreground hover:bg-muted hover:text-foreground'
          }`}
        >
          <Lock className="h-4 w-4" /> Security & Password
        </button>

      </div>

      {/* Tab Content Display */}
      {activeTab === 'personal' && (
        <PersonalTab personalData={profileData.personal} onSave={handleUpdatePersonal} />
      )}

      {activeTab === 'professional' && (
        <ProfessionalTab professionalData={profileData.professional} />
      )}

      {activeTab === 'contacts' && (
        <EmergencyContactsTab
          contacts={profileData.emergencyContacts}
          onAdd={handleAddEmergencyContact}
          onUpdate={handleUpdateEmergencyContact}
          onDelete={handleDeleteEmergencyContact}
        />
      )}

      {activeTab === 'documents' && (
        <DocumentsTab
          documents={profileData.documents}
          onUpload={handleUploadDocument}
          onDelete={handleDeleteDocument}
          onDownload={(id) => profileApi.downloadDocument(id)}
        />
      )}

      {activeTab === 'password' && (
        /* 2FA is not implemented; the card states so and the props are unused. */
        <PasswordTab />
      )}


      {/* Avatar Upload Modal */}
      <AvatarUploadModal
        isOpen={isAvatarModalOpen}
        employeeId={currentUser?.employeeId}
        hasPhoto={profileData.hasPhoto}
        name={profileData.personal.fullName}
        onClose={() => setIsAvatarModalOpen(false)}
        onSave={handleUpdateAvatar}
      />
    </div>
  );
};
