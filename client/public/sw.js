/*
 * Push, and nothing else. This worker keeps no copy of any page or message: with the network
 * gone the Desk is gone, and nothing private is left behind on the device.
 */

self.addEventListener('install', () => self.skipWaiting())
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()))

const pages = () => self.clients.matchAll({ type: 'window', includeUncontrolled: true })

/** The pages the person is looking at right now. */
const inUse = async () =>
  (await pages()).filter((page) => page.visibilityState === 'visible' && page.focused)

/**
 * Showing and closing happen one after the other. Chrome forgets a notification that is still on
 * its way to the screen when something asks for the list of them, and it could not be closed then.
 */
let last = Promise.resolve()
function inTurn(work) {
  last = last.then(work, work)
  return last
}

/** Closes the notifications that are about something, where the browser can say which there are. */
async function closeWhere(isAbout) {
  for (const shown of (await self.registration.getNotifications?.()) ?? []) {
    if (isAbout(shown)) shown.close()
  }
}

/** Whether a notification is about what the page says was read. See client/src/lib/notifications.ts. */
function isRead({ data }, { up_to, threads }) {
  // One from before the worker kept the thread has only its path.
  const thread = data?.thread ?? /^\/chat\/([^/]+)$/u.exec(data?.path ?? '')?.[1]
  if (!thread || (data.landed ?? 0) > up_to) return false
  return 'only' in threads ? thread === threads.only : !threads.except.includes(thread)
}

self.addEventListener('message', (event) => {
  const { read } = event.data
  if (read) event.waitUntil(inTurn(() => closeWhere((shown) => isRead(shown, read))))
})

self.addEventListener('push', (event) => {
  const { title, body, path, tag, thread, message, landed } = event.data.json()
  event.waitUntil(
    inTurn(async () => {
      const seen = (await inUse()).some((page) => new URL(page.url).pathname === path)
      // Some browsers take push away from a page that receives one and shows nothing. So it is
      // always shown, and taken straight back when the answer is already on screen.
      await self.registration.showNotification(title, {
        body,
        tag,
        silent: seen,
        renotify: !seen,
        icon: '/icons/icon-192.png',
        data: { path, thread, message, landed },
      })
      if (seen) await closeWhere((shown) => shown.tag === tag)
      // The person can have opened it while it was being shown. The page knows what it has read.
      for (const page of await inUse()) page.postMessage({ shown: true })
    }),
  )
})

self.addEventListener('notificationclick', (event) => {
  const { tag } = event.notification
  event.notification.close()
  event.waitUntil(inTurn(() => closeWhere((shown) => shown.tag === tag)))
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
