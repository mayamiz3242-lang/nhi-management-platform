import { TestBed } from '@angular/core/testing';
import { JiraConnectionStore } from '../features/jira/jira-connection.store';
import { RecentFindingsStore } from '../features/findings/recent-findings.store';
import { ApiClient } from './api-client';
import { AuthStore } from './auth.store';

describe('user-scoped stores reset when the user changes (T1a)', () => {
  let api: Record<string, ReturnType<typeof vi.fn>>;

  beforeEach(() => {
    api = {
      login: vi.fn(),
      jiraConnection: vi
        .fn()
        .mockResolvedValue({ connected: true, siteUrl: 'https://acme.atlassian.net' }),
      listFindings: vi.fn().mockResolvedValue({
        items: [
          {
            issueKey: 'KAN-1',
            title: 't',
            status: 'To Do',
            statusCategory: 'new',
            createdAt: '',
            url: '',
          },
        ],
      }),
    };
    TestBed.configureTestingModule({ providers: [{ provide: ApiClient, useValue: api }] });
  });

  async function signInAs(id: string) {
    api['login']!.mockResolvedValue({ id, email: `${id}@identityhub.test` });
    await TestBed.inject(AuthStore).login({ email: `${id}@identityhub.test`, password: 'x' });
    TestBed.tick();
  }

  it('clears the list and the Jira connection when the session ends', async () => {
    await signInAs('alice');
    const jira = TestBed.inject(JiraConnectionStore);
    const recent = TestBed.inject(RecentFindingsStore);
    TestBed.tick();
    await jira.load();
    recent.selectProject('KAN');
    await new Promise((resolve) => setTimeout(resolve));
    expect(recent.rows()).toHaveLength(1);

    TestBed.inject(AuthStore).sessionEnded();
    TestBed.tick();

    expect(recent.status()).toBe('idle');
    expect(recent.rows()).toEqual([]);
    expect(jira.connection()).toBeNull();
    expect(jira.status()).toBe('idle');
  });

  it('starts from the initial state when another user signs in on the same tab', async () => {
    await signInAs('alice');
    const recent = TestBed.inject(RecentFindingsStore);
    TestBed.tick();
    recent.selectProject('KAN');
    await new Promise((resolve) => setTimeout(resolve));

    await signInAs('bob');

    expect(recent.rows()).toEqual([]);
    expect(recent.status()).toBe('idle');
  });
});
