/**
 * Expo Push Notification helper.
 * Sends notifications via the Expo Push API (https://exp.host/--/api/v2/push/send).
 * No Expo account or SDK key is required for the free tier.
 */
const fetch = require('node-fetch');

const EXPO_PUSH_URL = 'https://exp.host/--/api/v2/push/send';

/**
 * Send a push notification to one or more Expo push tokens.
 * @param {string[]} tokens  - Array of Expo push token strings
 * @param {string}   title   - Notification title
 * @param {string}   body    - Notification body text
 * @param {object}   data    - Optional extra data payload sent to the app
 */
async function sendPush(tokens, title, body, data = {}) {
  if (!tokens || tokens.length === 0) return;

  // Expo accepts up to 100 messages per request; chunk just in case
  const chunks = chunkArray(tokens, 100);

  for (const chunk of chunks) {
    const messages = chunk.map((token) => ({
      to: token,
      sound: 'default',
      title,
      body,
      data,
      priority: 'high',
      channelId: 'orders', // Android notification channel
    }));

    try {
      const res = await fetch(EXPO_PUSH_URL, {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'Accept-Encoding': 'gzip, deflate',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(messages),
      });
      const json = await res.json();
      // Log any delivery errors but never throw — notifications are best-effort
      if (json.errors) {
        console.warn('⚠️  Expo push errors:', json.errors);
      }
    } catch (err) {
      console.warn('⚠️  Failed to send push notification:', err.message);
    }
  }
}

function chunkArray(arr, size) {
  const result = [];
  for (let i = 0; i < arr.length; i += size) {
    result.push(arr.slice(i, i + size));
  }
  return result;
}

module.exports = { sendPush };
