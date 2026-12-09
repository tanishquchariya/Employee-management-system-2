import React from 'react';
import { Avatar } from '../../../components/ui/Avatar';
import {
  Briefcase,
  Building2,
  Calendar,
  Clock,
  MapPin,
  Award,
  IndianRupee,
  UserCheck,
  ShieldCheck,
} from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '../../../components/ui/Card';
import { Badge } from '../../../components/ui/Badge';
import { ProfessionalInfo } from '../../../types/profile';
import { useAuth } from '../../../context/AuthContext';
import { formatDate } from '../../../lib/utils';

interface ProfessionalTabProps {
  professionalData: ProfessionalInfo;
}

export const ProfessionalTab: React.FC<ProfessionalTabProps> = ({ professionalData }) => {
  const { currentUser } = useAuth();
  return (
    <div className="space-y-6">
      <Card className="border-border shadow-sm">
        <CardHeader>
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <CardTitle className="text-base font-extrabold flex items-center gap-2">
                <Briefcase className="h-4 w-4 text-primary" />
                Employment & Professional Profile
              </CardTitle>
              <CardDescription>
                Official corporate record maintained by HR and Talent Operations
              </CardDescription>
            </div>
            {professionalData.status && (
              <Badge variant={professionalData.status === 'Active' ? 'success' : 'warning'} className="w-fit font-bold">
                <ShieldCheck className="h-3.5 w-3.5 mr-1" /> {professionalData.status}
              </Badge>
            )}
          </div>
        </CardHeader>

        <CardContent className="space-y-6">
          {/* Main Grid */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 text-xs">
            {/* Employee ID */}
            <div className="space-y-1.5 p-3.5 border rounded-2xl bg-muted/20">
              <span className="text-muted-foreground font-semibold flex items-center gap-1.5">
                <Award className="h-3.5 w-3.5 text-primary" /> Employee Code / ID
              </span>
              <p className="font-mono font-black text-foreground text-sm tracking-wide">
                {professionalData.employeeId}
              </p>
            </div>

            {/* Official Designation */}
            <div className="space-y-1.5 p-3.5 border rounded-2xl bg-muted/20">
              <span className="text-muted-foreground font-semibold flex items-center gap-1.5">
                <Briefcase className="h-3.5 w-3.5 text-primary" /> Official Title
              </span>
              <p className="font-extrabold text-foreground text-sm">
                {professionalData.title}
              </p>
            </div>

            {/* Department */}
            <div className="space-y-1.5 p-3.5 border rounded-2xl bg-muted/20">
              <span className="text-muted-foreground font-semibold flex items-center gap-1.5">
                <Building2 className="h-3.5 w-3.5 text-primary" /> Department
              </span>
              <p className="font-extrabold text-foreground text-sm">
                {professionalData.department}
              </p>
            </div>

            {/* System Access Role */}
            <div className="space-y-1.5 p-3.5 border rounded-2xl bg-muted/20">
              <span className="text-muted-foreground font-semibold flex items-center gap-1.5">
                <UserCheck className="h-3.5 w-3.5 text-primary" /> System role
              </span>
              <p className="font-bold text-foreground text-sm">
                {currentUser?.role || 'Not recorded'}
              </p>
            </div>

            {/* Date of Joining */}
            <div className="space-y-1.5 p-3.5 border rounded-2xl bg-muted/20">
              <span className="text-muted-foreground font-semibold flex items-center gap-1.5">
                <Calendar className="h-3.5 w-3.5 text-primary" /> Date of Joining
              </span>
              <p className="font-bold text-foreground text-sm">
                {professionalData.dateOfJoining ? formatDate(professionalData.dateOfJoining) : 'Not recorded'}
              </p>
            </div>

            {/* Employment Type */}
            <div className="space-y-1.5 p-3.5 border rounded-2xl bg-muted/20">
              <span className="text-muted-foreground font-semibold flex items-center gap-1.5">
                <Briefcase className="h-3.5 w-3.5 text-primary" /> Employment Type
              </span>
              <Badge variant="secondary" className="font-bold text-xs">
                {professionalData.employmentType || 'Not recorded'}
              </Badge>
            </div>

            {/* Work Location */}
            <div className="space-y-1.5 p-3.5 border rounded-2xl bg-muted/20">
              <span className="text-muted-foreground font-semibold flex items-center gap-1.5">
                <MapPin className="h-3.5 w-3.5 text-primary" /> Work Location
              </span>
              <p className="font-bold text-foreground text-sm">
                {professionalData.workLocation || 'Not recorded'}
              </p>
            </div>

            {/* Shift Schedule */}
            <div className="space-y-1.5 p-3.5 border rounded-2xl bg-muted/20">
              <span className="text-muted-foreground font-semibold flex items-center gap-1.5">
                <Clock className="h-3.5 w-3.5 text-primary" /> Shift & Hours
              </span>
              <p className="font-bold text-foreground text-sm">
                {professionalData.shiftSchedule || 'Not recorded'}
              </p>
            </div>

            {/* Grade / Band Level */}
            <div className="space-y-1.5 p-3.5 border rounded-2xl bg-muted/20">
              <span className="text-muted-foreground font-semibold flex items-center gap-1.5">
                <Award className="h-3.5 w-3.5 text-primary" /> Grade Band Level
              </span>
              <p className="font-bold text-foreground text-sm">
                {professionalData.gradeLevel || 'Not recorded'}
              </p>
            </div>
          </div>

          {/* Reporting Line Card */}
          <div className="p-4 border rounded-2xl bg-muted/20 space-y-3">
            <h4 className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
              Direct Reporting Manager
            </h4>
            <div className="flex items-center gap-3">
              <Avatar
                employeeId={professionalData.manager.id}
                hasPhoto={professionalData.manager.hasPhoto}
                name={professionalData.manager.name}
                size="md"
                className="h-11 w-11 rounded-full border-2 border-primary/20 shadow-xs"
              />
              <div>
                <p className="font-extrabold text-foreground text-sm">{professionalData.manager.name}</p>
                <p className="text-xs text-muted-foreground font-medium">{professionalData.manager.title}</p>
              </div>
            </div>
          </div>

          {/* Compensation & Benefits Overview */}
          <div className="p-4 border border-emerald-500/20 rounded-2xl bg-emerald-500/5 space-y-3">
            <div className="flex items-center justify-between">
              <h4 className="text-xs font-bold uppercase tracking-wider text-emerald-700 dark:text-emerald-400 flex items-center gap-1.5">
                <IndianRupee className="h-4 w-4" /> Confidential Compensation Band
              </h4>
            </div>
            <div className="flex items-baseline gap-3">
              <span className="text-2xl font-black text-foreground font-mono">
                {professionalData.annualSalary || 'Not recorded'}
              </span>
              {professionalData.payFrequency && (
                <span className="text-xs text-muted-foreground font-medium">Paid {professionalData.payFrequency.toLowerCase()}</span>
              )}
            </div>
          </div>
        </CardContent>
      </Card>
    </div>
  );
};
