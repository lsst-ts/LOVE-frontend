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

/**
 * Cross-tab leader election.
 *
 * Exactly one browser tab (of the same origin and browser profile) is elected as leader for a given name.
 * The leader keeps the role while it is open, regardless of whether it is focused, visible or idle.
 * When the leader tab is closed (or crashes), another tab waiting for the role takes over.
 *
 * It uses the Web Locks API when available (secure contexts: https or localhost),
 * where the browser guarantees a single holder and releases the lock when a tab dies.
 * Otherwise it falls back to a localStorage lease renewed with a heartbeat.
 */

const FALLBACK_HEARTBEAT_MS = 2000;
// Hidden tabs can have their timers throttled to once per minute (Chrome intensive throttling),
// so the lease must outlive that, otherwise a hidden leader would lose the role.
const FALLBACK_LEASE_MS = 75000;

const requestWithWebLocks = (name, onChange) => {
  const controller = new AbortController();
  let releaseLock = null;

  navigator.locks
    .request(name, { signal: controller.signal }, () => {
      onChange(true);
      // Hold the lock until released
      return new Promise((resolve) => {
        releaseLock = resolve;
      });
    })
    .catch((error) => {
      if (error.name !== 'AbortError') {
        console.error(`Error requesting tab leadership "${name}":`, error);
      }
    });

  return () => {
    controller.abort();
    if (releaseLock) {
      releaseLock();
      releaseLock = null;
      onChange(false);
    }
  };
};

const requestWithLocalStorage = (name, onChange) => {
  const key = `love-tab-leader-${name}`;
  const tabId = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  let isLeader = false;

  const readLease = () => {
    try {
      return JSON.parse(window.localStorage.getItem(key));
    } catch {
      return null;
    }
  };

  const setLeader = (value) => {
    if (value !== isLeader) {
      isLeader = value;
      onChange(value);
    }
  };

  const tick = () => {
    const lease = readLease();
    const expired = !lease || Date.now() - lease.timestamp > FALLBACK_LEASE_MS;
    if (expired || lease.id === tabId) {
      window.localStorage.setItem(key, JSON.stringify({ id: tabId, timestamp: Date.now() }));
    }
    setLeader(readLease()?.id === tabId);
  };

  const onStorage = (event) => {
    if (event.key !== key) return;
    if (event.newValue === null) {
      // The leader released the role, try to take it
      tick();
    } else {
      setLeader(readLease()?.id === tabId);
    }
  };

  const release = () => {
    if (readLease()?.id === tabId) {
      window.localStorage.removeItem(key);
    }
  };

  window.addEventListener('storage', onStorage);
  window.addEventListener('pagehide', release);
  const interval = setInterval(tick, FALLBACK_HEARTBEAT_MS);
  tick();

  return () => {
    clearInterval(interval);
    window.removeEventListener('storage', onStorage);
    window.removeEventListener('pagehide', release);
    release();
    setLeader(false);
  };
};

/**
 * Request to become the leader tab for the given name.
 *
 * @param {string} name Name of the role being elected
 * @param {function} onChange Called with true when this tab becomes leader and false when it stops being leader
 * @returns {function} Function to give up the role (or stop waiting for it)
 */
const requestTabLeadership = (name, onChange) => {
  if (typeof navigator !== 'undefined' && navigator.locks?.request) {
    return requestWithWebLocks(name, onChange);
  }
  if (typeof window !== 'undefined' && window.localStorage) {
    return requestWithLocalStorage(name, onChange);
  }
  // No way to coordinate between tabs, act as leader
  onChange(true);
  return () => onChange(false);
};

export default requestTabLeadership;
