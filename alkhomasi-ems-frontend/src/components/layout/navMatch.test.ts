import { describe, expect, it } from 'vitest';
import { activeChildPath, isWithin } from './navMatch';

describe('sidebar active state', () => {
  it('keeps a section active on its detail pages', () => {
    expect(isWithin('/projects/6ae0631481f43ad8e984dfd4', '/projects')).toBe(true);
    expect(isWithin('/billing/invoices/new', '/billing/invoices')).toBe(true);
    expect(isWithin('/projects-archive', '/projects')).toBe(false);
  });
  it('treats /dashboard as the dashboard and nothing else as root', () => {
    expect(isWithin('/dashboard', '/')).toBe(true);
    expect(isWithin('/employees', '/')).toBe(false);
  });
  it('picks the most specific child', () => {
    const children = [{ path: '/projects' }, { path: '/projects/clients' }, { path: '/projects/timesheets' }];
    expect(activeChildPath(children, '/projects/clients')).toBe('/projects/clients');
    expect(activeChildPath(children, '/projects/abc123')).toBe('/projects');
    expect(activeChildPath([{ path: '/payroll' }, { path: '/payroll/fnf' }], '/payroll/fnf')).toBe('/payroll/fnf');
    expect(activeChildPath(children, '/billing/invoices')).toBeNull();
  });
});
