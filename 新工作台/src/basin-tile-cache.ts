type PendingTile = { controller: AbortController; result: Promise<Blob>; readers: number }

export function createTileCache(byteLimit: number, entryLimit = 512) {
  const completed = new Map<string, Blob>()
  const pending = new Map<string, PendingTile>()
  let bytes = 0

  return async function readTile(key: string, signal: AbortSignal, render: (signal: AbortSignal) => Promise<Blob>) {
    signal.throwIfAborted()
    const saved = completed.get(key)
    if (saved) {
      completed.delete(key)
      completed.set(key, saved)
      return saved
    }

    let tile = pending.get(key)
    if (!tile) {
      const controller = new AbortController()
      const result = Promise.resolve().then(() => {
        controller.signal.throwIfAborted()
        return render(controller.signal)
      }).then(blob => {
        controller.signal.throwIfAborted()
        if (blob.size <= byteLimit) {
          completed.set(key, blob)
          bytes += blob.size
          while (bytes > byteLimit || completed.size > entryLimit) {
            const first = completed.keys().next().value!
            bytes -= completed.get(first)!.size
            completed.delete(first)
          }
        }
        return blob
      }).finally(() => {
        if (pending.get(key)?.controller === controller) pending.delete(key)
      })
      tile = { controller, result, readers: 0 }
      pending.set(key, tile)
    }

    const shared = tile
    shared.readers++
    return new Promise<Blob>((resolve, reject) => {
      function abort() {
        if (--shared.readers === 0 && pending.get(key) === shared) {
          pending.delete(key)
          shared.controller.abort()
        }
        reject(signal.reason)
      }
      signal.addEventListener('abort', abort, { once: true })
      shared.result.then(resolve, reject).finally(() => signal.removeEventListener('abort', abort))
    })
  }
}
