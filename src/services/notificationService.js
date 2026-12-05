/**
 * In-App Notification Client
 *
 * Delegates all in-app notifications to the central notification-service
 * (`POST {NOTIFICATION_SERVICE_URL}/notifications`). Fire-and-forget safe:
 * failures are logged and never block lead/project mutations.
 */
import { apiCall } from '../lib/axiosCall.js';
import { config } from '../config/index.js';
import logger from '../utils/logger.js';

export async function createNotification({
  tenantId,
  audience = 'staff',
  recipientUserId,
  recipientEmail,
  type = 'system',
  title,
  message,
  link,
  entityType = 'system',
  entityId,
}) {
  const baseUrl = String(config.email?.serviceUrl || '').replace(/\/+$/, '');
  const apiKey = config.email?.apiKey || '';
  if (!baseUrl || !tenantId || !title || !message) return null;
  // Skip live HTTP call during offline unit tests when running under node --test
  if (process.env.NODE_ENV === 'test' && !process.env.NOTIFICATION_SERVICE_TEST_HTTP) {
    return null;
  }

  try {
    const result = await apiCall(
      `${baseUrl}/notifications`,
      {
        method: 'POST',
        data: {
          audience,
          ...(recipientUserId ? { recipientUserId: String(recipientUserId) } : {}),
          ...(recipientEmail ? { recipientEmail: String(recipientEmail).trim().toLowerCase() } : {}),
          type,
          title: String(title).slice(0, 200),
          message: String(message).slice(0, 1000),
          ...(link ? { link: String(link).slice(0, 500) } : {}),
          entityType,
          ...(entityId ? { entityId: String(entityId) } : {}),
        },
      },
      {
        headers: {
          'Content-Type': 'application/json',
          ...(apiKey ? { 'x-api-key': apiKey } : {}),
          'x-tenant-id': tenantId,
        },
        timeout: 5000,
      },
    );

    if (result?.error) {
      logger.warn(`[notificationService] notification-service rejected ${type}: ${result.message}`);
      return null;
    }
    return result?.data ?? result;
  } catch (err) {
    logger.warn(`[notificationService] Failed to dispatch notification (${type}): ${err.message}`);
    return null;
  }
}
