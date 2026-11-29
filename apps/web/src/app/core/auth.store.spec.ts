import { TestBed } from '@angular/core/testing';
import { ApiClient } from './api-client';
import { AuthStore } from './auth.store';

describe('AuthStore', () => {
  let api: {
    me: ReturnType<typeof vi.fn>;
    login: ReturnType<typeof vi.fn>;
    logout: ReturnType<typeof vi.fn>;
  };
  let store: AuthStore;

  beforeEach(() => {
    api = { me: vi.fn(), login: vi.fn(), logout: vi.fn() };
    TestBed.configureTestingModule({ providers: [{ provide: ApiClient, useValue: api }] });
    store = TestBed.inject(AuthStore);
  });

  it('starts unknown, then is authenticated when /me answers', async () => {
    expect(store.status()).toBe('unknown');
    api.me.mockResolvedValue({ id: 'u1', email: 'alice@identityhub.test' });
    await store.load();
    expect(store.status()).toBe('authenticated');
    expect(store.user()?.email).toBe('alice@identityhub.test');
  });

  it('is anonymous when /me fails', async () => {
    api.me.mockRejectedValue(new Error('401'));
    await store.load();
    expect(store.status()).toBe('anonymous');
    expect(store.user()).toBeNull();
  });

  it('rethrows a failed login for the form, and stays anonymous', async () => {
    api.login.mockRejectedValue(new Error('Wrong email or password'));
    await expect(store.login({ email: 'a@b.co', password: 'x' })).rejects.toThrow(
      'Wrong email or password',
    );
    expect(store.status()).toBe('unknown');
  });

  it('signs out locally even when the logout call fails, and says the server did not confirm (S1e)', async () => {
    api.login.mockResolvedValue({ id: 'u1', email: 'a@b.co' });
    await store.login({ email: 'a@b.co', password: 'x' });
    api.logout.mockRejectedValue(new Error('offline'));
    await expect(store.logout()).resolves.toBe(false);
    expect(store.status()).toBe('anonymous');
    expect(store.user()).toBeNull();
  });

  it('reports a confirmed logout', async () => {
    api.logout.mockResolvedValue(undefined);
    await expect(store.logout()).resolves.toBe(true);
  });
});
