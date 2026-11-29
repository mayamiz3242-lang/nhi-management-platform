import { Injectable, computed, inject, signal } from '@angular/core';
import { LIMITS, type FindingTicket, type SortOrder } from '@identityhub/shared';
import { ApiClient } from '../../core/api-client';
import { AppError } from '../../core/app-error';
import { resetOnUserChange } from '../../core/user-scope';
import { Clock } from '../../shared/clock';
import { ProjectStore } from './project.store';

export type ListStatus = 'idle' | 'loading' | 'ready' | 'empty' | 'error' | 'stale';

interface ListState {
  projectKey: string | null;
  order: SortOrder;
  rows: FindingTicket[];
  // pageTokens[i] is the token that fetches page i; page 0 needs none.
  pageTokens: (string | undefined)[];
  pageIndex: number;
  nextPageToken?: string;
  status: ListStatus;
  refreshing: boolean;
  lastLoadedAt: number | null;
  error: AppError | null;
}

// The project itself can't be used; Retry would never help, so the picker shows it instead (P9a).
const PROJECT_UNAVAILABLE = ['jira-project-not-found', 'jira-forbidden'];

type Snapshot = Pick<
  ListState,
  'rows' | 'pageIndex' | 'pageTokens' | 'order' | 'nextPageToken' | 'lastLoadedAt'
>;

const INITIAL: ListState = {
  projectKey: null,
  order: 'desc',
  rows: [],
  pageTokens: [undefined],
  pageIndex: 0,
  status: 'idle',
  refreshing: false,
  lastLoadedAt: null,
  error: null,
};

@Injectable({ providedIn: 'root' })
export class RecentFindingsStore {
  private readonly api = inject(ApiClient);
  private readonly clock = inject(Clock);
  private readonly projects = inject(ProjectStore);
  private readonly state = signal<ListState>(INITIAL);
  // Only the newest request may change the state; slower answers to older ones are dropped.
  private latestRequest = 0;

  readonly rows = computed(() => this.state().rows);
  readonly status = computed(() => this.state().status);
  readonly refreshing = computed(() => this.state().refreshing);
  readonly error = computed(() => this.state().error);
  readonly lastLoadedAt = computed(() => this.state().lastLoadedAt);
  readonly order = computed(() => this.state().order);
  readonly pageNumber = computed(() => this.state().pageIndex + 1);
  readonly hasPrevious = computed(() => this.state().pageIndex > 0);
  readonly hasNext = computed(() => Boolean(this.state().nextPageToken));
  readonly pageSize = LIMITS.recentPageSize;

  constructor() {
    resetOnUserChange(() => {
      this.latestRequest++;
      this.state.set(INITIAL);
    });
  }

  selectProject(projectKey: string | null): void {
    this.state.set({ ...INITIAL, projectKey, order: this.state().order });
    if (projectKey) {
      void this.load({ clearRows: true });
    }
  }

  /** Back to page 1; after a create, `reconcile` makes Jira include the new issue (R7a). */
  reloadFirstPage(reconcile?: string): Promise<void> {
    this.state.update((s) => ({ ...s, pageTokens: [undefined], pageIndex: 0 }));
    return this.load({ clearRows: false, reconcile });
  }

  refresh(): Promise<void> {
    return this.load({ clearRows: false });
  }

  setOrder(order: SortOrder): Promise<void> {
    const before = this.snapshot();
    this.state.update((s) => ({ ...s, order, pageTokens: [undefined], pageIndex: 0 }));
    return this.load({ clearRows: true, restoreOnFailure: before });
  }

  nextPage(): Promise<void> {
    const { nextPageToken, pageIndex, pageTokens } = this.state();
    if (!nextPageToken) return Promise.resolve();
    const before = this.snapshot();
    const tokens = [...pageTokens.slice(0, pageIndex + 1), nextPageToken];
    this.state.update((s) => ({ ...s, pageTokens: tokens, pageIndex: pageIndex + 1 }));
    return this.load({ clearRows: true, restoreOnFailure: before });
  }

  previousPage(): Promise<void> {
    if (this.state().pageIndex === 0) return Promise.resolve();
    const before = this.snapshot();
    this.state.update((s) => ({ ...s, pageIndex: s.pageIndex - 1 }));
    return this.load({ clearRows: true, restoreOnFailure: before });
  }

  private snapshot(): Snapshot {
    const { rows, pageIndex, pageTokens, order, nextPageToken, lastLoadedAt } = this.state();
    return { rows, pageIndex, pageTokens, order, nextPageToken, lastLoadedAt };
  }

  /**
   * The state machine of TECH_SPEC §8.3: `loading` while there is nothing to show, `refreshing`
   * over existing rows, and `stale` when a load fails but earlier rows exist (P4, P4a).
   */
  private async load(options: {
    clearRows: boolean;
    reconcile?: string;
    restoreOnFailure?: Snapshot;
  }): Promise<void> {
    const { projectKey, order, pageTokens, pageIndex } = this.state();
    if (!projectKey) return;
    const request = ++this.latestRequest;
    this.state.update((s) => {
      const rows = options.clearRows ? [] : s.rows;
      return {
        ...s,
        rows,
        error: null,
        refreshing: rows.length > 0,
        status: rows.length > 0 ? s.status : 'loading',
      };
    });

    try {
      const page = await this.api.listFindings({
        projectKey,
        order,
        pageToken: pageTokens[pageIndex],
        reconcile: options.reconcile,
      });
      if (request !== this.latestRequest) return;
      this.clock.advance();
      this.state.update((s) => ({
        ...s,
        rows: page.items,
        nextPageToken: page.nextPageToken,
        status: page.items.length > 0 ? 'ready' : 'empty',
        refreshing: false,
        lastLoadedAt: Date.now(),
        error: null,
      }));
    } catch (error) {
      if (request !== this.latestRequest) return;
      const appError = AppError.from(error);
      if (PROJECT_UNAVAILABLE.includes(appError.type)) {
        this.state.set({ ...INITIAL, order: this.state().order });
        this.projects.unavailable(appError);
        return;
      }
      // A failed page or sort change goes back to the page the user saw, marked stale (P4a).
      const shown = options.restoreOnFailure?.rows.length ? options.restoreOnFailure : null;
      this.state.update((s) => ({
        ...s,
        ...shown,
        status: (shown ?? s).rows.length > 0 ? 'stale' : 'error',
        refreshing: false,
        error: appError,
      }));
    }
  }
}
