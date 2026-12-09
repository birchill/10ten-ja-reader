/**
 * @vitest-environment jsdom
 */
import type { NotifyResult } from '@birchill/bugsnag-zero';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Runtime } from 'webextension-polyfill';

import type { ContentConfigParams } from '../common/content-config-params';

import TabManager from './tab-manager';

type MessageListener = (
  request: unknown,
  sender: Runtime.MessageSender
) => unknown;

const { isSafariMock } = vi.hoisted(() => ({
  isSafariMock: vi.fn<() => boolean>(() => false),
}));

const { browserMock, messageListeners } = vi.hoisted(() => {
  const messageListeners: Array<MessageListener> = [];
  const browserMock = {
    runtime: {
      getURL: () => 'moz-extension://test/',
      onMessage: {
        addListener: vi.fn<(listener: MessageListener) => void>((listener) => {
          messageListeners.push(listener);
        }),
      },
    },
    storage: {
      local: {
        get: vi.fn<() => Promise<object>>(() => Promise.resolve({})),
        remove: vi.fn<(key: string) => Promise<void>>().mockResolvedValue(),
        set: vi
          .fn<(items: Record<string, unknown>) => Promise<void>>()
          .mockResolvedValue(),
      },
    },
    tabs: {
      onActivated: {
        addListener:
          vi.fn<(listener: (details: { tabId: number }) => unknown) => void>(),
      },
      query: vi.fn<(queryInfo: object) => Promise<Array<never>>>(() =>
        Promise.resolve([])
      ),
      sendMessage: vi.fn<() => Promise<string>>(() => Promise.resolve('ok')),
    },
    windows: {
      getAll: vi.fn<() => Promise<Array<never>>>(() => Promise.resolve([])),
    },
  };

  return { browserMock, messageListeners };
});

vi.mock('@birchill/bugsnag-zero', () => ({
  default: {
    leaveBreadcrumb: vi.fn<(...args: Array<unknown>) => void>(),
    notify: vi
      .fn<(...args: Array<unknown>) => Promise<NotifyResult>>()
      .mockResolvedValue({ status: 'skipped', reason: 'test' }),
  },
}));
vi.mock('webextension-polyfill', () => ({ default: browserMock }));
vi.mock('../utils/ua-utils', () => ({ isSafari: isSafariMock }));

describe('TabManager', () => {
  afterEach(() => {
    vi.clearAllTimers();
    vi.useRealTimers();
    isSafariMock.mockReturnValue(false);
    browserMock.tabs.query.mockClear();
    browserMock.windows.getAll.mockClear();
  });

  it('drops stale child frames when the root frame navigates', async () => {
    vi.useFakeTimers();

    const manager = new TabManager();
    await manager.init({} as ContentConfigParams);

    const onMessage = messageListeners[0];
    expect(onMessage).toBeDefined();

    const sendEnabled = (frameId: number, src: string) =>
      onMessage({ type: 'enabled', src }, {
        frameId,
        tab: { id: 1 },
      } as Runtime.MessageSender);

    await sendEnabled(0, 'https://example.com/old');
    await sendEnabled(2, 'https://example.com/old-frame');
    expect(manager.getInitialFrameSrc({ tabId: 1, frameId: 2 })).toBe(
      'https://example.com/old-frame'
    );

    await sendEnabled(0, 'https://example.com/new');

    expect(manager.getInitialFrameSrc({ tabId: 1, frameId: 0 })).toBe(
      'https://example.com/new'
    );
    expect(
      manager.getInitialFrameSrc({ tabId: 1, frameId: 2 })
    ).toBeUndefined();
  });

  it('notifies tabless documents when the enabled key cannot emit a change', async () => {
    const { remove, set } = browserMock.storage.local;
    set.mockRejectedValueOnce(new Error('Failed to store enabled'));

    const manager = new TabManager();
    const config = {} as ContentConfigParams;
    await manager.init(config);

    await manager.toggle(config);
    expect(set).toHaveBeenCalledWith({ enabled: true });
    expect(set).toHaveBeenCalledWith({
      tablessStateChanged: expect.any(String),
    });

    // The failed write left nothing to remove when disabling the reader.
    set.mockClear();
    await manager.toggle(config);
    expect(remove).toHaveBeenCalledWith('enabled');
    expect(set).toHaveBeenCalledWith({
      tablessStateChanged: expect.any(String),
    });
  });

  it('only queries tabs we can access on Safari', async () => {
    isSafariMock.mockReturnValue(true);

    const manager = new TabManager();
    const config = {} as ContentConfigParams;
    await manager.init(config);

    // Enabling queries the active tabs
    await manager.toggle(config);
    expect(browserMock.tabs.query).toHaveBeenLastCalledWith({
      active: true,
      url: ['http://*/*', 'https://*/*'],
    });

    // Disabling messages every tab
    await manager.toggle(config);
    expect(browserMock.windows.getAll).not.toHaveBeenCalled();
    expect(browserMock.tabs.query).toHaveBeenLastCalledWith({
      url: ['http://*/*', 'https://*/*'],
    });
  });

  it('queries every tab on other browsers', async () => {
    const manager = new TabManager();
    const config = {} as ContentConfigParams;
    await manager.init(config);

    await manager.toggle(config);
    expect(browserMock.tabs.query).toHaveBeenLastCalledWith({ active: true });

    await manager.toggle(config);
    expect(browserMock.windows.getAll).toHaveBeenCalled();
  });

  it('finishes disabling on Safari when querying tabs fails', async () => {
    isSafariMock.mockReturnValue(true);
    const { remove } = browserMock.storage.local;
    remove.mockClear();

    const manager = new TabManager();
    const config = {} as ContentConfigParams;
    await manager.init(config);
    await manager.toggle(config);

    const listener = vi.fn<(enabled: boolean) => void>();
    manager.addListener(listener);
    listener.mockClear();

    browserMock.tabs.query.mockRejectedValueOnce(
      new Error('An unexpected error occurred')
    );
    await manager.toggle(config);

    expect(remove).toHaveBeenCalledWith('enabled');
    expect(listener).toHaveBeenCalledWith(false);
  });
});
