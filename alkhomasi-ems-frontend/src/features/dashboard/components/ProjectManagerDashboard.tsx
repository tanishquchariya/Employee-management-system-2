import React from 'react';
import { EmployeeDashboard } from './EmployeeDashboard';
import { ProjectManagerCard } from './ProjectDashboardCards';
import { UnbilledWorkCard } from './InvoicingDashboardCards';

/** A project manager's self-service dashboard, led by the projects they run and the hours awaiting them. */
export const ProjectManagerDashboard: React.FC = () => (
  <div className="space-y-6">
    <ProjectManagerCard />
    <UnbilledWorkCard />
    <EmployeeDashboard />
  </div>
);

export default ProjectManagerDashboard;
