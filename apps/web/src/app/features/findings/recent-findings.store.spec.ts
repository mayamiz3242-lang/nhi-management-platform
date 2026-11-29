import { TestBed } from '@angular/core/testing';
import type { FindingTicket, FindingTicketPage } from '@identityhub/shared';
import { ApiClient, type ListFindingsQuery } from '../../core/api-client';
import { AppError } from '../../core/app-error';
import { Clock } from '../../shared/clock';
import { ProjectStore } from './project.store';
import { RecentFindingsStore } from './recent-findings.store';

interface Call {
  query: ListFindingsQuery;
  resolve: (page: FindingTicketPage) => void;
  reject: (error: unknown) => void;
}

const ticket = (key: string): FindingTicket => ({
  issueKey: key,
  title: `Finding ${key}`,
  severity: 'high',
  status: 'To Do',
  statusCategory: 'new',
  createdAt: '2026-11-29T15:00:00.000Z',
  url: `https://acme.atlassian.net/browse/${key}`,
});

describe('RecentFindingsStore (TECH_SPEC §8.3)', () => {
  let calls: Call[];
  let store: RecentFindingsStore;
  let unavailable: ReturnType<typeof vi.fn>;
  let advance: ReturnType<typeof vi.fn>;
  const flush = () => new Promise((resolve) => setTimeout(resolve));
  const last = () => calls.at(-1)!;

  beforeEach(() => {
    calls = [];
    const api = {
      listFindings: (query: ListFindingsQuery) =>
        new Promise<FindingTicketPage>((resolve, reject) => calls.push({ query, resolve, reject })),
    };
    unavailable = vi.fn();
    advance = vi.fn();
    TestBed.configureTestingModule({
      providers: [
        { provide: ApiClient, useValue: api },
        { provide: ProjectStore, useValue: { unavailable } },
        { provide: Clock, useValue: { advance } },
      ],
    });
    store = TestBed.inject(RecentFindingsStore);
  });

  it('shows loading (skeleton) first, then the rows', async () => {
    store.selectProject('KAN');
    expect(store.status()).toBe('loading');
    last().resolve({ items: [ticket('KAN-2'), ticket('KAN-1')] });
    await flush();
    expect(store.status()).toBe('ready');
    expect(store.rows().map((t) => t.issueKey)).toEqual(['KAN-2', 'KAN-1']);
    expect(store.lastLoadedAt()).not.toBeNull();
  });

  it('is empty when the project has no app findings', async () => {
    store.selectProject('KAN');
    last().resolve({ items: [] });
    await flush();
    expect(store.status()).toBe('empty');
  });

  it('shows an error when the first load fails', async () => {
    store.selectProject('KAN');
    last().reject(new AppError(502, 'jira-unavailable', "Couldn't reach Jira"));
    await flush();
    expect(store.status()).toBe('error');
    expect(store.error()?.type).toBe('jira-unavailable');
  });

  it('keeps the last rows and marks them stale when a refresh fails (P4)', async () => {
    store.selectProject('KAN');
    last().resolve({ items: [ticket('KAN-1')] });
    await flush();
    const loadedAt = store.lastLoadedAt();

    void store.refresh();
    expect(store.refreshing()).toBe(true);
    expect(store.rows()).toHaveLength(1);
    last().reject(new AppError(0, 'network', "Can't reach IdentityHub"));
    await flush();

    expect(store.status()).toBe('stale');
    expect(store.rows().map((t) => t.issueKey)).toEqual(['KAN-1']);
    expect(store.lastLoadedAt()).toBe(loadedAt);
    expect(store.refreshing()).toBe(false);
  });

  it('ignores a slow answer for a project the user already left', async () => {
    store.selectProject('OLD');
    const slow = last();
    store.selectProject('KAN');
    last().resolve({ items: [ticket('KAN-1')] });
    await flush();

    slow.resolve({ items: [ticket('OLD-9')] });
    await flush();
    expect(store.rows().map((t) => t.issueKey)).toEqual(['KAN-1']);
  });

  it('pages with Jira tokens and goes back with the remembered ones', async () => {
    store.selectProject('KAN');
    last().resolve({ items: [ticket('KAN-20')], nextPageToken: 'token-2' });
    await flush();
    expect(store.hasPrevious()).toBe(false);
    expect(store.hasNext()).toBe(true);

    void store.nextPage();
    expect(last().query.pageToken).toBe('token-2');
    last().resolve({ items: [ticket('KAN-10')], nextPageToken: 'token-3' });
    await flush();
    expect(store.pageNumber()).toBe(2);

    void store.previousPage();
    expect(last().query.pageToken).toBeUndefined();
    last().resolve({ items: [ticket('KAN-20')], nextPageToken: 'token-2' });
    await flush();
    expect(store.pageNumber()).toBe(1);
  });

  it('changes the sort order from page 1', async () => {
    store.selectProject('KAN');
    last().resolve({ items: [ticket('KAN-1')], nextPageToken: 't2' });
    await flush();
    void store.nextPage();
    last().resolve({ items: [ticket('KAN-0')] });
    await flush();

    void store.setOrder('asc');
    expect(last().query).toMatchObject({ order: 'asc', pageToken: undefined });
    expect(store.pageNumber()).toBe(1);
  });

  it('goes back to the previous page, marked stale, when Next fails (P4a)', async () => {
    store.selectProject('KAN');
    last().resolve({ items: [ticket('KAN-20')], nextPageToken: 'token-2' });
    await flush();

    void store.nextPage();
    expect(store.status()).toBe('loading');
    last().reject(new AppError(502, 'jira-unavailable', "Couldn't reach Jira"));
    await flush();

    expect(store.status()).toBe('stale');
    expect(store.pageNumber()).toBe(1);
    expect(store.rows().map((t) => t.issueKey)).toEqual(['KAN-20']);
    expect(store.hasNext()).toBe(true);

    void store.refresh();
    expect(last().query.pageToken).toBeUndefined();
  });

  it('keeps the previous order, marked stale, when a sort change fails (P4a)', async () => {
    store.selectProject('KAN');
    last().resolve({ items: [ticket('KAN-2')] });
    await flush();

    void store.setOrder('asc');
    last().reject(new AppError(0, 'network', "Can't reach IdentityHub"));
    await flush();

    expect(store.order()).toBe('desc');
    expect(store.status()).toBe('stale');
    expect(store.rows().map((t) => t.issueKey)).toEqual(['KAN-2']);
  });

  it.each(['jira-project-not-found', 'jira-forbidden'])(
    'hands a %s to the project picker instead of showing a Retry that cannot help (P9a)',
    async (type) => {
      store.selectProject('GONE');
      const error = new AppError(404, type, 'Jira project GONE was not found');
      last().reject(error);
      await flush();

      expect(unavailable).toHaveBeenCalledWith(error);
      expect(store.status()).toBe('idle');
      expect(store.error()).toBeNull();
    },
  );

  it('moves the clock forward on every successful load, so times are fresh (U3a)', async () => {
    store.selectProject('KAN');
    last().resolve({ items: [ticket('KAN-1')] });
    await flush();
    void store.refresh();
    last().resolve({ items: [ticket('KAN-1')] });
    await flush();
    expect(advance).toHaveBeenCalledTimes(2);
  });

  it('reloads page 1 with reconcile after a create (R7a)', async () => {
    store.selectProject('KAN');
    last().resolve({ items: [ticket('KAN-1')] });
    await flush();
    void store.reloadFirstPage('10042');
    expect(last().query).toMatchObject({
      projectKey: 'KAN',
      reconcile: '10042',
      pageToken: undefined,
    });
  });
});
