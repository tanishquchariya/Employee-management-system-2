import React from 'react';
import { Link } from 'react-router-dom';
import { ShieldCheck, ArrowRight } from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '../../../components/ui/Card';
import { RolePermissionConfig } from '../../../types/settings';

interface PermissionsTabProps {
  roles: RolePermissionConfig[];
  onSave: (roles: RolePermissionConfig[]) => Promise<void>;
}

/*
 * This tab used to carry its own permission matrix, read from the compiled-in
 * defaults and saved into the browser and a settings field the API never
 * reads — so a "saved" change granted or revoked nothing. Permissions live in
 * the Role collection and are edited on Administration › Permissions, which
 * reads and writes /roles/matrix; this tab now sends the administrator there.
 */
export const PermissionsTab: React.FC<PermissionsTabProps> = () => (
  <Card>
    <CardHeader>
      <CardTitle className="flex items-center gap-2 text-base">
        <ShieldCheck className="h-5 w-5 text-primary" /> Role permissions
      </CardTitle>
      <CardDescription>
        What each role may see and do is edited in one place, so the screen and the server always agree.
      </CardDescription>
    </CardHeader>
    <CardContent className="space-y-3 text-sm">
      <p className="text-muted-foreground">
        Changes there take effect for every user of the role at once and are recorded in the audit trail.
        Super Admin always holds every permission.
      </p>
      <Link
        to="/permissions"
        className="inline-flex items-center gap-1.5 rounded-lg bg-primary px-3 py-2 text-xs font-bold text-primary-foreground hover:bg-primary/90 focus:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        Open Administration › Permissions <ArrowRight className="h-3.5 w-3.5" />
      </Link>
    </CardContent>
  </Card>
);
