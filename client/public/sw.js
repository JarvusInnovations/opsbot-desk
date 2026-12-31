/*
 * Push, and nothing else. This worker keeps no copy of any page or message: with the network
 * gone the Desk is gone, and nothing private is left behind on the device.
 */

self.addEventListener('install', () => self.skipWaiting())
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()))

const pages = () => self.clients.matchAll({ type: 'window', includeUncontrolled: true })

/** Whether the person is looking at that thread right now. */
async function isLookingAt(path) {
  const open = await pages()
  return open.some(
    (page) =>
      page.visibilityState === 'visible' && page.focused && new URL(page.url).pathname === path,
  )
}

self.addEventListener('push', (event) => {
  const { title, body, path, tag } = event.data.json()
  event.waitUntil(
    (async () => {
      const seen = await isLookingAt(path)
      // Some browsers take push away from a page that receives one and shows nothing. So it is
      // always shown, and taken straight back when the answer is already on screen.
      await self.registration.showNotification(title, {
        body,
        tag,
        silent: seen,
        renotify: !seen,
        icon: '/icons/icon-192.png',
        data: { path },
      })
      if (seen) {
        for (const shown of await self.registration.getNotifications({ tag })) shown.close()
      }
    })(),
  )
})

self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  const url = new URL(event.notification.data.path, self.location.origin).href
  event.waitUntil(
    (async () => {
      const [page] = await pages()
      if (!page) {
        await self.clients.openWindow(url)
        return
      }
      await page.focus()
      page.postMessage({ open: new URL(url).pathname })
    })(),
  )
})
