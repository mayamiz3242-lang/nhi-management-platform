import { HttpClient, provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { JiraConnectionStore } from '../features/jira/jira-connection.store';
import { AppError } from './app-error';
import { AuthStore } from './auth.store';
import { errorInterceptor } from './error.interceptor';

describe('errorInterceptor', () => {
  let http: HttpClient;
  let backend: HttpTestingController;
  let navigate: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(withInterceptors([errorInterceptor])),
        provideHttpClientTesting(),
        provideRouter([]),
      ],
    });
    http = TestBed.inject(HttpClient);
    backend = TestBed.inject(HttpTestingController);
    navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
  });

  async function fail(url: string, status: number, body: object): Promise<AppError> {
    const pending = firstValueFrom(http.get(url)).catch((error: unknown) => error);
    backend.expectOne(url).flush(body, { status, statusText: 'Error' });
    return (await pending) as AppError;
  }

  it('turns Problem Details into an AppError', async () => {
    const error = await fail('/api/v1/findings', 400, {
      type: 'validation-failed',
      title: 'Some fields are invalid',
      status: 400,
      detail: 'Fix them.',
      errors: [{ field: 'title', message: 'Title is required' }],
    });
    expect(error).toBeInstanceOf(AppError);
    expect(error).toMatchObject({ status: 400, type: 'validation-failed', detail: 'Fix them.' });
    expect(error.errors).toEqual([{ field: 'title', message: 'Title is required' }]);
  });

  it('reports an unreachable server as a network error', async () => {
    const pending = firstValueFrom(http.get('/api/v1/findings')).catch((error: unknown) => error);
    backend.expectOne('/api/v1/findings').error(new ProgressEvent('error'), { status: 0 });
    expect(await pending).toMatchObject({
      status: 0,
      type: 'network',
      title: "Can't reach IdentityHub",
    });
  });

  it('ends the session and goes to the login page on a 401 from a normal call', async () => {
    TestBed.inject(AuthStore).sessionEnded = vi.fn();
    await fail('/api/v1/jira/connection', 401, {
      type: 'unauthenticated',
      title: 'Not signed in',
      status: 401,
    });
    expect(TestBed.inject(AuthStore).sessionEnded).toHaveBeenCalled();
    expect(navigate).toHaveBeenCalledWith(['/login'], {
      queryParams: { returnUrl: '/', reason: 'session-ended' },
    });
  });

  it('does not treat a failed login as an ended session', async () => {
    await fail('/api/v1/auth/login', 401, {
      type: 'invalid-credentials',
      title: 'Wrong email or password',
      status: 401,
    });
    expect(navigate).not.toHaveBeenCalled();
  });

  it('raises the "Reconnect Jira" banner when Jira rejects the stored token (424)', async () => {
    await fail('/api/v1/jira/projects', 424, {
      type: 'jira-auth-failed',
      title: 'Jira rejected your saved API token',
      status: 424,
    });
    expect(TestBed.inject(JiraConnectionStore).needsReconnect()).toBe(true);
    expect(navigate).not.toHaveBeenCalled();
  });
});
