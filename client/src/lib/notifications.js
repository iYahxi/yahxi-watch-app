export async function requestNotificationPermission() {
  if (typeof window === 'undefined') return 'unsupported';
  if (window.yahxiDesktop?.notify || window.YahxiAndroid?.notify) {
    return 'granted';
  }
  if (!('Notification' in window)) return 'unsupported';
  if (Notification.permission === 'default') {
    try {
      return await Notification.requestPermission();
    } catch {
      return Notification.permission;
    }
  }
  return Notification.permission;
}

export function notifyIncomingMessage({ title, body }) {
  if (typeof window === 'undefined') return;
  const cleanTitle = String(title || 'Yahxi Watch').slice(0, 80);
  const cleanBody = String(body || '').slice(0, 180);

  if (window.yahxiDesktop?.notify) {
    window.yahxiDesktop.notify({ title: cleanTitle, body: cleanBody }).catch(() => {});
    return;
  }

  if (window.YahxiAndroid?.notify) {
    try {
      window.YahxiAndroid.notify(cleanTitle, cleanBody);
    } catch {}
    return;
  }

  if ('Notification' in window && Notification.permission === 'granted') {
    try {
      new Notification(cleanTitle, {
        body: cleanBody,
        icon: '/assets/logo.jpg',
      });
    } catch {}
  }
}
