/**
 * Remembers which seat this browser claimed, so the join screen can offer "Rejoin". It is a
 * convenience hint only: the server re-derives the seat from the authenticated session and
 * rejects a claim on someone else's seat.
 */
const key = (encounterId: string) => `rollinit.seat.${encounterId}`

function storage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage
  } catch {
    return null
  }
}

export function rememberSeat(encounterId: string, participantId: string): void {
  storage()?.setItem(key(encounterId), participantId)
}

export function rememberedSeat(encounterId: string): string | null {
  return storage()?.getItem(key(encounterId)) ?? null
}
