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
import { POWER_MONITOR_STATUS_MAPPING } from 'Config';
import styles from './PowerMonitor.module.css';

/**
 * Returns the card border class for a given device status.
 * Unknown statuses get no highlight, so they are not mistaken for alerts.
 * @param {string} status - The device status, as defined in POWER_MONITOR_STATUS_MAPPING.
 * @returns {string} The CSS class to apply to the card.
 */
export function getStatusClass(status) {
  const mappedStatus = POWER_MONITOR_STATUS_MAPPING[status];
  if (mappedStatus === 'ok') return styles.ok;
  if (mappedStatus === 'unknown') return '';
  return styles.alert;
}
