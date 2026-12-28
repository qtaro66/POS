// Withhold a single real read completion or fail a single add/delete transaction in this page.
// Restore the native methods before allowing another deliberate attempt.
async function interruptJournal(page, check, name, mode, action) {
  const instrument = await page.evaluateHandle(({ name, mode }) => {
    const transaction = IDBDatabase.prototype.transaction, remove = IDBObjectStore.prototype.delete
    let count = 0, late
    if (mode === 'cleanup') {
      IDBObjectStore.prototype.delete = function (...args) {
        if (this.transaction.db.name === name && this.name === 'pending') {
          count++
          throw new DOMException('Storage unavailable', 'InvalidStateError')
        }
        return Reflect.apply(remove, this, args)
      }
    } else {
      IDBDatabase.prototype.transaction = function (...args) {
        if (this.name === name && mode === 'add' && args[0] === 'pending' && args[1] === 'readwrite') {
          count++
          throw new DOMException('Storage unavailable', 'InvalidStateError')
        }
        const tx = Reflect.apply(transaction, this, args)
        if (this.name === name && mode === 'read' && tx.mode === 'readonly' && tx.objectStoreNames.contains('pending')) {
          tx.addEventListener('complete', event => {
            count++
            event.stopImmediatePropagation()
            late = () => tx.oncomplete?.call(tx, event)
          }, { once: true })
        }
        return tx
      }
    }
    return {
      fired: () => count > 0,
      release() {
        IDBDatabase.prototype.transaction = transaction
        IDBObjectStore.prototype.delete = remove
        late?.()
        return count
      },
    }
  }, { name, mode })
  let observed
  try {
    await action(() => page.waitForFunction(probe => probe.fired(), instrument))
  } finally {
    observed = await instrument.evaluate(probe => probe.release())
    await instrument.dispose()
  }
  check(observed === 1, 'one-scoped-journal-fault')
}

module.exports = { interruptJournal }
