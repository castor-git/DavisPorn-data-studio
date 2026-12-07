import {getStudioSettings, type WebhookSettingsConfig} from '../src/db/platformRepo.ts';
import {USER_AGENT} from './importer.ts';
import {validateExternalFeedUrl} from './security.ts';

export interface AlertPayload {
  severity: 'info' | 'warning' | 'error';
  title: string;
  message: string;
  details?: Record<string, unknown>;
}

export async function dispatchAlertNotification(
  userUid: string,
  alert: AlertPayload,
  overrideSettings?: WebhookSettingsConfig,
): Promise<{sent: string[]; errors: string[]}> {
  const cfg = overrideSettings || (await getStudioSettings(userUid)).webhook_settings;
  if (!cfg.enabled && !overrideSettings) {
    return {sent: [], errors: []};
  }

  const sent: string[] = [];
  const errors: string[] = [];
  const prefix =
    alert.severity === 'error' ? '[ALERT]' : alert.severity === 'warning' ? '[OSTRZEŻENIE]' : '[INFO]';
  const summaryText = `${prefix} Davis Porn Feed Importer — ${alert.title}\n${alert.message}`;

  // 1. Telegram Bot API
  if (cfg.telegram_bot_token?.trim() && cfg.telegram_chat_id?.trim()) {
    try {
      const token = cfg.telegram_bot_token.trim();
      const chatId = cfg.telegram_chat_id.trim();
      const url = `https://api.telegram.org/bot${encodeURIComponent(token)}/sendMessage`;
      const res = await fetch(url, {
        method: 'POST',
        headers: {'Content-Type': 'application/json', 'User-Agent': USER_AGENT},
        body: JSON.stringify({chat_id: chatId, text: summaryText}),
      });
      if (!res.ok) throw new Error(`Telegram HTTP ${res.status}`);
      sent.push('telegram');
    } catch (err) {
      errors.push(`Telegram: ${(err as Error).message}`);
    }
  }

  // 2. Discord Webhook
  if (cfg.discord_webhook_url?.trim()) {
    try {
      const parsed = await validateExternalFeedUrl(cfg.discord_webhook_url.trim());
      if (!parsed.hostname.endsWith('discord.com') && !parsed.hostname.endsWith('discordapp.com')) {
        throw new Error('URL Discord Webhook musi wskazywać na domenę discord.com.');
      }
      const res = await fetch(parsed.toString(), {
        method: 'POST',
        headers: {'Content-Type': 'application/json', 'User-Agent': USER_AGENT},
        body: JSON.stringify({
          username: 'Davis Porn Feed Importer',
          content: summaryText,
        }),
      });
      if (!res.ok) throw new Error(`Discord HTTP ${res.status}`);
      sent.push('discord');
    } catch (err) {
      errors.push(`Discord: ${(err as Error).message}`);
    }
  }

  // 3. Generic JSON Webhook
  if (cfg.custom_webhook_url?.trim()) {
    try {
      const parsed = await validateExternalFeedUrl(cfg.custom_webhook_url.trim());
      const res = await fetch(parsed.toString(), {
        method: 'POST',
        headers: {'Content-Type': 'application/json', 'User-Agent': USER_AGENT},
        body: JSON.stringify({
          app: 'Davis Porn Feed Importer',
          timestamp: new Date().toISOString(),
          ...alert,
        }),
      });
      if (!res.ok) throw new Error(`Custom Webhook HTTP ${res.status}`);
      sent.push('webhook');
    } catch (err) {
      errors.push(`Custom Webhook: ${(err as Error).message}`);
    }
  }

  return {sent, errors};
}
