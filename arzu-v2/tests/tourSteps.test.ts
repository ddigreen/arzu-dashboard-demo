import { describe, expect, it } from 'vitest';
import type { Grant } from '../src/shared/depts';
import type { Me } from '../src/shared/types';
import { ACCOUNTANT } from '../src/client/roles';
import type { Route } from '../src/client/router';
import { tourStepsFor } from '../src/client/tourSteps';

const profile = (grants: Grant[]): Me => ({ id: 'guide-test', login: 'guide-test', name: 'Тест', avatar: null, grants });

describe('role-specific guided tour steps', () => {
  it('guides a production employee through their report without sending them to financial or review screens', () => {
    const routes: Route[] = ['report', 'tasks', 'registry', 'catalog'];
    const steps = tourStepsFor(profile([{ permission: 'enter', dept: 'production' }]), routes);
    expect(steps.map(step => step.id)).toEqual([
      'navigation', 'report-date', 'report-status', 'report-fields', 'report-documents', 'report-submit',
      'tasks', 'registry', 'catalog', 'theme', 'guide-launch',
    ]);
    expect(steps.every(step => !step.route || routes.includes(step.route))).toBe(true);
    expect(steps.find(step => step.id === 'report-fields')?.description).toContain('расход сырья');
    expect(steps.find(step => step.id === 'report-date')?.description).not.toContain('Excel');
  });

  it('explains import to sales and finance staff and keeps their form instructions distinct', () => {
    const routes: Route[] = ['report', 'tasks', 'registry', 'catalog'];
    const sales = tourStepsFor(profile([{ permission: 'enter', dept: 'sales' }]), routes);
    const finance = tourStepsFor(profile([{ permission: 'enter', dept: 'finance' }]), routes);
    expect(sales.find(step => step.id === 'report-date')?.description).toContain('Excel');
    expect(finance.find(step => step.id === 'report-date')?.description).toContain('Excel');
    expect(sales.find(step => step.id === 'report-fields')?.description).toContain('сумму продажи');
    expect(finance.find(step => step.id === 'report-fields')?.description).toContain('плательщика');
  });

  it('gives the director oversight steps and gives an administrator no report or metric routes', () => {
    const directorRoutes: Route[] = ['overview', 'review', 'tasks', 'registry', 'accounting', 'catalog', 'users', 'settings'];
    const director = tourStepsFor(profile([{ permission: 'review', dept: '*' }]), directorRoutes);
    expect(director.some(step => step.id === 'review')).toBe(true);
    expect(director.some(step => step.route === 'report')).toBe(false);
    expect(director.find(step => step.id === 'overview-metrics')?.description).toContain('Задавайте план');

    const adminRoutes: Route[] = ['catalog', 'users', 'settings'];
    const admin = tourStepsFor(profile([{ permission: 'admin', dept: '*' }]), adminRoutes);
    expect(admin.every(step => !step.route || adminRoutes.includes(step.route))).toBe(true);
    expect(admin.some(step => step.id === 'users-list')).toBe(true);
    expect(admin.length).toBe(8);
  });

  it('explains the accountant’s monthly input without offering plan editing to a metric viewer', () => {
    const steps = tourStepsFor(profile(ACCOUNTANT), ['overview', 'tasks', 'registry', 'accounting', 'catalog']);
    expect(steps.find(step => step.id === 'accounting')?.description).toContain('внесите начисления');
    expect(steps.some(step => step.route === 'review' || step.route === 'report' || step.route === 'users')).toBe(false);
    const viewer = tourStepsFor(profile([{ permission: 'view', dept: 'production' }]), ['overview', 'tasks', 'registry', 'catalog']);
    expect(viewer.find(step => step.id === 'overview-metrics')?.description).toContain('задаёт руководитель');
    expect(viewer.find(step => step.id === 'overview-metrics')?.description).not.toContain('Задавайте');
  });

  it('bounds mixed grants and always retains the replay explanation', () => {
    const routes: Route[] = ['report', 'overview', 'review', 'tasks', 'registry', 'accounting', 'catalog', 'users', 'settings'];
    const steps = tourStepsFor(profile([{ permission: 'enter', dept: '*' }, { permission: 'review', dept: '*' }]), routes);
    expect(steps.length).toBeLessThanOrEqual(14);
    expect(new Set(steps.map(step => step.id)).size).toBe(steps.length);
    expect(steps.at(-1)?.id).toBe('guide-launch');
    expect(steps.every(step => step.target && step.title && step.description && !step.description.includes('undefined'))).toBe(true);
    expect(tourStepsFor(profile([]), []).every(step => !step.route)).toBe(true);
  });
});
