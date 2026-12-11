import type {JobState} from '../types';
import {formatUiErrorMessage} from './apiErrorFormat';
import {formatJobFeedName} from './importMonitorUtils';

export const WEB_NOTIFICATIONS_PREF_KEY = 'eporner_web_notifications_enabled';

export type WebNotificationPermissionState = 'default' | 'granted' | 'denied' | 'unsupported';

export const notifiedTerminalJobIds = new Set<string>();

export function isWebNotificationSupported(): boolean {
  return typeof window !== 'undefined' && typeof window.Notification === 'function';
}

export function getWebNotificationPermission(): WebNotificationPermissionState {
  if (!isWebNotificationSupported()) return 'unsupported';
  return window.Notification.permission;
}

export function readWebNotificationsEnabled(): boolean {
  if (typeof window === 'undefined' || !window.localStorage) return true;
  try {
    return window.localStorage.getItem(WEB_NOTIFICATIONS_PREF_KEY) !== 'false';
  } catch {
    return true;
  }
}

export function writeWebNotificationsEnabled(enabled: boolean): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.setItem(WEB_NOTIFICATIONS_PREF_KEY, enabled ? 'true' : 'false');
  } catch {
    // ignore storage quota / privacy mode errors
  }
}

export async function requestWebNotificationPermission(): Promise<WebNotificationPermissionState> {
  if (!isWebNotificationSupported()) return 'unsupported';
  try {
    const result = await window.Notification.requestPermission();
    if (result === 'granted') {
      writeWebNotificationsEnabled(true);
    }
    return result;
  } catch {
    return getWebNotificationPermission();
  }
}

export function detectNewlyFinishedJobsForWebNotification(
  prevStatuses: Map<string, JobState['status']>,
  nextJobs: JobState[],
  initialized: boolean,
  alreadyNotified: Set<string> = notifiedTerminalJobIds,
): JobState[] {
  if (!initialized) return [];
  const newlyFinished: JobState[] = [];
  for (const job of nextJobs) {
    if (job.status !== 'completed' && job.status !== 'failed') continue;
    if (alreadyNotified.has(job.job_id)) continue;
    const prev = prevStatuses.get(job.job_id);
    if (prev !== 'completed' && prev !== 'failed') {
      newlyFinished.push(job);
    }
  }
  return newlyFinished;
}

export function formatImportJobWebNotificationPayload(job: JobState): {
  title: string;
  body: string;
  tag: string;
} {
  const sourceLabel = formatJobFeedName(job);
  const shortId = job.job_id.slice(0, 8);
  if (job.status === 'failed') {
    const cleanErr = formatUiErrorMessage(job.error_message);
    const errText = cleanErr ? ` — ${cleanErr.slice(0, 140)}` : '';
    return {
      title: `Błąd importu #${shortId}`,
      body: `${sourceLabel}${errText}`,
      tag: `import-job-${job.job_id}`,
    };
  }
  return {
    title: `Import ukończony #${shortId}`,
    body: `${sourceLabel} · dodano ${job.inserted_count}, zaktualizowano ${job.updated_count}, pominięto ${job.skipped_count}`,
    tag: `import-job-${job.job_id}`,
  };
}

export function sendImportJobWebNotification(
  job: JobState,
  alreadyNotified: Set<string> = notifiedTerminalJobIds,
): boolean {
  if (alreadyNotified.has(job.job_id)) return false;
  alreadyNotified.add(job.job_id);

  if (!isWebNotificationSupported()) return false;
  if (window.Notification.permission !== 'granted') return false;
  if (!readWebNotificationsEnabled()) return false;

  try {
    const payload = formatImportJobWebNotificationPayload(job);
    const notif = new window.Notification(payload.title, {
      body: payload.body,
      tag: payload.tag,
    });
    notif.onclick = () => {
      try {
        window.focus();
        notif.close();
      } catch {
        // ignore focus restriction
      }
    };
    return true;
  } catch {
    return false;
  }
}

export function sendTestWebNotification(): boolean {
  if (!isWebNotificationSupported()) return false;
  if (window.Notification.permission !== 'granted') return false;
  try {
    const notif = new window.Notification('Davis Porn Feed Importer', {
      body: 'Powiadomienia pulpitu o ukończonych i przerwanych zadaniach importu są aktywne.',
      tag: 'import-test-notification',
    });
    notif.onclick = () => {
      try {
        window.focus();
        notif.close();
      } catch {
        // ignore
      }
    };
    return true;
  } catch {
    return false;
  }
}
