/** 
This file is part of LOVE-frontend.

Copyright (c) 2023 Inria Chile.

Developed by Inria Chile and the Telescope and Site Software team.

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

import React, { Component } from 'react';
import PropTypes from 'prop-types';
import { Howl, Howler } from 'howler';
import isEqual from 'lodash/isEqual';
import { throttle } from 'lodash';

import { severityEnum, ALARM_SOUND_THROTLING_TIME_MS } from 'Config';

import { isAcknowledged, isMuted, isActive } from '../AlarmUtils';
import requestTabLeadership from './tabLeader';
import warningFile from '../../../sounds/warning.mp3';
import seriousFile from '../../../sounds/serious.mp3';
import criticalFile from '../../../sounds/critical.mp3';

const MUTED_SEVERITY = severityEnum.critical + 1;

/**
 * Get the minimum severity that plays sounds from the alarms configuration.
 * If minSeveritySound is missing, "mute" or "muted", no sound is played.
 */
const getMinSeveritySound = (alarmsConfig) => {
  const minSeveritySound = alarmsConfig?.minSeveritySound?.trim().toLowerCase();
  if (!minSeveritySound || minSeveritySound === 'mute' || minSeveritySound === 'muted') {
    return MUTED_SEVERITY;
  }
  return severityEnum[minSeveritySound];
};

const TAB_LEADERSHIP_NAME = 'love-alarm-audio';
const USER_ACTIVATION_EVENTS = ['pointerdown', 'keydown', 'touchend'];

/**
 * Component that plays sounds when alarms are triggered.
 *
 * It is rendered in every open tab, but only one tab (the leader) actually plays the sounds,
 * otherwise every alarm would be heard once per open tab.
 * The leader keeps playing sounds even when it is not focused or visible.
 * When the leader tab is closed another tab takes over.
 * A tab only competes for leadership once it is allowed to play audio
 * (browsers' autoplay policies require a user interaction first),
 * so a tab that would be silent never becomes the leader.
 */
export default class AlarmAudio extends Component {
  static propTypes = {
    /** List of all the alarms that are displayed */
    alarms: PropTypes.array,
    /**
     * Contents of the alarms entry of LOVE configuration file.
     * It is expected to have a "minSeveritySound" with a values of either "warning", "serious" or "critical"
     */
    alarmsConfig: PropTypes.object,
    /** Function to subscribe to streams to receive the alarms */
    subscribeToStreams: PropTypes.func,
    /** Function to unsubscribe to streams to stop receiving the alarms */
    unsubscribeToStreams: PropTypes.func,
  };

  static defaultProps = {
    alarms: [],
    alarmsConfig: null,
    subscribeToStreams: () => {},
    unsubscribeToStreams: () => {},
  };

  constructor(props) {
    super(props);
    this.state = {
      // Read the config on mount too, it may already be loaded
      minSeveritySound: getMinSeveritySound(props.alarmsConfig),
    };

    this.isLeader = false;
    this.releaseLeadership = null;

    this.warningSound = this.createSound(warningFile, 'warning');
    this.seriousSound = this.createSound(seriousFile, 'serious');
    // While a critical alarm is active, the critical sound is repeated in a cycle
    this.criticalSound = this.createSound(criticalFile, 'critical', () => this.createCriticalTimeout());
  }

  createSound = (file, severityName, onend) => {
    return new Howl({
      src: [file],
      onplayerror: () => {
        console.error(`Error playing sound for ${severityName} alarm: `, file);
      },
      onloaderror: () => {
        console.error(`Error loading sound for ${severityName} alarm: `, file);
      },
      ...(onend ? { onend } : {}),
    });
  };

  componentDidMount = () => {
    this.props.subscribeToStreams();
    if (this.canPlayAudio()) {
      this.requestLeadership();
    } else {
      USER_ACTIVATION_EVENTS.forEach((event) => window.addEventListener(event, this.onUserActivation, true));
    }
  };

  componentWillUnmount = () => {
    this.props.unsubscribeToStreams();
    this.removeUserActivationListeners();
    if (this.releaseLeadership) {
      this.releaseLeadership();
      this.releaseLeadership = null;
    }
    this.throtCheckAndNotifyAlarms.cancel();
    this.stopAllSounds();
  };

  /**
   * Whether the browser allows this tab to play audio,
   * i.e. the user has interacted with it or autoplay is allowed.
   */
  canPlayAudio = () => {
    if (!navigator.userActivation) return true;
    return navigator.userActivation.hasBeenActive || Howler.ctx?.state === 'running';
  };

  onUserActivation = () => {
    this.removeUserActivationListeners();
    this.requestLeadership();
  };

  removeUserActivationListeners = () => {
    USER_ACTIVATION_EVENTS.forEach((event) => window.removeEventListener(event, this.onUserActivation, true));
  };

  requestLeadership = () => {
    if (this.releaseLeadership) return;
    this.releaseLeadership = requestTabLeadership(TAB_LEADERSHIP_NAME, this.onLeadershipChange);
  };

  onLeadershipChange = (isLeader) => {
    this.isLeader = isLeader;
    if (isLeader) {
      // Take over: keep notifying alarms that are still active (e.g. the critical cycle).
      // Comparing the alarms against themselves avoids replaying sounds already heard in the previous leader.
      if (this.props.alarms?.length > 0) {
        this.checkAndNotifyAlarms(this.props.alarms, this.props.alarms);
      }
    } else {
      this.stopAllSounds();
    }
  };

  componentDidUpdate = (prevProps, prevState) => {
    if (this.props.alarmsConfig && !isEqual(this.props.alarmsConfig, prevProps.alarmsConfig)) {
      this.setState({ minSeveritySound: getMinSeveritySound(this.props.alarmsConfig) });
    }

    if (this.props.alarms) {
      if (prevProps.alarms?.length === 0 && this.props.alarms?.length > 0) {
        this.throtCheckAndNotifyAlarms(this.props.alarms, prevProps.alarms);
      } else if (
        !isEqual(this.props.alarms, prevProps.alarms) ||
        this.state.minSeveritySound !== prevState.minSeveritySound
      ) {
        this.throtCheckAndNotifyAlarms(this.props.alarms, prevProps.alarms);
      }
    }
  };

  /**
   * Function to check if the alarms have changed and notify the user
   *
   * Find the highest severity among the active, unacknowledged and unmuted alarms.
   * If it is below the configured minimum severity, stop all sounds.
   * Otherwise:
   * - Critical: play the critical sound, which keeps repeating while the alarm stays critical.
   * - Warning or serious: play the corresponding sound only if an alarm with that severity
   *   is new, changed its severity or got unacknowledged.
   *
   * @param {*} newAlarms
   * @param {*} oldAlarms
   */
  checkAndNotifyAlarms = (newAlarms, oldAlarms) => {
    let highestSeverity = severityEnum.ok;
    let highestChanged = false;

    newAlarms.forEach((newAlarm) => {
      if (!isActive(newAlarm) || isAcknowledged(newAlarm) || isMuted(newAlarm)) return;

      const severity = newAlarm.severity.value;
      if (severity < highestSeverity) return;

      const oldAlarm = oldAlarms.find((alarm) => alarm.name.value === newAlarm.name.value);
      const changed = !oldAlarm || oldAlarm.severity.value !== severity || isAcknowledged(oldAlarm);

      if (severity > highestSeverity) {
        highestSeverity = severity;
        highestChanged = changed;
      } else {
        highestChanged = highestChanged || changed;
      }
    });

    if (highestSeverity < this.state.minSeveritySound) {
      this.stopAllSounds();
      this.throtCheckAndNotifyAlarms.cancel();
      return;
    }

    this.stopAllSounds();
    // Critical alarms are always notified (and keep repeating),
    // warning and serious only when something changed
    if (highestSeverity === severityEnum.critical || highestChanged) {
      this.playSound(highestSeverity);
    }
  };

  /**
   * Throtle checkAndNotifyAlarms
   */
  throtCheckAndNotifyAlarms = throttle(this.checkAndNotifyAlarms, ALARM_SOUND_THROTLING_TIME_MS);

  playSound = (severity) => {
    // Only the leader tab plays sounds
    if (!this.isLeader) return;
    if (severity === severityEnum.warning) {
      this.warningSound.play();
    } else if (severity === severityEnum.serious) {
      this.seriousSound.play();
    } else if (severity === severityEnum.critical) {
      this.criticalSound.play();
    }
  };

  clearCriticalTimeout = () => {
    if (this.criticalTimeoutRef) {
      clearTimeout(this.criticalTimeoutRef);
      this.criticalTimeoutRef = null;
    }
  };

  createCriticalTimeout = () => {
    this.clearCriticalTimeout();
    this.criticalTimeoutRef = setTimeout(() => {
      this.criticalTimeoutRef = null;
      if (!this.isLeader) return;
      this.criticalSound.play();
    }, ALARM_SOUND_THROTLING_TIME_MS);
  };

  stopAllSounds = () => {
    this.clearCriticalTimeout();
    this.warningSound.stop();
    this.seriousSound.stop();
    this.criticalSound.stop();
  };

  render() {
    return <></>;
  }
}
