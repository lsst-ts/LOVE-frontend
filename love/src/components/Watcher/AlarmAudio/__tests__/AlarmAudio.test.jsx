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

import React from 'react';
import { render, cleanup, act } from '@testing-library/react';
import { Howler, mockHowls } from 'howler';
import { severityEnum, ALARM_SOUND_THROTLING_TIME_MS } from 'Config';
import requestTabLeadership from '../tabLeader';
import AlarmAudio from '../AlarmAudio';

jest.mock('howler', () => {
  const howls = [];
  class Howl {
    constructor(options) {
      this.options = options;
      this.play = jest.fn();
      this.stop = jest.fn();
      howls.push(this);
    }
  }
  return { Howl, Howler: { ctx: { state: 'running' } }, mockHowls: howls };
});

jest.mock('../tabLeader', () => jest.fn());

/** Returns the mocked Howl of the given sound ('warning', 'serious' or 'critical') of the last rendered component */
const sound = (name) => {
  const howls = mockHowls.slice(-3);
  return howls.find((howl) => howl.options.src[0].includes(name));
};

/** Simulates the sound reaching its end, which is what Howler does after playing it */
const finishSound = (name) => {
  act(() => {
    sound(name).options.onend?.();
  });
};

const playCount = (name) => sound(name).play.mock.calls.length;

const playCounts = () => ({
  warning: playCount('warning'),
  serious: playCount('serious'),
  critical: playCount('critical'),
});

const clearPlays = () => mockHowls.forEach((howl) => howl.play.mockClear());

const alarm = (name, severity, { acknowledged = false, muted = false, maxSeverity } = {}) => ({
  name: { value: name },
  severity: { value: severity },
  maxSeverity: { value: maxSeverity ?? Math.max(severity, severityEnum.ok) },
  acknowledged: { value: acknowledged },
  mutedSeverity: { value: muted ? severityEnum.critical : severityEnum.ok },
});

const { warning, serious, critical, ok } = severityEnum;

describe('AlarmAudio', () => {
  let leadership;
  let renderResult;

  /**
   * Renders the component as it happens in LOVE:
   * mounted with no alarms and no config, which then arrive from the store
   */
  let config;
  const setup = ({ isLeader = true } = {}) => {
    renderResult = render(<AlarmAudio alarms={[]} alarmsConfig={null} />);
    if (isLeader) leadership.become(true);
    renderResult.rerender(<AlarmAudio alarms={[]} alarmsConfig={config} />);
    clearPlays();
  };

  const update = (alarms) => {
    renderResult.rerender(<AlarmAudio alarms={alarms} alarmsConfig={config} />);
  };

  /** Moves past the throttling window so the next update is checked immediately */
  const waitThrottle = () => {
    act(() => {
      jest.advanceTimersByTime(ALARM_SOUND_THROTLING_TIME_MS);
    });
  };

  beforeEach(() => {
    jest.useFakeTimers('modern');
    Howler.ctx.state = 'running';
    leadership = { onChange: null, release: jest.fn() };
    leadership.become = (value) => act(() => leadership.onChange(value));
    requestTabLeadership.mockImplementation((name, onChange) => {
      leadership.onChange = onChange;
      return leadership.release;
    });
    config = { minSeveritySound: 'warning' };
  });

  afterEach(() => {
    cleanup();
    jest.useRealTimers();
    delete navigator.userActivation;
  });

  describe('alarm sounds', () => {
    beforeEach(() => setup());

    it('creates only three sounds: warning, serious and critical', () => {
      const files = mockHowls.slice(-3).map((howl) => howl.options.src[0]);
      expect(files).toEqual([
        expect.stringContaining('warning'),
        expect.stringContaining('serious'),
        expect.stringContaining('critical'),
      ]);
    });

    it('plays the sound matching the severity of a new alarm', () => {
      update([alarm('A', warning)]);
      expect(playCounts()).toEqual({ warning: 1, serious: 0, critical: 0 });

      waitThrottle();
      update([alarm('A', warning), alarm('B', serious)]);
      expect(playCounts()).toEqual({ warning: 1, serious: 1, critical: 0 });

      waitThrottle();
      update([alarm('A', warning), alarm('B', serious), alarm('C', critical)]);
      expect(playCounts()).toEqual({ warning: 1, serious: 1, critical: 1 });
    });

    it('only plays the sound of the highest severity', () => {
      update([alarm('A', warning), alarm('B', critical), alarm('C', serious)]);
      expect(playCounts()).toEqual({ warning: 0, serious: 0, critical: 1 });
    });

    it('does not replay warning or serious sounds when nothing changed', () => {
      update([alarm('A', serious)]);
      waitThrottle();
      // Another unrelated update of the alarms list with the same active alarm
      update([alarm('A', serious), alarm('X', ok)]);
      expect(playCounts()).toEqual({ warning: 0, serious: 1, critical: 0 });
    });

    it('plays the sound again for a new alarm of the same severity', () => {
      update([alarm('A', warning)]);
      waitThrottle();
      update([alarm('A', warning), alarm('B', warning)]);
      expect(playCount('warning')).toBe(2);
    });

    it('plays the sound when the severity increases', () => {
      update([alarm('A', warning)]);
      waitThrottle();
      update([alarm('A', serious)]);
      expect(playCounts()).toEqual({ warning: 1, serious: 1, critical: 0 });
    });

    it('plays the sound of the new severity when it decreases', () => {
      update([alarm('A', critical)]);
      waitThrottle();
      update([alarm('A', serious, { maxSeverity: critical })]);
      expect(playCount('serious')).toBe(1);
      expect(sound('critical').stop).toHaveBeenCalled();
    });

    it('ignores acknowledged, muted and inactive alarms', () => {
      update([
        alarm('A', critical, { acknowledged: true }),
        alarm('B', critical, { muted: true }),
        alarm('C', ok, { maxSeverity: critical }),
      ]);
      expect(playCounts()).toEqual({ warning: 0, serious: 0, critical: 0 });
    });

    it('stops sounds when the alarms get acknowledged', () => {
      update([alarm('A', critical)]);
      waitThrottle();
      sound('critical').stop.mockClear();
      update([alarm('A', critical, { acknowledged: true })]);
      expect(sound('critical').stop).toHaveBeenCalled();
      expect(playCount('critical')).toBe(1);
    });

    it('plays the sound again when an alarm gets unacknowledged', () => {
      update([alarm('A', serious, { acknowledged: true })]);
      waitThrottle();
      update([alarm('A', serious)]);
      expect(playCount('serious')).toBe(1);
    });

    it('throttles notifications, keeping the latest alarms', () => {
      update([alarm('A', warning)]);
      update([alarm('A', warning), alarm('B', serious)]);
      update([alarm('A', warning), alarm('B', serious), alarm('C', critical)]);
      expect(playCounts()).toEqual({ warning: 1, serious: 0, critical: 0 });

      waitThrottle();
      expect(playCounts()).toEqual({ warning: 1, serious: 0, critical: 1 });
    });
  });

  describe('critical alarm cycle', () => {
    beforeEach(() => setup());

    it('repeats the critical sound while the alarm stays critical', () => {
      update([alarm('A', critical)]);
      expect(playCount('critical')).toBe(1);

      finishSound('critical');
      act(() => jest.advanceTimersByTime(ALARM_SOUND_THROTLING_TIME_MS - 1));
      expect(playCount('critical')).toBe(1);
      act(() => jest.advanceTimersByTime(1));
      expect(playCount('critical')).toBe(2);

      finishSound('critical');
      act(() => jest.advanceTimersByTime(ALARM_SOUND_THROTLING_TIME_MS));
      expect(playCount('critical')).toBe(3);
    });

    it('stops the cycle when the critical alarm is acknowledged', () => {
      update([alarm('A', critical)]);
      finishSound('critical');
      waitThrottle(); // cycle plays again (2)
      finishSound('critical');

      update([alarm('A', critical, { acknowledged: true })]);
      act(() => jest.advanceTimersByTime(10 * ALARM_SOUND_THROTLING_TIME_MS));
      expect(playCount('critical')).toBe(2);
    });

    it('stops the cycle when the alarm is no longer critical', () => {
      update([alarm('A', critical)]);
      finishSound('critical');
      waitThrottle();
      finishSound('critical');

      update([alarm('A', serious, { maxSeverity: critical })]);
      act(() => jest.advanceTimersByTime(10 * ALARM_SOUND_THROTLING_TIME_MS));
      expect(playCount('critical')).toBe(2);
    });

    it('plays the same critical sound for still active critical alarms', () => {
      update([alarm('A', critical)]);
      waitThrottle();
      // Unrelated update while the critical alarm remains active
      update([alarm('A', critical), alarm('B', warning)]);
      expect(playCounts()).toEqual({ warning: 0, serious: 0, critical: 2 });
    });
  });

  describe('minSeveritySound configuration', () => {
    it.each([
      ['serious', { warning: 0, serious: 1, critical: 0 }],
      ['critical', { warning: 0, serious: 0, critical: 0 }],
      ['mute', { warning: 0, serious: 0, critical: 0 }],
    ])('with "%s" only plays sounds for alarms with that severity or higher', (minSeveritySound, expected) => {
      config = { minSeveritySound };
      setup();
      update([alarm('A', warning)]);
      waitThrottle();
      update([alarm('A', warning), alarm('B', serious)]);
      expect(playCounts()).toEqual(expected);
    });

    it('applies the config when it is already loaded on mount', () => {
      renderResult = render(<AlarmAudio alarms={[]} alarmsConfig={config} />);
      leadership.become(true);
      update([alarm('A', warning)]);
      expect(playCount('warning')).toBe(1);
    });

    it('plays nothing when there is no minSeveritySound', () => {
      config = {};
      setup();
      update([alarm('A', critical)]);
      expect(playCount('critical')).toBe(0);
    });
  });

  describe('tab leadership', () => {
    it('does not play sounds unless the tab is the leader', () => {
      setup({ isLeader: false });
      update([alarm('A', critical)]);
      finishSound('critical');
      waitThrottle();
      expect(playCounts()).toEqual({ warning: 0, serious: 0, critical: 0 });
    });

    it('resumes the critical cycle when becoming the leader', () => {
      setup({ isLeader: false });
      update([alarm('A', critical)]);
      leadership.become(true);
      expect(playCount('critical')).toBe(1);
      finishSound('critical');
      waitThrottle();
      expect(playCount('critical')).toBe(2);
    });

    it('does not replay warning or serious sounds already played by the previous leader', () => {
      setup({ isLeader: false });
      update([alarm('A', warning), alarm('B', serious)]);
      leadership.become(true);
      expect(playCounts()).toEqual({ warning: 0, serious: 0, critical: 0 });
    });

    it('stops sounds and the critical cycle when losing leadership', () => {
      setup();
      update([alarm('A', critical)]);
      finishSound('critical');
      leadership.become(false);
      expect(sound('critical').stop).toHaveBeenCalled();
      act(() => jest.advanceTimersByTime(10 * ALARM_SOUND_THROTLING_TIME_MS));
      expect(playCount('critical')).toBe(1);
    });

    it('gives up leadership and stops sounds when unmounted', () => {
      setup();
      update([alarm('A', critical)]);
      finishSound('critical');
      renderResult.unmount();
      expect(leadership.release).toHaveBeenCalled();
      act(() => jest.advanceTimersByTime(10 * ALARM_SOUND_THROTLING_TIME_MS));
      expect(playCount('critical')).toBe(1);
    });

    it('waits for a user interaction before requesting leadership if audio is blocked', () => {
      navigator.userActivation = { hasBeenActive: false };
      Howler.ctx.state = 'suspended';
      render(<AlarmAudio alarms={[]} alarmsConfig={null} />);
      expect(requestTabLeadership).not.toHaveBeenCalled();

      act(() => {
        window.dispatchEvent(new Event('pointerdown'));
      });
      expect(requestTabLeadership).toHaveBeenCalledTimes(1);

      // Further interactions do not request it again
      act(() => {
        window.dispatchEvent(new Event('keydown'));
      });
      expect(requestTabLeadership).toHaveBeenCalledTimes(1);
    });

    it('requests leadership right away if the user already interacted with the tab', () => {
      navigator.userActivation = { hasBeenActive: true };
      Howler.ctx.state = 'suspended';
      render(<AlarmAudio alarms={[]} alarmsConfig={null} />);
      expect(requestTabLeadership).toHaveBeenCalledTimes(1);
    });
  });
});
