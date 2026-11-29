import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import type { CurrentUser, JiraConnectionStatus } from '@identityhub/shared';
import { AppError } from '../../core/app-error';
import { AuthStore } from '../../core/auth.store';
import { JiraConnectionStore } from '../jira/jira-connection.store';
import { ProjectStore } from './project.store';

const ACME = 'https://acme.atlassian.net';
const KAN = { key: 'KAN', name: 'My Software Team' };

describe('ProjectStore (decisions P9, P9a)', () => {
  const user = signal<CurrentUser | null>(null);
  const connection = signal<JiraConnectionStatus | null>(null);

  function store(): ProjectStore {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        { provide: AuthStore, useValue: { user } },
        { provide: JiraConnectionStore, useValue: { connection } },
      ],
    });
    const projects = TestBed.inject(ProjectStore);
    TestBed.tick();
    return projects;
  }

  beforeEach(() => {
    localStorage.clear();
    user.set({ id: 'alice', email: 'alice@identityhub.test' });
    connection.set({ connected: true, siteUrl: ACME });
  });

  afterEach(() => vi.restoreAllMocks());

  it('remembers the last project per user and Jira site', () => {
    store().select(KAN);
    expect(JSON.parse(localStorage.getItem('identityhub:last-project:alice')!)).toEqual({
      ...KAN,
      siteUrl: ACME,
    });
    expect(store().selected()).toEqual(KAN);

    user.set({ id: 'bob', email: 'bob@identityhub.test' });
    expect(store().selected()).toBeNull();
  });

  it('ignores a remembered project from another Jira site, and old entries without a site', () => {
    store().select(KAN);
    connection.set({ connected: true, siteUrl: 'https://other.atlassian.net' });
    expect(store().selected()).toBeNull();

    localStorage.setItem('identityhub:last-project:alice', JSON.stringify(KAN));
    connection.set({ connected: true, siteUrl: ACME });
    expect(store().selected()).toBeNull();
  });

  it('forgets a project that became unavailable and keeps the reason (P9a)', () => {
    const projects = store();
    projects.select(KAN);
    const error = new AppError(404, 'jira-project-not-found', 'Jira project KAN was not found');

    projects.unavailable(error);

    expect(projects.selected()).toBeNull();
    expect(projects.problem()).toBe(error);
    expect(localStorage.getItem('identityhub:last-project:alice')).toBeNull();
    projects.select({ key: 'SAM1', name: 'Billing' });
    expect(projects.problem()).toBeNull();
  });

  it('works when localStorage is unavailable', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    const projects = store();
    expect(projects.selected()).toBeNull();
    projects.select(KAN);
    expect(projects.selected()?.key).toBe('KAN');
  });
});
