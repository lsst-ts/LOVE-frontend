/** 
This file is part of LOVE-frontend.

Developed for the Vera C. Rubin Observatory Telescope and Site Systems.

This program is free software: you can redistribute it and/or modify it under 
the terms of the GNU General Public License as published by the Free Software 
Foundation, either version 3 of the License, or at your option) any later version.

This program is distributed in the hope that it will be useful,but WITHOUT ANY
 WARRANTY; without even the implied warranty of MERCHANTABILITY or FITNESS FOR 
 A PARTICULAR PURPOSE. See the GNU General Public License for more details.

You should have received a copy of the GNU General Public License along with 
this program. If not, see <http://www.gnu.org/licenses/>.
*/

import requestTabLeadership from '../tabLeader';

/**
 * Minimal Web Locks API mock: exclusive locks granted in request order,
 * released when the callback promise settles, waiting requests can be aborted.
 */
const createLocksMock = () => {
  const queues = {};
  const grant = (name) => {
    const queue = queues[name];
    if (!queue || queue.length === 0 || queue[0].held) return;
    const entry = queue[0];
    entry.held = true;
    Promise.resolve(entry.callback()).then(
      (value) => {
        queue.shift();
        entry.resolve(value);
        grant(name);
      },
      (error) => {
        queue.shift();
        entry.reject(error);
        grant(name);
      },
    );
  };
  return {
    request: (name, options, callback) =>
      new Promise((resolve, reject) => {
        queues[name] = queues[name] || [];
        const entry = { callback, resolve, reject, held: false };
        options.signal?.addEventListener('abort', () => {
          if (entry.held) return;
          queues[name] = queues[name].filter((e) => e !== entry);
          const error = new Error('Aborted');
          error.name = 'AbortError';
          reject(error);
        });
        queues[name].push(entry);
        grant(name);
      }),
  };
};

const flushPromises = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('tabLeader with the Web Locks API', () => {
  beforeEach(() => {
    navigator.locks = createLocksMock();
  });

  afterEach(() => {
    delete navigator.locks;
  });

  it('elects only the first tab and hands over leadership when it is released', async () => {
    const tabA = jest.fn();
    const tabB = jest.fn();
    const releaseA = requestTabLeadership('test', tabA);
    const releaseB = requestTabLeadership('test', tabB);
    await flushPromises();

    expect(tabA).toHaveBeenLastCalledWith(true);
    expect(tabB).not.toHaveBeenCalled();

    releaseA();
    await flushPromises();

    expect(tabA).toHaveBeenLastCalledWith(false);
    expect(tabB).toHaveBeenLastCalledWith(true);
    releaseB();
  });

  it('lets a waiting tab give up without ever becoming leader', async () => {
    const tabA = jest.fn();
    const tabB = jest.fn();
    const releaseA = requestTabLeadership('test', tabA);
    const releaseB = requestTabLeadership('test', tabB);
    await flushPromises();

    releaseB();
    releaseA();
    await flushPromises();

    expect(tabB).not.toHaveBeenCalled();
  });

  it('does not mix up different names', async () => {
    const tabA = jest.fn();
    const tabB = jest.fn();
    const releaseA = requestTabLeadership('one', tabA);
    const releaseB = requestTabLeadership('two', tabB);
    await flushPromises();

    expect(tabA).toHaveBeenLastCalledWith(true);
    expect(tabB).toHaveBeenLastCalledWith(true);
    releaseA();
    releaseB();
  });
});

describe('tabLeader with the localStorage fallback', () => {
  const KEY = 'love-tab-leader-test';

  beforeEach(() => {
    jest.useFakeTimers('modern');
    localStorage.clear();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  // In a real browser the storage event is only dispatched to the other tabs,
  // here all "tabs" share the window so it is dispatched manually.
  const dispatchStorage = () => {
    window.dispatchEvent(new StorageEvent('storage', { key: KEY, newValue: localStorage.getItem(KEY) }));
  };

  it('elects only the first tab and hands over leadership when it is released', () => {
    const tabA = jest.fn();
    const tabB = jest.fn();
    const releaseA = requestTabLeadership('test', tabA);
    const releaseB = requestTabLeadership('test', tabB);

    expect(tabA).toHaveBeenLastCalledWith(true);
    expect(tabB).not.toHaveBeenCalled();

    // The leader keeps the role while it keeps renewing the lease
    jest.advanceTimersByTime(5 * 60 * 1000);
    expect(tabA).toHaveBeenCalledTimes(1);
    expect(tabB).not.toHaveBeenCalled();

    releaseA();
    dispatchStorage();

    expect(tabA).toHaveBeenLastCalledWith(false);
    expect(tabB).toHaveBeenLastCalledWith(true);
    releaseB();
  });

  it('takes over when the leader stops renewing the lease (crashed tab)', () => {
    localStorage.setItem(KEY, JSON.stringify({ id: 'crashed-tab', timestamp: Date.now() }));
    const tab = jest.fn();
    const release = requestTabLeadership('test', tab);

    expect(tab).not.toHaveBeenCalled();
    jest.advanceTimersByTime(60 * 1000);
    expect(tab).not.toHaveBeenCalled();
    jest.advanceTimersByTime(20 * 1000);
    expect(tab).toHaveBeenLastCalledWith(true);
    release();
  });

  it('steps down when another tab overwrites the lease', () => {
    const tab = jest.fn();
    const release = requestTabLeadership('test', tab);
    expect(tab).toHaveBeenLastCalledWith(true);

    localStorage.setItem(KEY, JSON.stringify({ id: 'other-tab', timestamp: Date.now() }));
    dispatchStorage();

    expect(tab).toHaveBeenLastCalledWith(false);
    release();
    // It does not remove a lease it does not own
    expect(JSON.parse(localStorage.getItem(KEY)).id).toBe('other-tab');
  });

  it('releases the lease when the page is closed', () => {
    const tab = jest.fn();
    const release = requestTabLeadership('test', tab);
    expect(localStorage.getItem(KEY)).not.toBeNull();

    window.dispatchEvent(new Event('pagehide'));

    expect(localStorage.getItem(KEY)).toBeNull();
    release();
  });
});
